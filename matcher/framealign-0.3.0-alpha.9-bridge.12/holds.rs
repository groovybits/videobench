//! Compare quiet runs without adding unidentifiable frames to the pair map.
use crate::align::Alignment;
use crate::sadd::{quiet_spans, Color};
use crate::timing::Timing;
use std::collections::HashMap;
use std::fmt::Write;

// Times are relative to each input's first observed picture. No estimate
// of the duration of the final picture is included.
#[derive(Clone, Copy)]
struct Evidence {
    start_us: u64,
    span_us: u64,
    step_us: u64,
    hash: Option<u64>,
    edges: [Option<[f64; 3]>; 2],
}

fn motion(a: &Color, b: &Color) -> [f64; 3] {
    std::array::from_fn(|k| {
        a[k].iter()
            .zip(b[k])
            .map(|(&x, y)| f64::from(y) - f64::from(x))
            .sum::<f64>()
            / 64.0
    })
}

fn observe(runs: &mut [Chunk], colors: &[Color], pts: &[i64], hashes: &[Option<u64>]) {
    if runs.is_empty() {
        return;
    }
    let mut gaps: Vec<_> = pts.windows(2).map(|p| p[1].abs_diff(p[0])).collect();
    let mid = gaps.len() / 2;
    let step_us = *gaps.select_nth_unstable(mid).1;
    for r in runs {
        let (s, e) = (r.first, r.end);
        r.info = Some(Evidence {
            start_us: pts[s].abs_diff(pts[0]),
            span_us: pts[e - 1].abs_diff(pts[s]),
            step_us,
            hash: hashes[s + (e - s) / 2],
            edges: [
                s.checked_sub(1)
                    .map(|prev| motion(&colors[prev], &colors[s])),
                colors.get(e).map(|next| motion(&colors[e - 1], next)),
            ],
        });
    }
}

// Reject a very brief flash, a severe span mismatch, a distant pHash or
// opposing strong color transitions. A cost tie stays unresolved even when
// the edit timings would favor one copy of the same slate.
fn consistent(a: Evidence, b: Evidence, cutoff: u32) -> bool {
    let shorter = a.span_us.min(b.span_us);
    if shorter < 80_000 || shorter.saturating_mul(4) < a.span_us.max(b.span_us) {
        return false;
    }
    if let (Some(x), Some(y)) = (a.hash, b.hash) {
        if (x ^ y).count_ones() > cutoff {
            return false;
        }
    }
    for (x, y) in a.edges.into_iter().zip(b.edges) {
        if let (Some(u), Some(v)) = (x, y) {
            let dot =
                |l: [f64; 3], r: [f64; 3]| l.into_iter().zip(r).map(|(l, r)| l * r).sum::<f64>();
            let (uu, vv) = (dot(u, u), dot(v, v));
            if uu.min(vv) >= 64.0 && dot(u, v) < -0.5 * (uu * vv).sqrt() {
                return false;
            }
        }
    }
    true
}

struct Chunk {
    first: usize,
    end: usize,
    avg: [[f64; 64]; 3],
    info: Option<Evidence>,
    prev_copy: Option<usize>,
    next_copy: Option<usize>,
}

fn chunks(colors: &[Color]) -> Vec<Chunk> {
    let mut runs: Vec<_> = quiet_spans(colors)
        .into_iter()
        .map(|[first, end]| {
            let avg = std::array::from_fn(|k| {
                std::array::from_fn(|p| {
                    colors[first..end]
                        .iter()
                        .map(|frame| u32::from(frame[k][p]))
                        .sum::<u32>() as f64
                        / (end - first) as f64
                })
            });
            Chunk {
                first,
                end,
                avg,
                info: None,
                prev_copy: None,
                next_copy: None,
            }
        })
        .collect();
    // A repeat beyond the search radius can still make identity ambiguous.
    // Preserve the nearest duplicate on each side for an anchor check.
    let mut seen = HashMap::new();
    for i in 0..runs.len() {
        let key = runs[i].avg.map(|plane| plane.map(|x| x.round() as u8));
        if let Some(prev) = seen.insert(key, i) {
            runs[prev].next_copy = Some(i);
            runs[i].prev_copy = Some(prev);
        }
    }
    runs
}

fn distance(a: &Chunk, b: &Chunk) -> ([f64; 3], f64) {
    let mut error = 0.0;
    let shifts = std::array::from_fn(|k| {
        let changes = a.avg[k].iter().zip(&b.avg[k]).map(|(x, y)| y - x);
        let bias = changes.clone().sum::<f64>() / 64.0;
        error += changes.map(|d| (d - bias).abs()).sum::<f64>() / 64.0 + 0.1 * bias.abs();
        bias
    });
    (shifts, error)
}

fn choices(
    a: &[Chunk],
    b: &[Chunk],
    pairs: &[(usize, usize, u32)],
    reverse: bool,
    search: usize,
    cutoff: u32,
) -> Vec<Option<usize>> {
    let entry = |k: usize| {
        let (i, j, _) = pairs[k];
        if reverse {
            (j, i)
        } else {
            (i, j)
        }
    };
    a.iter()
        .map(|x| {
            let before = pairs.partition_point(|p| (if reverse { p.1 } else { p.0 }) < x.first);
            let after = pairs.partition_point(|p| (if reverse { p.1 } else { p.0 }) < x.end);
            let low = if before == 0 {
                0
            } else {
                entry(before - 1).1 + 1
            };
            let high = if after == pairs.len() {
                usize::MAX
            } else {
                entry(after).1
            };
            let mut first = f64::INFINITY;
            let mut second = f64::INFINITY;
            let mut best = None;
            let time = x.info?;
            let radius = time.step_us.saturating_mul(search as u64);
            let start = b.partition_point(|y| {
                y.info.unwrap().start_us < time.start_us.saturating_sub(radius)
            });
            for (j, y) in b.iter().enumerate().skip(start).take_while(|(_, y)| {
                y.info.unwrap().start_us <= time.start_us.saturating_add(radius)
            }) {
                if y.end <= low || y.first >= high {
                    continue;
                }
                if before < after && (entry(before).1 < y.first || entry(after - 1).1 >= y.end) {
                    continue;
                }
                let (shift, error) = distance(x, y);
                if shift.iter().any(|v| v.abs() > 16.0) {
                    continue;
                }
                if error < first {
                    second = first;
                    first = error;
                    best = Some(j);
                } else {
                    second = second.min(error);
                }
            }
            let y = &b[best?];
            if before == after
                && (y.prev_copy.is_some_and(|p| b[p].end > low)
                    || y.next_copy.is_some_and(|p| b[p].first < high))
                || !consistent(time, y.info?, cutoff)
            {
                return None;
            }
            if first <= 6.0 && second - first >= 1.0 {
                best
            } else {
                None
            }
        })
        .collect()
}

// Remove both sides of every crossing, including nested crossings.
fn ordered(x: &[Option<usize>], y: &[Option<usize>]) -> Vec<(usize, usize)> {
    let mut high = None;
    let mut pairs = Vec::new();
    for (i, &proposal) in x.iter().enumerate() {
        let Some(j) = proposal else { continue };
        if y[j] != Some(i) {
            continue;
        }
        pairs.push((i, j, high.is_none() || high < Some(j)));
        high = high.max(Some(j));
    }
    let mut result = Vec::new();
    let mut low = usize::MAX;
    for (i, j, ok) in pairs.into_iter().rev() {
        if ok && j < low {
            result.push((i, j));
        }
        low = low.min(j);
    }
    result.reverse();
    result
}

fn write_ranges(out: &mut String, side: &str, chunks: &[Chunk], clock: Option<&[i64]>) {
    write!(out, "\"{side}\":[").unwrap();
    for (i, x) in chunks.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write!(
            out,
            "{{\"frames\":[{},{}],\"first_last_pts_us\":",
            x.first, x.end
        )
        .unwrap();
        if let Some(pts) = clock {
            write!(out, "[{},{}]", pts[x.first], pts[x.end - 1]).unwrap();
        } else {
            out.push_str("null");
        }
        out.push('}');
    }
    out.push(']');
}

pub fn append(
    out: &mut String,
    colors: [&[Color]; 2],
    clocks: [&Timing; 2],
    hashes: [&[Option<u64>]; 2],
    map: &Alignment,
    opts: &crate::Options,
) {
    let [mut a, mut b] = colors.map(chunks);
    let left = clocks[0].monotonic_pts(colors[0].len());
    let right = clocks[1].monotonic_pts(colors[1].len());
    out.truncate(out.trim_end().len() - 1);
    out.push_str(",\n  \"static_chunks\":{");
    write_ranges(out, "left", &a, left);
    out.push(',');
    write_ranges(out, "right", &b, right);
    out.push_str(",\"comparisons\":[");
    let mut separator = "";
    if let (Some(l), Some(r)) = (left, right) {
        observe(&mut a, colors[0], l, hashes[0]);
        observe(&mut b, colors[1], r, hashes[1]);
        let x = choices(&a, &b, &map.pairs, false, opts.search, opts.distance);
        let y = choices(&b, &a, &map.pairs, true, opts.search, opts.distance);
        for (i, j) in ordered(&x, &y) {
            let (shift, error) = distance(&a[i], &b[j]);
            let (u, v) = (a[i].info.unwrap(), b[j].info.unwrap());
            let bits = u.hash.zip(v.hash).map_or_else(
                || "null".to_owned(),
                |(h, k)| (h ^ k).count_ones().to_string(),
            );
            write!(out,"{separator}{{\"left\":{i},\"right\":{j},\"shift_y_cb_cr\":{shift:?},\"cost\":{error:.4},\"span_us\":[{},{}],\"phash_distance\":{bits}}}",u.span_us,v.span_us).unwrap();
            separator = ",";
        }
    }
    out.push_str("]}\n}\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    fn timed(colors: &[Color]) -> Vec<Chunk> {
        let mut runs = chunks(colors);
        let pts: Vec<_> = (0..colors.len()).map(|i| i as i64 * 40000).collect();
        observe(&mut runs, colors, &pts, &vec![Some(0); colors.len()]);
        runs
    }
    #[test]
    fn remove_crossings_in_both_directions() {
        let x = [Some(0), Some(3), Some(2), Some(1), Some(4)];
        assert_eq!(ordered(&x, &x), [(0, 0), (4, 4)]);
    }
    #[test]
    fn high_rate_flash_and_opposite_changes() {
        let a = timed(&[[[80; 64]; 3]; 10])[0].info.unwrap();
        let mut b = a;
        b.span_us = 30_000;
        assert!(!consistent(a, b, 8));
        let a = Evidence {
            edges: [Some([15., 2., 0.]), None],
            ..a
        };
        let b = Evidence {
            edges: [Some([-17., -1., 0.]), None],
            ..a
        };
        assert!(!consistent(a, b, 8));
        assert!(!consistent(
            a,
            Evidence {
                hash: Some(511),
                ..a
            },
            8
        ));
    }
    #[test]
    fn ambiguity_beyond_search() {
        let a = timed(&[[[80; 64]; 3]; 10]);
        let mut samples = [[[100; 64]; 3]; 140];
        samples[..10].fill([[80; 64]; 3]);
        samples[130..].fill([[80; 64]; 3]);
        let b = timed(&samples);
        assert_eq!(choices(&a, &b, &[], false, 96, 8), [None]);
    }
    #[test]
    fn holds_can_change_length_and_color() {
        let x = timed(&[[[80; 64]; 3]; 20]);
        let y = timed(&[[[86; 64], [88; 64], [76; 64]]; 12]);
        assert_eq!(distance(&x[0], &y[0]).0, [6.0, 8.0, -4.0]);
        assert_eq!(choices(&x, &y, &[], false, 10, 8), [Some(0)]);
        assert_eq!(choices(&y, &x, &[], true, 10, 8), [Some(0)]);
    }

    #[test]
    fn repeated_slates_and_crossing_anchors() {
        let x = timed(&[[[80; 64]; 3]; 10]);
        let mut samples = [[[80; 64]; 3]; 24];
        samples[10] = [[125; 64]; 3];
        let y = timed(&samples);
        assert_eq!(choices(&x, &y, &[], false, 30, 8), [None]);
        assert_eq!(choices(&x, &y, &[(10, 10, 0)], false, 30, 8), [Some(0)]);
        assert_eq!(choices(&x, &y, &[(0, 12, 0)], false, 30, 8), [Some(1)]);
    }
}

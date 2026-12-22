// SPDX-License-Identifier: LGPL-2.1-or-later
//! A longer unmatched span can contain a second take of a matched run.
//! Look within the same deck. Never choose one occurrence for quality.
use super::Source;

const LENGTH: usize = 6;
const HORIZON: usize = 96;

fn grid(s: Source<'_>, w: usize, h: usize) -> Vec<Vec<f64>> {
    let (dx, dy) = (w.div_ceil(64), h.div_ceil(36));
    let size = w * h;
    let mut out = Vec::with_capacity(s.times.len());
    for frame in s.pictures.chunks_exact(size + size / 2) {
        let mut cells = Vec::with_capacity((w / dx) * (h / dy));
        for y in (0..=h - dy).step_by(dy) {
            for x in (0..=w - dx).step_by(dx) {
                let mut sum = 0_u64;
                for row in y..y + dy {
                    for &p in &frame[row * w + x..row * w + x + dx] {
                        sum += u64::from(p);
                    }
                }
                cells.push(sum as f64 / (dx * dy) as f64);
            }
        }
        out.push(cells);
    }
    out
}

fn agrees(g: &[Vec<f64>], pts: &[i64], i: usize, j: usize) -> bool {
    let mut lo = i128::MAX;
    let mut hi = i128::MIN;
    let mut errors = [0.; LENGTH];
    let n = g[0].len() as f64;
    for (k, error) in errors.iter_mut().enumerate() {
        let dt = i128::from(pts[i + k]) - i128::from(pts[j + k]);
        lo = lo.min(dt);
        hi = hi.max(dt);
        if hi - lo > 2_000 {
            return false;
        }
        *error = g[i + k]
            .iter()
            .zip(&g[j + k])
            .map(|(a, b)| (a - b) * (a - b))
            .sum();
        if *error > 16. * n {
            return false;
        }
    }
    let (mut first, mut second, mut cosine) = (0., 0., 0.);
    let (mut earlier, mut later) = (0., 0.);
    for k in 0..LENGTH - 1 {
        let (mut aa, mut ab, mut bb) = (0., 0., 0.);
        let (a, b, c, d) = (&g[i + k], &g[j + k], &g[i + k + 1], &g[j + k + 1]);
        for p in 0..a.len() {
            let x = c[p] - a[p];
            let y = d[p] - b[p];
            aa += x * x;
            ab += x * y;
            bb += y * y;
            earlier += (c[p] - b[p]).powi(2);
            later += (a[p] - d[p]).powi(2);
        }
        let value = if aa * bb > 0. {
            ab / (aa * bb).sqrt()
        } else {
            0.
        };
        if (k == 0 || k == LENGTH - 2) && value < 0.4 {
            return false;
        }
        first += aa;
        second += bb;
        cosine += value;
    }
    let steps = (LENGTH - 1) as f64;
    let left = errors[..LENGTH - 1].iter().sum::<f64>();
    let right = errors[1..].iter().sum::<f64>();
    first.min(second) >= 0.25 * n * steps
        && cosine >= 0.70 * steps
        && left.max(right) < earlier.min(later)
}

pub(super) fn find(
    sources: [Source<'_>; 2],
    w: usize,
    h: usize,
    pairs: &[(usize, usize, u32)],
) -> Vec<(usize, usize)> {
    let lengths = sources.map(|s| s.times.len());
    if pairs.len() > lengths[0].min(lengths[1])
        || pairs
            .iter()
            .any(|&(i, j, _)| i >= lengths[0] || j >= lengths[1])
    {
        return vec![];
    }
    // Operate on the immutable map. A veto must never create a new search region.
    let mut spans: [Vec<(usize, usize)>; 2] = Default::default();
    let mut covered = lengths.map(|n| vec![false; n]);
    let mut begin = [0, 0];
    for end in pairs.iter().map(|&(i, j, _)| [i, j]).chain([lengths]) {
        if (0..2).any(|d| end[d] < begin[d] || end[d] > lengths[d]) {
            return vec![];
        }
        let holes = [end[0] - begin[0], end[1] - begin[1]];
        if holes[0].abs_diff(holes[1]) >= LENGTH {
            let side = usize::from(holes[1] > holes[0]);
            spans[side].push((begin[side], end[side]));
        }
        if end != lengths {
            for side in 0..2 {
                covered[side][end[side]] = true;
                begin[side] = end[side] + 1;
            }
        }
    }
    let mut veto = lengths.map(|n| vec![false; n]);
    for side in 0..2 {
        if spans[side].is_empty() {
            continue;
        }
        let g = grid(sources[side], w, h);
        for &(lo, hi) in &spans[side] {
            for i in lo..=hi - LENGTH {
                let first = i.saturating_sub(HORIZON);
                let last = (i + HORIZON).min(g.len() - LENGTH);
                for j in first..=last {
                    if i.abs_diff(j) < LENGTH || !covered[side][j..j + LENGTH].contains(&true) {
                        continue;
                    }
                    if agrees(&g, sources[side].times, i, j) {
                        veto[side][j..j + LENGTH].fill(true);
                    }
                }
            }
        }
    }
    pairs
        .iter()
        .filter_map(|&(i, j, _)| (veto[0][i] || veto[1][j]).then_some((i, j)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const N: usize = 32 * 32;
    fn pixels(ids: &[usize]) -> Vec<u8> {
        ids.iter()
            .flat_map(|&i| {
                (0..N * 3 / 2).map(move |k| ((i * 37 + k * 91 + i * k * 13) % 229 + 10) as u8)
            })
            .collect()
    }
    fn src<'a>(pictures: &'a [u8], times: &'a [i64]) -> Source<'a> {
        Source {
            pictures,
            times,
            thumbnails: &[],
            sound: None,
        }
    }
    #[test]
    fn withhold_only_the_competing_coordinates_in_either_order() {
        let a = pixels(&(0..24).collect::<Vec<_>>());
        let b = pixels(&(0..17).chain(3..11).chain(17..24).collect::<Vec<_>>());
        let t: Vec<_> = (0..32).map(|i| i * 33333).collect();
        let left = src(&a, &t[..24]);
        let right = src(&b, &t);
        let pairs: Vec<_> = (0..24)
            .map(|i| (i, if i < 17 { i } else { i + 8 }, 0))
            .collect();
        let expected: Vec<_> = (3..11).map(|i| (i, i)).collect();
        assert_eq!(find([left, right], 32, 32, &pairs), expected);
        let rev: Vec<_> = pairs.iter().map(|&(i, j, d)| (j, i, d)).collect();
        assert_eq!(find([right, left], 32, 32, &rev), expected);
        let other = pixels(&(0..17).chain(61..69).chain(17..24).collect::<Vec<_>>());
        assert!(find([left, src(&other, &t)], 32, 32, &pairs).is_empty());
        assert!(find([left, right], 32, 32, &[]).is_empty());
        assert!(find([left, right], 32, 32, &[(24, 32, 0)]).is_empty());
        assert!(find([left, right], 32, 32, &[(4, 5, 0), (3, 6, 0)]).is_empty());
    }
    #[test]
    fn no_veto_for_stills_bad_clocks_or_reversed_motion() {
        let t: Vec<_> = (0..12).map(|i| i * 40000).collect();
        let still = vec![vec![20.; 8]; 12];
        assert!(!agrees(&still, &t, 0, 6));
        let g: Vec<_> = (0..6).chain(0..6).map(|i| vec![i as f64; 8]).collect();
        assert!(agrees(&g, &t, 0, 6));
        let mut broken = t.clone();
        broken[10] += 2001;
        assert!(!agrees(&g, &broken, 0, 6));
        let mut opposite = g.clone();
        opposite[6..].reverse();
        assert!(!agrees(&opposite, &t, 0, 6));
    }
}

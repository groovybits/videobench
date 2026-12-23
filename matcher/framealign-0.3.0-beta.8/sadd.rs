//! Per-channel absolute differences and signed shifts on 8x8 thumbnails.
use crate::align::{Alignment, Reason};
use crate::hash::SIDE;
use std::fmt::Write;

pub type Color = [[u8; 64]; 3];

pub fn reduce(plane: &[u8; SIDE * SIDE]) -> [u8; 64] {
    std::array::from_fn(|i| {
        let start = (i / 8) * 4 * SIDE + (i % 8) * 4;
        let mut sum = 0u32;
        for y in 0..4 {
            for x in 0..4 {
                sum += u32::from(plane[start + y * SIDE + x]);
            }
        }
        ((sum + 8) / 16) as u8
    })
}

pub(crate) fn delta(a: &Color, b: &Color) -> [i32; 6] {
    let mut row = [0; 6];
    for k in 0..3 {
        for (&x, &y) in a[k].iter().zip(&b[k]) {
            let d = i32::from(y) - i32::from(x);
            row[k] += d.abs();
            row[k + 3] += d;
        }
    }
    row
}

// Competing frames, including already matched frames, can veto a new pair.
// Only strong color changes qualify. Constant color cannot establish an offset.
fn choices(a: &[Color], b: &[Color], radius: usize) -> Vec<Option<usize>> {
    a.iter()
        .enumerate()
        .map(|(i, x)| {
            let (mut best, mut runner, mut index) = (i32::MAX, i32::MAX, 0);
            for (j, other) in b
                .iter()
                .enumerate()
                .take(i + radius + 1)
                .skip(i.saturating_sub(radius))
            {
                let d = delta(x, other);
                let cost = d[1] + d[2];
                if cost < best {
                    runner = best;
                    best = cost;
                    index = j;
                } else {
                    runner = runner.min(cost);
                }
            }
            if best > 128
                || runner == i32::MAX
                || runner - best < 128
                || i.abs_diff(index) >= radius
            {
                return None;
            }
            let d = delta(x, &b[index]);
            (d[0] <= 128).then_some(index)
        })
        .collect()
}

pub fn recover(
    a: &[Color],
    b: &[Color],
    map: &mut Alignment,
    radius: usize,
    left: &[Option<u64>],
    right: &[Option<u64>],
    cutoff: u32,
) -> Result<Vec<usize>, String> {
    if a.len()
        .min(b.len())
        .saturating_mul((2 * radius + 1).min(a.len().max(b.len())))
        > crate::features::MAX_COMPARISONS
    {
        return Err("color search budget exceeded. Reduce --frames or --search".into());
    }
    let fixed_shift = uniform_bias(a, b);
    let x = choices(a, b, radius);
    let y = choices(b, a, radius);
    let mut proposals = Vec::new();
    for (i, &choice) in x.iter().enumerate() {
        let Some(j) = choice else { continue };
        if (fixed_shift && i != j)
            || y[j] != Some(i)
            || map.left[i] != Reason::Ambiguous
            || map.right[j] != Reason::Ambiguous
        {
            continue;
        }
        let (Some(h), Some(k)) = (left[i], right[j]) else {
            continue;
        };
        let bits = (h ^ k).count_ones();
        if bits > cutoff {
            continue;
        }
        let run = (0..3).any(|back| {
            i >= back
                && j >= back
                && (0..3).all(|t| {
                    let u = i - back + t;
                    let v = j - back + t;
                    x.get(u) == Some(&Some(v)) && y.get(v) == Some(&Some(u))
                })
        });
        let at = map.pairs.partition_point(|p| p.0 < i);
        if run
            && (at == 0 || map.pairs[at - 1].1 < j)
            && (at == map.pairs.len() || map.pairs[at].1 > j)
        {
            proposals.push((i, j, bits));
        }
    }
    let mut max_j = None;
    let mut valid = vec![true; proposals.len()];
    for (n, &(_, j, _)) in proposals.iter().enumerate() {
        valid[n] = max_j.map_or(true, |m| j > m);
        max_j = Some(j.max(max_j.unwrap_or(0)));
    }
    let mut min_j = usize::MAX;
    let mut picked = Vec::new();
    for (n, &(i, j, d)) in proposals.iter().enumerate().rev() {
        if valid[n] && j < min_j {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
            map.pairs.push((i, j, d));
            picked.push(i);
        }
        min_j = min_j.min(j);
    }
    picked.reverse();
    map.pairs.sort_unstable_by_key(|p| p.0);
    map.resolved_left.extend(&picked);
    map.resolved_left.sort_unstable();
    Ok(picked)
}

// A lone luma match can occur between different-colored pictures.
// A uniform color correction has no effect on adjacent differences.
// Only veto when a large error accompanies opposite chroma changes.
pub(crate) fn opposed_singleton(a: &[Color], b: &[Color], map: &mut Alignment) {
    if let &[(i, j, _)] = map.pairs.as_slice() {
        let err = delta(&a[i], &b[j]);
        let contradicted = |u: usize, v: usize| {
            let x = delta(&a[i], &a[u]);
            let y = delta(&b[j], &b[v]);
            (1..3).any(|k| {
                err[k] > 16 * 64
                    && x[k + 3].abs().min(y[k + 3].abs()) >= 8 * 64
                    && x[k + 3].signum() != y[k + 3].signum()
            })
        };
        if (i > 0 && j > 0 && contradicted(i - 1, j - 1))
            || (i + 1 < a.len() && j + 1 < b.len() && contradicted(i + 1, j + 1))
        {
            map.left[i] = Reason::Conflict;
            map.right[j] = Reason::Conflict;
            map.pairs.clear();
            map.resolved_left.clear();
        }
    }
}

// Report low-change intervals independently on each input. Compare to
// the first sample as well as the last so a slow fade cannot drift far.
pub(crate) fn quiet_spans(colors: &[Color]) -> Vec<[usize; 2]> {
    let mut start = 0;
    let mut spans = Vec::new();
    for i in 1..=colors.len() {
        if i == colors.len()
            || [start, i - 1]
                .iter()
                .any(|&k| delta(&colors[k], &colors[i])[..3].iter().any(|&v| v > 64))
        {
            if i - start >= 6 {
                spans.push([start, i]);
            }
            start = i;
        }
    }
    spans
}

// A uniform color change along a linear ramp can impersonate a trim.
// Do not use chroma alone to move the timeline in that situation.
fn uniform_bias(a: &[Color], b: &[Color]) -> bool {
    if a.is_empty() || a.len() != b.len() {
        return false;
    }
    (1..3).all(|plane| {
        let diff = i16::from(b[0][plane][0]) - i16::from(a[0][plane][0]);
        a.iter().zip(b).all(|(x, y)| {
            x[plane]
                .iter()
                .zip(y[plane])
                .all(|(&u, v)| i16::from(v) - i16::from(u) == diff)
        })
    })
}

pub fn append(
    out: &mut String,
    a: &[Color],
    b: &[Color],
    pairs: &[(usize, usize, u32)],
    picked: &[usize],
) {
    out.truncate(out.trim_end().len() - 1);
    write!(out,",\n  \"sadd_left\": {picked:?},\n  \"sadd\": {{\"cells\":64,\"fields\":[\"abs_y\",\"abs_cb\",\"abs_cr\",\"sum_y\",\"sum_cb\",\"sum_cr\"],\"pairs\":[").unwrap();
    for (n, &(i, j, _)) in pairs.iter().enumerate() {
        if n != 0 {
            out.push(',');
        }
        write!(out, "{:?}", delta(&a[i], &b[j])).unwrap();
    }
    for (name, frames) in [("left_steps", a), ("right_steps", b)] {
        write!(out, "],\"{name}\":[").unwrap();
        for (n, w) in frames.windows(2).enumerate() {
            if n != 0 {
                out.push(',');
            }
            write!(out, "{:?}", delta(&w[0], &w[1])).unwrap();
        }
    }
    let left_quiet = quiet_spans(a);
    let right_quiet = quiet_spans(b);
    write!(
        out,
        "],\"left_quiet\":{left_quiet:?},\"right_quiet\":{right_quiet:?}"
    )
    .unwrap();
    let means = |v: &[Color]| -> [f64; 3] {
        std::array::from_fn(|p| {
            v.iter().flat_map(|f| f[p]).map(u64::from).sum::<u64>() as f64 / (64 * v.len()) as f64
        })
    };
    write!(
        out,
        ",\"left_mean\":{:?},\"right_mean\":{:?}",
        means(a),
        means(b)
    )
    .unwrap();
    out.push_str("}\n}\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quiet_ranges_have_exclusive_ends_and_break_on_chroma_changes() {
        let mut frames = vec![[[10; 64]; 3]; 13];
        frames[6][2].fill(13);
        assert_eq!(quiet_spans(&frames), vec![[0, 6], [7, 13]]);
        for (i, f) in frames.iter_mut().enumerate() {
            f[0].fill(i as u8);
        }
        assert!(quiet_spans(&frames).is_empty());
    }

    #[test]
    fn change_and_shift_are_distinct() {
        let a = [[100; 64]; 3];
        let mut b = a;
        b[0].fill(106);
        b[1][0] = 110;
        b[1][1] = 90;
        b[2].fill(98);
        assert_eq!(delta(&a, &b), [384, 20, 128, 384, 0, -128]);
    }
    #[test]
    fn identical_color_has_no_unique_choice() {
        let samples = [[[100; 64]; 3]; 10];
        assert!(choices(&samples, &samples, 4).iter().all(Option::is_none));
    }
}

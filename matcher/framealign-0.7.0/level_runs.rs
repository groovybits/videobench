//! Recover a level change only when the original color planes already
//! identify the pictures. Never change the prepared frames or their scores.
use crate::{align::Alignment, features::Prepared, hash::SIDE};
use std::collections::HashMap;

const PLANE: usize = SIDE * SIDE;
const BYTES: usize = 3 * PLANE;
const RUN: usize = 2 * crate::recovery::RUN;
type Pair = (usize, usize, u32);

fn chroma(clip: &Prepared) -> HashMap<&[u8], Option<usize>> {
    let mut once = HashMap::new();
    for (i, tile) in clip.thumbnails.chunks_exact(BYTES).enumerate() {
        once.entry(&tile[PLANE..])
            .and_modify(|x| *x = None)
            .or_insert(Some(i));
    }
    once
}

fn y(clip: &Prepared, i: usize) -> &[u8] {
    &clip.thumbnails[i * BYTES..i * BYTES + PLANE]
}

// Resolve small independent chroma errors from a second encode. Compare
// every alternative, including already matched and hash-ineligible frames.
// If the bounded pass is too expensive, retain exact color identity alone.
fn noisy_links(a: &Prepared, b: &Prepared) -> Vec<(usize, usize)> {
    const LIMIT: u32 = (2 * PLANE) as u32; // one level RMS in Cb and Cr
    let (n, m) = (a.clip.hashes.len(), b.clip.hashes.len());
    if n * m > crate::features::MAX_COMPARISONS / BYTES {
        return vec![];
    }
    let mut left = vec![(u32::MAX, u32::MAX, 0); n];
    let mut right = vec![(u32::MAX, u32::MAX, 0); m];
    let record = |best: &mut (u32, u32, usize), cost, index| {
        if cost < best.0 {
            *best = (cost, best.0, index);
        } else {
            best.1 = best.1.min(cost);
        }
    };
    for (i, x) in a.thumbnails.chunks_exact(BYTES).enumerate() {
        for (j, y) in b.thumbnails.chunks_exact(BYTES).enumerate() {
            let cost = x[PLANE..]
                .iter()
                .zip(&y[PLANE..])
                .map(|(&p, &q)| u32::from(p.abs_diff(q)).pow(2))
                .sum();
            record(&mut left[i], cost, j);
            record(&mut right[j], cost, i);
        }
    }
    left.into_iter()
        .enumerate()
        .filter_map(|(i, (d, second, j))| {
            (d > 0 && d <= LIMIT && 4 * d < second && right[j].2 == i && 4 * d < right[j].1)
                .then_some((i, j))
        })
        .collect()
}

// Estimate the monotone transfer curve by pooling neighboring levels
// whenever their measured means are reversed. Extend across unseen codes
// by interpolation only. Require a substantial range of occupied levels.
fn curve(samples: impl Iterator<Item = (u8, u8)>) -> Option<[f64; 256]> {
    let mut bins = [(0u64, 0u64); 256];
    for (x, y) in samples {
        let (n, sum) = &mut bins[x as usize];
        *n += 1;
        *sum += u64::from(y);
    }
    let mut blocks = Vec::<(usize, usize, u64, u64)>::new();
    for (i, (mut n, mut sum)) in bins.into_iter().enumerate() {
        if n == 0 {
            continue;
        }
        let mut start = i;
        while let Some(&(p, _, count, mass)) = blocks.last() {
            if mass * n <= sum * count {
                break;
            }
            blocks.pop();
            n += count;
            sum += mass;
            start = p;
        }
        blocks.push((start, i, n, sum));
    }
    let mut lut = [0.; 256];
    let (mut last, _, _, _) = *blocks.first()?;
    let first = last;
    for (start, end, n, sum) in blocks {
        let mean = sum as f64 / n as f64;
        for k in last + 1..start {
            lut[k] = lut[last] + (mean - lut[last]) * (k - last) as f64 / (start - last) as f64;
        }
        lut[start..=end].fill(mean);
        last = end;
    }
    let span = (last - first) as f64;
    if span < 8. || !(0.5 * span..=2. * span).contains(&(lut[last] - lut[first])) {
        return None;
    }
    let (low, high) = (lut[first], lut[last]);
    lut[..first].fill(low);
    lut[last..].fill(high);
    Some(lut)
}

// Learn on alternating pictures and require the fit to predict the
// other half. Clipping is directional, so try both directions.
fn predicts(a: &Prepared, b: &Prepared, run: &[Pair], reverse: bool) -> bool {
    let samples = |&(i, j, _): &Pair| {
        let (x, y) = (y(a, i), y(b, j));
        let (src, dst) = if reverse { (y, x) } else { (x, y) };
        src.iter().zip(dst).map(|(&p, &q)| (p, q))
    };
    for phase in 0..2 {
        let Some(lut) = curve(run.iter().skip(phase).step_by(2).flat_map(samples)) else {
            return false;
        };
        for pair in run.iter().skip(1 - phase).step_by(2) {
            let (mut before, mut after) = (0., 0.);
            for (x, y) in samples(pair) {
                let residual = lut[x as usize] - f64::from(y);
                if residual.abs() > 16. {
                    return false;
                }
                after += residual * residual;
                before += f64::from(x.abs_diff(y)).powi(2);
            }
            // Require a material shift, at least a twofold reduction in
            // RMS error and at most two levels of residual RMS per frame.
            if before <= (4 * PLANE) as f64 || after * 4. >= before || after > (4 * PLANE) as f64 {
                return false;
            }
        }
    }
    true
}

pub(crate) fn recover(
    [a, b]: [&Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    map: &mut Alignment,
    cutoff: u32,
) {
    for (clip, t, side) in [(a, ta, &map.left), (b, tb, &map.right)] {
        if !(RUN..=crate::features::FILE_CHECK_LIMIT).contains(&t.len())
            || clip.thumbnails.len() != BYTES * t.len()
            || clip.clip.hashes.len() != t.len()
            || side.len() != t.len()
            || t[0] == i64::MIN
            || t.windows(2).any(|w| w[0] >= w[1])
        {
            return;
        }
    }
    let (left, right) = (chroma(a), chroma(b));
    let mut links = Vec::new();
    let exact = left
        .into_iter()
        .filter_map(|(key, i)| Some((i?, (*right.get(key)?)?)));
    for (i, j) in exact.chain(noisy_links(a, b)) {
        let (Some(x), Some(y)) = (a.clip.hashes[i], b.clip.hashes[j]) else {
            continue;
        };
        let bits = (x ^ y).count_ones();
        if bits <= cutoff {
            links.push((i, j, bits));
        }
    }
    links.sort_unstable();
    // Reject reordered proposals, including crossings with existing locks.
    // Existing pairs may support a run but will never be replaced.
    let mut order = links.clone();
    order.extend_from_slice(&map.pairs);
    order.sort_unstable();
    order.dedup_by_key(|p| (p.0, p.1));
    if order
        .windows(2)
        .any(|w| w[0].0 >= w[1].0 || w[0].1 >= w[1].1)
    {
        return;
    }
    let mut rows = links.as_slice();
    while let Some(&(i, j, _)) = rows.first() {
        let mut n = 1;
        while let Some(&(x, y, _)) = rows.get(n) {
            if x != i + n || y != j + n {
                break;
            }
            let step = (i128::from(ta[x]) - i128::from(ta[x - 1]))
                .min(i128::from(tb[y]) - i128::from(tb[y - 1]));
            let drift =
                (i128::from(ta[x]) - i128::from(ta[i])) - (i128::from(tb[y]) - i128::from(tb[j]));
            if 4 * drift.abs() >= step {
                break;
            }
            n += 1;
        }
        let run = &rows[..n];
        if n >= RUN && (predicts(a, b, run, false) || predicts(a, b, run, true)) {
            let added = map.merge_program(run);
            map.resolved_left.extend(added.into_iter().map(|p| p[0]));
        }
        rows = &rows[n..];
    }
    map.resolved_left.sort_unstable();
}

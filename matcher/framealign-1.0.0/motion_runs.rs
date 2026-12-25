//! Revisit an open interval next to a stable file lock. A sequence must
//! win in both directions on the actual changes between pictures.
use crate::{
    align::{Alignment, Reason},
    features::{Prepared, FILE_CHECK_LIMIT, MAX_COMPARISONS},
    hash::SIDE,
    recovery::RUN,
};

type Pair = (usize, usize, u32);
const N: usize = 3 * SIDE * SIDE;
const INTERIOR: usize = 3 * (SIDE - 2) * (SIDE - 2);
const STEPS: usize = 2 * RUN;

fn tile(clip: &Prepared, i: usize) -> &[u8] {
    &clip.thumbnails[i * N..(i + 1) * N]
}

fn samples(frame: &[u8]) -> impl Iterator<Item = [f64; 3]> + '_ {
    frame.chunks_exact(SIDE * SIDE).flat_map(|plane| {
        let value = move |k: usize| f64::from(plane[k]);
        (1..SIDE - 1).flat_map(move |row| {
            (1..SIDE - 1).map(move |col| {
                let k = row * SIDE + col;
                [
                    value(k),
                    value(k + 1) - value(k - 1),
                    value(k + SIDE) - value(k - SIDE),
                ]
            })
        })
    })
}

// Estimate one subpixel displacement from previous locks, never from
// the candidates. Solve the two normal equations for the symmetric
// gradient. Ignore unstable or poorly supported estimates.
fn displacement(a: &Prepared, b: &Prepared, locks: &[Pair]) -> [f64; 2] {
    let (mut xx, mut xy, mut yy, mut xc, mut yc, mut cc) = (0., 0., 0., 0., 0., 0.);
    for &(i, j, _) in locks {
        for ([p, u, v], [q, w, z]) in samples(tile(a, i)).zip(samples(tile(b, j))) {
            let (x, y, c) = ((u + w) * 0.25, (v + z) * 0.25, q - p);
            xx += x * x;
            xy += x * y;
            yy += y * y;
            xc += x * c;
            yc += y * c;
            cc += c * c;
        }
    }
    let det = xx * yy - xy * xy;
    if cc == 0. || det <= 0.01 * xx * yy {
        return [0.; 2];
    }
    let (dx, dy) = ((xc * yy - yc * xy) / det, (yc * xx - xc * xy) / det);
    if dx.abs() > 0.5 || dy.abs() > 0.5 || 2. * (dx * xc + dy * yc) < cc {
        return [0.; 2];
    }
    [dx, dy]
}

struct Changes {
    pixels: Vec<Vec<f32>>,
    delta: Vec<Vec<f32>>,
    energy: Vec<f64>,
}

fn dot(x: &[f32], y: &[f32]) -> f64 {
    x.iter()
        .zip(y)
        .map(|(p, q)| f64::from(*p) * f64::from(*q))
        .sum()
}

fn changes(c: &Prepared, first: usize, last: usize, [dx, dy]: [f64; 2]) -> Changes {
    let pixels: Vec<Vec<_>> = (first..last)
        .map(|i| {
            samples(tile(c, i))
                .map(|[p, u, v]| (p + (u * dx + v * dy) * 0.25) as f32)
                .collect()
        })
        .collect();
    let delta: Vec<Vec<_>> = pixels
        .windows(2)
        .map(|w| w[0].iter().zip(&w[1]).map(|(x, y)| y - x).collect())
        .collect();
    let energy = delta.iter().map(|d| dot(d, d)).collect();
    Changes {
        pixels,
        delta,
        energy,
    }
}

#[derive(Clone, Copy, Default)]
struct Best {
    score: f64,
    at: Option<usize>,
}
impl Best {
    fn consider(&mut self, score: f64, k: usize) {
        if score > self.score {
            *self = Best { score, at: Some(k) };
        } else if score == self.score {
            self.at = None;
        }
    }
}

// Rank every overlapping window inside the gap. Each transition has
// equal weight so a single cut cannot stand in for the whole sequence.
fn winners(a: &Changes, b: &Changes) -> Vec<(usize, usize)> {
    let (n, m) = (a.delta.len(), b.delta.len());
    let mut scores = vec![0.; n * m];
    for (i, x) in a.delta.iter().enumerate() {
        for (j, y) in b.delta.iter().enumerate() {
            let denom = a.energy[i] + b.energy[j];
            if denom > 0. {
                scores[i * m + j] = 2. * dot(x, y) / denom;
            }
        }
    }
    let mut left = vec![Best::default(); n - STEPS + 1];
    let mut right = vec![Best::default(); m - STEPS + 1];
    let score = |i: usize, j: usize, k: usize| scores[(i + k) * m + j + k];
    for (i, x) in left.iter_mut().enumerate() {
        for (j, y) in right.iter_mut().enumerate() {
            let value = (0..STEPS).map(|k| score(i, j, k)).sum::<f64>() / STEPS as f64;
            x.consider(value, j);
            y.consider(value, i);
        }
    }
    let mut result = vec![];
    for (i, x) in left.into_iter().enumerate() {
        let Some(j) = x.at else {
            continue;
        };
        if x.score >= 0.95
            && right[j].at == Some(i)
            && (0..STEPS).all(|k| {
                score(i, j, k) >= 0.9
                    && a.energy[i + k].min(b.energy[j + k]) >= (4 * INTERIOR) as f64
            })
        {
            result.push((i, j));
        }
    }
    result
}

fn ordered(rows: &[(usize, usize)]) -> bool {
    rows.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1)
}

// Reject an alternate background even if it carries the same motion.
// A fixed mark can qualify only with extensive exact sample agreement.
fn consistent(x: &[f32], y: &[f32]) -> bool {
    let plane = INTERIOR / 3;
    let mut error = 0.;
    let mut same_area = true;
    for (a, b) in x.chunks_exact(plane).zip(y.chunks_exact(plane)) {
        let mut identical = 0;
        for (p, q) in a.iter().zip(b) {
            error += f64::from(p - q).powi(2);
            identical += usize::from(p == q);
        }
        same_area &= 8 * identical >= 7 * plane;
    }
    error <= (9 * INTERIOR) as f64 || same_area
}

pub(crate) fn recover(
    [a, b]: [&Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    map: &mut Alignment,
    cutoff: u32,
    radius: usize,
) {
    for (c, t, side) in [(a, ta, &map.left), (b, tb, &map.right)] {
        if !(STEPS..=FILE_CHECK_LIMIT).contains(&t.len())
            || c.thumbnails.len() != t.len() * N
            || c.clip.hashes.len() != t.len()
            || side.len() != t.len()
            || t[0] == i64::MIN
            || t.windows(2).any(|w| w[0] >= w[1])
        {
            return;
        }
    }
    let mut budget = MAX_COMPARISONS / INTERIOR;
    let mut offset = None;
    let mut proposals = vec![];
    let pairs = &map.pairs;
    let locked = |pos: usize| {
        pairs.get(pos..pos + RUN).is_some_and(|seq| {
            seq.windows(2)
                .all(|w| w[0].0 + 1 == w[1].0 && w[0].1 + 1 == w[1].1)
        })
    };
    for pos in 0..=pairs.len() {
        let (l, r) = pos
            .checked_sub(1)
            .map_or((0, 0), |k| (pairs[k].0 + 1, pairs[k].1 + 1));
        let (u, v) = pairs.get(pos).map_or((ta.len(), tb.len()), |p| (p.0, p.1));
        let (n, m) = (u.saturating_sub(l), v.saturating_sub(r));
        if n.min(m) < STEPS + RUN
            || n * m > budget
            || !(locked(pos) || pos.checked_sub(RUN).is_some_and(locked))
        {
            continue;
        }
        budget -= n * m;
        let [dx, dy] = *offset.get_or_insert_with(|| displacement(a, b, pairs));
        let x = changes(a, l, u, [dx, dy]);
        let y = changes(b, r, v, [-dx, -dy]);
        let hits = winners(&x, &y);
        // Isolated winners cannot supply evidence. Require a run of
        // consecutive two-way winners and reject competing diagonals.
        let mut slots = Vec::new();
        for window in hits.windows(RUN) {
            let (i, j) = window[0];
            if window.iter().enumerate().all(|(k, &p)| p == (i + k, j + k)) {
                slots.extend((0..STEPS + RUN).map(|k| (i + k, j + k)));
            }
        }
        slots.sort_unstable();
        slots.dedup();
        if !ordered(&slots) {
            continue;
        }
        let open = |r| matches!(r, Reason::Ambiguous | Reason::Distant);
        let mut start = 0;
        while start < slots.len() {
            let (i, j) = slots[start];
            let mut end = start + 1;
            while end < slots.len() && slots[end] == (i + end - start, j + end - start) {
                end += 1;
            }
            let mut run = vec![];
            let mut valid = true;
            for &(s, t) in &slots[start..end] {
                let (p, q) = (s + l, t + r);
                let step = (i128::from(ta[p]) - i128::from(ta[p.saturating_sub(1)]))
                    .min(i128::from(tb[q]) - i128::from(tb[q.saturating_sub(1)]));
                let drift = (i128::from(ta[p]) - i128::from(ta[l + i]))
                    - (i128::from(tb[q]) - i128::from(tb[r + j]));
                if (s > i && 4 * drift.abs() >= step)
                    || !consistent(&x.pixels[s], &y.pixels[t])
                    || !open(map.left[p])
                    || !open(map.right[q])
                {
                    valid = false;
                    break;
                }
                if let (Some(h), Some(k)) = (a.clip.hashes[p], b.clip.hashes[q]) {
                    let bits = (h ^ k).count_ones();
                    if bits <= cutoff {
                        run.push((p, q, bits));
                    }
                }
            }
            if valid && run.len() >= STEPS {
                proposals.extend(run);
            }
            start = end;
        }
    }
    let accepted = map.merge_program(&proposals);
    map.resolved_left.extend(accepted.into_iter().map(|p| p[0]));
    map.resolved_left.sort_unstable();
    crate::scale_runs::recover([a, b], [ta, tb], map, cutoff, radius);
}

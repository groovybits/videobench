// SPDX-License-Identifier: LGPL-2.1-or-later
//! Find first locks on otherwise unmatched regular short clips. Compare the
//! changes into AND out of a picture before consulting its spatial content.
use super::Source;
type Pair = (usize, usize);

fn cadence(pts: [&[i64]; 2]) -> Option<[usize; 2]> {
    let mut mean = [0_i128; 2];
    for (k, t) in pts.into_iter().enumerate() {
        if !(8..=256).contains(&t.len()) {
            return None;
        }
        mean[k] = (i128::from(t[t.len() - 1]) - i128::from(t[0])) / (t.len() - 1) as i128;
        if mean[k] < 8_000
            || t.windows(2)
                .any(|w| (i128::from(w[1]) - i128::from(w[0])).abs_diff(mean[k]) > 1_000)
        {
            return None;
        }
    }
    [[1, 1], [2, 1], [1, 2]]
        .into_iter()
        .find(|&[x, y]| (mean[0] * x as i128).abs_diff(mean[1] * y as i128) <= 100)
}

fn dot(a: &[i16], b: &[i16]) -> i64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| i64::from(i32::from(x) * i32::from(y)))
        .sum()
}

struct Change {
    delta: Vec<i16>,
    norm: f64,
    active: bool,
}
impl Change {
    fn new(a: &[i16], b: &[i16]) -> Self {
        let delta: Vec<_> = a.iter().zip(b).map(|(x, y)| y - x).collect();
        let norm = (dot(&delta, &delta) as f64).sqrt();
        let active = delta.iter().max().unwrap() - delta.iter().min().unwrap() >= 40;
        Self {
            delta,
            norm,
            active,
        }
    }
}

#[derive(Default, Clone, Copy)]
struct Best {
    pos: usize,
    score: f64,
    second: f64,
}
impl Best {
    fn vote(&mut self, pos: usize, score: f64) {
        if score > self.score {
            self.second = self.score;
            self.score = score;
            self.pos = pos;
        } else {
            self.second = self.second.max(score);
        }
    }

    fn wins(&self, pos: usize, repeated: bool) -> bool {
        let (min_score, lead) = if repeated { (0.50, 0.01) } else { (0.60, 0.10) };
        self.pos == pos && self.score >= min_score && self.score - self.second >= lead
    }
}

// A two-tick transition can agree very well while the middle picture
// belongs between two source times. Reject ties and require the measured
// displacement toward each skipped neighbor to be less than a quarter
// of that step. Residuals orthogonal to motion do not vote for either side.
fn distinct_phase(fast: &[Vec<i16>], i: usize, slow: &[i16]) -> bool {
    [i - 1, i + 1].iter().all(|&k| {
        let mut projection = 0_i64;
        let mut energy = 0_i64;
        for ((&x, &y), &z) in fast[i].iter().zip(&fast[k]).zip(slow) {
            let delta = i64::from(y - x);
            energy += delta * delta;
            projection += delta * i64::from(z - x);
        }
        4 * projection < energy
    })
}

// Reject timing matches between distinct pictures even when a region has
// the same animation. Center both grids to tolerate brightness changes.
fn similar(a: &[i16], b: &[i16]) -> bool {
    let n = a.len() as i64;
    let sum = |v: &[i16]| v.iter().map(|&x| i64::from(x)).sum::<i64>();
    let (x, y) = (sum(a), sum(b));
    let variance = |p: &[i16], s: i64| (n * dot(p, p) - s * s) as f64;
    (n * dot(a, b) - x * y) as f64 > 0.98 * (variance(a, x) * variance(b, y)).sqrt()
}

pub(super) fn first(sources: [Source<'_>; 2], w: usize, h: usize) -> Vec<Pair> {
    let pts = sources.map(|s| s.times);
    let Some([da, db]) = cadence(pts) else {
        return vec![];
    };
    let stride = w * h * 3 / 2;
    let top = h / 6;
    let step = 2 * w.div_ceil(256).max(h.div_ceil(144));
    // A bounded grid of 2x2 averages in the middle two thirds, scored
    // against every rival including the opposite phase of a 2:1 conversion.
    let positions: Vec<usize> = (top..h - top - 1)
        .step_by(step)
        .flat_map(|y| (0..w - 1).step_by(step).map(move |x| y * w + x))
        .collect();
    if positions.len() * pts[0].len() * pts[1].len() > 128 * 1024 * 1024 {
        return vec![];
    }
    let frames = sources.map(|src| {
        src.pictures
            .chunks_exact(stride)
            .map(|f| {
                positions
                    .iter()
                    .map(|&p| {
                        i16::from(f[p])
                            + i16::from(f[p + 1])
                            + i16::from(f[p + w])
                            + i16::from(f[p + w + 1])
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>()
    });
    let changes = |k: usize, d: usize| {
        frames[k]
            .windows(d + 1)
            .map(|z| Change::new(&z[0], &z[d]))
            .collect::<Vec<_>>()
    };
    let (a, b) = (changes(0, da), changes(1, db));
    let (mut left, mut right) = (
        vec![Best::default(); a.len()],
        vec![Best::default(); b.len()],
    );
    for (i, x) in a.iter().enumerate() {
        if x.norm == 0. {
            continue;
        }
        for (j, y) in b.iter().enumerate() {
            if y.norm == 0. {
                continue;
            }
            let score = dot(&x.delta, &y.delta) as f64 / (x.norm * y.norm);
            left[i].vote(j, score);
            right[j].vote(i, score);
        }
    }
    // With identical clocks, allow a smaller lead only when at least
    // five centers independently lock to a single offset.
    let repeated = da == db;
    let won = |i: usize, j: usize| {
        left[i].wins(j, repeated) && right[j].wins(i, repeated) && a[i].active && b[j].active
    };
    let mut centers = vec![];
    for (i, row) in left.iter().enumerate().skip(da) {
        let j = row.pos;
        if j >= db
            && won(i, j)
            && won(i - da, j - db)
            && (da != 2 || distinct_phase(&frames[0], i, &frames[1][j]))
            && (db != 2 || distinct_phase(&frames[1], j, &frames[0][i]))
            && similar(&frames[0][i], &frames[1][j])
            && !super::conflict(
                &sources[0].pictures[i * stride..(i + 1) * stride],
                &sources[1].pictures[j * stride..(j + 1) * stride],
                w,
                h,
            )
        {
            centers.push((i, j));
        }
    }
    centers
        .iter()
        .copied()
        .filter(|&(i, j)| {
            centers
                .iter()
                .filter(|&&(p, q)| {
                    p.abs_diff(i) <= 16 * da
                        && q.abs_diff(j) <= 16 * db
                        && i * db + q * da == p * db + j * da
                })
                .nth(if repeated { 4 } else { 2 })
                .is_some()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn deck<'a>(pictures: &'a [u8], times: &'a [i64]) -> Source<'a> {
        Source {
            pictures,
            times,
            thumbnails: &[],
            sound: None,
        }
    }

    #[test]
    fn gaps_and_unequal_clocks_abstain() {
        let fast: Vec<i64> = (0..24).map(|i| i64::MIN + 1 + i * 20_000).collect();
        let mut slow: Vec<i64> = (0..12).map(|i| i64::MAX - 500_000 + i * 40_000).collect();
        assert_eq!(cadence([&fast, &slow]), Some([2, 1]));
        assert_eq!(cadence([&slow, &fast]), Some([1, 2]));
        assert_eq!(cadence([&fast, &fast]), Some([1, 1]));
        slow[4] += 10_000;
        assert_eq!(cadence([&fast, &slow]), None);
        assert_eq!(cadence([&fast[..7], &fast]), None);
    }

    #[test]
    fn winners_need_distinct_motion_in_both_directions() {
        let mut vote = Best::default();
        vote.vote(3, 0.90);
        vote.vote(2, 0.79);
        assert!(vote.wins(3, false));
        vote.vote(4, 0.90);
        assert!(!vote.wins(3, false) && !vote.wins(4, false));
        assert!(!Change::new(&[0, 1], &[100, 101]).active);
    }

    #[test]
    fn skipped_neighbor_must_lose_on_both_sides() {
        let fast = vec![vec![20, 20], vec![40, 40], vec![60, 60]];
        assert!(distinct_phase(&fast, 1, &[43, 37]));
        assert!(!distinct_phase(&fast, 1, &[35, 35]));
        assert!(!distinct_phase(&fast, 1, &[55, 55]));
        assert!(!distinct_phase(&[vec![40], vec![40], vec![40]], 1, &[40]));
    }

    #[test]
    fn motion_recovers_both_phases_and_refuses_replays_and_stills() {
        const N: usize = 32 * 32 * 3 / 2;
        let mut state = 1_u32;
        let pixels: Vec<_> = (0..N * 24)
            .map(|i| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                if i % N < 1024 {
                    (state >> 24) as u8
                } else {
                    128
                }
            })
            .collect();
        let fast: Vec<_> = (0..24).map(|i| i * 20_000).collect();
        let slow: Vec<_> = (0..12).map(|i| i * 40_000).collect();
        let a = deck(&pixels, &fast);
        for phase in 0..2 {
            let half: Vec<u8> = pixels
                .chunks_exact(N)
                .skip(phase)
                .step_by(2)
                .flatten()
                .copied()
                .collect();
            let b = deck(&half, &slow);
            let truth: Vec<_> = (1..11).map(|i| (2 * i + phase, i)).collect();
            assert_eq!(first([a, b], 32, 32), truth);
            assert_eq!(
                first([b, a], 32, 32),
                truth.iter().map(|&(i, j)| (j, i)).collect::<Vec<_>>()
            );
            let replay = half.repeat(2);
            let double: Vec<_> = (0..24).map(|i| i * 40_000).collect();
            assert!(first([a, deck(&replay, &double)], 32, 32).is_empty());
        }
        let blank = vec![100; N * 24];
        let flat = deck(&blank, &fast);
        assert!(first([flat, flat], 32, 32).is_empty());
    }
}

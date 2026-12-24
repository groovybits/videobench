//! Withhold persistent disagreements in moving color over quiet luma.
//! No new correspondences are proposed. Only the optional reader retains tiles.
use crate::align::{Alignment, Reason};
use crate::hash::SIDE;

type Plane = [u8; SIDE * SIDE];
type Frame = [Plane; 3];

fn index(k: usize, n: usize) -> usize {
    (8 * (k / 4) + n / 8) * SIDE + 8 * (k % 4) + n % 8
}

// A uniform color change has no spatially centered motion energy.
pub(crate) fn active([past, now, next]: [&Plane; 3]) -> u16 {
    let mut scores = [0i64; 16];
    for (k, score) in scores.iter_mut().enumerate() {
        for other in [past, next] {
            let (mut sum, mut sq) = (0, 0);
            for n in 0..64 {
                let t = index(k, n);
                let d = i64::from(now[t]) - i64::from(other[t]);
                sum += d;
                sq += d * d;
            }
            *score = (*score).max(64 * sq - sum * sum);
        }
    }
    let mut order: [usize; 16] = std::array::from_fn(|k| k);
    order.sort_unstable_by_key(|&k| (std::cmp::Reverse(scores[k]), k));
    order
        .into_iter()
        .take(4)
        .filter(|&k| scores[k] >= 64 * 64 * 4 * 4)
        .fold(0, |mask, k| mask | (1 << k))
}

#[derive(Debug)]
struct Tile {
    key: usize,
    quiet_other: bool,
    variation: [u32; 2],
    samples: [[u8; 64]; 3],
}

// Absolute differences to both horizontal and both vertical neighbors.
// Include the tile boundary. Missing neighbors at image edges are clamped.
fn variation(p: &Plane, k: usize) -> [u32; 2] {
    let mut sum = [0; 2];
    for n in 0..64 {
        let i = index(k, n);
        for (axis, (stride, pos)) in [(1, i % SIDE), (SIDE, i / SIDE)].into_iter().enumerate() {
            if pos > 0 {
                sum[axis] += u32::from(p[i].abs_diff(p[i - stride]));
            }
            if pos + 1 < SIDE {
                sum[axis] += u32::from(p[i].abs_diff(p[i + stride]));
            }
        }
    }
    sum
}

fn select(frames: [&Frame; 3]) -> Vec<Tile> {
    let mut row = Vec::new();
    let quiet = |c: usize, k| {
        [0, 2].into_iter().all(|t| {
            (0..64)
                .map(|n| {
                    let p = index(k, n);
                    u32::from(frames[t][c][p].abs_diff(frames[1][c][p])).pow(2)
                })
                .sum::<u32>()
                <= 64 * 9
        })
    };
    for c in 1..=2 {
        let mask = active(frames.map(|f| &f[c]));
        for k in 0..16 {
            if mask & (1 << k) != 0 && quiet(0, k) {
                row.push(Tile {
                    key: (c - 1) * 16 + k,
                    quiet_other: quiet(3 - c, k),
                    variation: variation(&frames[1][c], k),
                    samples: frames.map(|f| std::array::from_fn(|n| f[c][index(k, n)])),
                });
            }
        }
    }
    row
}

#[derive(Debug, Default)]
pub(crate) struct Track(Vec<Vec<Tile>>);

pub(crate) struct Builder {
    history: [Frame; 2],
    track: Track,
}
impl Builder {
    pub fn new() -> Self {
        Self {
            history: [[[0; SIDE * SIDE]; 3]; 2],
            track: Track::default(),
        }
    }
    pub fn push(&mut self, y: &Plane, uv: &[Plane; 2]) {
        let current = [*y, uv[0], uv[1]];
        let rows = &mut self.track.0;
        let n = rows.len();
        if n == 1 {
            rows[0] = select([&self.history[0], &self.history[0], &current]);
        } else if n >= 2 {
            rows[n - 1] = select([&self.history[n % 2], &self.history[1 - n % 2], &current]);
        }
        self.history[n % 2] = current;
        rows.push(Vec::new());
    }
    pub fn finish(mut self) -> Track {
        let n = self.track.0.len();
        if n >= 2 {
            let end = &self.history[1 - n % 2];
            self.track.0[n - 1] = select([&self.history[n % 2], end, end]);
        }
        self.track
    }
}

#[derive(Default)]
struct Fit {
    power: [i64; 2],
    dot: [i64; 2],
    count: i64,
}
impl Fit {
    fn add(&mut self, steps: [i64; 2], residual: i64) {
        for (i, step) in steps.into_iter().enumerate() {
            self.power[i] += step * step;
            self.dot[i] += step * residual;
        }
        self.count += 1;
    }
    fn between(&self, missing: Option<usize>) -> bool {
        self.count > 0
            && (0..2).all(|i| {
                if missing == Some(i) {
                    return true;
                }
                let (p, d) = (self.power[i], self.dot[i]);
                p >= 64 * self.count && p <= 4 * d && 4 * d <= 3 * p
            })
    }
}

// Project B-A onto A's next step and B's preceding step, then reverse
// time. Both estimates must fall between a quarter and three quarters.
// Sign is temporal direction. Magnitude identifies the supporting planes.
// The clamped first sample has no past (0), the last no future (1).
// Skip the unavailable projection only at co-terminating track edges.
fn vote(a: &[Tile], b: &[Tile], edge: Option<usize>) -> i8 {
    let mut fits: [[Fit; 2]; 2] = Default::default();
    let mut gradient = [[0u32; 2]; 2];
    let mut error = [0u32; 2];
    let mut quiet = [true; 2];
    for x in a {
        let Some(y) = b.iter().find(|y| y.key == x.key) else {
            continue;
        };
        let c = x.key / 16;
        for axis in 0..2 {
            gradient[c][axis] += x.variation[axis] + y.variation[axis];
        }
        quiet[c] &= x.quiet_other && y.quiet_other;
        for n in 0..64 {
            let [l, u, r] = [0, 1, 2].map(|t| i64::from(x.samples[t][n]));
            let [p, v, q] = [0, 1, 2].map(|t| i64::from(y.samples[t][n]));
            error[c] += u32::from(x.samples[1][n].abs_diff(y.samples[1][n]));
            fits[c][0].add([r - u, v - p], v - u);
            fits[c][1].add([l - u, v - q], v - u);
        }
    }
    // A small spatial offset can exactly mimic a temporal displacement.
    // Require a residual larger than half a cell of contrast on the
    // stronger axis, averaged over two neighbors and two pictures.
    let sign = [0, 1].map(|c| {
        let [f, r] = &fits[c];
        if 8 * error[c] <= gradient[c][0].max(gradient[c][1]) {
            return 0;
        }
        i8::from(f.between(edge.map(|k| 1 - k))) - i8::from(r.between(edge))
    });
    match sign {
        [x, y] if x == y => 3 * x,
        [x, 0] if quiet[0] => x,
        [0, y] if quiet[1] => 2 * y,
        _ => 0,
    }
}

pub(crate) fn screen(a: &Track, b: &Track, map: &mut Alignment) {
    // Decide every center against the same original map. Never bridge an edit.
    let votes: Vec<_> = map
        .pairs
        .iter()
        .map(|&(i, j, _)| {
            // Both tracks must end together for a one-sided projection.
            let edge = if i == 0 && j == 0 {
                Some(0)
            } else if i + 1 == a.0.len() && j + 1 == b.0.len() {
                Some(1)
            } else {
                None
            };
            vote(&a.0[i], &b.0[j], edge)
        })
        .collect();
    for (w, v) in map.pairs.windows(3).zip(votes.windows(3)) {
        if w[0].0 == 0 || w[0].1 == 0 || w[2].0 + 1 == a.0.len() || w[2].1 + 1 == b.0.len() {
            continue;
        }
        let (i, j, _) = w[1];
        if v[1] != 0
            && v[0] == v[1]
            && v[1] == v[2]
            && w[0].0 + 1 == i
            && w[0].1 + 1 == j
            && i + 1 == w[2].0
            && j + 1 == w[2].1
        {
            map.left[i] = Reason::ChromaConflict;
            map.right[j] = Reason::ChromaConflict;
        }
    }
    // One direction is observable at a shared endpoint. Require the same
    // sign and planes there and on four full votes in an unbroken run.
    if votes.len() >= 6 {
        for (start, offset) in [(0, 0), (votes.len() - 5, 3)] {
            let run = &map.pairs[start..start + 5];
            let boundary = if offset == 0 {
                run[0].0 == 0 && run[0].1 == 0
            } else {
                run[4].0 + 1 == a.0.len() && run[4].1 + 1 == b.0.len()
            };
            if boundary
                && votes[start] != 0
                && votes[start..start + 5].iter().all(|&v| v == votes[start])
                && run
                    .windows(2)
                    .all(|w| w[0].0 + 1 == w[1].0 && w[0].1 + 1 == w[1].1)
            {
                for &(i, j, _) in &run[offset..offset + 2] {
                    map.left[i] = Reason::ChromaConflict;
                    map.right[j] = Reason::ChromaConflict;
                }
            }
        }
    }
    map.pairs
        .retain(|&(i, _, _)| map.left[i] == Reason::Matched);
    map.resolved_left
        .retain(|&i| map.left[i] == Reason::Matched);
}

#[cfg(test)]
mod tests {
    use super::*;

    // Two source ticks per decoded picture. A moving band wraps every eight
    // cells. The other color may be stationary, agree, or move the other way.
    fn track(offsets: [Option<i32>; 2], noisy_y: bool) -> Track {
        let mut reader = Builder::new();
        for i in 0..9 {
            let y = [if noisy_y { 90 + 6 * i } else { 90 }; SIDE * SIDE];
            let uv = offsets.map(|offset| {
                std::array::from_fn(|n| match offset {
                    None => 128,
                    Some(t) if (n as i32 - 2 * i32::from(i) - t).rem_euclid(8) < 4 => 192,
                    Some(_) => 64,
                })
            });
            reader.push(&y, &uv);
        }
        reader.finish()
    }

    fn paired() -> Alignment {
        Alignment {
            left: vec![Reason::Matched; 9],
            right: vec![Reason::Matched; 9],
            pairs: (0..9).map(|i| (i, i, 2)).collect(),
            resolved_left: (0..9).collect(),
        }
    }

    #[test]
    fn either_plane_or_both_can_veto_a_sustained_conflict_through_both_ends() {
        for offsets in [[Some(1), None], [None, Some(1)], [Some(1), Some(1)]] {
            let a = track(offsets.map(|v| v.map(|_| 0)), false);
            let b = track(offsets, false);
            for (l, r) in [(&a, &b), (&b, &a)] {
                let mut map = paired();
                screen(l, r, &mut map);
                assert!(map.resolved_left.is_empty());
                assert!(map.pairs.is_empty());
                assert_eq!(map.left, map.right);
                assert!(map.left.iter().all(|&r| r == Reason::ChromaConflict));
            }
        }
    }

    #[test]
    fn no_veto_for_agreement_changing_luma_or_conflicting_planes() {
        let a = track([Some(0); 2], false);
        for b in [
            track([Some(0); 2], false),
            track([Some(1); 2], true),
            track([Some(1), Some(-1)], false),
            track([Some(1), Some(0)], false),
        ] {
            let mut map = paired();
            screen(&a, &b, &mut map);
            assert_eq!(map.pairs.len(), 9);
        }
    }

    #[test]
    fn aligned_or_missing_edge_cannot_borrow_an_interior_vote() {
        let a = track([Some(0); 2], false);
        let mut b = track([Some(1); 2], false);
        for edge in [0, 8] {
            for (x, y) in a.0[edge].iter().zip(&mut b.0[edge]) {
                y.samples[1] = x.samples[1];
            }
        }
        let mut map = paired();
        screen(&a, &b, &mut map);
        assert_eq!(map.resolved_left, [0, 1, 7, 8]);
        let b = track([Some(1); 2], false);
        let mut map = paired();
        map.pairs = map.pairs[1..8].to_vec();
        map.resolved_left = (1..8).collect();
        screen(&a, &b, &mut map);
        assert_eq!(map.resolved_left, [1, 7]);
    }

    #[test]
    fn a_gap_breaks_the_run_and_keeps_its_reason() {
        let mut map = paired();
        map.pairs.remove(4);
        map.left[4] = Reason::PossibleMix;
        map.right[4] = Reason::PossibleMix;
        screen(
            &track([Some(0); 2], false),
            &track([Some(1); 2], false),
            &mut map,
        );
        assert_eq!(map.resolved_left, [0, 1, 3, 5, 7, 8]);
        assert_eq!(map.left[4], Reason::PossibleMix);
        assert_eq!(map.left, map.right);
    }

    #[test]
    fn spatial_offset_and_uniform_change_are_insufficient() {
        let first = track([Some(0); 2], false);
        let mut second = track([Some(1); 2], false);
        for (a, b) in first.0.iter().zip(&mut second.0) {
            for (x, y) in a.iter().zip(b) {
                for (p, q) in x
                    .samples
                    .iter()
                    .flatten()
                    .zip(y.samples.iter_mut().flatten())
                {
                    *q = (3 * u16::from(*p) + u16::from(*q)).div_euclid(4) as u8;
                }
            }
        }
        let mut map = paired();
        screen(&first, &second, &mut map);
        assert_eq!(map.pairs.len(), 9);
        assert_eq!(active([&[0; 1024], &[128; 1024], &[255; 1024]]), 0);
    }
}

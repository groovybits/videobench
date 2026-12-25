// SPDX-License-Identifier: LGPL-2.1-or-later
//! Reversed fields can appear as a short, quiet diagonal lock. Look for
//! alternating backward and forward motion while two-step motion agrees.
//! The veto protects the initial map. On an empty map, verified exchanges
//! can recover one ordered side without crossing output coordinates.
use super::Source;

const STEPS: usize = 24;

#[derive(Default)]
struct Motion {
    aa: i64,
    bb: i64,
    ab: i64,
}

impl Motion {
    fn cosine(&self) -> Option<f64> {
        (self.aa > 0 && self.bb > 0)
            .then(|| self.ab as f64 / (self.aa as f64 * self.bb as f64).sqrt())
    }
}

#[derive(Default)]
struct Phase {
    total: Motion,
    sum: f64,
    negative: usize,
    forward: usize,
}

impl Phase {
    fn observe(&mut self, m: Motion) -> bool {
        let Some(c) = m.cosine() else { return false };
        self.total.aa += m.aa;
        self.total.bb += m.bb;
        self.total.ab += m.ab;
        self.sum += c;
        self.negative += usize::from(c < -0.025);
        self.forward += usize::from(c > 0.4);
        true
    }

    fn reversed_against(&self, other: &Self) -> bool {
        let count = (STEPS / 2) as f64;
        self.negative >= 3
            && self.sum <= 0.20 * count
            && self.total.cosine().is_some_and(|x| x <= 0.10)
            && other.negative == 0
            && other.forward >= 10
            && other.sum >= 0.55 * count
            && other.total.cosine().is_some_and(|x| x >= 0.55)
    }
}

fn motion([a, b]: [&[u8]; 2], width: usize, height: usize, delta: usize) -> Motion {
    let mut m = Motion::default();
    for y in (0..height).step_by(2) {
        for x in (0..width).step_by(2) {
            let p = y * width + x;
            let change = |deck: &[u8]| {
                let sum = |i: usize| {
                    i64::from(deck[i])
                        + i64::from(deck[i + 1])
                        + i64::from(deck[i + width])
                        + i64::from(deck[i + width + 1])
                };
                sum(p + delta) - sum(p)
            };
            let u = change(a);
            let v = change(b);
            m.aa += u * u;
            m.bb += v * v;
            m.ab += u * v;
        }
    }
    m
}

pub(super) fn reversed(
    sources: [Source<'_>; 2],
    (w, h): (usize, usize),
    (i, j): (usize, usize),
) -> bool {
    let (Some(left), Some(right)) = (i.checked_sub(STEPS / 2), j.checked_sub(STEPS / 2)) else {
        return false;
    };
    let starts = [left, right];
    let (mut lo, mut hi) = (i128::MAX, 0);
    for (deck, start) in sources.iter().zip(starts) {
        let Some(times) = deck.times.get(start..=start + STEPS) else {
            return false;
        };
        if times.contains(&i64::MIN) {
            return false;
        }
        for t in times.windows(2) {
            let dt = i128::from(t[1]) - i128::from(t[0]);
            lo = lo.min(dt);
            hi = hi.max(dt);
        }
    }
    // Allow millisecond rounding at 50, 59.94 and 60 fields per second.
    if lo < 16_000 || hi > 20_000 || hi - lo > 1_000 {
        return false;
    }
    let stride = w * h * 3 / 2;
    let mut phases = [Phase::default(), Phase::default()];
    for k in 0..STEPS {
        let decks = std::array::from_fn(|d| &sources[d].pictures[(starts[d] + k) * stride..]);
        if !phases[k % 2].observe(motion(decks, w, h, stride)) {
            return false;
        }
    }
    if !phases[0].reversed_against(&phases[1]) && !phases[1].reversed_against(&phases[0]) {
        return false;
    }
    let mut two = 0.;
    for k in 0..STEPS - 1 {
        let decks = std::array::from_fn(|d| &sources[d].pictures[(starts[d] + k) * stride..]);
        let Some(c) = motion(decks, w, h, 2 * stride).cosine() else {
            return false;
        };
        two += c;
    }
    two >= 0.45 * (STEPS - 1) as f64
}

// A swap reverses each within-picture step, while the steps across picture
// boundaries still run forward. Require both crossed fields to win their
// own reciprocal searches. Returning both would cross, so consistently use
// the earlier field from the deck with smoother motion across boundaries.
pub(super) fn recover(s: [Source<'_>; 2], (w, h): (usize, usize)) -> Vec<(usize, usize, u32)> {
    use super::{guard, Mean64, STRIDE};
    let n = s[0].times.len();
    if n < STEPS
        || s.iter().any(|d| {
            d.times
                .windows(2)
                .any(|t| !(16_000..=20_000).contains(&(i128::from(t[1]) - i128::from(t[0]))))
        })
    {
        return vec![];
    }
    let stride = w * h * 3 / 2;
    let frame = |d: usize, i: usize| &s[d].pictures[i * stride..(i + 1) * stride];
    // The center must move independently of title bars and lower crawls.
    // Clipping either end can leave an orphan field. Evaluate both phases
    // and leave any incomplete exchange unpaired.
    let inset = (h / 6).next_multiple_of(2);
    let steps: Vec<_> = (0..n - 1)
        .map(|i| {
            motion(
                s.map(|d| &d.pictures[i * stride + inset * w..]),
                w,
                h - 2 * inset,
                stride,
            )
        })
        .collect();
    let backward = |i: usize| steps[i].cosine().is_some_and(|c| c < -0.1);
    let phase = |start: usize| {
        let count = (n - start) / 2;
        let mut rev = 0;
        let mut forward = 0;
        let mut energy = [0_i64; 2];
        for k in 0..count {
            let i = start + 2 * k;
            rev += usize::from(backward(i));
            if k + 1 < count {
                let m = &steps[i + 1];
                if m.cosine().is_some_and(|c| c > 0.25) {
                    forward += 1;
                    energy[0] += m.aa;
                    energy[1] += m.bb;
                }
            }
        }
        let [a, b] = energy;
        (3 * rev >= 2 * count && 4 * forward >= 3 * (count - 1) && 5 * a.min(b) < 4 * a.max(b))
            .then_some(usize::from(a > b))
    };
    let (start, side) = match (phase(0), phase(1)) {
        (Some(side), None) => (0, side),
        (None, Some(side)) => (1, side),
        _ => return vec![],
    };
    // A fixed-size lattice of 2x2 luma sums limits the cost of checking
    // every rival, including distant repetitions. Tied pictures abstain.
    let pitch = 2 * w.div_ceil(256).max(h.div_ceil(144));
    let grid = s.map(|d| {
        d.pictures
            .chunks_exact(stride)
            .map(|p| {
                let mut sums = vec![];
                for y in (0..h).step_by(pitch) {
                    for x in (0..w).step_by(pitch) {
                        let q = w * y + x;
                        sums.push(
                            i16::from(p[q])
                                + i16::from(p[q + 1])
                                + i16::from(p[q + w])
                                + i16::from(p[q + w + 1]),
                        );
                    }
                }
                sums
            })
            .collect::<Vec<_>>()
    });
    // A distant rival usually loses after a few rows. Stop as soon as its
    // remaining samples cannot change the comparison.
    let error = |i: usize, j: usize, limit: i64| -> i64 {
        let mut sum = 0;
        for (a, b) in grid[0][i].chunks(64).zip(grid[1][j].chunks(64)) {
            sum += a
                .iter()
                .zip(b)
                .map(|(&x, &y)| i64::from(x - y).pow(2))
                .sum::<i64>();
            if sum > limit {
                break;
            }
        }
        sum
    };
    let [Some(left), Some(right)] = s.map(|d| guard::replay_mask(d.pictures, w, h)) else {
        return vec![];
    };
    // Flashes and intensity ramps are insufficient. Demand both signs
    // of spatial change on each deck, independently of the other.
    let moving = |d: usize, i: usize, j: usize| {
        let mut signs = [0; 2];
        for (&x, &y) in grid[d][i].iter().zip(&grid[d][j]) {
            if x.abs_diff(y) >= 16 {
                signs[usize::from(x > y)] += 1;
            }
        }
        signs.into_iter().all(|v| v >= 4)
    };
    let wins = |i: usize, j: usize| {
        let cost = error(i, j, i64::MAX);
        let limit = 20 * cost / 19;
        !left[i]
            && !right[j]
            && cost <= 48 * 48 * grid[0][i].len() as i64
            && !super::conflict(frame(0, i), frame(1, j), w, h)
            && (0..n).all(|k| {
                (k == j || error(i, k, limit) > limit) && (k == i || error(k, j, limit) > limit)
            })
    };
    let mean = Mean64::new();
    let hash = |d: usize, i: usize| {
        mean.raw(
            s[d].thumbnails[i * STRIDE..i * STRIDE + 1024]
                .try_into()
                .unwrap(),
        )
    };
    let mut out = vec![];
    for first in (start..n - 1).step_by(2) {
        let i = first + side;
        let j = first + (1 - side);
        if backward(first) && moving(0, i, j) && moving(1, i, j) && wins(i, j) && wins(j, i) {
            out.push((i, j, (hash(0, i) ^ hash(1, j)).count_ones()));
        }
    }
    if 2 * out.len() < (n - start) / 2 {
        return vec![];
    }
    out
}

#[cfg(test)]
mod recovery_tests {
    use super::Source;
    use crate::regional::synchronous;
    use crate::STRIDE;

    const W: usize = 112;
    const H: usize = 64;
    const N: usize = 32;
    const F: usize = W * H * 3 / 2;

    fn reel(swap: bool, y: usize) -> Vec<u8> {
        let mut v = vec![128; N * F];
        for (i, p) in v.chunks_exact_mut(F).enumerate() {
            let x = 8 + 2 * (i ^ usize::from(swap));
            for row in y..y + 16 {
                let start = row * W + x;
                p[start..start + 20].fill(215);
            }
        }
        v
    }
    fn pairs(a: &[u8], b: &[u8], step: i64) -> Vec<(usize, usize, u32)> {
        let n = a.len() / F;
        let times = (0..n).map(|k| k as i64 * step).collect::<Vec<_>>();
        let thumbnails = vec![0; n * STRIDE];
        synchronous(
            [a, b].map(|pictures| Source {
                pictures,
                thumbnails: &thumbnails,
                times: &times,
                sound: None,
            }),
            (W, H),
            &[],
        )
    }
    #[test]
    fn trimmed_fields_use_only_complete_exchanges() {
        let (a, b) = (reel(false, 4), reel(true, 4));
        for (start, end) in [(0, N - 1), (1, N - 1), (1, N)] {
            let x = &a[start * F..end * F];
            let y = &b[start * F..end * F];
            let expected: Vec<_> = (start % 2..end - start - 1)
                .step_by(2)
                .map(|i| (i, i + 1, 0))
                .collect();
            assert_eq!(pairs(x, y, 20_000), expected);
            assert_eq!(
                pairs(y, x, 20_000),
                expected
                    .into_iter()
                    .map(|(i, j, d)| (j, i, d))
                    .collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn a_crawl_cannot_supply_the_field_motion() {
        let crawl = |swap: bool| {
            let mut v = reel(swap, H - 16);
            for pic in v.chunks_exact_mut(F) {
                pic[..W * (H - 8)].fill(128);
            }
            v
        };
        let (a, b) = (crawl(false), crawl(true));
        for (x, y) in [(&a, &b), (&b, &a)] {
            assert!(pairs(x, y, 20_000).is_empty());
        }
    }
    #[test]
    fn swaps_choose_the_same_instant_in_both_directions() {
        let a = reel(false, 4);
        let b = reel(true, 4);
        for step in [16_667, 20_000] {
            let forward = pairs(&a, &b, step);
            assert_eq!(
                forward,
                (0..N).step_by(2).map(|i| (i, i + 1, 0)).collect::<Vec<_>>()
            );
            assert_eq!(
                pairs(&b, &a, step),
                forward
                    .iter()
                    .map(|&(i, j, d)| (j, i, d))
                    .collect::<Vec<_>>()
            );
        }
        assert!(pairs(&a, &b, 33_333).is_empty());
    }
    #[test]
    fn no_crossed_recovery_on_clean_shifted_repeated_or_unrelated_pictures() {
        let mut a = reel(false, 4);
        let mut b = reel(true, 4);
        let clean = pairs(&a, &a, 20_000);
        assert!(!clean.is_empty() && clean.iter().all(|(i, j, _)| i == j));
        assert!(pairs(&a, &reel(true, 36), 20_000).is_empty());
        for delta in [F, 2 * F] {
            let mut shifted = b.clone();
            shifted.rotate_left(delta);
            assert!(pairs(&a, &shifted, 20_000).is_empty());
        }
        for deck in [&mut a, &mut b] {
            deck.copy_within(..N * F / 2, N * F / 2);
        }
        assert!(pairs(&a, &b, 20_000).is_empty());
    }
    #[test]
    fn equally_smooth_decks_cannot_choose_a_phase() {
        let mut a = reel(false, 4);
        let mut b = reel(true, 4);
        let mid = N * F / 2;
        a[mid..].swap_with_slice(&mut b[mid..]);
        assert!(pairs(&a, &b, 20_000).is_empty());
        assert!(pairs(&b, &a, 20_000).is_empty());
    }
    #[test]
    fn local_ambiguity_vetoes_the_entire_field_pair() {
        let a = reel(false, 4);
        let mut b = reel(true, 4);
        b.copy_within(4 * F..5 * F, 5 * F);
        let found = pairs(&a, &b, 20_000);
        assert!(!found.is_empty());
        assert!(found.iter().all(|&(i, j, _)| i != 4 && j != 5));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const S: usize = 16 * 16 * 3 / 2;
    fn data(swap: bool) -> Vec<u8> {
        let mut values = vec![128; S * 32];
        for (n, pic) in values.chunks_exact_mut(S).enumerate() {
            let i = (n ^ usize::from(swap)) as u8;
            pic[..128].fill(64 + i * 3);
            pic[128..256].fill(180 - i * 3);
        }
        values
    }
    fn deck<'a>(pixels: &'a [u8], times: &'a [i64]) -> Source<'a> {
        Source {
            pictures: pixels,
            times,
            thumbnails: &[],
            sound: None,
        }
    }
    #[test]
    fn catches_either_phase_without_reverse_dependence() {
        let a = data(false);
        let b = data(true);
        for step in [16_667, 20_000] {
            let times: Vec<_> = (0..32).map(|i| i * step).collect();
            for (l, r) in [(&a, &b), (&b, &a)] {
                let clips = [deck(l, &times), deck(r, &times)];
                for i in [14, 15] {
                    assert!(reversed(clips, (16, 16), (i, i)));
                }
                assert!(!reversed(clips, (16, 16), (10, 10)));
                assert!(!reversed(clips, (16, 16), (22, 22)));
                assert!(!reversed([clips[0]; 2], (16, 16), (15, 15)));
            }
        }
    }
    #[test]
    fn sparse_locks_require_the_same_phase_and_isolation() {
        let a = data(false);
        let b = data(true);
        let times: Vec<_> = (0..32).map(|i| i * 20_000).collect();
        let clips = [deck(&a, &times), deck(&b, &times)];
        let locks = [(13, 13), (14, 14), (17, 17)];
        let check = |pairs: &[(usize, usize)], added: &[[usize; 2]]| {
            super::super::quiet::conflicts(clips, (16, 16), pairs, added)
        };
        assert_eq!(check(&locks, &[]), locks);
        assert!(check(&locks[..2], &[]).is_empty());
        assert!(check(&locks, &[[19, 19]]).is_empty());
        assert!(check(&[(13, 13), (14, 14), (17, 18)], &[]).is_empty());
        assert!(check(&[(13, 13), (17, 17), (20, 20)], &[]).is_empty());
    }

    #[test]
    fn abstains_on_cadence_breaks_and_holds() {
        let a = data(false);
        let b = data(true);
        let mut times: Vec<_> = (0..32).map(|i| i * 20_000).collect();
        let hold = vec![128; 32 * S];
        assert!(!reversed(
            [deck(&a, &times), deck(&hold, &times)],
            (16, 16),
            (15, 15)
        ));
        times[15] += 3_000;
        assert!(!reversed(
            [deck(&a, &times), deck(&b, &times)],
            (16, 16),
            (15, 15)
        ));
        let slow: Vec<_> = (0..32).map(|i| i * 33_333).collect();
        assert!(!reversed(
            [deck(&a, &slow), deck(&b, &slow)],
            (16, 16),
            (15, 15)
        ));
    }
}

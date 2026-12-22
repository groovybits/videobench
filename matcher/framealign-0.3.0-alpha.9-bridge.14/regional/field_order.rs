// SPDX-License-Identifier: LGPL-2.1-or-later
//! Reversed fields can appear as a short, quiet diagonal lock. Look for
//! alternating backward and forward motion while two-step motion agrees.
//! This is a veto only. A crossed assignment would violate output order.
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

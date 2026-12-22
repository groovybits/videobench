// SPDX-License-Identifier: LGPL-2.1-or-later
//! Research only. Optional rescue for a continuous, bracketed 2:1 conversion.
//! Always retain search, replay and within-picture vetoes. Consult this branch
//! only when the ordinary support or phase checks reject a reciprocal proposal.
//! This cannot override a pre-existing lock, cut, or prior conflict.

type Pair = (usize, usize);

pub(super) struct HalfRate<'a> {
    raw: [&'a [u8]; 2], // Fast deck, then slow deck.
    pixels: usize,
    first: Pair,
    last: Pair,
    swap: bool,
}

impl<'a> HalfRate<'a> {
    // The decoder has already checked even geometry, lengths and increasing clocks.
    pub(super) fn prepare(
        raw: [&'a [u8]; 2],
        clocks: [&[i64]; 2],
        pixels: usize,
        fixed: &[Pair],
    ) -> Option<Self> {
        if fixed.len() < 4 || pixels == 0 || pixels > 128 * 1024 * 1024 {
            return None;
        }
        for k in 0..2 {
            if !(10..=2048).contains(&clocks[k].len())
                || (pixels + pixels / 2).checked_mul(clocks[k].len())? != raw[k].len()
            {
                return None;
            }
        }
        let swap = clocks[0][1].abs_diff(clocks[0][0]) > clocks[1][1].abs_diff(clocks[1][0]);
        let order = |(i, j)| if swap { (j, i) } else { (i, j) };
        let (f, s) = order((0, 1));
        let first = order(*fixed.first()?);
        let last = order(*fixed.last()?);
        let this = Self {
            raw: [raw[f], raw[s]],
            pixels,
            first,
            last,
            swap,
        };
        let time = [clocks[f], clocks[s]];
        let period = time[1][1].abs_diff(time[1][0]);
        // Reject variable cadence, missing ticks and single-tick timestamps
        // too coarse to distinguish frame rates. Allow millisecond mux rounding.
        if period < 10_000
            || time.iter().enumerate().any(|(k, pts)| {
                pts.windows(2).any(|t| {
                    let dt = i128::from(t[1]) - i128::from(t[0]);
                    (dt * (2 - k as i128)).abs_diff(i128::from(period)) > 2_000
                })
            })
        {
            return None;
        }
        let lag = |i: usize, j: usize| i128::from(time[0][i]) - i128::from(time[1][j]);
        let (mut votes, mut sum) = (0, 0i64);
        for &(i, j) in fixed {
            let (p, q) = order((i, j));
            if p >= time[0].len()
                || q >= time[1].len()
                || p + 2 * first.1 != first.0 + 2 * q
                || lag(p, q).abs_diff(lag(first.0, first.1)) > 2000
            {
                return None;
            }
            if p > 0 && p + 1 < time[0].len() {
                if let Some(x) = this.leakage(p, q, 0) {
                    votes += 1;
                    sum += x;
                }
            }
        }
        // Reject accumulated drift between sparse locks, including the
        // undecided interior. A fixed sample offset is not a timing proof.
        for q in first.1..=last.1 {
            let p = first.0 + 2 * (q - first.1);
            if lag(p, q).abs_diff(lag(first.0, first.1)) > 2000 {
                return None;
            }
        }
        // A persistent shift on the locked path can indicate a global blend.
        (votes >= 3 && sum.abs() < 5_000 * votes).then_some(this)
    }

    fn y(&self, k: usize, i: usize) -> &[u8] {
        let base = (self.pixels + self.pixels / 2) * i;
        &self.raw[k][base..base + self.pixels]
    }

    // Project the slow-picture error onto the skipped fast pictures. Direction
    // zero compares those two pictures. Other directions compare each to center.
    fn leakage(&self, i: usize, j: usize, direction: i8) -> Option<i64> {
        let x = self.y(0, i);
        let y = self.y(1, j);
        let left = if direction > 0 { x } else { self.y(0, i - 1) };
        let right = if direction < 0 { x } else { self.y(0, i + 1) };
        let limit = if direction == 0 { 48 } else { 60 };
        let (mut dot, mut energy, mut count) = (0i64, 0i64, 0);
        for k in 0..self.pixels {
            let d = i64::from(right[k]) - i64::from(left[k]);
            if d.abs() > limit {
                dot += d * (i64::from(y[k]) - i64::from(x[k]));
                energy += d * d;
                count += 1;
            }
        }
        if count < 12 {
            return None;
        }
        let scale = if direction < 0 {
            -1_000_000_i128
        } else {
            1_000_000
        };
        Some((scale * i128::from(dot) / i128::from(energy)) as i64)
    }

    // Both temporal derivatives span exactly one slow-picture interval.
    fn phase(&self, i: usize, j: usize) -> Option<i64> {
        let [u, x, v] = [i - 2, i, i + 2].map(|p| self.y(0, p));
        let [a, y, b] = [j - 1, j, j + 1].map(|p| self.y(1, p));
        let (mut dot, mut energy, mut count) = (0i64, 0i64, 0);
        for k in 0..self.pixels {
            let d = i64::from(v[k]) + i64::from(b[k]) - i64::from(u[k]) - i64::from(a[k]);
            if d.abs() > 80 {
                dot += d * (i64::from(y[k]) - i64::from(x[k]));
                energy += d * d;
                count += 1;
            }
        }
        if count < 12 {
            return None;
        }
        Some((2_000_000_i128 * i128::from(dot) / i128::from(energy)) as i64)
    }

    pub(super) fn rescue(&self, i: usize, j: usize, anchors: &[Pair]) -> bool {
        self.check(i, j, anchors) == Some(true)
    }

    fn check(&self, i: usize, j: usize, anchors: &[Pair]) -> Option<bool> {
        let order = |(p, q)| if self.swap { (q, p) } else { (p, q) };
        let (i, j) = order((i, j));
        let size = self.pixels + self.pixels / 2;
        if i < 9
            || j < 4
            || i >= self.raw[0].len() / size - 9
            || j >= self.raw[1].len() / size - 4
            || j <= self.first.1
            || j >= self.last.1
            || i + 2 * self.first.1 != self.first.0 + 2 * j
            || anchors
                .iter()
                .copied()
                .map(order)
                .filter(|&(p, q)| p.abs_diff(i) <= 128 && q.abs_diff(j) <= 64)
                .nth(2)
                .is_none()
        {
            return None;
        }
        let mut phase = [0; 5];
        for (k, item) in phase.iter_mut().enumerate() {
            *item = self.phase(i - 4 + 2 * k, j - 2 + k)?;
        }
        if phase[2].abs() >= 50_000 {
            return None;
        }
        phase.sort_unstable();
        if phase[2].abs() >= 25_000 {
            return None;
        }
        let mut bias_sum = 0;
        // A centered average can hide the last exposure of a blend. Keep
        // separate limits on the five ticks up to and from this position.
        // Each row includes the center and tests both skipped neighbors.
        let mut sides = [[0_i64; 2]; 2];
        for k in 0..9 {
            let (p, q) = (i - 8 + 2 * k, j - 4 + k);
            let bias = self.leakage(p, q, 0)?;
            let l = self.leakage(p, q, -1)?;
            let r = self.leakage(p, q, 1)?;
            if k == 4 && (l + r).abs() >= 200_000 {
                return None;
            }
            bias_sum += bias;
            if k <= 4 {
                sides[0][0] += l;
                sides[0][1] += r;
            }
            if k >= 4 {
                sides[1][0] += l;
                sides[1][1] += r;
            }
        }
        Some(bias_sum.abs() < 90_000 && sides.into_iter().flatten().all(|v| v.abs() < 500_000))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOCKS: [Pair; 8] = [
        (0, 0),
        (4, 2),
        (8, 4),
        (12, 6),
        (20, 10),
        (24, 12),
        (28, 14),
        (32, 16),
    ];
    const PIXELS: usize = 32 * 32;
    const STRIDE: usize = PIXELS * 3 / 2;

    fn deck(step: usize) -> (Vec<u8>, Vec<i64>) {
        let mut raw = Vec::new();
        let mut pts = Vec::new();
        for i in (0..33).step_by(step) {
            raw.extend((0..PIXELS).map(|p| [30, 126, 222][(p + i) % 3]));
            raw.extend([128; PIXELS / 2]);
            pts.push(i as i64 * 20_000);
        }
        (raw, pts)
    }

    #[test]
    fn exact_subsampling_in_both_orders_with_offsets_and_clock_checks() {
        let (fast, f) = deck(1);
        let (slow, mut s) = deck(2);
        s.iter_mut().for_each(|v| *v -= 777_000);
        let h = HalfRate::prepare([&fast, &slow], [&f, &s], PIXELS, &LOCKS).unwrap();
        assert!(h.rescue(16, 8, &LOCKS));
        assert!(!h.rescue(15, 8, &LOCKS));
        assert!(!h.rescue(16, 8, &LOCKS[..2]));
        assert!(!h.rescue(2, 1, &LOCKS));
        let reverse = LOCKS.map(|(i, j)| (j, i));
        let r = HalfRate::prepare([&slow, &fast], [&s, &f], PIXELS, &reverse).unwrap();
        assert!(r.rescue(8, 16, &reverse));
        let mut off = LOCKS;
        off[2].0 += 1;
        assert!(HalfRate::prepare([&fast, &slow], [&f, &s], PIXELS, &off).is_none());
        s[8] += 5_000;
        assert!(HalfRate::prepare([&fast, &slow], [&f, &s], PIXELS, &LOCKS).is_none());
    }

    #[test]
    fn reject_mixing_with_skipped_fast_pictures_on_either_side() {
        let (fast, f) = deck(1);
        for offset in [-1, 1] {
            let (mut slow, s) = deck(2);
            for j in [7, 8, 9] {
                let i = (2 * j as isize + offset) as usize;
                for k in 0..PIXELS {
                    let y = &mut slow[j * STRIDE + k];
                    *y = ((u16::from(*y) + u16::from(fast[i * STRIDE + k])) / 2) as u8;
                }
            }
            let h = HalfRate::prepare([&fast, &slow], [&f, &s], PIXELS, &LOCKS).unwrap();
            assert!(!h.rescue(16, 8, &LOCKS));
        }
    }
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Second opinion on a phase veto. Test the same motion on raw luma and
//! co-sited 2x2 means. Pool dot products rather than taking the median of
//! unstable ratios on low-energy frames. Never extend the known time map.

#[derive(Default)]
struct Projection {
    dot: i64,
    energy: i64,
}
impl Projection {
    fn sample(&mut self, change: i32, residual: i32, threshold: i32) -> bool {
        if change.abs() <= threshold {
            return false;
        }
        self.dot += i64::from(change) * i64::from(residual);
        self.energy += i64::from(change) * i64::from(change);
        true
    }

    // The derivative is a sum across two decks, the residual a difference.
    // For 2x2 cells both are sums of four samples, so the same scale applies.
    fn below(&self, num: i64, den: i64) -> bool {
        2 * self.dot.abs() * den < self.energy * num
    }
}

// Require nearby first-pass locks on each side at the same offset. Reject
// an edit, a dropped tick, a change of rate or a coarse clock in this window.
fn bracketed(times: [&[i64]; 2], locks: &[(usize, usize)], i: usize, j: usize) -> bool {
    if i < 3 || j < 3 || i + 3 >= times[0].len() || j + 3 >= times[1].len() {
        return false;
    }
    let n = locks.partition_point(|&(x, _)| x < i);
    if n == 0 || n == locks.len() {
        return false;
    }
    let (a, b) = locks[n - 1];
    let (c, d) = locks[n];
    if !(b < j && c > i && d > j && i - a == j - b && c - i == d - j && i - a <= 8 && c - i <= 8) {
        return false;
    }
    let start = (i - a).max(3);
    let end = (c - i).max(3);
    let (mut shortest, mut longest) = (i128::MAX, 0_i128);
    let mut before: Option<(i128, i128)> = None;
    for k in 0..=start + end {
        let x = i128::from(times[0][i - start + k]);
        let y = i128::from(times[1][j - start + k]);
        if (x - y).abs_diff(i128::from(times[0][i]) - i128::from(times[1][j])) > 2_000 {
            return false;
        }
        if let Some((u, v)) = before {
            shortest = shortest.min(x - u).min(y - v);
            longest = longest.max(x - u).max(y - v);
        }
        before = Some((x, y));
    }
    shortest >= 8000 && longest - shortest <= 2000
}

pub(super) fn corroborated(
    raw: [&[u8]; 2],
    times: [&[i64]; 2],
    size: (usize, usize),
    locks: &[(usize, usize)],
    i: usize,
    j: usize,
) -> bool {
    if !bracketed(times, locks, i, j) {
        return false;
    }
    let (w, h) = size;
    let stride = w * h * 3 / 2;
    let frames = [0, 1].map(|k| {
        let start = [i, j][k] - 3;
        let base = raw[k];
        std::array::from_fn::<_, 7, _>(|n| {
            let pos = (start + n) * stride;
            &base[pos..pos + w * h]
        })
    });
    let [a, b] = frames;
    let mut full = Projection::default();
    let mut pooled = Projection::default();
    let mut early = Projection::default();
    let mut late = Projection::default();
    let (mut least, mut most) = (usize::MAX, 0);
    for t in 1..6 {
        let mut counts = [0_usize; 2];
        for y in (0..h).step_by(2) {
            for x in (0..w).step_by(2) {
                let k = y * w + x;
                let (mut prev, mut now, mut next, mut diff) = (0, 0, 0, 0);
                for p in [k, k + 1, k + w, k + w + 1] {
                    let sum = |n: usize| i32::from(a[n][p]) + i32::from(b[n][p]);
                    let l = sum(t - 1);
                    let r = sum(t + 1);
                    let e = i32::from(b[t][p]) - i32::from(a[t][p]);
                    full.sample(r - l, e, 80);
                    prev += l;
                    now += sum(t);
                    next += r;
                    diff += e;
                }
                pooled.sample(next - prev, diff, 160);
                counts[0] += usize::from(early.sample(prev - now, diff, 160));
                counts[1] += usize::from(late.sample(next - now, diff, 160));
            }
        }
        for n in counts {
            least = least.min(n);
            most = most.max(n);
        }
    }
    // A cut or a sudden switch from a moving scene to a small overlay can
    // swamp the average. Each transition must contribute comparable support.
    least >= 8
        && most <= 2 * least
        && full.below(1, 40)
        && pooled.below(1, 80)
        && early.below(2, 25)
        && late.below(2, 25)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_two_matching_offsets_and_an_unbroken_local_clock() {
        let a: Vec<_> = (0..24).map(|x| i64::MIN + 1 + 40_000 * x).collect();
        let mut b: Vec<_> = (0..24).map(|x| i64::MAX - 1_000_000 + 40_000 * x).collect();
        let locks = [(4, 2), (16, 14)];
        assert!(bracketed([&a, &b], &locks, 10, 8));
        assert!(bracketed([&b, &a], &[(2, 4), (14, 16)], 8, 10));
        assert!(!bracketed([&a, &b], &locks[1..], 10, 8));
        assert!(!bracketed([&a, &b], &[(4, 2), (16, 13)], 10, 8));
        assert!(!bracketed([&a, &b], &[(4, 2), (19, 17)], 10, 8));
        b[12] += 40_000;
        assert!(!bracketed([&a, &b], &locks, 10, 8));
    }

    #[test]
    fn scaling_direction_and_strict_motion_threshold() {
        for scale in [1, 4] {
            for sign in [-1, 1] {
                let mut p = Projection::default();
                assert!(!p.sample(80 * scale, 1, 80 * scale));
                assert!(!p.below(1, 40));
                assert!(p.sample(160 * scale, sign * 2 * scale, 80 * scale));
                assert!(!p.below(1, 40));
                assert!(p.below(1, 39));
            }
        }
    }

    #[test]
    fn uniform_still_run_cannot_confirm_a_pair() {
        let raw = vec![128; 9 * 16 * 16 * 3 / 2];
        let t: Vec<_> = (0..9).map(|i| i * 40_000).collect();
        assert!(!corroborated(
            [&raw, &raw],
            [&t, &t],
            (16, 16),
            &[(0, 0), (8, 8)],
            4,
            4
        ));
    }
}

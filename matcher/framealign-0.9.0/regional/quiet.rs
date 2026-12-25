// SPDX-License-Identifier: LGPL-2.1-or-later
//! An isolated run of nearly identical pictures can lock one frame late.
//! A reciprocal motion test may withhold a run, never redirect it.
use super::Source;

type Lock = (usize, usize);

fn regular(sources: [Source<'_>; 2], (i, j): Lock) -> bool {
    let (mut lo, mut hi) = (i128::MAX, 0);
    for (src, k) in sources.into_iter().zip([i, j]) {
        if k < 4 || k >= src.times.len().saturating_sub(4) {
            return false;
        }
        for t in src.times[k - 4..=k + 4].windows(2) {
            let dt = i128::from(t[1]) - i128::from(t[0]);
            lo = lo.min(dt);
            hi = hi.max(dt);
        }
    }
    lo > 0 && hi - lo <= 1_000
}

fn cosine(sources: [Source<'_>; 2], y: usize, i: usize, j: usize, chroma: bool) -> f64 {
    let frame = y + y / 2;
    let (start, end) = if chroma { (y, frame) } else { (0, y) };
    let (mut aa, mut bb, mut ab) = (0_i64, 0_i64, 0_i64);
    for k in 0..6 {
        let [a, b] = [i, j].map(|n| (n - 3 + k) * frame);
        let left = sources[0].pictures;
        let right = sources[1].pictures;
        for p in start..end {
            let x = i64::from(left[a + p + frame]) - i64::from(left[a + p]);
            let z = i64::from(right[b + p + frame]) - i64::from(right[b + p]);
            aa += x * x;
            bb += z * z;
            ab += x * z;
        }
    }
    if aa == 0 || bb == 0 {
        return 0.;
    }
    ab as f64 / ((aa as f64) * (bb as f64)).sqrt()
}

fn vote(sources: [Source<'_>; 2], y: usize, (i, j): Lock) -> Option<usize> {
    if !regular(sources, (i, j)) {
        return None;
    }
    let sim = |a, b| cosine(sources, y, a, b, false);
    let now = sim(i, j);
    if now > 0.95 {
        return None;
    }
    // Each option shifts B and then A independently to the same relative phase.
    let options = [[(i, j - 1), (i + 1, j)], [(i, j + 1), (i - 1, j)]];
    let scores = options.map(|side| side.map(|(a, b)| sim(a, b)));
    for d in 0..2 {
        if (0..2).all(|n| scores[d][n] >= 0.50 && scores[d][n] - now.max(scores[1 - d][n]) >= 0.05)
        {
            let color = |(a, b)| cosine(sources, y, a, b, true);
            let current = color((i, j));
            if current >= 0.25 {
                let [x, z] = options[d].map(color);
                if current - x.max(z) >= 0.05 {
                    return None;
                }
            }
            return Some(d);
        }
    }
    None
}

// Limit the check to isolated runs fitting in one seven-picture window.
// An independent lock within reach of any vote protects the entire run.
pub(super) fn conflicts(
    sources: [Source<'_>; 2],
    size: (usize, usize),
    locks: &[Lock],
    added: &[[usize; 2]],
) -> Vec<Lock> {
    let y = size.0 * size.1;
    let mut out = Vec::new();
    let mut start = 0;
    while start < locks.len() {
        let mut end = start + 1;
        while end < locks.len() {
            let (a, b) = locks[end - 1];
            let (c, d) = locks[end];
            // A missing lock inside a field-order pattern need not break its phase.
            // Treat adjacent locks on a different offset as independent evidence.
            let advance = c.checked_sub(a);
            if !matches!(advance, Some(1..=4)) || d.checked_sub(b) != advance {
                break;
            }
            end += 1;
        }
        let run = &locks[start..end];
        let (i, j) = run[0];
        let (u, v) = run[run.len() - 1];
        let nearby = |(a, b): Lock| {
            (i.saturating_sub(4)..=u.saturating_add(4)).contains(&a)
                || (j.saturating_sub(4)..=v.saturating_add(4)).contains(&b)
        };
        let isolated = (3..=7).contains(&run.len())
            && u - i < 7
            && (start == 0 || !nearby(locks[start - 1]))
            && (end == locks.len() || !nearby(locks[end]))
            && !added.iter().any(|&[a, b]| nearby((a, b)));
        if isolated {
            let timing = u - i + 1 == run.len()
                && vote(sources, y, run[0])
                    .is_some_and(|d| run[1..].iter().all(|&p| vote(sources, y, p) == Some(d)));
            if timing
                || super::field_order::reversed(
                    sources,
                    size,
                    (i + (u - i).div_ceil(2), j + (v - j).div_ceil(2)),
                )
            {
                out.extend_from_slice(run);
            }
        }
        start = end;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    const Y: usize = 32 * 32;
    const RUN: [Lock; 3] = [(7, 8), (8, 9), (9, 10)];

    fn fixture() -> (Vec<u8>, Vec<i64>) {
        let mut state = 1_u32;
        let pixels = (0..18 * Y * 3 / 2)
            .map(|_| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                (state >> 24) as u8
            })
            .collect();
        (pixels, (0..18).map(|i| i * 33333).collect())
    }

    fn source<'a>(pictures: &'a [u8], times: &'a [i64]) -> Source<'a> {
        Source {
            pictures,
            times,
            thumbnails: &[],
            sound: None,
        }
    }

    #[test]
    fn reciprocal_veto_is_symmetric_and_respects_true_delays() {
        let (a, t) = fixture();
        let mut b = vec![0; Y * 3 / 2];
        b.extend_from_slice(&a[..a.len() - Y * 3 / 2]);
        let shifted: Vec<_> = t.iter().map(|v| v + 2_000_000).collect();
        let left = source(&a, &t);
        let both = [left, source(&a, &shifted)];
        assert_eq!(conflicts(both, (32, 32), &RUN, &[]), RUN);
        let reverse = RUN.map(|(i, j)| (j, i));
        assert_eq!(conflicts([both[1], left], (32, 32), &reverse, &[]), reverse);
        assert!(conflicts([left, source(&b, &shifted)], (32, 32), &RUN, &[]).is_empty());
        assert!(conflicts([left, left], (32, 32), &[(7, 7), (8, 8), (9, 9)], &[]).is_empty());
    }

    #[test]
    fn require_isolation_and_three_complete_votes() {
        let (a, t) = fixture();
        let s = [source(&a, &t); 2];
        assert!(conflicts(s, (32, 32), &RUN[..2], &[]).is_empty());
        assert!(conflicts(s, (32, 32), &RUN, &[[12, 15]]).is_empty());
        assert!(conflicts(s, (32, 32), &[(4, 5), RUN[0], RUN[1], RUN[2]], &[]).is_empty());
        assert!(conflicts(s, (32, 32), &[(3, 4), (4, 5), (5, 6)], &[]).is_empty());
        assert!(conflicts(s, (32, 32), &[(7, 8), (8, 9), (10, 11)], &[]).is_empty());
        let flat = vec![128; a.len()];
        assert!(conflicts([source(&flat, &t); 2], (32, 32), &RUN, &[]).is_empty());
    }

    #[test]
    fn color_disagreement_and_clock_changes_protect_a_run() {
        let (a, t) = fixture();
        let mut b = a.clone();
        let stride = Y * 3 / 2;
        for i in 1..18 {
            b[i * stride + Y..(i + 1) * stride]
                .copy_from_slice(&a[(i - 1) * stride + Y..i * stride]);
        }
        let left = source(&a, &t);
        assert!(conflicts([left, source(&b, &t)], (32, 32), &RUN, &[]).is_empty());
        let mut u = t.clone();
        for v in &mut u[14..] {
            *v += 1000;
        }
        assert_eq!(conflicts([left, source(&a, &u)], (32, 32), &RUN, &[]), RUN);
        u[14] += 1;
        assert!(conflicts([left, source(&a, &u)], (32, 32), &RUN, &[]).is_empty());
        u[13] = i64::MIN + 1;
        u[14] = i64::MAX;
        assert!(!regular([left, source(&a, &u)], RUN[2]));
    }
}

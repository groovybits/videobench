// SPDX-License-Identifier: LGPL-2.1-or-later
//! Confirm an existing reciprocal proposal before or after a short cluster of
//! picture locks. A soundtrack cannot create a pair or change the locked phase.
use super::Source;

type Pair = (usize, usize);

// Compare signed changes over the same elapsed time. Include strong changes
// unique to either deck in the denominator so a shared corner is insufficient.
fn motion(a: [&[u8]; 2], b: [&[u8]; 2]) -> bool {
    let (mut energy, mut dot, mut rise, mut fall) = (0_i64, 0_i64, 0, 0);
    for k in 0..a[0].len() {
        let x = i64::from(a[1][k]) - i64::from(a[0][k]);
        let y = i64::from(b[1][k]) - i64::from(b[0][k]);
        if x.abs().max(y.abs()) < 48 {
            continue;
        }
        rise += usize::from(x >= 48 && y >= 48);
        fall += usize::from(x <= -48 && y <= -48);
        energy += x * x + y * y;
        dot += x * y;
    }
    rise >= 8 && fall >= 8 && 40 * dot >= 17 * energy
}

pub(super) fn confirmed(
    sources: [Source<'_>; 2],
    pixels: usize,
    locks: &[Pair],
    sound: &[(i64, i64)],
    candidate: Pair,
) -> bool {
    if sound.is_empty() || locks.len() < 3 {
        return false;
    }
    let [a, b] = sources;
    let [i, j] = [candidate.0, candidate.1];
    if i < 2 || j < 2 || i + 2 >= a.times.len() || j + 2 >= b.times.len() {
        return false;
    }
    let step = |s: Source<'_>, n: usize| s.times[n].abs_diff(s.times[n - 1]);
    let (da, db) = if step(a, i) < step(b, j) {
        (2, 1)
    } else {
        (1, 2)
    };
    let period = u128::from(step(a, i).max(step(b, j)));
    let lag = |p: usize, q: usize| i128::from(a.times[p]) - i128::from(b.times[q]);
    let aligned = |p: usize, q: usize| {
        p * db + j * da == i * db + q * da && lag(p, q).abs_diff(lag(i, j)) <= 2_000
    };
    if i < 3 * da
        || j < 3 * db
        || i + 3 * da >= a.times.len()
        || j + 3 * db >= b.times.len()
        || period < 10_000
        || !(i < locks[0].0 || i > locks[locks.len() - 1].0)
        || !locks.iter().all(|&(p, q)| aligned(p, q))
        || locks
            .iter()
            .filter(|&&(p, q)| p.abs_diff(i) <= 64 * da && q.abs_diff(j) <= 64 * db)
            .nth(2)
            .is_none()
    {
        return false;
    }
    for n in 0..3 {
        let (p, q) = (i - da + n * da, j - db + n * db);
        if !aligned(p, q) || !super::search::suggests(a.times[p], b.times[q], sound) {
            return false;
        }
    }
    for (s, n, d) in [(a, i, da), (b, j, db)] {
        if (n - 3 * d + 1..=n + 3 * d)
            .any(|k| (u128::from(step(s, k)) * d as u128).abs_diff(period) > 2_000)
        {
            return false;
        }
    }
    // Compare five derivatives at equal elapsed times, not at equal frame indices.
    if super::phase_at_rate(sources.map(|s| s.pictures), pixels, i, j, [da, db]) {
        return false;
    }
    let y = |k: usize, n: usize| {
        let start = (pixels + pixels / 2) * n;
        &sources[k].pictures[start..start + pixels]
    };
    [(i - da, j - db), (i + da, j + db)]
        .iter()
        .all(|&(p, q)| motion([y(0, i), y(0, p)], [y(1, j), y(1, q)]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn motion_needs_both_signs_and_rejects_unrelated_activity() {
        let dark = [10; 48];
        let bright = [190; 48];
        let mut x = dark;
        let mut y = dark;
        x[..8].fill(180);
        y[8..16].fill(180);
        assert!(motion([&x, &y], [&x, &y]));
        assert!(!motion([&x, &y], [&y, &x]));
        assert!(!motion([&dark, &bright], [&dark, &bright]));
        let mut extra = y;
        extra[16..].fill(180);
        assert!(!motion([&x, &y], [&x, &extra]));
    }
    #[test]
    fn audio_must_agree_with_both_pictures_and_late_locks() {
        const N: usize = 32 * 32 * 3 / 2;
        let mut state = 9_u32;
        let fast: Vec<_> = (0..32).map(|i| 20_000 * i).collect();
        let slow: Vec<_> = (0..14).map(|i| 40_000 * i).collect();
        let raw: Vec<_> = (0..32 * N)
            .map(|_| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                (state >> 24) as u8
            })
            .collect();
        let half: Vec<u8> = raw
            .chunks_exact(N)
            .skip(4)
            .step_by(2)
            .flatten()
            .copied()
            .collect();
        let a = Source {
            pictures: &raw,
            times: &fast,
            thumbnails: &[],
            sound: None,
        };
        let b = Source {
            pictures: &half,
            times: &slow,
            thumbnails: &[],
            sound: None,
        };
        let sound: Vec<_> = (0..50).map(|i| (80_000 + i * 10_000, i * 10_000)).collect();
        let locks = [(24, 10), (26, 11), (28, 12)];
        let check =
            |locks: &[Pair], votes: &[(i64, i64)]| confirmed([a, b], 1024, locks, votes, (14, 5));
        assert!(check(&locks, &sound));
        assert!(!check(&locks[..2], &sound));
        assert!(!check(&locks, &sound[..20]));
        assert!(!check(&[(24, 10), (27, 11), (28, 12)], &sound));
        let rev: Vec<_> = sound.iter().map(|&(x, y)| (y, x)).collect();
        assert!(!check(&locks, &rev));
        assert!(confirmed(
            [b, a],
            1024,
            &[(10, 24), (11, 26), (12, 28)],
            &rev,
            (5, 14)
        ));
    }
}

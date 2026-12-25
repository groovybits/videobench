//! Bounded repeat recovery for completed 4:5 conversions. A delivery cadence
//! locates holes. Only picture evidence can promote one copy into the map.
use crate::align::{Alignment, Reason};

const BYTES: usize = 3 * 32 * 32;
type Lock = (usize, usize, u32);

fn regular(pts: &[i64], start: usize, slots: usize) -> bool {
    let duration = i128::from(pts[start + slots]) - i128::from(pts[start]);
    (32_000..=500_000).contains(&duration)
        && pts[start..=start + slots].windows(2).all(|w| {
            let interval = i128::from(w[1]) - i128::from(w[0]);
            (interval * slots as i128 - duration).abs() <= 2_000 * slots as i128
        })
}

fn cycles(locks: &[Lock], slow: &[i64], fast: &[i64]) -> bool {
    // Three identical holes, with two uninterrupted steps between holes.
    // Check the clocks inside the holes too, including both end deliveries.
    let (i, j, _) = locks[0];
    for (k, &(x, y, _)) in locks.iter().enumerate() {
        let count = k.div_ceil(3);
        if (x, y) != (i + k + count, j + k + 2 * count) {
            return false;
        }
    }
    (0..5).all(|k| {
        let (x, y, _) = locks[k];
        let a = i128::from(slow[x + 4]) - i128::from(slow[x]);
        let b = i128::from(fast[y + 5]) - i128::from(fast[y]);
        (a - b).abs() <= 2_000 && regular(slow, x, 4) && regular(fast, y, 5)
    })
}

fn energy(a: &[u8], b: &[u8]) -> i64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| (i64::from(x) - i64::from(y)).pow(2))
        .sum()
}

// The residual of a blend points toward the donor. Require both deliveries to
// have little energy AND little projection along each motion vector. Summing
// Y, Cb and Cr without pooling also catches a different chroma cadence.
fn distinct(center: &[u8], copies: [&[u8]; 2], donor: &[u8], error: i64) -> bool {
    let mut motion = 0;
    let mut dot = [0_i64; 2];
    for (p, &v) in center.iter().enumerate() {
        let d = i64::from(donor[p]) - i64::from(v);
        motion += d * d;
        for n in 0..2 {
            dot[n] += d * (i64::from(copies[n][p]) - i64::from(v));
        }
    }
    motion >= 16 * BYTES as i64
        && error * 100 <= motion
        && dot.iter().all(|d| d.abs() * 400 <= motion)
}

fn agrees(a: &[u8], b: &[u8], i: usize, j: usize) -> bool {
    let slow = |n| &a[n * BYTES..(n + 1) * BYTES];
    let fast = |n| &b[n * BYTES..(n + 1) * BYTES];
    let center = slow(i);
    let copies = [fast(j), fast(j + 1)];
    let error = energy(center, copies[0]).max(energy(center, copies[1]));
    error <= BYTES as i64 / 2
        && energy(copies[0], copies[1]) <= BYTES as i64 / 4
        && [i - 1, i + 1]
            .into_iter()
            .all(|n| distinct(center, copies, slow(n), error))
}

pub(crate) fn recover(
    map: &mut Alignment,
    hashes: [&[Option<u64>]; 2],
    screens: [&[u8]; 2],
    clocks: [&[i64]; 2],
) -> Vec<[usize; 2]> {
    let reasons = [&map.left, &map.right];
    for n in 0..2 {
        let len = reasons[n].len();
        if !(11..=2048).contains(&len)
            || hashes[n].len() != len
            || clocks[n].len() != len
            || screens[n].len() != len * BYTES
            || clocks[n][0] == i64::MIN
            || clocks[n].windows(2).any(|t| t[1] <= t[0])
        {
            return Vec::new();
        }
    }
    let mut added = Vec::new();
    for s in 0..2 {
        let f = 1 - s;
        let locks: Vec<_> = map
            .pairs
            .iter()
            .map(|&(i, j, d)| if s == 0 { (i, j, d) } else { (j, i, d) })
            .collect();
        let mut eligible = vec![false; locks.len()];
        for (k, chunk) in locks.windows(8).enumerate() {
            if cycles(chunk, clocks[s], clocks[f]) {
                for offset in [0, 3, 6] {
                    eligible[k + offset] = true;
                }
            }
        }
        for (k, &(x, y, _)) in locks.iter().enumerate() {
            if !eligible[k] {
                continue;
            }
            let (i, j) = (x + 1, y + 1);
            if reasons[s][i] != Reason::Ambiguous
                || reasons[f][j] != Reason::Ambiguous
                || reasons[f][j + 1] != Reason::Ambiguous
            {
                continue;
            }
            let (Some(a), Some(b), Some(c)) = (hashes[s][i], hashes[f][j], hashes[f][j + 1]) else {
                continue;
            };
            let distance = (a ^ b).count_ones();
            if distance > 8
                || (a ^ c).count_ones() > 8
                || (b ^ c).count_ones() > 4
                || !agrees(screens[s], screens[f], i, j)
            {
                continue;
            }
            // Both copies must qualify. Take the first even in reverse order.
            added.push(if s == 0 {
                (i, j, distance)
            } else {
                (j, i, distance)
            });
        }
    }
    // No new match ever supplies evidence for another one.
    added.sort_unstable();
    if !added.is_empty() {
        for &(i, j, _) in &added {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
        }
        map.pairs.extend_from_slice(&added);
        map.pairs.sort_unstable();
    }
    added.into_iter().map(|(i, j, _)| [i, j]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use Reason::{Ambiguous, Matched};

    struct Example {
        map: Alignment,
        hashes: [Vec<Option<u64>>; 2],
        bytes: [Vec<u8>; 2],
        pts: [Vec<i64>; 2],
    }

    impl Example {
        fn new() -> Self {
            let mut map = Alignment {
                pairs: Vec::new(),
                left: vec![Ambiguous; 12],
                right: vec![Ambiguous; 15],
                resolved_left: Vec::new(),
            };
            let mut bytes = [vec![0; 12 * BYTES], vec![0; 15 * BYTES]];
            for j in 0..15 {
                let i = j / 5 * 4 + [0, 1, 1, 2, 3][j % 5];
                if i % 4 != 1 {
                    map.pairs.push((i, j, 0));
                    map.left[i] = Matched;
                    map.right[j] = Matched;
                }
                let v = (25 + (i % 4) * 50) as u8;
                bytes[0][i * BYTES..(i + 1) * BYTES].fill(v);
                bytes[1][j * BYTES..(j + 1) * BYTES].fill(v);
            }
            Self {
                map,
                bytes,
                hashes: [vec![Some(3); 12], vec![Some(3); 15]],
                pts: [
                    (0..12).map(|i| i * 1_001_000 / 24).collect(),
                    (0..15).map(|j| j * 1_001_000 / 30 + 77_000).collect(),
                ],
            }
        }

        fn run(&mut self) -> Vec<[usize; 2]> {
            recover(
                &mut self.map,
                [&self.hashes[0], &self.hashes[1]],
                [&self.bytes[0], &self.bytes[1]],
                [&self.pts[0], &self.pts[1]],
            )
        }
    }

    #[test]
    fn first_copy_only_in_either_order() {
        let mut x = Example::new();
        let old = x.map.pairs.clone();
        assert_eq!(x.run(), [[1, 1], [5, 6], [9, 11]]);
        assert!(old.iter().all(|p| x.map.pairs.contains(p)));
        assert!(x.run().is_empty());
        assert_eq!(x.map.right[7], Ambiguous);
        let mut y = Example::new();
        y.bytes.swap(0, 1);
        y.hashes.swap(0, 1);
        y.pts.swap(0, 1);
        std::mem::swap(&mut y.map.left, &mut y.map.right);
        for p in &mut y.map.pairs {
            std::mem::swap(&mut p.0, &mut p.1);
        }
        assert_eq!(y.run(), [[1, 1], [6, 5], [11, 9]]);
    }

    #[test]
    fn need_three_holes_and_locally_regular_clocks() {
        let mut short = Example::new();
        short.map.pairs.truncate(7);
        assert!(short.run().is_empty());
        for t in [i64::MIN, i64::MAX, 277_200, 285_000] {
            let mut x = Example::new();
            x.pts[1][7] = t;
            assert!(x.run().is_empty());
        }
        let mut x = Example::new();
        x.pts[0][0] = i64::MIN + 1;
        assert!(x.run().is_empty());
        let mut x = Example::new();
        x.pts[1].pop();
        assert!(x.run().is_empty());
        let mut x = Example::new();
        x.bytes[0].pop();
        assert!(x.run().is_empty());
    }

    #[test]
    fn both_copies_and_their_prior_warnings_matter() {
        for reason in [
            Reason::Conflict,
            Reason::ChromaConflict,
            Reason::PossibleMix,
            Reason::PossibleReplay,
            Reason::Flat,
            Reason::Distant,
        ] {
            let mut x = Example::new();
            x.map.right[7] = reason;
            assert_eq!(x.run(), [[1, 1], [9, 11]]);
            assert_eq!(x.map.right[7], reason);
        }
        let mut x = Example::new();
        x.hashes[1][2] = None;
        x.hashes[1][6] = Some(u64::MAX);
        x.map.left[9] = Reason::PossibleMix;
        assert!(x.run().is_empty());
    }

    #[test]
    fn cadence_cannot_rescue_a_mixture_or_flat_motion() {
        let mut x = Example::new();
        // Both copies have a weak residual toward the later source, confined
        // to one chroma plane. Its raw error passes the energy thresholds.
        x.bytes[1][BYTES + 2048..2 * BYTES].fill(76);
        x.bytes[1][2 * BYTES + 2048..3 * BYTES].fill(76);
        // A freeze lacks one distinct donor. The last twin has a foreign copy.
        x.bytes[0][4 * BYTES..5 * BYTES].fill(75);
        x.bytes[1][12 * BYTES..13 * BYTES].fill(90);
        assert!(x.run().is_empty());
    }
}

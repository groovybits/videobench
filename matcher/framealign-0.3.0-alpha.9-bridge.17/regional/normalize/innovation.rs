// SPDX-License-Identifier: LGPL-2.1-or-later
//! Same-clock recovery for a pair of bounded, complete files. A stationary
//! background or a persistent bug contributes no temporal evidence.
use super::{border, Data, Model, COLS, ROWS};
use crate::regional::{dimensions, guard, Mean64, Source, STRIDE};
type Lock = (usize, usize, u32);

#[derive(Default, Clone, Copy)]
struct Moments {
    n: i64,
    x: i64,
    y: i64,
    xx: i64,
    yy: i64,
    xy: i64,
}
impl Moments {
    fn push(&mut self, x: i64, y: i64) {
        self.n += 1;
        self.x += x;
        self.y += y;
        self.xx += x * x;
        self.yy += y * y;
        self.xy += x * y;
    }
    fn score(self, rms: i64) -> f64 {
        let Self {
            n,
            x,
            y,
            xx,
            yy,
            xy,
        } = self;
        let a = n * xx - x * x;
        let b = n * yy - y * y;
        if n < 64 || a.min(b) <= (rms * n).pow(2) {
            return 0.;
        }
        (n * xy - x * y) as f64 / ((a as f64) * (b as f64)).sqrt()
    }
}

// Corresponding 2x2 means in four independent quadrants. Each sample is
// stored as a sum, so a one-code-value change is four units here.
struct Sample {
    luma: Vec<i16>,
    cb: Vec<u8>,
    cr: Vec<u8>,
}
impl Sample {
    fn new(frame: &[u8], w: usize, h: usize, indices: &[usize]) -> Self {
        let mut out = Self {
            luma: Vec::with_capacity(indices.len()),
            cb: Vec::with_capacity(indices.len()),
            cr: Vec::with_capacity(indices.len()),
        };
        for &p in indices {
            let q = w * h + p / w / 2 * (w / 2) + (p % w) / 2;
            out.luma.push(
                [p, p + 1, p + w, p + w + 1]
                    .iter()
                    .map(|&i| i16::from(frame[i]))
                    .sum(),
            );
            out.cb.push(frame[q]);
            out.cr.push(frame[q + w * h / 4]);
        }
        out
    }
    fn spatial(&self, other: &Self) -> f64 {
        let mut s = Moments::default();
        for (&x, &y) in self.luma.iter().zip(&other.luma) {
            s.push(x.into(), y.into());
        }
        s.score(32)
    }
    fn consistent(&self, other: &Self) -> bool {
        if self.spatial(other) < 0.9 {
            return false;
        }
        for (a, b) in [(&self.cb, &other.cb), (&self.cr, &other.cr)] {
            let mut color = Moments::default();
            for (&x, &y) in a.iter().zip(b) {
                color.push(x.into(), y.into());
            }
            if color.x.abs_diff(color.y) > 14 * color.n as u64 || color.score(5) < 0. {
                return false;
            }
        }
        true
    }
}
fn lattice(w: usize, h: usize, model: &Model) -> (Vec<usize>, [usize; 4]) {
    let pitch = 2 * w.div_ceil(256).max(h.div_ceil(144));
    let mut idx = vec![];
    let mut ends = [0; 4];
    for (k, end) in ends.iter_mut().enumerate() {
        for y in (0..h / 2 - 1).step_by(pitch) {
            for x in (0..w / 2 - 1).step_by(pitch) {
                let u = if k % 2 == 0 { x } else { w - 2 - x };
                let v = if k < 2 { y } else { h - 2 - y };
                if v >= h / 6
                    && v + 2 <= h - h / 6
                    && u >= w / 16
                    && u + 2 <= w - w / 16
                    && !model.exclude[v * ROWS / h * COLS + u * COLS / w]
                {
                    idx.push(v * w + u);
                }
            }
        }
        *end = idx.len();
    }
    (idx, ends)
}
fn change(a: &[Sample], b: &[Sample], ends: [usize; 4]) -> (f64, usize) {
    let mut total = Moments::default();
    let mut votes = 0;
    let mut start = 0;
    for end in ends {
        let mut tile = Moments::default();
        for p in start..end {
            let x = i64::from(a[1].luma[p] - a[0].luma[p]);
            let y = i64::from(b[1].luma[p] - b[0].luma[p]);
            tile.push(x, y);
            total.push(x, y);
        }
        votes += usize::from(tile.score(2) > 0.30);
        start = end;
    }
    (total.score(2), votes)
}
fn same_clock(s: [Source<'_>; 2]) -> bool {
    let mut min = i128::MAX;
    let mut max = 0;
    for d in s {
        for t in d.times.windows(2) {
            let dt = i128::from(t[1]) - i128::from(t[0]);
            min = min.min(dt);
            max = max.max(dt);
        }
    }
    min >= 8000
        && max - min <= 1500
        && s[0].times.iter().zip(s[1].times).all(|(&x, &y)| {
            (i128::from(x) - i128::from(s[0].times[0]))
                .abs_diff(i128::from(y) - i128::from(s[1].times[0]))
                <= 1500
        })
}

/// Additional same-index proposals. Both directional searches must pick
/// the same time. Always merge through the caller's existing exclusion mask.
pub fn synchronous(s: [Source<'_>; 2], (w, h): (usize, usize), fixed: &[Lock]) -> Vec<Lock> {
    let n = s[0].times.len();
    if !(12..=256).contains(&n)
        || w < 96
        || h < 64
        || fixed.len() >= n
        || fixed.iter().any(|&(i, j, _)| i != j || i >= n)
        || s.iter().any(|d| {
            d.times.len() != n
                || d.times.contains(&i64::MIN)
                || dimensions(w, h, n) != Some(d.pictures.len())
                || d.thumbnails.len() != n * STRIDE
        })
        || !same_clock(s)
    {
        return vec![];
    }
    let data = Data { decks: s, w, h };
    let model = border(&data).unwrap_or_default();
    let (indices, ends) = lattice(w, h, &model);
    let [a, b] = s.map(|d| {
        d.pictures
            .chunks_exact(w * h * 3 / 2)
            .map(|p| Sample::new(p, w, h, &indices))
            .collect::<Vec<_>>()
    });
    let good: Vec<_> = (0..n).map(|i| a[i].consistent(&b[i])).collect();
    if good.iter().filter(|&&x| x).count() * 5 < n * 4 {
        return vec![];
    }
    // Motion alone can be dominated by a shared crawl. Demand a unique
    // fit to the program itself in both directions, independently of the clock.
    let mut winners = vec![false; n];
    for i in 0..n {
        let r = a[i].spatial(&b[i]);
        winners[i] = good[i]
            && (i.saturating_sub(2)..=(i + 2).min(n - 1)).all(|j| {
                i == j || (r > a[i].spatial(&b[j]) + 1e-6 && r > a[j].spatial(&b[i]) + 1e-6)
            });
    }
    if winners.iter().filter(|&&v| v).count() * 2 < n {
        return vec![];
    }
    let mut edges = vec![false; n - 1];
    for i in 0..n - 1 {
        if !(good[i] && good[i + 1]) {
            continue;
        }
        let (r, votes) = change(&a[i..], &b[i..], ends);
        if r < 0.35 || votes < 2 {
            continue;
        }
        edges[i] = r >= 0.55
            || (i.saturating_sub(2)..=(i + 2).min(n - 2)).all(|j| {
                j == i
                    || (r > change(&a[i..], &b[j..], ends).0 + 0.025
                        && r > change(&a[j..], &b[i..], ends).0 + 0.025)
            });
    }
    if edges.iter().filter(|&&x| x).count() * 3 < n - 1 {
        return vec![];
    }
    let [Some(left), Some(right)] = s.map(|d| guard::replay_mask(d.pictures, w, h)) else {
        return vec![];
    };
    let mean = Mean64::new();
    let hash = |d: Source<'_>, i: usize| {
        mean.raw(
            d.thumbnails[i * STRIDE..i * STRIDE + 1024]
                .try_into()
                .unwrap(),
        )
    };
    let mut done = vec![false; n];
    for &(i, _, _) in fixed {
        done[i] = true;
    }
    (0..n)
        .filter(|&i| {
            winners[i] && !done[i] && !left[i] && !right[i] && {
                let lo = if i == 0 { 0 } else { (i - 1).min(n - 3) };
                edges[lo] && edges[lo + 1] && winners[lo..lo + 3].iter().all(|&v| v)
            }
        })
        .map(|i| (i, i, (hash(s[0], i) ^ hash(s[1], i)).count_ones()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: usize = 112;
    const H: usize = 80;
    const N: usize = 20;
    const SIZE: usize = W * H * 3 / 2;
    fn reel(seed: u32, levels: bool, still: bool) -> Vec<u8> {
        let mut out = vec![128; SIZE * N];
        for (i, frame) in out.chunks_exact_mut(SIZE).enumerate() {
            let mut state = seed.wrapping_add(if still { 0 } else { i as u32 });
            for (j, x) in frame[..W * H].iter_mut().enumerate() {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                let v = 24 + ((state >> 24) % 184) as u8;
                *x = if j >= W * (H - 10) {
                    if (j + 3 * i) % 17 < 9 {
                        20
                    } else {
                        214
                    }
                } else if levels {
                    ((v as u16) * 4 / 5 + 30) as u8
                } else {
                    v
                };
            }
        }
        out
    }
    fn compare(a: &[u8], b: &[u8], offset: &[i64], fixed: &[Lock]) -> Vec<Lock> {
        let times: Vec<_> = (0..N).map(|i| i as i64 * 40_000).collect();
        let thumbnails = vec![0; N * STRIDE];
        let src = Source {
            pictures: a,
            thumbnails: &thumbnails,
            times: &times,
            sound: None,
        };
        synchronous(
            [
                src,
                Source {
                    pictures: b,
                    times: offset,
                    ..src
                },
            ],
            (W, H),
            fixed,
        )
    }
    fn clock() -> Vec<i64> {
        (0..N).map(|i| 12345 + i as i64 * 40_000).collect()
    }
    #[test]
    fn reciprocal_levels_keep_locks_and_endpoints() {
        let a = reel(271, false, false);
        let b = reel(271, true, false);
        for (x, y) in [(&a, &b), (&b, &a)] {
            let found = compare(x, y, &clock(), &[(1, 1, 4)]);
            assert_eq!(
                found,
                (0..N)
                    .filter(|&i| i != 1)
                    .map(|i| (i, i, 0))
                    .collect::<Vec<_>>()
            );
            assert!(compare(x, y, &clock(), &[(3, 4, 1)]).is_empty());
        }
    }
    #[test]
    fn matching_graphics_cannot_establish_program_motion() {
        let a = reel(74, false, true);
        assert!(compare(&a, &a, &clock(), &[]).is_empty());
        let x = reel(800, false, false);
        let y = reel(910, false, false);
        assert!(compare(&x, &y, &clock(), &[]).is_empty());
    }
    #[test]
    fn held_and_shifted_pictures_do_not_inherit_times() {
        let a = reel(55, false, false);
        let mut b = a.clone();
        b.copy_within(8 * SIZE..9 * SIZE, 9 * SIZE);
        let found = compare(&a, &b, &clock(), &[]);
        assert!(!found.is_empty());
        assert!(found.iter().all(|&(i, _, _)| !(8..=9).contains(&i)));
        b.rotate_right(SIZE);
        assert!(compare(&a, &b, &clock(), &[]).is_empty());
    }
    #[test]
    fn reject_clock_jump_bad_dimensions_and_truncated_data() {
        let a = reel(12, false, false);
        let mut t = clock();
        t[8] += 2000;
        assert!(compare(&a, &a, &t, &[]).is_empty());
        t[8] = i64::MAX;
        assert!(compare(&a, &a, &t, &[]).is_empty());
        assert!(compare(&a, &a[1..], &clock(), &[]).is_empty());
        assert!(compare(&a, &a, &clock()[1..], &[]).is_empty());
        assert_eq!(dimensions(usize::MAX - 1, H, N), None);
    }
}

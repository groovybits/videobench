// SPDX-License-Identifier: LGPL-2.1-or-later
//! Clock-supported recovery for a pair of bounded, complete files. A stationary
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
    displacement([&a[0], &a[1]], [&b[0], &b[1]], ends)
}
fn displacement(a: [&Sample; 2], b: [&Sample; 2], ends: [usize; 4]) -> (f64, usize) {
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
// Compare motion relative to the same two bookends for all rivals. Subtracting
// each deck's own background suppresses persistent encoding error. A rival
// cannot make its score look better by moving the bookends along with it.
fn residual(a: &[Sample], b: &[Sample], lo: usize, hi: usize, i: usize, j: usize) -> f64 {
    let centered = |deck: &[Sample], frame: usize, p: usize| {
        i64::from(2 * deck[frame].luma[p] - deck[lo].luma[p] - deck[hi].luma[p])
    };
    let mut m = Moments::default();
    for p in 0..a[i].luma.len() {
        m.push(centered(a, i, p), centered(b, j, p));
    }
    m.score(4)
}

// A weak single step in a compressed sequence can hide real motion. Require
// independent changes on both sides across at least two regions, then beat
// every nearby alternative in both directions. Never extend this to an end.
fn supported_center(a: &[Sample], b: &[Sample], ends: [usize; 4], good: &[bool], i: usize) -> bool {
    [4, 8].into_iter().any(|radius| {
        if i < radius || i + radius >= a.len() {
            return false;
        }
        let (lo, hi) = (i - radius, i + radius);
        if !good[lo] || !good[hi] {
            return false;
        }
        for j in [lo, hi] {
            let (r, votes) = displacement([&a[i], &a[j]], [&b[i], &b[j]], ends);
            if r < 0.35 || votes < 2 {
                return false;
            }
        }
        let r = residual(a, b, lo, hi, i, i);
        r >= 0.5
            && (i - 2..=i + 2).all(|j| {
                i == j
                    || (r > residual(a, b, lo, hi, i, j) + 0.005
                        && r > residual(a, b, lo, hi, j, i) + 0.005)
            })
    })
}

// Distant copies can be stronger than either neighbor. Screen the new
// centers against the entire bounded clip. Ties remain unpaired.
fn unique_center(a: &[Sample], b: &[Sample], i: usize) -> bool {
    let r = a[i].spatial(&b[i]);
    (0..a.len()).all(|j| {
        i.abs_diff(j) <= 2 || (r > a[i].spatial(&b[j]) + 1e-6 && r > a[j].spatial(&b[i]) + 1e-6)
    })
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

/// For unequal lengths, try 30/25 Hz conversion or preserved sparse timestamps. For equal lengths,
/// try same-index proposals first. An empty map may instead select one
/// monotone set of reciprocal field matches. Always merge through the
/// caller's existing exclusion mask.
pub fn synchronous(s: [Source<'_>; 2], (w, h): (usize, usize), fixed: &[Lock]) -> Vec<Lock> {
    if s[0].times.len() != s[1].times.len() {
        return rate_conversion(s, (w, h), fixed);
    }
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
    let found = diagonal(s, w, h, fixed);
    if found.is_empty() && fixed.is_empty() {
        return crate::regional::field_order::recover(s, (w, h));
    }
    found
}

fn diagonal(s: [Source<'_>; 2], w: usize, h: usize, fixed: &[Lock]) -> Vec<Lock> {
    let n = s[0].times.len();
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
    let wins = winners.iter().filter(|&&v| v).count();
    if wins * 3 < n {
        return vec![];
    }
    let mut edges = vec![false; n - 1];
    let mut forward = [0; 2];
    for i in 0..n - 1 {
        if !(good[i] && good[i + 1]) {
            continue;
        }
        let (r, votes) = change(&a[i..], &b[i..], ends);
        forward[i % 2] += usize::from(r > 0.2);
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
    let consecutive = wins * 2 >= n && edges.iter().filter(|&&x| x).count() * 3 >= n - 1;
    // A reversed field order can look synchronous every other step. Require
    // support on both parities before using a longer span.
    let longer = forward.into_iter().all(|count| count * 3 >= n - 1);
    if !consecutive && !longer {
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
                (consecutive
                    && edges[lo]
                    && edges[lo + 1]
                    && winners[lo..lo + 3].iter().all(|&v| v))
                    || (longer
                        && supported_center(&a, &b, ends, &good, i)
                        && unique_center(&a, &b, i))
            }
        })
        .map(|i| (i, i, (hash(s[0], i) ^ hash(s[1], i)).count_ones()))
        .collect()
}

// A 30 Hz step spans five ticks at 150 Hz, a 25 Hz step spans six.
// Accept only regular clocks, allowing 1 ms of timestamp rounding at each
// position. Clock offsets need not agree, and variable rates abstain.
fn regular_rate(t: &[i64], hz: i128) -> bool {
    t.iter().enumerate().all(|(i, &v)| {
        v != i64::MIN
            && ((i128::from(v) - i128::from(t[0])) * hz - i as i128 * 1_000_000).abs() <= hz * 1_000
    })
}

// A recording can preserve presentation times while skipping pictures.
// Express the shorter file on the longer file's regular clock. Check both
// individual steps and accumulated rounding to reject drift or clock resets.
// The origin is arbitrary. It will be established from the pictures.
fn sparse_grid(fast: &[i64], slow: &[i64]) -> Option<Vec<usize>> {
    if fast.contains(&i64::MIN) || slow.contains(&i64::MIN) {
        return None;
    }
    let span = i128::from(*fast.last()?) - i128::from(fast[0]);
    let periods = fast.len() as i128 - 1;
    if span < 8000 * periods || periods == 0 {
        return None;
    }
    let on_grid = |pts: i64, origin: i64, k: usize| {
        let elapsed = i128::from(pts) - i128::from(origin);
        (elapsed * periods - k as i128 * span).abs() <= 1500 * periods
    };
    if !fast
        .iter()
        .enumerate()
        .all(|(i, &t)| on_grid(t, fast[0], i))
    {
        return None;
    }
    let mut ticks = vec![0];
    let mut steps = [0; 2];
    for p in slow.windows(2) {
        let step = if on_grid(p[1], p[0], 1) {
            1
        } else if on_grid(p[1], p[0], 2) {
            2
        } else {
            return None;
        };
        let tick = ticks.last()? + step;
        if tick >= fast.len() || !on_grid(p[1], slow[0], tick) {
            return None;
        }
        ticks.push(tick);
        steps[step - 1] += 1;
    }
    // Isolated edits and constant clock conversions use other paths.
    steps.into_iter().all(|count| count >= 3).then_some(ticks)
}

// Require a majority of reciprocal picture matches at one offset, with
// neighboring matches across the short and long intervals independently.
// Neither the offset nor a time-grid position can create a pair.
fn sparse_phase(ticks: &[usize], peaks: &[(usize, usize)]) -> Option<i32> {
    let mut votes = std::collections::BTreeMap::new();
    for &(i, j) in peaks {
        *votes.entry(i as i32 - ticks[j] as i32).or_insert(0usize) += 1;
    }
    let (&phase, _) = votes.iter().find(|&(_, &v)| 5 * v >= 3 * ticks.len())?;
    let mut verified = vec![false; ticks.len()];
    for &(i, j) in peaks {
        verified[j] = i as i32 == ticks[j] as i32 + phase;
    }
    let mut steps = [0; 2];
    for j in 1..ticks.len() {
        if verified[j] && verified[j - 1] {
            steps[ticks[j] - ticks[j - 1] - 1] += 1;
        }
    }
    steps.into_iter().all(|count| count >= 2).then_some(phase)
}

fn rate_phase(n: usize, peaks: &[(usize, usize)]) -> Option<i32> {
    // The nearest fast frame is within two ticks of a slow instant.
    // Learn the unknown offset from reciprocal pictures. Require strong
    // support for each residue and a single admissible five-tick window.
    let tick = |i: usize, j: usize| 5 * i as i32 - 6 * j as i32;
    let mut votes = std::collections::BTreeMap::new();
    for &(i, j) in peaks {
        *votes.entry(tick(i, j)).or_insert(0usize) += 1;
    }
    let mut phases = votes.keys().copied().filter(|&phase| {
        let counts = [-2, -1, 0, 1, 2].map(|d| votes.get(&(phase + d)).copied().unwrap_or(0));
        counts.iter().all(|&k| 12 * k >= n) && counts.iter().sum::<usize>() * 5 >= 3 * n
    });
    let phase = phases.next()?;
    phases.next().is_none().then_some(phase)
}

fn rate_conversion(s: [Source<'_>; 2], (w, h): (usize, usize), fixed: &[Lock]) -> Vec<Lock> {
    if w < 96
        || h < 64
        || s.iter().any(|d| {
            let n = d.times.len();
            !(20..=256).contains(&n)
                || dimensions(w, h, n) != Some(d.pictures.len())
                || d.thumbnails.len() != n * STRIDE
        })
    {
        return vec![];
    }
    let flip = s[0].times.len() < s[1].times.len();
    let [fast, slow] = if flip { [s[1], s[0]] } else { s };
    let (m, n) = (fast.times.len(), slow.times.len());
    if fixed.len() >= n {
        return vec![];
    }
    let grid = if (5 * m).abs_diff(6 * n) <= 6
        && regular_rate(fast.times, 30)
        && regular_rate(slow.times, 25)
    {
        None
    } else if let Some(ticks) = sparse_grid(fast.times, slow.times) {
        Some(ticks)
    } else {
        return vec![];
    };
    let [Some(left), Some(right)] = [fast, slow].map(|d| guard::replay_mask(d.pictures, w, h))
    else {
        return vec![];
    };
    let frame_len = w * h * 3 / 2;
    let frame = |d: usize, i: usize| &[fast, slow][d].pictures[i * frame_len..(i + 1) * frame_len];
    let (idx, ends) = lattice(w, h, &Model::default());
    let [a, b] = [fast, slow].map(|d| {
        d.pictures
            .chunks_exact(w * h * 3 / 2)
            .map(|p| Sample::new(p, w, h, &idx))
            .collect::<Vec<_>>()
    });
    // Neither timestamps nor earlier accepted pairs nominate a winner.
    let scores: Vec<Vec<_>> = a
        .iter()
        .map(|x| b.iter().map(|y| x.spatial(y)).collect())
        .collect();
    let mut peaks = vec![];
    for (j, y) in b.iter().enumerate() {
        let i = (0..m)
            .max_by(|&i, &k| scores[i][j].total_cmp(&scores[k][j]))
            .unwrap();
        let r = scores[i][j];
        if !left[i]
            && !right[j]
            && r >= 0.95
            && a[i].consistent(y)
            && (0..m).all(|k| i == k || r > scores[k][j] + 1e-6)
            && (0..n).all(|k| j == k || r > scores[i][k] + 1e-6)
        {
            if crate::regional::conflict(frame(0, i), frame(1, j), w, h) {
                continue;
            }
            peaks.push((i, j));
        }
    }
    let phase = match &grid {
        Some(ticks) => sparse_phase(ticks, &peaks),
        None => rate_phase(n, &peaks),
    };
    let Some(phase) = phase else { return vec![] };
    let fits = |i: usize, j: usize| match &grid {
        Some(ticks) => i as i32 == ticks[j] as i32 + phase,
        None => (5 * i as i32 - 6 * j as i32).abs_diff(phase) <= 2,
    };
    let order = |i, j| if flip { (j, i) } else { (i, j) };
    if fixed.iter().any(|&(x, y, _)| {
        let (i, j) = order(x, y);
        i >= m || j >= n || !fits(i, j)
    }) {
        return vec![];
    }
    peaks.retain(|&(i, j)| fits(i, j));
    let mean = Mean64::new();
    let hash = |d: Source<'_>, i: usize| {
        mean.raw(
            d.thumbnails[i * STRIDE..i * STRIDE + 1024]
                .try_into()
                .unwrap(),
        )
    };
    let mut out = vec![];
    for &(i, j) in &peaks {
        let (x, y) = order(i, j);
        if fixed.iter().any(|&(u, v, _)| u == x || v == y) {
            continue;
        }
        // Corroborate the candidate's own motion against two nearby
        // independent pictures, with support in separate quadrants.
        let support = peaks
            .iter()
            .filter(|&&(p, q)| {
                if !(1..=8).contains(&q.abs_diff(j)) {
                    return false;
                }
                let (r, v) = displacement([&a[i], &a[p]], [&b[j], &b[q]], ends);
                r >= 0.5 && v >= 2
            })
            .nth(1)
            .is_some();
        if support {
            out.push((x, y, (hash(fast, i) ^ hash(slow, j)).count_ones()));
        }
    }
    out
}

#[cfg(test)]
mod rate_tests {
    use super::{rate_conversion, Lock, Source, STRIDE};
    const W: usize = 96;
    const H: usize = 64;
    const F: usize = W * H * 3 / 2;

    // Select nearby originals at a nonzero phase. The two clock origins
    // themselves are arbitrary, so no timestamp directly labels a picture.
    fn example(
        shift: i64,
        duplicate: bool,
        vfr: bool,
        reverse: bool,
        locks: &[Lock],
    ) -> (Vec<Lock>, Vec<Lock>) {
        let mut state = 12345u32;
        let mut a = vec![128; 36 * F];
        for f in a.chunks_exact_mut(F) {
            for p in &mut f[..W * H] {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                *p = 25 + ((state >> 24) % 180) as u8;
            }
        }
        let time: Vec<_> = (0..36).map(|i| i * 1_000_000i64 / 30).collect();
        let mut pts: Vec<_> = (0..30).map(|i| i * 40_000i64).collect();
        let mut b = vec![];
        let mut expected = vec![];
        for (j, &t) in pts.iter().enumerate() {
            let i = (0..time.len())
                .min_by_key(|&i| time[i].abs_diff(t + shift))
                .unwrap();
            b.extend_from_slice(&a[i * F..(i + 1) * F]);
            expected.push(if reverse { (j, i, 0) } else { (i, j, 0) });
        }
        if duplicate {
            b.copy_within(10 * F..11 * F, 11 * F);
        }
        if vfr {
            pts[12] += 3000;
        }
        pts.iter_mut().for_each(|v| *v += 8_000_000);
        let thumbs = vec![0; time.len() * STRIDE];
        let first = Source {
            pictures: &a,
            thumbnails: &thumbs,
            times: &time,
            sound: None,
        };
        let second = Source {
            pictures: &b,
            thumbnails: &thumbs[..pts.len() * STRIDE],
            times: &pts,
            sound: None,
        };
        let s = if reverse {
            [second, first]
        } else {
            [first, second]
        };
        (rate_conversion(s, (W, H), locks), expected)
    }

    #[test]
    fn learns_the_phase_and_keeps_existing_locks() {
        for reverse in [false, true] {
            for shift in [-7_000, 13_000] {
                let (found, mut expected) = example(shift, false, false, reverse, &[]);
                assert_eq!(found, expected);
                let lock = expected.remove(5);
                assert_eq!(example(shift, false, false, reverse, &[lock]).0, expected);
                assert!(example(shift, false, false, reverse, &[(4, 14, 0)])
                    .0
                    .is_empty());
            }
        }
    }
    #[test]
    fn clocks_cannot_override_variable_pacing_or_duplicate_pictures() {
        assert!(example(7_000, false, true, false, &[]).0.is_empty());
        let (found, mut expected) = example(7_000, true, false, false, &[]);
        expected.drain(10..12);
        assert_eq!(found, expected);
    }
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
    #[test]
    fn a_frame_between_two_held_neighbors_needs_its_own_evidence() {
        // Keep the center and the two longer transitions intact. Holding
        // each adjacent picture removes both three-frame witnesses.
        let a = reel(251, false, false);
        let mut b = reel(251, true, false);
        for (src, dst) in [(8, 9), (12, 11)] {
            b.copy_within(src * SIZE..(src + 1) * SIZE, dst * SIZE);
        }
        for (x, y) in [(&a, &b), (&b, &a)] {
            let result = compare(x, y, &clock(), &[(0, 0, 0)]);
            assert!(result.iter().any(|&(i, j, _)| (i, j) == (10, 10)));
            assert!(result
                .iter()
                .all(|&(i, j, _)| i == j && ![0, 8, 9, 11, 12].contains(&i)));
        }
        // A distant, exact copy is a stronger rival than this center.
        let mut repeated = b.clone();
        repeated[19 * SIZE..20 * SIZE].copy_from_slice(&a[10 * SIZE..11 * SIZE]);
        for (x, y) in [(&a, &repeated), (&repeated, &a)] {
            assert!(compare(x, y, &clock(), &[])
                .iter()
                .all(|&(i, j, _)| i != 10 && j != 10));
        }
        // The same clock and the same surroundings cannot complete an edit.
        b[10 * SIZE..11 * SIZE].copy_from_slice(&a[14 * SIZE..15 * SIZE]);
        for (x, y) in [(&a, &b), (&b, &a)] {
            assert!(compare(x, y, &clock(), &[])
                .iter()
                .all(|&(i, j, _)| i != 10 && j != 10));
        }
    }

    #[test]
    fn an_unchanging_background_does_not_supply_a_second_motion_vote() {
        let mut a = reel(23, false, true);
        let moving = reel(73, false, false);
        for i in 0..N {
            for y in H / 5..H / 2 {
                let offset = i * SIZE + y * W + W / 6;
                a[offset..offset + W / 4].copy_from_slice(&moving[offset..offset + W / 4]);
            }
        }
        assert!(compare(&a, &a, &clock(), &[]).is_empty());
    }
}

#[cfg(test)]
mod sparse_tests {
    use super::{sparse_grid, sparse_phase, synchronous, Lock, Source, STRIDE};

    const W: usize = 96;
    const H: usize = 64;
    const F: usize = W * H * 3 / 2;
    const TICKS: [usize; 24] = [
        0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18, 20, 21, 22, 24, 25, 26, 28, 29, 30,
    ];

    fn clocks() -> (Vec<i64>, Vec<i64>) {
        // Independent origins and millisecond rounding of a 30000/1001 clock.
        let stamp = |i: usize| ((i as i64 * 1001 + 15) / 30) * 1000;
        let fast = (0..36).map(|i| stamp(i) - 900_000).collect();
        let slow = TICKS.map(|i| stamp(i) + 8_071_000).to_vec();
        (fast, slow)
    }

    #[test]
    fn mixed_steps_allow_rounding_but_reject_drift_and_jumps() {
        let (fast, slow) = clocks();
        assert_eq!(sparse_grid(&fast, &slow).unwrap(), TICKS);
        assert!(sparse_grid(&fast, &fast[..24]).is_none());
        let mut jump = slow.clone();
        jump[10] += 4_000;
        assert!(sparse_grid(&fast, &jump).is_none());
        let mut drift = slow.clone();
        for (j, t) in drift.iter_mut().enumerate() {
            *t += j as i64 * 150;
        }
        assert!(sparse_grid(&fast, &drift).is_none());
        let mut irregular = fast.clone();
        irregular[11] += 4_000;
        assert!(sparse_grid(&irregular, &slow).is_none());
    }

    #[test]
    fn phase_needs_a_majority_and_support_across_both_step_sizes() {
        let peaks: Vec<_> = TICKS.iter().enumerate().map(|(j, i)| (i + 3, j)).collect();
        assert_eq!(sparse_phase(&TICKS, &peaks), Some(3));
        let short_only: Vec<_> = peaks.iter().copied().filter(|&(_, j)| j % 3 != 2).collect();
        assert_eq!(sparse_phase(&TICKS, &short_only), None);
        let split: Vec<_> = peaks.iter().map(|&(i, j)| (i + j / 12, j)).collect();
        assert_eq!(sparse_phase(&TICKS, &split), None);
    }

    #[test]
    fn sparse_matches_need_unique_pictures_and_respect_locks_in_both_orders() {
        let (fast, slow) = clocks();
        let mut a = vec![128; fast.len() * F];
        let mut state = 117u32;
        for frame in a.chunks_exact_mut(F) {
            for p in &mut frame[..W * H] {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                *p = 25 + ((state >> 24) % 180) as u8;
            }
        }
        // The first three fast pictures precede the shorter capture.
        let mut b = Vec::new();
        for i in TICKS {
            b.extend_from_slice(&a[(i + 3) * F..(i + 4) * F]);
        }
        let thumbs = vec![0; fast.len() * STRIDE];
        let check = |a: &[u8], b: &[u8], withheld: &[usize]| {
            let left = Source {
                pictures: a,
                times: &fast,
                thumbnails: &thumbs,
                sound: None,
            };
            let right = Source {
                pictures: b,
                times: &slow,
                thumbnails: &thumbs[..slow.len() * STRIDE],
                sound: None,
            };
            for reverse in [false, true] {
                let sources = if reverse {
                    [right, left]
                } else {
                    [left, right]
                };
                let pair = |i, j| if reverse { (j, i, 0) } else { (i, j, 0) };
                let mut expected: Vec<Lock> = TICKS
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| !withheld.contains(j))
                    .map(|(j, i)| pair(i + 3, j))
                    .collect();
                assert_eq!(synchronous(sources, (W, H), &[]), expected);
                let lock = expected.remove(1);
                assert_eq!(synchronous(sources, (W, H), &[lock]), expected);
                assert!(synchronous(sources, (W, H), &[pair(5, 1)]).is_empty());
            }
        };
        check(&a, &b, &[]);
        b.copy_within(5 * F..6 * F, 6 * F); // A held picture makes both copies ambiguous.
        b[12 * F..13 * F].copy_from_slice(&a[34 * F..35 * F]); // Unique but off phase.
        a.copy_within(27 * F..28 * F, 0); // A distant rival for slow picture 18.
        check(&a, &b, &[5, 6, 12, 18]);
    }
}

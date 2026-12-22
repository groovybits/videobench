// SPDX-License-Identifier: LGPL-2.1-or-later
//! A separate timeline of candidate offsets. A proposal is never a scored pair.
use crate::{
    align::{Alignment, Reason},
    features::Prepared,
    neighborhood, scenes,
};
use std::ops::Range;

pub(crate) const MAX: usize = 2048;
const STRIDE: usize = 3072;
const RADIUS: usize = 96;
const HALF: usize = 3;

#[derive(Clone, Copy)]
struct Rank {
    best: u32,
    next: u32,
    pos: usize,
}
impl Rank {
    const EMPTY: Self = Self {
        best: u32::MAX,
        next: u32::MAX,
        pos: 0,
    };
    fn offer(&mut self, cost: u32, j: usize) {
        if cost < self.best {
            self.next = self.best;
            self.best = cost;
            self.pos = j;
        } else if cost < self.next {
            self.next = cost;
        }
    }
    fn winner(&self) -> Option<usize> {
        (self.next != u32::MAX
            && self.best < 7 * 192 * 8
            && 50 * (self.next - self.best) > self.best)
            .then_some(self.pos)
    }
}

struct Lane<'a> {
    source: &'a Prepared,
    pixels: &'a [u8],
    shots: Vec<scenes::Shot>,
    shot: Vec<usize>,
}
fn view(source: &Prepared) -> scenes::Input<'_> {
    scenes::Input {
        hashes: &source.clip.hashes,
        colors: &source.colors,
    }
}
impl<'a> Lane<'a> {
    fn new(source: &'a Prepared, pixels: &'a [u8], shots: Vec<scenes::Shot>) -> Self {
        let mut shot = vec![0; source.colors.len()];
        for (k, s) in shots.iter().enumerate() {
            shot[s.start..s.end].fill(k);
        }
        Self {
            source,
            pixels,
            shots,
            shot,
        }
    }
    fn window(&self, i: usize, step: usize) -> bool {
        let s = &self.shots[self.shot[i]];
        !s.recurring && i >= s.start + HALF * step && i + HALF * step < s.end
    }
    fn frame(&self, i: usize) -> &'a [u8] {
        &self.pixels[i * STRIDE..(i + 1) * STRIDE]
    }
    fn triplet(&self, i: usize, step: usize) -> [&[u8]; 3] {
        std::array::from_fn(|n| self.frame(i + n * step - step))
    }
}

fn between(i: usize, j: usize, map: &Alignment) -> bool {
    let p = &map.pairs;
    let k = p.partition_point(|&(x, _, _)| x < i);
    (k == 0 || p[k - 1].1 < j) && (k == p.len() || (p[k].0 > i && p[k].1 > j))
}

fn distance(a: &crate::sadd::Color, b: &crate::sadd::Color) -> u32 {
    a.iter()
        .flatten()
        .zip(b.iter().flatten())
        .map(|(x, y)| u32::from(x.abs_diff(*y)))
        .sum()
}

// Search along diagonals with a seven-frame rolling sum. Every candidate
// competes against alternatives in both inputs, even when a rival is occupied.
fn scan(
    a: &Lane<'_>,
    b: &Lane<'_>,
    ranks: (&mut [Rank], &mut [Rank]),
    i: usize,
    j: usize,
    n: usize,
    [u, v]: [usize; 2],
) {
    let mut costs = [0; 7];
    let mut sum = 0;
    for d in 0..n {
        let slot = d % 7;
        let cost = distance(&a.source.colors[i + u * d], &b.source.colors[j + v * d]);
        sum = sum - costs[slot] + cost;
        costs[slot] = cost;
        if d >= 2 * HALF {
            let (x, y) = (i + u * (d - HALF), j + v * (d - HALF));
            if a.window(x, u) && b.window(y, v) {
                ranks.0[x].offer(sum, y);
                ranks.1[y].offer(sum, x);
            }
        }
    }
}

fn scan_range(
    a: &Lane<'_>,
    b: &Lane<'_>,
    ranks: (&mut [Rank], &mut [Rank]),
    x: Range<usize>,
    y: Range<usize>,
    remote: bool,
) {
    let r = if remote { 12 } else { RADIUS };
    for offset in -(r as isize)..=r as isize {
        let i = x.start + offset.max(0) as usize;
        let j = y.start + (-offset).max(0) as usize;
        let n = x.end.saturating_sub(i).min(y.end.saturating_sub(j));
        if n >= 7 && (!remote || i.abs_diff(j) > RADIUS) {
            scan(a, b, (&mut *ranks.0, &mut *ranks.1), i, j, n, [1, 1]);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Hint {
    pub i: usize,
    pub j: usize,
    pub tier: u32,
    pub scene: bool,
    pub distance: u32,
    pub evidence: neighborhood::Evidence,
}

// For stable 2:1 sampling, compare both phases in the faster stream. The
// offset is measured in fast ticks. A single periodic coincidence can win
// locally, so require a single offset supported by two thirds of all slow
// centers with a full seven-picture window. Do not extrapolate into edits.
fn steady_double(fast: &[i64], slow: &[i64]) -> bool {
    if slow.len() < 16 || fast.len() < 31 {
        return false;
    }
    let dt = i128::from(slow[1]) - i128::from(slow[0]);
    if !(8000..=500000).contains(&dt) {
        return false;
    }
    let stable = |clock: &[i64], scale: i128| {
        clock[0] != i64::MIN
            && clock.windows(2).all(|w| {
                let difference = i128::from(w[1]) - i128::from(w[0]);
                (difference * scale - dt).abs() <= 3000
            })
    };
    stable(fast, 2) && stable(slow, 1)
}

fn double_scan(
    fast: &Lane<'_>,
    slow: &Lane<'_>,
    left: &mut [Rank],
    right: &mut [Rank],
) -> Option<isize> {
    for offset in -(RADIUS as isize)..=RADIUS as isize {
        let j = ((-offset).max(0) as usize).div_ceil(2);
        let i = (offset + 2 * j as isize) as usize;
        let n = left
            .len()
            .saturating_sub(i)
            .div_ceil(2)
            .min(right.len().saturating_sub(j));
        if n >= 7 {
            scan(fast, slow, (left, right), i, j, n, [2, 1]);
        }
    }
    let mut votes = [0usize; 2 * RADIUS + 1];
    for (j, rank) in right.iter().enumerate() {
        if let Some(i) = rank.winner() {
            if left[i].winner() == Some(j) {
                votes[i + RADIUS - 2 * j] += 1;
            }
        }
    }
    let k = votes
        .iter()
        .position(|&count| 3 * count >= 2 * (right.len() - 6))?;
    Some(k as isize - RADIUS as isize)
}

pub(crate) fn suggest(
    left: &Prepared,
    right: &Prepared,
    raw: [&[u8]; 2],
    map: &Alignment,
    clocks: [&[i64]; 2],
) -> Vec<Hint> {
    let (n, m) = (left.colors.len(), right.colors.len());
    if n.min(m) < 7 || n.max(m) > MAX || raw[0].len() != n * STRIDE || raw[1].len() != m * STRIDE {
        return Vec::new();
    }
    let u = view(left);
    let v = view(right);
    let (mut x, mut y) = (u.shots(), v.shots());
    scenes::link(u, &mut x, v, &mut y);
    let a = Lane::new(left, raw[0], x);
    let b = Lane::new(right, raw[1], y);
    let mut l = vec![Rank::EMPTY; n];
    let mut r = vec![Rank::EMPTY; m];
    let valid_lengths = clocks[0].len() == n && clocks[1].len() == m;
    let ([u, v], offset) = if valid_lengths && steady_double(clocks[0], clocks[1]) {
        let Some(k) = double_scan(&a, &b, &mut l, &mut r) else {
            return Vec::new();
        };
        ([2, 1], Some(k))
    } else if valid_lengths && steady_double(clocks[1], clocks[0]) {
        let Some(k) = double_scan(&b, &a, &mut r, &mut l) else {
            return Vec::new();
        };
        ([1, 2], Some(-k))
    } else {
        scan_range(&a, &b, (&mut l, &mut r), 0..n, 0..m, false);
        for s in &a.shots {
            if let Some(k) = s.peer {
                let t = &b.shots[k];
                scan_range(
                    &a,
                    &b,
                    (&mut l, &mut r),
                    s.start..s.end,
                    t.start..t.end,
                    true,
                );
            }
        }
        ([1, 1], None)
    };
    let on_path =
        |i: usize, j: usize| offset.map_or(true, |k| (i * v) as isize - (j * u) as isize == k);
    if offset.is_some() && map.pairs.iter().any(|&(i, j, _)| !on_path(i, j)) {
        return Vec::new();
    }
    let wins = |i: usize, j: usize| l[i].winner() == Some(j) && r[j].winner() == Some(i);
    let mut out = Vec::new();
    for i in HALF..n - HALF {
        let Some(j) = l[i].winner() else {
            continue;
        };
        if !on_path(i, j)
            || map.left[i] != Reason::Ambiguous
            || map.right[j] != Reason::Ambiguous
            || !between(i, j, map)
        {
            continue;
        }
        if !(0..3).all(|d| wins(i + d * u - u, j + d * v - v)) {
            continue;
        }
        let (Some(ha), Some(hb)) = (left.clip.hashes[i], right.clip.hashes[j]) else {
            continue;
        };
        if (ha ^ hb).count_ones() > 8 || !coherent(&a, &b, i, j, [u, v]) {
            continue;
        }
        let region = neighborhood::measure(a.triplet(i, u), b.triplet(j, v), 32, 32);
        let tier = if region.neighborhood >= 3 && region.center >= 3 {
            4
        } else if region.neighborhood >= 2 {
            3
        } else if region.neighborhood >= 1 && region.whole >= 1 {
            2
        } else {
            1
        };
        let scene = a.shots[a.shot[i]].peer == Some(b.shot[j]);
        out.push(Hint {
            i,
            j,
            tier,
            scene,
            distance: (ha ^ hb).count_ones(),
            evidence: region,
        });
    }
    // Reject both participants in every inversion, without greedily preferring a direction.
    let mut max = 0;
    let mut ok = vec![true; out.len()];
    for (h, k) in out.iter().zip(&mut ok) {
        *k &= h.j >= max;
        max = max.max(h.j);
    }
    let mut min = m;
    for (h, k) in out.iter().zip(&mut ok).rev() {
        *k &= h.j <= min;
        min = min.min(h.j);
    }
    out.into_iter()
        .zip(ok)
        .filter_map(|(h, k)| k.then_some(h))
        .collect()
}
// Compare corresponding changes on all three planes. Check each of five
// centers against either one-tick displacement. Sum absolute projections,
// so opposite phase errors cannot cancel each other out.
fn coherent(a: &Lane<'_>, b: &Lane<'_>, i: usize, j: usize, [sa, sb]: [usize; 2]) -> bool {
    let (mut change, mut error, mut projection, mut motion) = (0i64, 0i64, 0i64, 0i64);
    let begin: [_; 7] = std::array::from_fn(|k| a.frame(i + k * sa - 3 * sa));
    let end: [_; 7] = std::array::from_fn(|k| b.frame(j + k * sb - 3 * sb));
    let mut prev = [0i64; 2];
    let mut next = [0i64; 2];
    let mut same = [0i64; 7];
    for k in 0..7 {
        let mut dot = 0i64;
        next.fill(0);
        for n in 0..STRIDE {
            let (x, y) = (i64::from(begin[k][n]), i64::from(end[k][n]));
            same[k] += (x - y) * (x - y);
            if k != 0 {
                let u = i64::from(begin[k - 1][n]);
                let v = i64::from(end[k - 1][n]);
                let dx = x - u;
                let dy = y - v;
                error += (dx - dy) * (dx - dy);
                change += (dx + dy) * (dx + dy);
                next[0] += (x - v) * (x - v);
                next[1] += (y - u) * (y - u);
                if k < 6 {
                    let vel = i64::from(begin[k + 1][n]) + i64::from(end[k + 1][n]) - u - v;
                    dot += vel * (y - x);
                    motion += vel * vel;
                }
            }
        }
        projection += dot.abs();
        if k >= 2 && 20 * same[k - 1] > 21 * prev[0].min(prev[1]).min(next[0]).min(next[1]) {
            return false;
        }
        prev = next;
    }
    change > 0 && motion > 0 && 8 * error <= change && 32 * projection <= motion
}

/// Review-only position, outside the quality map. All fields are unsigned
/// 32-bit values. A zero tier is a vacant entry in the optional C buffer.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
#[repr(C)]
pub struct GapHint {
    pub reference: u32,
    pub candidate: u32,
    pub distance: u32,
    pub tier: u32,
    pub scene_peer: u32,
    pub scope: u32,
    pub left_step: u32,
    pub right_step: u32,
    pub run: u32,
    pub phase_milli: u32,
    pub center_sad: u32,
    pub ring_sad: u32,
}

pub(crate) fn review(
    left: &Prepared,
    right: &Prepared,
    raw: [&[u8]; 2],
    map: &Alignment,
    clocks: [&[i64]; 2],
) -> Vec<GapHint> {
    let found = suggest(left, right, raw, map, clocks);
    describe(found, map, clocks)
}

pub(crate) fn describe(found: Vec<Hint>, map: &Alignment, clocks: [&[i64]; 2]) -> Vec<GapHint> {
    let mut path = map.pairs.clone();
    path.extend(found.iter().map(|h| (h.i, h.j, 0)));
    path.sort_unstable();
    let steps = crate::cadence::observe(&path, clocks[0], clocks[1]);
    found
        .into_iter()
        .map(|h| {
            let (i, j) = (h.i, h.j);
            let k = path.partition_point(|t| t.0 < i);
            let step = steps[k];
            let scope = match (map.pairs.first(), map.pairs.last()) {
                (Some(first), Some(last)) if i >= first.0 && i <= last.0 => 3,
                (Some(first), _) if i < first.0 => 1,
                (Some(_), _) => 2,
                _ => 0,
            };
            GapHint {
                reference: i as u32,
                candidate: j as u32,
                distance: h.distance,
                tier: h.tier,
                scene_peer: u32::from(h.scene),
                scope,
                left_step: step.left,
                right_step: step.right,
                run: step.run,
                phase_milli: h.evidence.phase as u32,
                center_sad: h.evidence.sad as u32,
                ring_sad: h.evidence.surrounding as u32,
            }
        })
        .collect()
}

pub(crate) fn append(data: &mut String, hints: &[GapHint]) {
    use std::fmt::Write;
    data.truncate(data.trim_end().len() - 1);
    data.push_str(",\n  \"gap_hints\":{\"scored\":false,\"fields\":[\"reference\",\"candidate\",\"distance\",\"tier\",\"scene_peer\",\"scope\",\"left_step\",\"right_step\",\"run\",\"phase_milli\",\"center_sad\",\"ring_sad\"],\"rows\":[");
    for (k, h) in hints.iter().enumerate() {
        if k != 0 {
            data.push(',');
        }
        write!(
            data,
            "{:?}",
            [
                h.reference,
                h.candidate,
                h.distance,
                h.tier,
                h.scene_peer,
                h.scope,
                h.left_step,
                h.right_step,
                h.run,
                h.phase_milli,
                h.center_sad,
                h.ring_sad
            ]
        )
        .unwrap();
    }
    data.push_str("]}\n}\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::{prepare, Config};

    fn clip(bytes: &[u8]) -> Prepared {
        prepare(
            bytes,
            MAX,
            Config {
                refine: true,
                color: true,
                mean64: true,
                texture: false,
                context: false,
                guard_chroma: false,
            },
        )
        .unwrap()
    }
    fn empty(n: usize, m: usize) -> Alignment {
        Alignment {
            pairs: vec![],
            resolved_left: vec![],
            left: vec![Reason::Ambiguous; n],
            right: vec![Reason::Ambiguous; m],
        }
    }
    fn panels() -> Vec<u8> {
        (0..30)
            .flat_map(|k| {
                (0..STRIDE).map(move |n| {
                    let (x, y) = (n % 32, (n / 32) % 32);
                    if n >= 1024 {
                        128
                    } else if x <= k && x + 4 > k {
                        215
                    } else {
                        32 + ((x / 3 + y / 4) % 3) as u8 * 40
                    }
                })
            })
            .collect()
    }

    #[test]
    fn independent_of_scoring_and_clocks() {
        let a = panels();
        let b = &a[4 * STRIDE..];
        let (x, y) = (clip(&a), clip(b));
        let mut map = empty(30, 26);
        let pts: Vec<_> = (0..30).map(|k| k * 40_000).collect();
        let hints = review(&x, &y, [&a, b], &map, [&pts, &pts[4..]]);
        assert!(
            !hints.is_empty()
                && hints
                    .iter()
                    .all(|h| h.reference == h.candidate + 4 && h.scope == 0)
        );
        assert!(hints.iter().any(|h| h.run > 0));
        assert!(map.pairs.is_empty());
        let missing = review(&x, &y, [&a, b], &map, [&[], &[]]);
        assert_eq!(hints.len(), missing.len());
        assert!(missing
            .iter()
            .all(|h| h.run == 0 && h.left_step == 0 && h.right_step == 0));
        for (a, b) in hints.iter().zip(&missing) {
            assert_eq!((a.reference, a.candidate), (b.reference, b.candidate));
        }
        map.left[hints[0].reference as usize] = Reason::PossibleMix;
        let filtered = suggest(&x, &y, [&a, b], &map, [&[], &[]]);
        assert!(filtered.iter().all(|h| h.i != hints[0].reference as usize));
    }

    #[test]
    fn ties_flat_and_short_inputs_do_not_establish_time() {
        let a = panels();
        let repeated = [a.as_slice(), a.as_slice()].concat();
        let (x, y) = (clip(&a), clip(&repeated));
        assert!(suggest(&x, &y, [&a, &repeated], &empty(30, 60), [&[], &[]]).is_empty());
        for n in [1, 6, 7, 8, 16] {
            let bytes = vec![125; STRIDE * n];
            let v = clip(&bytes);
            assert!(suggest(&v, &v, [&bytes, &bytes], &empty(n, n), [&[], &[]]).is_empty());
        }
    }
    #[test]
    fn check_sampling_clocks() {
        let fast: Vec<_> = (0..60).map(|k| k * 1001000 / 30).collect();
        let mut slow: Vec<_> = fast.iter().step_by(2).copied().collect();
        assert!(steady_double(&fast, &slow));
        assert!(!steady_double(&slow, &fast));
        slow[15] = slow[14];
        assert!(!steady_double(&fast, &slow));
        slow[15] = i64::MAX;
        assert!(!steady_double(&fast, &slow));
    }
    #[test]
    fn extreme_values_and_order_symmetry() {
        for (width, height) in [(128, 72), (32, 32)] {
            let a = vec![0; width * height * 3];
            let b = vec![255; width * height * 3];
            let x: [&[u8]; 3] = [&a, &b, &a];
            let y: [&[u8]; 3] = [&b, &a, &b];
            assert_eq!(
                neighborhood::measure(x, y, width, height),
                neighborhood::measure(y, x, width, height)
            );
            assert_eq!(neighborhood::measure(x, y, width, height).neighborhood, 0);
        }
    }
}

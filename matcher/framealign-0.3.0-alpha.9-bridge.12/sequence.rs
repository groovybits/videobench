//! Extend a confirmed sequence into a quiet interval. Two compatible matches
//! may nominate an offset. They cannot establish the center's identity.
use crate::align::{Alignment, Reason};
use crate::consensus::Diagonal;
use crate::refine::{Clip, Grid};
use crate::{exposure, mixture, sparse, window};

const REACH: usize = 18;
const NEAR: usize = 12;
// 256 sums of four samples, at most two gray levels RMS.
const MAX_ERROR: u64 = 256 * 4 * 4 * 2 * 2;

// Every cell is the sum of four gray samples. Keep integer errors so input
// order, ties and threshold boundaries have identical outcomes.
fn error(a: &Grid, b: &Grid) -> u64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| u64::from(x.abs_diff(y)).pow(2))
        .sum()
}

fn distinct(a: &Grid, b: &[Grid], j: usize, best: u64) -> bool {
    // Compression can favor a replay over the original by a clear margin.
    // A separate position that looks more like the query than either
    // immediate neighbor of the winner could be another copy.
    let adjacent = [j.checked_sub(1), j.checked_add(1)]
        .into_iter()
        .flatten()
        .filter_map(|v| b.get(v))
        .map(|grid| error(a, grid))
        .min()
        .unwrap_or(0)
        .min(MAX_ERROR);
    (j.saturating_sub(REACH)..=(j + REACH).min(b.len() - 1)).all(|v| {
        if v == j {
            return true;
        }
        let rival = error(a, &b[v]);
        20 * best < 19 * rival && (v.abs_diff(j) == 1 || rival > adjacent)
    })
}

#[derive(Default)]
struct Moments {
    x: i64,
    y: i64,
    xx: i64,
    yy: i64,
    xy: i64,
}
impl Moments {
    fn add(&mut self, x: i64, y: i64) {
        self.x += x;
        self.y += y;
        self.xx += x * x;
        self.yy += y * y;
        self.xy += x * y;
    }
    fn energy(&self) -> i64 {
        256 * self.xx - self.x * self.x
    }
    fn cross(&self) -> i64 {
        256 * self.xy - self.x * self.y
    }
    fn similar(&self) -> bool {
        // A uniform fade has no spatial signature.
        let b = 256 * self.yy - self.y * self.y;
        self.x * self.x <= 192 * self.xx
            && self.y * self.y <= 192 * self.yy
            && self.energy().min(b) >= 256 * 100
            && 10 * self.cross() >= self.energy() + b
    }
    fn small(&self, scale: i64, percent: i64) -> bool {
        self.energy() > 0 && 100 * scale * self.cross().abs() <= percent * self.energy()
    }
}

// Both individual transitions must agree. Measure the residual along each
// motion direction separately, then along the centered derivative before
// and after subtracting the residual predicted by the two neighbors.
fn in_phase(x: &[Grid], y: &[Grid]) -> bool {
    let mut raw = Moments::default();
    let mut corrected = Moments::default();
    let mut steps = [Moments::default(), Moments::default()];
    let mut shifts = [Moments::default(), Moments::default()];
    for n in 0..256 {
        let a = |t: usize| i64::from(x[t][n]);
        let b = |t: usize| i64::from(y[t][n]);
        let residual = b(1) - a(1);
        for (p, t) in [0, 2].into_iter().enumerate() {
            let dx = a(t) - a(1);
            let dy = b(t) - b(1);
            steps[p].add(dx, dy);
            shifts[p].add(dx + dy, residual);
        }
        let v = a(2) - a(0) + b(2) - b(0);
        raw.add(v, residual);
        corrected.add(v, 2 * residual - (b(0) - a(0)) - (b(2) - a(2)));
    }
    steps.iter().all(Moments::similar)
        && shifts.iter().all(|s| s.small(2, 15))
        && raw.small(4, 15)
        && corrected.small(2, 15)
}

// Both neighboring matches may be on one side. Require a second
// supporting offset within 18 frames. An equally close or closer
// conflicting match in either input, or one within three steps, vetoes it.
fn nominated(pairs: &[(usize, usize, u32)], at: usize, i: usize) -> Option<usize> {
    let mut candidate = None;
    let mut nearest = usize::MAX;
    for &(u, v, _) in &pairs[at.saturating_sub(1)..(at + 1).min(pairs.len())] {
        if i.abs_diff(u) < nearest {
            nearest = i.abs_diff(u);
            candidate = v.checked_add_signed(i as isize - u as isize);
        }
    }
    let j = candidate?;
    if nearest > NEAR {
        return None;
    }
    let mut votes = 0;
    // Inspect enough entries to cover the three-position veto even
    // if two closer matches both agree.
    let start = at.saturating_sub(3);
    for (k, &(u, v, _)) in pairs[start..(at + 3).min(pairs.len())].iter().enumerate() {
        let offset = u as isize - i as isize;
        if offset == v as isize - j as isize {
            if (at.saturating_sub(2)..at + 2).contains(&(k + start)) && i.abs_diff(u) <= REACH {
                votes += 1;
            }
        } else if i.abs_diff(u).min(j.abs_diff(v)) <= nearest.max(3) {
            return None;
        }
    }
    (votes >= 2).then_some(j)
}

pub(crate) fn recover(
    a: &Clip,
    b: &Clip,
    map: &mut Alignment,
    cutoff: u32,
    guard: bool,
) -> Vec<usize> {
    if map.pairs.len() < 2 || a.grids.len() < 3 || b.grids.len() < 3 {
        return vec![];
    }
    let path = Diagonal::new(a.grids.len(), b.grids.len(), &map.pairs);
    let (da, db) = (window::repeats(a), window::repeats(b));
    let (x, y) = (&a.grids, &b.grids);
    let mut extra = Vec::new();
    for i in 1..x.len() - 1 {
        if map.left[i] != Reason::Ambiguous || da[i].duplicate {
            continue;
        }
        let at = map.pairs.partition_point(|p| p.0 < i);
        let Some(j) = nominated(&map.pairs, at, i) else {
            continue;
        };
        if j == 0
            || j >= y.len() - 1
            || map.right[j] != Reason::Ambiguous
            || db[j].duplicate
            || map.pairs.partition_point(|p| p.1 < j) != at
        {
            continue;
        }
        let (Some(h), Some(g)) = (a.hashes[i], b.hashes[j]) else {
            continue;
        };
        let bits = (h ^ g).count_ones();
        let best = error(&x[i], &y[j]);
        if bits > cutoff
            || best > MAX_ERROR
            || !distinct(&x[i], y, j, best)
            || !distinct(&y[j], x, i, best)
            || !in_phase(&x[i - 1..=i + 1], &y[j - 1..=j + 1])
            || !sparse::synchronized(&a.traces, &b.traces, i, j)
        {
            continue;
        }
        if mixture::reason(x, y, i, j, Some(&path), guard, true).is_some()
            || exposure::suspect(x, y, i, j, &path)
            || sparse::suspect(&a.traces, &b.traces, i, j, &path, [&x[i], &y[j]])
        {
            continue;
        }
        extra.push((i, j, bits));
    }
    // Reject both sides of any crossing between simultaneous proposals.
    let mut found = vec![];
    let mut max = None;
    let mut blocked = vec![false; extra.len()];
    for (k, &(_, j, _)) in extra.iter().enumerate() {
        if max.is_some_and(|h| j <= h) {
            blocked[k] = true;
        }
        max = Some(max.unwrap_or(j).max(j));
    }
    let mut min = usize::MAX;
    for (k, &(_, j, _)) in extra.iter().enumerate().rev() {
        if j >= min {
            blocked[k] = true;
        }
        min = min.min(j);
    }
    // An isolated guess at the start of a weak blend can pass even
    // multi-frame phase checks. Require an adjacent, independently
    // qualified new center on this diagonal. Never use a vetoed vote.
    for (k, &(i, j, bits)) in extra.iter().enumerate() {
        let supported = |n: usize| {
            !blocked[n]
                && extra[n + 1].0 == extra[n].0 + 1
                && extra[n + 1].1 == extra[n].1 + 1
                && !blocked[n + 1]
        };
        if (k > 0 && supported(k - 1)) || (k + 1 < extra.len() && supported(k)) {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
            map.pairs.push((i, j, bits));
            map.resolved_left.push(i);
            found.push(i);
        }
    }
    if !found.is_empty() {
        map.pairs.sort_unstable();
        map.resolved_left.sort_unstable();
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    fn motion(n: usize) -> Vec<Grid> {
        (0..n)
            .map(|t| {
                let mut g = [256; 256];
                for (k, x) in g.iter_mut().enumerate() {
                    if k % 2 == 0 {
                        *x += t as u16 * 12;
                    } else {
                        *x -= t as u16 * 12;
                    }
                }
                g
            })
            .collect()
    }
    fn clip(g: Vec<Grid>) -> Clip {
        let frames: Vec<[u8; 1024]> = g
            .iter()
            .map(|grid| {
                std::array::from_fn(|n| {
                    let cell = (n / 64) * 16 + (n % 32) / 2;
                    (grid[cell] / 4) as u8
                })
            })
            .collect();
        Clip {
            hashes: vec![Some(0x5555555555555555); g.len()],
            grids: g,
            raw: vec![],
            traces: frames
                .windows(3)
                .map(|f| sparse::Trace::new(&f[0], &f[1], &f[2]))
                .collect(),
        }
    }
    fn map(n: usize, pairs: &[(usize, usize, u32)]) -> Alignment {
        let mut m = Alignment {
            left: vec![Reason::Ambiguous; n],
            right: vec![Reason::Ambiguous; n],
            pairs: pairs.to_vec(),
            resolved_left: vec![],
        };
        for &(i, j, _) in pairs {
            m.left[i] = Reason::Matched;
            m.right[j] = Reason::Matched;
        }
        m
    }
    #[test]
    fn nominations_have_a_fixed_reach_and_reject_competing_edits() {
        assert_eq!(nominated(&[(0, 10, 0), (1, 11, 0)], 2, 13), Some(23));
        assert_eq!(nominated(&[(0, 10, 0), (1, 11, 0)], 2, 14), None);
        assert_eq!(nominated(&[(0, 10, 0), (1, 11, 0), (4, 15, 0)], 2, 3), None);
        assert_eq!(nominated(&[(1, 9, 0)], 1, 3), None);
        assert_eq!(nominated(&[(1, 1, 0), (3, 4, 0)], 1, 2), None);
    }
    #[test]
    fn third_neighbor_can_veto_in_either_input() {
        assert_eq!(nominated(&[(7, 6, 0), (8, 8, 0), (9, 9, 0)], 3, 10), None);
        assert_eq!(nominated(&[(6, 7, 0), (8, 8, 0), (9, 9, 0)], 3, 10), None);
    }
    #[test]
    fn isolated_candidate_cannot_extend_a_run() {
        let a = clip(motion(9));
        let mut m = map(9, &[(0, 0, 0), (1, 1, 0)]);
        assert!(recover(&a, &a, &mut m, 8, true).is_empty());
        assert_eq!(m.pairs.len(), 2);
    }
    #[test]
    fn votes_are_never_chained_and_cannot_override_vetoes() {
        let a = clip(motion(18));
        let mut m = map(18, &[(0, 0, 0), (1, 1, 0)]);
        m.left[4] = Reason::Conflict;
        m.right[5] = Reason::PossibleMix;
        let found = recover(&a, &a, &mut m, 8, true);
        assert!(found.contains(&6) && found.contains(&13));
        assert!(!found.contains(&4) && !found.contains(&5) && !found.contains(&14));
        assert_eq!(m.left[4], Reason::Conflict);
        assert_eq!(m.right[5], Reason::PossibleMix);
        assert!(m
            .pairs
            .windows(2)
            .all(|t| t[0].0 < t[1].0 && t[0].1 < t[1].1));
    }
    #[test]
    fn compressed_replay_can_be_a_clear_but_nonunique_winner() {
        let sample = [128; 256];
        let mut target = [[160; 256]; 8];
        target[6] = [129; 256];
        let best = error(&sample, &target[6]);
        assert!(distinct(&sample, &target, 6, best));
        target[1] = [130; 256];
        // The winning error is only one quarter of the other copy's error.
        assert!(!distinct(&sample, &target, 6, best));
        target.reverse();
        assert!(!distinct(&sample, &target, 1, best));
        target[6] = [140; 256]; // Too far away in intensity to be a candidate.
        assert!(distinct(&sample, &target, 1, best));
    }
    #[test]
    fn require_independent_motion_and_a_clear_spatial_winner() {
        let a = motion(5);
        assert!(in_phase(&a, &a));
        let mut b = a.clone();
        for (v, w) in b[1].iter_mut().zip(&a[2]) {
            *v = (*v + *w) / 2;
        }
        assert!(!in_phase(&a, &b));
        assert!(!in_phase(&b, &a));
        assert!(!in_phase(
            &[[100; 256], [104; 256], [108; 256]],
            &[[100; 256], [104; 256], [108; 256]]
        ));
        assert!(!distinct(&a[0], &[a[0], a[1], a[0]], 0, 0));
    }
}

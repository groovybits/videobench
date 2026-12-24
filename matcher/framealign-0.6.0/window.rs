//! Two independent sliding searches. Time predicts where to look, never which
//! frame wins. Only reciprocal visual choices can become output matches.
use crate::align::{Alignment, Reason};
use crate::hash::SIDE;
use crate::refine::{Clip, Grid};
use std::collections::HashMap;

// Each grid cell sums four samples. Divide total L1 by PIXELS for gray levels.
const PIXELS: u32 = (SIDE * SIDE) as u32;
const LIMIT: u32 = 6 * PIXELS;
const LEAD: u32 = PIXELS * 32 / 100;

fn cost(x: &Grid, y: &Grid) -> u32 {
    x.iter()
        .zip(y)
        .map(|(a, b)| u32::from(a.abs_diff(*b)))
        .sum()
}

// Identical grids anywhere in one input make identity unknowable, even if
// tracking places one copy outside the current window. Keep this separate
// from the precaution against small encoding differences between neighbors.
#[derive(Clone, Copy, Default)]
pub(crate) struct Repetition {
    pub(crate) duplicate: bool,
    near: bool,
}

pub(crate) fn repeats(clip: &Clip) -> Vec<Repetition> {
    let mut seen = HashMap::new();
    let mut mask = vec![Repetition::default(); clip.hashes.len()];
    for (i, grid) in clip.grids.iter().enumerate() {
        if clip.hashes[i].is_none() {
            continue;
        }
        if let Some(other) = seen.insert(grid, i) {
            mask[i].duplicate = true;
            mask[other].duplicate = true;
        }
        if i > 0 && clip.hashes[i - 1].is_some() && cost(&clip.grids[i - 1], grid) < LEAD {
            mask[i].near = true;
            mask[i - 1].near = true;
        }
    }
    mask
}

#[derive(Clone, Copy)]
struct Hit {
    index: usize,
    best: u32,
    second: u32,
    bits: u32,
}

impl Hit {
    fn new() -> Self {
        Self {
            index: 0,
            best: u32::MAX,
            second: u32::MAX,
            bits: u32::MAX,
        }
    }

    fn add(&mut self, index: usize, score: u32, bits: u32) {
        if score < self.best {
            self.second = self.best;
            self.best = score;
            self.index = index;
            self.bits = bits;
        } else {
            self.second = self.second.min(score);
        }
    }

    fn clear(&self, lead: u32) -> bool {
        self.best != u32::MAX && (self.second == u32::MAX || self.second - self.best >= lead.max(1))
    }
}

#[derive(Clone, Copy)]
struct Proposal {
    image: Hit,
    hash: Hit,
    needs_run: bool,
    at_limit: bool,
}

fn scan(
    a: &Clip,
    b: &Clip,
    radius: usize,
    search: usize,
    cutoff: u32,
    blocked: &[Repetition],
    hints: &[Option<usize>],
) -> (Vec<Option<Proposal>>, Vec<Reason>) {
    let mut picks: Vec<Option<Proposal>> = vec![None; a.hashes.len()];
    let mut reasons = vec![Reason::Distant; a.hashes.len()];
    let mut center = 0usize;
    let mut locked = false;
    let mut resume = 0usize;
    let probe = |i: usize,
                 center: usize,
                 width: usize,
                 previous: std::ops::Range<usize>,
                 image: &mut Hit,
                 bits: &mut Hit| {
        let start = center.saturating_sub(width);
        let stop = center
            .saturating_add(width)
            .saturating_add(1)
            .min(b.hashes.len());
        if let Some(hash) = a.hashes[i] {
            for j in start..stop {
                if previous.contains(&j) {
                    continue;
                }
                let Some(other) = b.hashes[j] else { continue };
                let distance = (hash ^ other).count_ones();
                bits.add(j, distance, distance);
                // Even blocked and out-of-cutoff frames compete as runners-up.
                image.add(j, cost(&a.grids[i], &b.grids[j]), distance);
            }
        }
        start..stop
    };
    let valid_hit = |image: Hit| {
        image.best <= LIMIT
            && image.bits <= cutoff
            && image.clear(LEAD)
            && !blocked[image.index].duplicate
            && !blocked[image.index].near
    };
    let hint = |i: usize, center: usize| {
        hints
            .get(i)
            .copied()
            .flatten()
            .filter(|j| center.abs_diff(*j) > search)
    };
    for (i, hash) in a.hashes.iter().enumerate() {
        if let Some(j) = hint(i, center) {
            center = j;
            locked = false;
        }
        let mut image = Hit::new();
        let mut bits = Hit::new();
        let mut width = if locked { radius } else { search };
        let mut previous = 0..0;
        loop {
            let range = probe(i, center, width, previous, &mut image, &mut bits);
            let valid = valid_hit(image);
            // Hold a proven diagonal only across one or two uncertain pictures.
            // Look ahead without steering the scan. If the prediction never
            // resumes, recover here, at the first miss, including at EOF.
            let expand = width < search && (!valid || image.index != center);
            if expand {
                // An exact challenger may be part of a crossing. Send it
                // through the ordinary reciprocal and ordering checks.
                if i >= resume
                    && (image.best != 0 || image.bits != 0)
                    && i >= 2
                    && (1..=2).all(|d| {
                        picks[i - d].is_some_and(|p| !p.needs_run && p.image.index + d == center)
                    })
                {
                    for d in 1..=2 {
                        let (k, j) = (i + d, center + d);
                        if k >= a.hashes.len() || j >= b.hashes.len() || hint(k, j).is_some() {
                            break;
                        }
                        let mut next = Hit::new();
                        probe(k, j, radius, 0..0, &mut next, &mut Hit::new());
                        if valid_hit(next) && next.index == j {
                            resume = k;
                            break;
                        }
                        // Two misses can hide an insertion plus a deletion.
                        // Preserve a possible match within that short gap.
                        if (next.best == 0 && next.bits == 0)
                            || (d == 1
                                && ((valid && image.index == j)
                                    || (valid_hit(next) && next.index == center)))
                        {
                            break;
                        }
                    }
                }
                if i < resume {
                    reasons[i] = if hash.is_none() {
                        Reason::Flat
                    } else if bits.best <= cutoff {
                        Reason::Ambiguous
                    } else {
                        Reason::Distant
                    };
                    break;
                }
            }
            if hash.is_none() {
                reasons[i] = Reason::Flat;
                locked = false;
                break;
            }
            // Check for an edit before changing the offset. A near neighbor
            // inside the narrow window can hide a better hit beyond it.
            if expand {
                previous = range;
                width = search;
                continue;
            }
            if bits.best <= cutoff && bits.best != u32::MAX {
                reasons[i] = Reason::Ambiguous;
            }
            locked = valid;
            if valid {
                picks[i] = Some(Proposal {
                    image,
                    hash: bits,
                    needs_run: false,
                    at_limit: image.index.abs_diff(center) == search
                        && (image.best != 0 || image.bits != 0),
                });
                // Keep a lone off-center proposal for reciprocal checking, but do
                // not let a single plausible picture move the recovery search.
                let backed = i > 0
                    && picks[i - 1]
                        .is_some_and(|prev| !prev.needs_run && prev.image.index + 1 == image.index);
                if image.index == center || backed {
                    center = image.index;
                } else {
                    locked = false;
                }
            } else if image.best == 0 && image.bits == 0 && !blocked[image.index].duplicate {
                // Preserve a unique exact hit for reciprocal verification only.
                // It cannot lock the window or steer the next search.
                picks[i] = Some(Proposal {
                    image,
                    hash: bits,
                    needs_run: true,
                    at_limit: false,
                });
            }
            break;
        }
        center = center.saturating_add(1);
    }
    (picks, reasons)
}

#[cfg(test)]
pub fn track(
    a: &Clip,
    b: &Clip,
    radius: usize,
    search: usize,
    cutoff: u32,
    margin: u32,
) -> Alignment {
    track_with_relock(a, b, radius, search, cutoff, margin, Recovery::Local)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Recovery {
    Local,
    Sequence,
    Exact,
}

pub fn track_with_relock(
    a: &Clip,
    b: &Clip,
    radius: usize,
    search: usize,
    cutoff: u32,
    margin: u32,
    relock: Recovery,
) -> Alignment {
    let search = search.max(radius);
    let (ra, rb) = (repeats(a), repeats(b));
    let [hints_a, hints_b] = if relock != Recovery::Local {
        crate::recovery::paired_centers(a, b, &ra, &rb, relock == Recovery::Exact)
    } else {
        Default::default()
    };
    let (forward, mut left) = scan(a, b, radius, search, cutoff, &rb, &hints_a);
    let (reverse, mut right) = scan(b, a, radius, search, cutoff, &ra, &hints_b);
    let mutual = |i: usize| {
        let p = forward[i]?;
        let q = reverse[p.image.index]?;
        (q.image.index == i).then_some((p, q))
    };
    // Both bounded scans must have found the same unique, non-flat pictures.
    // Require three consecutive exact pairs on one diagonal, including the
    // candidate. An edit, duplicate or hash mismatch breaks the run.
    let exact = |i: usize| {
        let (p, _) = mutual(i)?;
        (p.image.best == 0 && p.image.bits == 0).then_some(p.image.index)
    };
    let mut in_run = vec![false; forward.len()];
    for i in 2..forward.len() {
        let Some(j) = exact(i - 2) else { continue };
        if exact(i - 1) == Some(j + 1) && exact(i) == Some(j + 2) {
            in_run[i - 2..=i].fill(true);
        }
    }
    let ordinary = |i: usize| mutual(i).filter(|(p, q)| !p.needs_run && !q.needs_run);
    let mut pairs = Vec::new();
    let mut resolved_left = Vec::new();
    let mut high = 0;
    for (i, reason) in left.iter_mut().enumerate() {
        let Some((p, q)) = mutual(i) else { continue };
        let j = p.image.index;
        let by_hash =
            p.hash.index == j && q.hash.index == i && p.hash.clear(margin) && q.hash.clear(margin);
        let error = p.image.best;
        let lead = p.image.second.min(q.image.second) - error;
        // A noisy or narrowly separated proposal also needs independent,
        // reciprocal observations on the same diagonal within six frames.
        let strong = error <= PIXELS * 3 / 2 && (by_hash || lead >= (2 * error).max(PIXELS / 2));
        if !in_run[i] && (p.needs_run || q.needs_run) {
            continue;
        }
        // When the true offset is beyond recovery range, two consecutive
        // boundary hits can both be one picture early. Wait for an interior
        // observation of the same offset after the search has recentered.
        if p.at_limit || q.at_limit {
            let mut neighbors = i.saturating_sub(6)..(i + 7).min(forward.len());
            if !neighbors.any(|k| {
                ordinary(k)
                    .is_some_and(|(r, s)| !r.at_limit && !s.at_limit && r.image.index + i == j + k)
            }) {
                continue;
            }
        }
        if !in_run[i] && !strong {
            let required = if error > 3 * PIXELS { 2 } else { 1 };
            let neighbors = i.saturating_sub(6)..(i + 7).min(forward.len());
            let support = neighbors
                .filter(|&k| k != i && ordinary(k).is_some_and(|(r, _)| r.image.index + i == j + k))
                .count();
            if support < required {
                continue;
            }
        }
        if lead < 3 * error && crate::temporal::phase_veto(a, b, i, j, lead * 2 < error) {
            continue;
        }
        *reason = if j < high {
            Reason::Conflict
        } else {
            Reason::Matched
        };
        high = high.max(j);
        pairs.push((i, j, p.image.bits));
        if !by_hash {
            resolved_left.push(i);
        }
    }
    // Both participants of each crossing are unsafe, including nested ones.
    let mut low = usize::MAX;
    for &(i, j, _) in pairs.iter().rev() {
        if j > low {
            left[i] = Reason::Conflict;
        }
        low = low.min(j);
        right[j] = left[i];
    }
    pairs.retain(|&(i, _, _)| left[i] == Reason::Matched);
    resolved_left.retain(|&i| left[i] == Reason::Matched);
    Alignment {
        pairs,
        resolved_left,
        left,
        right,
    }
}

/// Review-only suggestions between two independent accepted pairs. Never
/// feed these back into tracking, scoring or the count of matched pictures.
pub(crate) fn likely_pairs(
    [a, b]: [&Clip; 2],
    [ta, tb]: [&[i64]; 2],
    map: &Alignment,
    cutoff: u32,
    radius: usize,
) -> Vec<[usize; 3]> {
    let mut rows = Vec::new();
    if map.pairs.len() < 2
        || a.hashes.len() != ta.len()
        || b.hashes.len() != tb.len()
        || a.grids.len() != ta.len()
        || b.grids.len() != tb.len()
    {
        return rows;
    }
    let ra = repeats(a);
    let rb = repeats(b);
    // Use the ordinary competitor window around the predicted partner.
    // Even a claimed or flat neighbor can contradict a weak suggestion.
    let unique = |picture: &Grid, deck: &Clip, j: usize, best: u32| {
        let start = j.saturating_sub(radius);
        let end = (j + radius + 1).min(deck.grids.len());
        (start..end).all(|k| k == j || cost(picture, &deck.grids[k]) > best)
    };
    for anchors in map.pairs.windows(2) {
        let (l, r, _) = anchors[0];
        let (u, v, _) = anchors[1];
        if u <= l + 1 || v <= r + 1 || u - l != v - r {
            continue;
        }
        // A single clock discontinuity, competing identity or rejected
        // picture stops the whole run. Use extended precision for signed PTS.
        let offset = |i: usize, j: usize| i128::from(ta[i]) - i128::from(tb[j]);
        let consistent = (1..=u - l).all(|d| {
            let (i, j) = (l + d, r + d);
            let step = (i128::from(ta[i]) - i128::from(ta[i - 1]))
                .min(i128::from(tb[j]) - i128::from(tb[j - 1]));
            step > 0 && 4 * (offset(i, j) - offset(l, r)).abs() < step
        });
        if !consistent {
            continue;
        }
        let checkpoint = rows.len();
        for d in 1..u - l {
            let (i, j) = (l + d, r + d);
            let (Some(ha), Some(hb)) = (a.hashes[i], b.hashes[j]) else {
                rows.truncate(checkpoint);
                break;
            };
            let bits = (ha ^ hb).count_ones();
            let best = cost(&a.grids[i], &b.grids[j]);
            if map.left[i] != Reason::Ambiguous
                || map.right[j] != Reason::Ambiguous
                || ra[i].duplicate
                || rb[j].duplicate
                || bits > cutoff
                || best > LIMIT
                || !unique(&a.grids[i], b, j, best)
                || !unique(&b.grids[j], a, i, best)
            {
                rows.truncate(checkpoint);
                break;
            }
            rows.push([i, j, bits as usize]);
        }
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(cells: &[u16]) -> Clip {
        Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: vec![Some(0); cells.len()],
            grids: cells.iter().map(|&v| [v; SIDE * SIDE / 4]).collect(),
        }
    }

    #[test]
    fn likely_review_never_scores_or_overwrites_a_gap() {
        use Reason::{Ambiguous, Conflict, Matched};
        let a = clip(&[100, 110, 120, 130]);
        let mut b = clip(&[99, 109, 118, 129]);
        let pts = [0, 40000, 80000, 120000];
        let mut map = Alignment {
            pairs: vec![(0, 0, 0), (3, 3, 0)],
            resolved_left: vec![],
            left: vec![Matched, Ambiguous, Ambiguous, Matched],
            right: vec![Matched, Ambiguous, Ambiguous, Matched],
        };
        let inspect =
            |b: &Clip, t: &[i64], m: &Alignment| likely_pairs([&a, b], [&pts, t], m, 8, 4);
        assert_eq!(inspect(&b, &pts, &map), [[1, 1, 0], [2, 2, 0]]);
        assert_eq!(map.pairs.len(), 2);
        assert_eq!(map.left[1], Ambiguous);
        assert!(inspect(&b, &[0, 40000, 120000, 160000], &map).is_empty());
        assert!(inspect(&b, &[], &map).is_empty());
        map.right[2] = Conflict;
        assert!(inspect(&b, &pts, &map).is_empty());
        map.right[2] = Ambiguous;
        b.hashes[2] = Some(0xffff);
        assert!(inspect(&b, &pts, &map).is_empty());
        assert!(inspect(&clip(&[99, 109, 109, 129]), &pts, &map).is_empty());
        assert!(inspect(&clip(&[99, 118, 109, 129]), &pts, &map).is_empty());
        map.pairs[1].1 = 2;
        assert!(inspect(&clip(&[99, 109, 118, 129]), &pts, &map).is_empty());
    }

    #[test]
    fn slow_motion_with_tied_hashes_matches_every_unique_exact_picture() {
        let a = clip(&(100..292).collect::<Vec<_>>());
        let result = track(&a, &a, 4, 96, 8, 4);
        assert_eq!(
            result.pairs,
            (0..192).map(|i| (i, i, 0)).collect::<Vec<_>>()
        );
        assert_eq!(result.resolved_left, (0..192).collect::<Vec<_>>());
    }

    #[test]
    fn short_runs_do_not_bridge_an_edit_or_a_changed_picture() {
        let a = clip(&[100, 101, 102, 103, 104]);
        let mut b = clip(&[100, 101, 102, 103, 104]);
        b.hashes[2] = Some(1);
        assert!(track(&a, &b, 1, 3, 8, 4).pairs.is_empty());
        b.hashes[2] = None;
        let flat = track(&a, &b, 1, 3, 8, 4);
        assert!(flat.pairs.is_empty());
        assert_eq!(flat.right[2], Reason::Flat);
        b.hashes[2] = Some(0);
        b.grids[2][0] += 1;
        assert!(track(&a, &b, 1, 3, 8, 4).pairs.is_empty());
        let gap = clip(&[100, 101, 103, 104]);
        assert!(track(&a, &gap, 1, 3, 8, 4).pairs.is_empty());
        assert!(track(&gap, &a, 1, 3, 8, 4).pairs.is_empty());
    }

    #[test]
    fn exact_runs_obey_search_bounds_and_global_grid_uniqueness() {
        let a = clip(&[100, 101, 102]);
        let b = clip(&[500, 600, 700, 100, 101, 102]);
        assert!(track(&a, &b, 1, 2, 8, 4).pairs.is_empty());
        assert_eq!(
            track(&a, &b, 1, 3, 8, 4).pairs,
            [(0, 3, 0), (1, 4, 0), (2, 5, 0)]
        );
        let duplicate = clip(&[100, 101, 102, 400, 500, 101]);
        assert!(track(&a, &duplicate, 1, 1, 8, 4).pairs.is_empty());
        assert!(track(&duplicate, &a, 1, 1, 8, 4).pairs.is_empty());
    }

    #[test]
    fn crossing_exact_runs_reject_both_sides() {
        let a = clip(&[100, 101, 102, 300, 301, 302]);
        let b = clip(&[300, 301, 302, 100, 101, 102]);
        let result = track(&a, &b, 1, 3, 8, 4);
        assert!(result.pairs.is_empty());
        assert!(result.resolved_left.is_empty());
        assert_eq!(result.left, [Reason::Conflict; 6]);
        assert_eq!(result.right, [Reason::Conflict; 6]);
    }

    #[test]
    fn held_predictions_do_not_assign_a_flat_or_off_center_challenger() {
        let mut a = clip(&[100, 200, 300, 511, 500, 600, 700]);
        let b = clip(&[100, 200, 300, 900, 500, 600, 700]);
        for blanks in 0..=1 {
            if blanks == 1 {
                a.hashes[2] = None;
            }
            let (proposals, reasons) = scan(&a, &b, 1, 5, 8, &repeats(&b), &[]);
            assert!(proposals[3].is_none());
            assert_eq!(reasons[3], Reason::Ambiguous);
            if blanks == 1 {
                assert_eq!(reasons[2], Reason::Flat);
            }
            assert_eq!(proposals[4].unwrap().image.index, 4);
            let expected = (0..7)
                .filter(|&i| i != 3 && !(blanks == 1 && i == 2))
                .map(|i| (i, i, 0))
                .collect::<Vec<_>>();
            assert_eq!(track(&a, &b, 1, 5, 8, 4).pairs, expected);
            assert_eq!(track(&b, &a, 1, 5, 8, 4).pairs, expected);
        }
    }

    #[test]
    fn opposing_edits_can_leave_a_real_shifted_pair_inside_two_misses() {
        let a = clip(&[100, 200, 300, 400, 500, 600]);
        let b = clip(&[100, 200, 800, 301, 500, 600]);
        assert_eq!(
            track(&a, &b, 1, 4, 8, 4).pairs,
            [(0, 0, 0), (1, 1, 0), (2, 3, 0), (4, 4, 0), (5, 5, 0)]
        );
        assert_eq!(
            track(&b, &a, 1, 4, 8, 4).pairs,
            [(0, 0, 0), (1, 1, 0), (3, 2, 0), (4, 4, 0), (5, 5, 0)]
        );
    }

    #[test]
    fn persistent_edit_recovers_at_first_miss_even_near_the_tail() {
        for n in 3..=8 {
            let a = clip(&[100, 200, 300, 400, 500, 600, 700, 800][..n]);
            let b = clip(&[100, 200, 35, 45, 300, 400, 500, 600, 700, 800][..n + 2]);
            let want = (0..n)
                .map(|i| (i, if i < 2 { i } else { i + 2 }, 0))
                .collect::<Vec<_>>();
            assert_eq!(track(&a, &b, 1, 5, 8, 4).pairs, want);
            let rev = want.iter().map(|&(i, j, d)| (j, i, d)).collect::<Vec<_>>();
            assert_eq!(track(&b, &a, 1, 5, 8, 4).pairs, rev);
        }
    }

    #[test]
    fn distant_sequence_hint_preempts_a_pending_hold() {
        let a = clip(&[100, 200, 300, 400, 500, 600, 700]);
        let b = clip(&[100, 200, 30, 416, 510, 620, 710, 50, 400, 500, 600, 700]);
        let hints = [None, None, None, Some(8)];
        let (found, _) = scan(&a, &b, 1, 3, 8, &repeats(&b), &hints);
        for (i, pick) in found.iter().enumerate().skip(3) {
            assert_eq!(pick.unwrap().image.index, i + 5);
        }
    }

    #[test]
    fn shifts_follow_the_last_offset_and_expand_on_edits() {
        let a = clip(&[100, 200, 300, 400, 500, 600, 700, 800]);
        let b = clip(&[20, 40, 100, 200, 60, 80, 120, 300, 400, 700, 800]);
        let result = track(&a, &b, 1, 3, 8, 4);
        assert_eq!(
            result.pairs,
            [
                (0, 2, 0),
                (1, 3, 0),
                (2, 7, 0),
                (3, 8, 0),
                (6, 9, 0),
                (7, 10, 0)
            ]
        );
        assert_eq!(result.resolved_left, [0, 1, 2, 3, 6, 7]);
        let reverse = track(&b, &a, 1, 3, 8, 4);
        assert_eq!(reverse.left, result.right);
        assert_eq!(reverse.right, result.left);
        assert_eq!(
            reverse.pairs,
            result
                .pairs
                .iter()
                .map(|&(i, j, d)| (j, i, d))
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn search_does_not_extend_beyond_its_bound() {
        let a = clip(&[500]);
        let b = clip(&[100, 200, 300, 500]);
        assert!(track(&a, &b, 1, 2, 8, 4).pairs.is_empty());
        assert_eq!(track(&a, &b, 1, 3, 8, 4).pairs, [(0, 3, 0)]);
    }

    #[test]
    fn boundary_predictions_need_confirmation_after_recovery() {
        let a = clip(&[100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150]);
        let beyond = clip(&[120, 125, 130, 135, 140, 145, 150]);
        let result = track(&a, &beyond, 1, 3, 8, 4);
        assert!(result.pairs.iter().all(|&(i, j, _)| i == j + 4));
        assert_eq!(result.right[..2], [Reason::Ambiguous; 2]);
        let reverse = track(&beyond, &a, 1, 3, 8, 4);
        assert_eq!(reverse.left, result.right);
        assert_eq!(reverse.right, result.left);
        let border = clip(&[116, 121, 126, 131, 136, 141, 146, 151]);
        let exact_offset = track(&a, &border, 1, 3, 8, 4);
        assert_eq!(exact_offset.pairs.len(), 8);
        assert!(exact_offset.pairs.iter().all(|&(i, j, _)| i == j + 3));
    }

    #[test]
    fn refuse_distant_duplicates_near_copies_and_crossings() {
        let a = clip(&[100, 200, 300, 400, 500, 600, 700, 800]);
        let b = clip(&[100, 200, 400, 300, 500, 600, 601, 800, 100]);
        let result = track(&a, &b, 1, 3, 8, 4);
        assert_eq!(result.pairs, [(1, 1, 0), (4, 4, 0), (7, 7, 0)]);
        assert_eq!(result.left[0], Reason::Ambiguous);
        assert_eq!(&result.left[2..4], &[Reason::Conflict; 2]);
        assert_eq!(result.left[5], Reason::Ambiguous);
    }

    #[test]
    fn require_support_for_noisy_pairs_and_enforce_cutoff() {
        let a = clip(&[100, 200, 300]);
        let mut b = clip(&[116, 216, 316]);
        assert_eq!(track(&a, &b, 1, 3, 8, 4).pairs.len(), 3);
        assert!(track(&a, &clip(&[116]), 1, 3, 8, 4).pairs.is_empty());
        b.hashes[1] = Some(511);
        assert!(track(&a, &b, 1, 3, 8, 4).pairs.is_empty());
    }

    #[test]
    fn no_hits_and_flat_frames_do_not_lock_the_window() {
        let mut a = clip(&[100, 200]);
        a.hashes[0] = None;
        let empty = track(&a, &clip(&[]), 1, 2, 8, 4);
        assert_eq!(empty.left, [Reason::Flat, Reason::Distant]);
        let exact = track(&a, &clip(&[100, 200]), 1, 2, 8, 4);
        assert_eq!(exact.pairs, [(1, 1, 0)]);
        assert_eq!(exact.left[0], Reason::Flat);
        assert_eq!(
            track(&clip(&[100]), &clip(&[100]), 1, 2, 8, 4).resolved_left,
            vec![]
        );
    }
}

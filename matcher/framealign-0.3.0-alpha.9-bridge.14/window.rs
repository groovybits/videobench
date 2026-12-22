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
    for (i, &hash) in a.hashes.iter().enumerate() {
        let Some(hash) = hash else {
            reasons[i] = Reason::Flat;
            locked = false;
            center = center.saturating_add(1);
            continue;
        };
        if let Some(j) = hints.get(i).copied().flatten() {
            if center.abs_diff(j) > search {
                center = j;
                locked = false;
            }
        }
        let mut image = Hit::new();
        let mut bits = Hit::new();
        let mut width = if locked { radius } else { search };
        let mut previous = 0..0;
        loop {
            let start = center.saturating_sub(width);
            let stop = center
                .saturating_add(width)
                .saturating_add(1)
                .min(b.hashes.len());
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
            let valid = image.best <= LIMIT
                && image.bits <= cutoff
                && image.clear(LEAD)
                && !blocked[image.index].duplicate
                && !blocked[image.index].near;
            // Check for an edit before changing the offset. A near neighbor
            // inside the narrow window can hide a better hit beyond it.
            if width < search && (!valid || center != image.index) {
                previous = start..stop;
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

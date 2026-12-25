#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    Matched,
    Flat,
    Distant,
    Ambiguous,
    Conflict,
    PossibleMix,
    PossibleReplay,
    ChromaConflict,
}

impl Reason {
    pub fn label(self) -> &'static str {
        match self {
            Self::Matched => "matched",
            Self::Flat => "flat",
            Self::Distant => "distant",
            Self::Ambiguous => "ambiguous",
            Self::PossibleMix => "possible_mix",
            Self::PossibleReplay => "possible_replay",
            Self::ChromaConflict => "chroma_conflict",
            Self::Conflict => "conflict",
        }
    }
}

#[derive(Debug)]
pub struct Alignment {
    /// Zero-based left index, right index, and Hamming distance.
    pub pairs: Vec<(usize, usize, u32)>,
    pub resolved_left: Vec<usize>,
    pub left: Vec<Reason>,
    pub right: Vec<Reason>,
}

impl Alignment {
    // Preserve the original locks throughout candidate selection. Only filter
    // the final map, and expose both sides of a suspected mixture as gaps.
    pub(crate) fn withhold_initial(&mut self, withheld: &[(usize, usize)]) {
        self.withhold(withheld, Reason::PossibleMix);
    }

    pub(crate) fn withhold_conflicts(&mut self, withheld: &[(usize, usize)]) {
        self.withhold(withheld, Reason::Conflict);
    }

    pub(crate) fn withhold_repeated(&mut self, withheld: &[(usize, usize)]) {
        self.withhold(withheld, Reason::PossibleReplay);
    }

    fn withhold(&mut self, withheld: &[(usize, usize)], reason: Reason) {
        if withheld.is_empty() {
            return;
        }
        self.pairs.retain(|&(i, j, _)| {
            if withheld.binary_search(&(i, j)).is_err() {
                return true;
            }
            self.left[i] = reason;
            self.right[j] = reason;
            false
        });
        self.resolved_left
            .retain(|&i| self.left[i] == Reason::Matched);
    }

    // Program-only recovery cannot overturn a warning, even a replay.
    pub(crate) fn merge_program(&mut self, additions: &[(usize, usize, u32)]) -> Vec<[usize; 2]> {
        let open = |reason| matches!(reason, Reason::Distant | Reason::Ambiguous);
        let eligible: Vec<_> = additions
            .iter()
            .copied()
            .filter(|&(i, j, _)| open(self.left[i]) && open(self.right[j]))
            .collect();
        self.merge_regional(&eligible)
    }

    // Revisit a possible replay using the full-resolution evidence, never an
    // explicit blend or a persistent conflicting color trajectory.
    pub(crate) fn merge_regional(&mut self, additions: &[(usize, usize, u32)]) -> Vec<[usize; 2]> {
        let mut accepted = Vec::new();
        let veto = |r| {
            matches!(
                r,
                Reason::PossibleMix | Reason::ChromaConflict | Reason::Matched
            )
        };
        for &(i, j, d) in additions {
            if veto(self.left[i]) || veto(self.right[j]) {
                continue;
            }
            self.left[i] = Reason::Matched;
            self.right[j] = Reason::Matched;
            self.pairs.push((i, j, d));
            accepted.push([i, j]);
        }
        self.pairs.sort_unstable();
        accepted
    }
}

const ABSENT: u32 = u64::BITS + 1;

#[derive(Clone, Copy)]
struct Nearest {
    index: usize,
    best: u32,
    second: u32,
}

impl Nearest {
    const EMPTY: Self = Self {
        index: 0,
        best: ABSENT,
        second: ABSENT,
    };

    fn consider(&mut self, index: usize, distance: u32) {
        if distance < self.best {
            self.second = self.best;
            self.best = distance;
            self.index = index;
        } else if distance < self.second {
            // Equal hits count separately, including identical frame hashes.
            self.second = distance;
        }
    }

    fn distinct(self, margin: u32) -> bool {
        self.best != ABSENT && (self.second == ABSENT || self.second - self.best >= margin.max(1))
    }
}

fn initial_reasons(hashes: &[Option<u64>], hits: &[Nearest], max_distance: u32) -> Vec<Reason> {
    hashes
        .iter()
        .zip(hits)
        .map(|(hash, hit)| {
            if hash.is_none() {
                Reason::Flat
            } else if hit.best == ABSENT || hit.best > max_distance {
                Reason::Distant
            } else {
                // Only a distinct, reciprocal best match can resolve this.
                Reason::Ambiguous
            }
        })
        .collect()
}

/// Match non-flat hashes in O(a.len() * b.len() + a.len() + b.len()) time
/// and O(a.len() + b.len()) space. Even an out-of-range runner-up can
/// make a match ambiguous. Never break ties by position or fill gaps.
pub fn align(a: &[Option<u64>], b: &[Option<u64>], max_distance: u32, margin: u32) -> Alignment {
    let mut from_a = vec![Nearest::EMPTY; a.len()];
    let mut from_b = vec![Nearest::EMPTY; b.len()];
    for (i, &x) in a.iter().enumerate() {
        let Some(x) = x else { continue };
        for (j, &y) in b.iter().enumerate() {
            let Some(y) = y else { continue };
            let distance = (x ^ y).count_ones();
            from_a[i].consider(j, distance);
            from_b[j].consider(i, distance);
        }
    }

    let mut left = initial_reasons(a, &from_a, max_distance);
    let mut right = initial_reasons(b, &from_b, max_distance);
    let mut pairs = Vec::new();
    let mut highest = 0;
    for (i, &hit) in from_a.iter().enumerate() {
        if hit.best > max_distance || !hit.distinct(margin) {
            continue;
        }
        let j = hit.index;
        if from_b[j].index != i || !from_b[j].distinct(margin) {
            continue;
        }

        // A smaller right index than any earlier pair indicates a crossing.
        left[i] = if j < highest {
            Reason::Conflict
        } else {
            Reason::Matched
        };
        highest = highest.max(j);
        pairs.push((i, j, hit.best));
    }

    // Keep all candidates in both passes so both ends of every crossing fail.
    let mut lowest = usize::MAX;
    for &(i, j, _) in pairs.iter().rev() {
        if j > lowest {
            left[i] = Reason::Conflict;
        }
        lowest = lowest.min(j);
        right[j] = left[i];
    }
    pairs.retain(|&(i, _, _)| left[i] == Reason::Matched);
    Alignment {
        pairs,
        left,
        right,
        resolved_left: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::Reason::*;
    use super::*;

    fn check_both(a: &[Option<u64>], b: &[Option<u64>], cutoff: u32, margin: u32) -> Alignment {
        let result = align(a, b, cutoff, margin);
        let reverse = align(b, a, cutoff, margin);
        assert_eq!(result.left, reverse.right);
        assert_eq!(result.right, reverse.left);
        let flipped: Vec<_> = reverse.pairs.iter().map(|&(j, i, d)| (i, j, d)).collect();
        assert_eq!(result.pairs, flipped);
        assert!(result
            .pairs
            .windows(2)
            .all(|p| p[0].0 < p[1].0 && p[0].1 < p[1].1));
        result
    }

    #[test]
    fn program_recovery_preserves_locks_and_all_warnings() {
        let reasons = vec![
            Matched,
            Ambiguous,
            Distant,
            PossibleMix,
            PossibleReplay,
            Flat,
            Conflict,
            ChromaConflict,
        ];
        let mut m = Alignment {
            pairs: vec![(0, 0, 7)],
            resolved_left: vec![],
            left: reasons.clone(),
            right: reasons.clone(),
        };
        let candidates: Vec<_> = (0..reasons.len()).map(|i| (i, i, 12)).collect();
        assert_eq!(m.merge_program(&candidates), [[1, 1], [2, 2]]);
        assert_eq!(m.pairs, [(0, 0, 7), (1, 1, 12), (2, 2, 12)]);
        assert_eq!(m.left, m.right);
        assert_eq!(m.left[3..], reasons[3..]);
    }

    #[test]
    fn initial_review_preserves_other_distances_and_leaves_two_gaps() {
        let mut map = Alignment {
            pairs: vec![(0, 0, 3), (1, 2, 6), (2, 3, 9)],
            resolved_left: vec![0, 1, 2],
            left: vec![Matched; 3],
            right: vec![Matched, Ambiguous, Matched, Matched],
        };
        map.withhold_initial(&[(1, 2)]);
        assert_eq!(map.pairs, [(0, 0, 3), (2, 3, 9)]);
        assert_eq!(map.resolved_left, [0, 2]);
        assert_eq!(map.left, [Matched, PossibleMix, Matched]);
        assert_eq!(map.right, [Matched, Ambiguous, PossibleMix, Matched]);
        assert!(map.merge_regional(&[(1, 2, 0)]).is_empty());
    }

    #[test]
    fn regional_cannot_override_a_mixture_or_color_conflict() {
        let mut map = Alignment {
            pairs: vec![],
            resolved_left: vec![],
            left: vec![
                Reason::PossibleMix,
                Reason::Ambiguous,
                Reason::PossibleReplay,
            ],
            right: vec![Reason::Ambiguous, Reason::ChromaConflict, Reason::Ambiguous],
        };
        assert_eq!(
            map.merge_regional(&[(0, 0, 1), (1, 1, 1), (2, 2, 3)]),
            [[2, 2]]
        );
        assert_eq!(map.pairs, [(2, 2, 3)]);
    }
    #[test]
    fn empty_or_flat_inputs_leave_no_candidates() {
        let a = [Some(0), None];
        for b in [&[][..], &[None, None][..]] {
            let result = check_both(&a, b, u32::MAX, 0);
            assert!(result.pairs.is_empty());
            assert_eq!(result.left, [Distant, Flat]);
            assert_eq!(result.right, vec![Flat; b.len()]);
        }
    }

    #[test]
    fn lone_candidate_and_full_bit_distance() {
        let result = check_both(&[Some(0)], &[Some(u64::MAX)], 64, u32::MAX);
        assert_eq!(result.pairs, [(0, 0, 64)]);
        assert_eq!(result.left, [Matched]);
    }

    #[test]
    fn gaps_preserve_original_indices() {
        let a = [Some(0), None, Some(255), Some(u64::MAX)];
        let b = [Some(1), Some(0xffff_ffff), None, Some(u64::MAX)];
        let result = check_both(&a, &b, 1, 6);
        assert_eq!(result.pairs, [(0, 0, 1), (3, 3, 0)]);
        assert_eq!(result.left, [Matched, Flat, Distant, Matched]);
        assert_eq!(result.right, [Matched, Distant, Flat, Matched]);
    }

    #[test]
    fn duplicate_between_anchors_stays_ambiguous_even_at_zero_margin() {
        let a = [Some(0), Some(4), Some(4), Some(7)];
        let b = [Some(0), Some(4), Some(7)];
        let result = check_both(&a, &b, 0, 0);
        assert_eq!(result.pairs, [(0, 0, 0), (3, 2, 0)]);
        assert_eq!(result.left, [Matched, Ambiguous, Ambiguous, Matched]);
        assert_eq!(result.right, [Matched, Ambiguous, Matched]);
    }

    #[test]
    fn distinct_hashes_can_tie() {
        let result = check_both(&[Some(0)], &[Some(1), Some(2)], 1, 0);
        assert!(result.pairs.is_empty());
        assert_eq!(result.left, [Ambiguous]);
        assert_eq!(result.right, [Ambiguous, Ambiguous]);
    }

    #[test]
    fn runner_up_counts_beyond_cutoff_in_either_search_order() {
        for (b, j) in [([Some(3), Some(7)], 0), ([Some(7), Some(3)], 1)] {
            let result = check_both(&[Some(0)], &b, 2, 2);
            assert!(result.pairs.is_empty());
            assert_eq!(result.left, [Ambiguous]);
            assert_eq!(result.right[j], Ambiguous);
            assert_eq!(result.right[1 - j], Distant);
            assert_eq!(check_both(&[Some(0)], &b, 2, 1).pairs, [(0, j, 2)]);
        }
    }

    #[test]
    fn nonreciprocal_frames_are_never_reassigned() {
        let result = check_both(&[Some(0), Some(1)], &[Some(0), Some(7)], 2, 1);
        assert_eq!(result.pairs, [(0, 0, 0)]);
        assert_eq!(result.left, [Matched, Ambiguous]);
        assert_eq!(result.right, [Matched, Ambiguous]);
    }

    #[test]
    fn reject_every_participant_in_overlapping_crossings() {
        let a = [0, 1, 2, 3, 4, 5].map(Some);
        let b = [0, 3, 1, 2, 4, 5].map(Some);
        let result = check_both(&a, &b, 0, 1);
        assert_eq!(result.pairs, [(0, 0, 0), (4, 4, 0), (5, 5, 0)]);
        assert_eq!(
            result.left,
            [Matched, Conflict, Conflict, Conflict, Matched, Matched]
        );
        assert_eq!(result.right, result.left);
    }
}

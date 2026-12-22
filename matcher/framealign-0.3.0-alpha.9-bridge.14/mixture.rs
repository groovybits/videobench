//! Keep likely temporal mixtures separate from point matches.
//! A residual pointing toward another exposure is evidence against identity.
use crate::align::{Alignment, Reason};
use crate::refine::Grid;
use std::fmt::Write;

// Grid samples sum four pixels. Remove the mean from both differences so
// a constant exposure shift does not mimic temporal mixing.
fn projection(base: &Grid, other: &Grid, neighbor: &Grid, strong: bool) -> bool {
    let (mut x, mut y, mut xx, mut yy, mut xy) = (0i64, 0i64, 0i64, 0i64, 0i64);
    for ((&a, &b), &c) in base.iter().zip(other).zip(neighbor) {
        let e = i64::from(b) - i64::from(a);
        let m = i64::from(c) - i64::from(a);
        x += e;
        y += m;
        xx += e * e;
        yy += m * m;
        xy += e * m;
    }
    let n = base.len() as i64;
    let error = n * xx - x * x;
    let motion = n * yy - y * y;
    let cross = n * xy - x * y;
    // Require visible motion, a material contribution from both frames,
    // and directional agreement. Single frames need stronger evidence
    // than a repeated alternating cadence.
    let minimum = if strong { 0.82 } else { 0.60 };
    motion >= n * n * 64
        && 10 * cross >= motion
        && 10 * cross <= 9 * motion
        && (cross as f64).powi(2) >= minimum * minimum * error as f64 * motion as f64
}

fn toward(a: &[Grid], i: usize, b: &Grid, strong: bool) -> bool {
    let start = i.saturating_sub(2);
    let end = (i + 3).min(a.len());
    if a[start..end]
        .iter()
        .any(|neighbor| projection(&a[i], b, neighbor, strong))
    {
        return true;
    }
    // A midpoint of two other exposures can correlate poorly with
    // either alone. Compare that prediction explicitly.
    if i > 0 && i + 1 < a.len() {
        let middle: Grid = std::array::from_fn(|k| (a[i - 1][k] + a[i + 1][k]) / 2);
        let mut base_err = 0i64;
        let mut mid_err = 0i64;
        for k in 0..middle.len() {
            base_err += i64::from(b[k].abs_diff(a[i][k])).pow(2);
            mid_err += i64::from(b[k].abs_diff(middle[k])).pow(2);
        }
        return base_err >= middle.len() as i64 * 64 && mid_err * 16 < base_err;
    }
    false
}

// Detect locally alternating untouched pictures and interpolated ones.
// Require offset agreement and mixture evidence nearby. No frame number
// or declared frame rate determines the phase.
fn alternating(a: &[Grid], b: &[Grid], i: usize, j: usize) -> bool {
    let mut clean = 0;
    let mut mixed = 0;
    let mut strong = 0;
    for d in -8isize..=8 {
        let (Some(x), Some(y)) = (i.checked_add_signed(d), j.checked_add_signed(d)) else {
            continue;
        };
        if x >= a.len() || y >= b.len() {
            continue;
        }
        if d % 2 != 0 {
            if a[x] == b[y] {
                clean += 1;
            }
        } else if d != 0 && a[x] != b[y] {
            mixed += 1;
            if toward(a, x, &b[y], false) || toward(b, y, &a[x], false) {
                strong += 1;
            }
        }
    }
    clean >= 4 && mixed >= 3 && strong >= 2
}

pub struct Review {
    // Reference, candidate, hash distance and reason.
    withheld: Vec<(usize, usize, u32, &'static str)>,
}

pub(crate) fn reason(
    a: &[Grid],
    b: &[Grid],
    i: usize,
    j: usize,
    path: Option<&crate::consensus::Diagonal>,
    guard: bool,
    context: bool,
) -> Option<&'static str> {
    if a[i] == b[j] {
        return None;
    }
    let why = if toward(a, i, &b[j], true) || toward(b, j, &a[i], true) {
        "projection"
    } else if alternating(a, b, i, j) {
        "alternating"
    } else if guard && path.is_some_and(|p| crate::consensus::mixed(a, b, i, j, p)) {
        "motion_consensus"
    } else if context && path.is_some_and(|p| crate::context::mixed(a, b, i, j, p)) {
        "context_shift"
    } else {
        return None;
    };
    Some(why)
}

pub fn filter(a: &[Grid], b: &[Grid], map: &mut Alignment, guard: bool, context: bool) -> Review {
    let mut withheld = Vec::new();
    let path =
        (guard || context).then(|| crate::consensus::Diagonal::new(a.len(), b.len(), &map.pairs));
    map.pairs.retain(|&(i, j, bits)| {
        let Some(why) = reason(a, b, i, j, path.as_ref(), guard, context) else {
            return true;
        };
        map.left[i] = Reason::PossibleMix;
        map.right[j] = Reason::PossibleMix;
        withheld.push((i, j, bits, why));
        false
    });
    map.resolved_left
        .retain(|&i| map.left[i] == Reason::Matched);
    Review { withheld }
}

impl Review {
    // The raw map remains frozen while proposing. Only reconsider an
    // exact motion-consensus row after an independent common-field check.
    // Restrict both coordinates so a rejected pair cannot seed a new one.
    pub(crate) fn recheck_aperture(&mut self, map: &mut Alignment, checked: &[(usize, usize)]) {
        if checked.is_empty() {
            return;
        }
        self.withheld.retain(|&(i, j, _, reason)| {
            if reason != "motion_consensus"
                || checked.binary_search(&(i, j)).is_err()
                || map.left[i] != Reason::PossibleMix
                || map.right[j] != Reason::PossibleMix
            {
                return true;
            }
            // The caller immediately merges this exact subset of additions.
            map.left[i] = Reason::Ambiguous;
            map.right[j] = Reason::Ambiguous;
            false
        });
    }

    pub(crate) fn screen_exposures(
        &mut self,
        first: &crate::refine::Clip,
        second: &crate::refine::Clip,
        map: &mut Alignment,
    ) {
        let (a, b) = (&first.grids, &second.grids);
        let path = crate::consensus::Diagonal::new(a.len(), b.len(), &map.pairs);
        let count = self.withheld.len();
        map.pairs.retain(|&(i, j, bits)| {
            let reason = if crate::exposure::suspect(a, b, i, j, &path) {
                "neighbor_exposure"
            } else if crate::sparse::suspect(
                &first.traces,
                &second.traces,
                i,
                j,
                &path,
                [&a[i], &b[j]],
            ) {
                "sparse_motion"
            } else {
                return true;
            };
            map.left[i] = Reason::PossibleMix;
            map.right[j] = Reason::PossibleMix;
            self.withheld.push((i, j, bits, reason));
            false
        });
        if self.withheld.len() != count {
            map.resolved_left
                .retain(|&i| map.left[i] == Reason::Matched);
            self.withheld.sort_unstable_by_key(|p| (p.0, p.1));
        }
    }

    // Keep the mixture list consistent with the final gap reasons. Capture
    // the original distance before the regional review removes the pair.
    pub(crate) fn record_initial(&mut self, map: &Alignment, excluded: &[(usize, usize)]) {
        if excluded.is_empty() {
            return;
        }
        for &(i, j, bits) in &map.pairs {
            if excluded.binary_search(&(i, j)).is_ok() {
                self.withheld.push((i, j, bits, "regional_motion"));
            }
        }
        self.withheld.sort_unstable_by_key(|p| (p.0, p.1));
    }

    pub fn append(&self, out: &mut String) {
        out.truncate(out.trim_end().len() - 1);
        out.push_str(",\n  \"possible_mixtures\": [");
        for (n, &(i, j, bits, why)) in self.withheld.iter().enumerate() {
            if n != 0 {
                out.push(',');
            }
            write!(out, r#"[{i},{j},{bits},"{why}"]"#).unwrap();
        }
        out.push_str("]\n}\n");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aperture_checks_only_the_same_motion_warning_on_both_sides() {
        use Reason::{ChromaConflict, Matched, PossibleMix};
        let mut review = Review {
            withheld: vec![
                (0, 0, 1, "motion_consensus"),
                (1, 1, 2, "projection"),
                (2, 2, 3, "motion_consensus"),
                (3, 3, 4, "context_shift"),
                (4, 4, 5, "motion_consensus"),
                (5, 5, 6, "motion_consensus"),
            ],
        };
        let mut map = Alignment {
            pairs: vec![],
            resolved_left: vec![],
            left: vec![PossibleMix; 6],
            right: vec![PossibleMix; 6],
        };
        map.right[4] = ChromaConflict;
        map.left[5] = ChromaConflict;
        review.recheck_aperture(&mut map, &[(0, 0), (1, 1), (2, 3), (3, 3), (4, 4), (5, 5)]);
        let added = map.merge_regional(&[
            (0, 0, 1),
            (1, 1, 2),
            (2, 2, 3),
            (3, 3, 4),
            (4, 4, 5),
            (5, 5, 6),
        ]);
        assert_eq!(added, [[0, 0]]);
        assert_eq!(map.pairs, [(0, 0, 1)]);
        assert_eq!(map.left[0], Matched);
        assert_eq!(map.right[0], Matched);
        assert_eq!(review.withheld.len(), 5);
        assert!(review.withheld.iter().all(|r| r.0 != 0));
    }

    #[test]
    fn constant_bias_and_still_neighbor_are_safe() {
        let a: Grid = std::array::from_fn(|i| 4 * i as u16);
        let b = a.map(|v| v + 3);
        let c = a.map(|v| 1020 - v);
        assert!(!projection(&a, &b, &c, true));
        assert!(!projection(&a, &c, &b, true));
        assert!(!projection(&a, &c, &a, true));
        assert!(!projection(&a, &c, &c, true));
    }

    #[test]
    fn two_exposures_make_a_symmetric_gap() {
        let a: Grid = std::array::from_fn(|i| 4 * i as u16);
        let b = a.map(|v| 1020 - v);
        let c = std::array::from_fn(|k| (3 * a[k] + b[k]) / 4);
        for (x, y) in [([a, b], [c, b]), ([c, b], [a, b])] {
            let mut map = Alignment {
                pairs: vec![(0, 0, 2), (1, 1, 0)],
                resolved_left: vec![0, 1],
                left: vec![Reason::Matched; 2],
                right: vec![Reason::Matched; 2],
            };
            let report = filter(&x, &y, &mut map, false, false);
            assert_eq!(map.pairs, [(1, 1, 0)]);
            assert_eq!(map.resolved_left, [1]);
            assert_eq!(map.left, [Reason::PossibleMix, Reason::Matched]);
            assert_eq!(map.left, map.right);
            assert_eq!(report.withheld, [(0, 0, 2, "projection")]);
        }
    }
}

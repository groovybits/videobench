//! A short hold and a compensating skip can fool a longer motion window.
//! Only remove a disputed endpoint. The alternate path is never a match.
use crate::align::{Alignment, Reason};
use crate::refine::Grid;

const LIMIT: usize = 12;

fn energy(a: &Grid, b: &Grid) -> u64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| u64::from(x.abs_diff(y)).pow(2))
        .sum()
}

// Walk from the disputed pair into the gap toward the other endpoint.
// In this ordering an extra copy in b makes b[k] closer to a[k+1].
// The two copies must be inside the gap, leaving both anchors untouched.
fn rival(a: &[Grid], b: &[Grid], backwards: bool) -> bool {
    let end = a.len() - 1;
    let at = |k| if backwards { end - k } else { k };
    let step = |k| energy(&b[at(k)], &b[at(k + 1)]);
    let (mut same, mut shifted) = (0, 0);
    for k in 0..end - 1 {
        let held = step(k);
        let motion = energy(&a[at(k)], &a[at(k + 1)]);
        let direct = energy(&a[at(k)], &b[at(k)]);
        let alternative = energy(&a[at(k + 1)], &b[at(k)]);
        if alternative >= direct || (k == 0 && 5 * alternative > 4 * direct) {
            return false;
        }
        same += direct;
        shifted += alternative;
        if k > 0
            && motion >= 64
            && 8 * held <= motion
            && step(k - 1).min(step(k + 1)) >= (4 * held).max(16)
            && 5 * shifted <= 4 * same
        {
            return true;
        }
    }
    false
}

// The disputed endpoint itself may be one of two differently coded
// copies. Demand evidence for the next shifted picture too. An isolated
// slow transition or a plausible duplicate by itself is not enough.
fn repeated_edge(a: &[Grid], b: &[Grid], backwards: bool) -> bool {
    let at = |k| if backwards { a.len() - 1 - k } else { k };
    let (i, j, k) = (at(0), at(1), at(2));
    let held = energy(&b[i], &b[j]);
    let motion = energy(&a[i], &a[j]);
    motion >= 64
        && 4 * held <= motion
        && 3 * held <= energy(&b[j], &b[k])
        && 2 * energy(&a[i], &b[j]) < energy(&a[j], &b[j])
        && 2 * energy(&a[j], &b[k]) < energy(&a[k], &b[k])
}

// Follow the competing offset in the other direction. Where the old
// offset first wins again, the change should look like a two-frame step.
// A codec stall can mimic a repeat without this second piece of evidence.
fn skip(a: &[Grid], b: &[Grid], center: usize, backwards: bool) -> bool {
    let remaining = if backwards {
        center
    } else {
        a.len() - 1 - center
    };
    for k in 1..=remaining {
        let i = if backwards { center - k } else { center + k };
        let j = if backwards { i + 1 } else { i - 1 };
        if energy(&a[i], &b[i]) >= energy(&a[j], &b[i]) {
            continue;
        }
        let prev = if backwards { j + 1 } else { j - 1 };
        let residual = |from: usize| -> u64 {
            (0..a[i].len())
                .map(|n| {
                    let observed = i64::from(b[i][n]) - i64::from(b[j][n]);
                    let expected = i64::from(a[i][n]) - i64::from(a[from][n]);
                    (observed - expected).unsigned_abs().pow(2)
                })
                .sum()
        };
        // Both component steps must contribute. A genuine skipped frame
        // can otherwise look like a hold in the opposite input.
        let jump = energy(&b[i], &b[j]);
        let one = energy(&a[i], &a[j]);
        let two = energy(&a[j], &a[prev]);
        let double = residual(prev);
        // A nearly frozen component can make a one-frame change look
        // like a skip. Each step needs at least a quarter of the
        // observed change in L2 norm (one sixteenth of its energy).
        return 2 * jump >= 3 * one.max(two)
            && 16 * one.min(two) >= jump
            && double < residual(j)
            && 2 * double <= jump;
    }
    false
}

fn disputed(a: &[Grid], b: &[Grid], center: usize) -> bool {
    let test = |x: &[Grid], y: &[Grid], backwards| {
        x.len() >= 4
            && ((repeated_edge(x, y, backwards) && skip(a, b, center, backwards))
                || (rival(x, y, backwards) && skip(a, b, center, !backwards)))
    };
    test(&a[..=center], &b[..=center], true) || test(&a[center..], &b[center..], false)
}

pub fn screen(left: &[Grid], right: &[Grid], map: &mut Alignment) {
    // Base every decision on the same three matches so rejection order
    // cannot manufacture a larger gap for the next test.
    for triple in map.pairs.windows(3) {
        let (i, j, _) = triple[1];
        let (l, r, _) = triple[0];
        let (u, v, _) = triple[2];
        if i - l != j - r || u - i != v - j || (i - l).max(u - i) > LIMIT {
            continue;
        }
        let (a, b) = (&left[l..=u], &right[r..=v]);
        if disputed(a, b, i - l) || disputed(b, a, i - l) {
            map.left[i] = Reason::Conflict;
            map.right[j] = Reason::Conflict;
        }
    }
    map.pairs
        .retain(|&(i, _, _)| map.left[i] == Reason::Matched);
    map.resolved_left
        .retain(|&i| map.left[i] == Reason::Matched);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grids(ids: &[u16]) -> Vec<Grid> {
        ids.iter()
            .map(|&id| {
                let mut g = [0; 256];
                g[0] = 20 * id;
                g
            })
            .collect()
    }

    fn review(a: &[Grid], b: &[Grid], anchors: &[(usize, usize, u32)]) -> Alignment {
        let mut map = Alignment {
            pairs: anchors.to_vec(),
            resolved_left: anchors.iter().map(|t| t.0).collect(),
            left: vec![Reason::Ambiguous; a.len()],
            right: vec![Reason::Ambiguous; b.len()],
        };
        for &(i, j, _) in anchors {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
        }
        screen(a, b, &mut map);
        map
    }

    #[test]
    fn both_directions_and_input_orders() {
        let a = grids(&[1, 2, 3, 4, 5, 6, 7]);
        let mut b = grids(&[1, 2, 2, 3, 4, 6, 7]);
        b[2][0] += 1; // an imperfectly coded copy
        for (x, y) in [(&a, &b), (&b, &a)] {
            for reverse in [true, false] {
                let (mut x, mut y) = (x.clone(), y.clone());
                let k = if reverse {
                    x.reverse();
                    y.reverse();
                    2
                } else {
                    4
                };
                let r = review(&x, &y, &[(0, 0, 0), (k, k, 1), (6, 6, 0)]);
                assert_eq!(r.pairs, [(0, 0, 0), (6, 6, 0)]);
                assert_eq!(r.resolved_left, [0, 6]);
                assert_eq!(
                    (r.left[k], r.right[k]),
                    (Reason::Conflict, Reason::Conflict)
                );
            }
        }
    }

    #[test]
    fn hold_alone_and_shift_alone_are_insufficient() {
        let a = grids(&[1, 2, 3, 4, 5, 6, 7]);
        for ids in [
            [1, 2, 2, 4, 5, 6, 7],
            [1, 2, 3, 4, 4, 6, 7],
            [1, 2, 1, 3, 4, 6, 7],
        ] {
            let r = review(&a, &grids(&ids), &[(0, 0, 0), (4, 4, 1), (6, 6, 0)]);
            assert_eq!(r.pairs.len(), 3);
        }
    }

    #[test]
    fn no_clear_compensating_step() {
        let a = grids(&[1, 2, 3, 4, 5, 6, 7]);
        let b = grids(&[1, 2, 2, 3, 4, 5, 13]);
        let pairs = [(0, 0, 0), (4, 4, 0), (6, 6, 0)];
        assert!(rival(&a[..=4], &b[..=4], true));
        assert!(!skip(&a, &b, 4, false));
        assert_eq!(review(&a, &b, &pairs).pairs, pairs);
    }

    #[test]
    fn two_evidence_steps_for_an_ambiguous_copy() {
        let a = grids(&[1, 2, 3, 4, 5, 6, 7]);
        let mut b = grids(&[1, 2, 2, 3, 4, 6, 7]);
        b[2][0] += 3;
        let pairs = [(0, 0, 0), (1, 1, 0), (5, 5, 0)];
        for (x, y) in [(&a, &b), (&b, &a)] {
            let r = review(x, y, &pairs);
            assert_eq!(r.pairs, [pairs[0], pairs[2]]);
        }
        b[3] = a[3];
        assert_eq!(review(&a, &b, &pairs).pairs, pairs);
    }

    #[test]
    fn skip_must_exceed_both_component_steps() {
        // The slow first change resembles a hold. The competing path
        // ends with a stall rather than the larger jump we require.
        let a = grids(&[1, 2, 5, 8, 8, 12, 16]);
        let b = grids(&[1, 2, 3, 5, 8, 12, 16]);
        let pairs = [(0, 0, 0), (1, 1, 0), (5, 5, 0)];
        assert!(repeated_edge(&a[1..=5], &b[1..=5], false));
        assert!(!skip(&a, &b, 1, false));
        assert_eq!(review(&a, &b, &pairs).pairs, pairs);
    }

    #[test]
    fn nearly_frozen_component_is_insufficient() {
        let a = grids(&[1, 2, 5, 8, 9, 14, 18]);
        let b = grids(&[1, 2, 3, 5, 12, 14, 18]);
        let pairs = [(0, 0, 0), (1, 1, 0), (5, 5, 0)];
        assert!(repeated_edge(&a[1..=5], &b[1..=5], false));
        assert!(!skip(&a, &b, 1, false));
        assert_eq!(review(&a, &b, &pairs).pairs, pairs);
    }

    #[test]
    fn require_two_same_offset_anchors() {
        let a = grids(&[1, 2, 3, 4, 5, 6, 7]);
        let b = grids(&[1, 2, 2, 3, 4, 6, 7]);
        for pairs in [
            vec![(0, 0, 0), (4, 4, 1)],
            vec![(0, 0, 0), (4, 4, 1), (6, 5, 0)],
        ] {
            assert_eq!(review(&a, &b, &pairs).pairs, pairs);
        }
    }
}

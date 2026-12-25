//! Far-away search hints. A hint moves the center of a normal search.
//! It never grants a match, overrides the repeat veto or bypasses review.
use crate::refine::Clip;
use std::collections::HashMap;

const BAND_BITS: u32 = 16;
const BANDS: u32 = 4;
const MAX_BUCKET: usize = 32;
pub(crate) const RUN: usize = 4;

fn keys(hash: u64) -> impl Iterator<Item = u32> {
    (0..BANDS).map(move |band| (band << BAND_BITS) | ((hash >> (band * BAND_BITS)) as u16 as u32))
}

// Adjacent pictures often share most of a hash. Rank their actual grids
// rather than rejecting a whole sequence whenever a second picture is close.
fn ranked(a: &Clip, b: &Clip, repeats: &[crate::window::Repetition]) -> Vec<Option<usize>> {
    let mut buckets: HashMap<u32, Vec<usize>> = HashMap::new();
    for (j, h) in b.hashes.iter().enumerate() {
        let Some(h) = h else { continue };
        for key in keys(*h) {
            let slot = buckets.entry(key).or_default();
            // Cap work on recurring graphics. A saturated bucket cannot steer us.
            if slot.len() <= MAX_BUCKET {
                slot.push(j);
            }
        }
    }
    let mut candidate = vec![None; a.hashes.len()];
    // One target can occur in all four buckets. Count each position once.
    let mut seen = vec![usize::MAX; b.hashes.len()];
    for (i, h) in a.hashes.iter().enumerate() {
        let Some(h) = h else { continue };
        let mut winner = None;
        let (mut best, mut second) = (u32::MAX, u32::MAX);
        for key in keys(*h) {
            let Some(bucket) = buckets.get(&key) else {
                continue;
            };
            if bucket.len() > MAX_BUCKET {
                continue;
            }
            for &j in bucket {
                if seen[j] == i {
                    continue;
                }
                seen[j] = i;
                if (b.hashes[j].unwrap() ^ h).count_ones() > 3 {
                    continue;
                }
                let cost: u32 = a.grids[i]
                    .iter()
                    .zip(&b.grids[j])
                    .map(|(x, y)| u32::from(x.abs_diff(*y)))
                    .sum();
                // A duplicate or a picture just over the cost ceiling
                // still competes. Never promote a runner-up in its place.
                if cost < best {
                    second = best;
                    best = cost;
                    winner = Some(j);
                } else {
                    second = second.min(cost);
                }
            }
        }
        if best <= 3 * 1024 && (second == u32::MAX || 5 * best < 4 * second) {
            candidate[i] = winner.filter(|&j| !repeats[j].duplicate);
        }
    }
    candidate
}

// The reciprocal check is shared by both scans. A four-picture run
// may move the search center to its start, never across an earlier gap.
pub(crate) fn paired_centers(
    a: &Clip,
    b: &Clip,
    left: &[crate::window::Repetition],
    right: &[crate::window::Repetition],
    exact_only: bool,
) -> [Vec<Option<usize>>; 2] {
    let mut forward = ranked(a, b, right);
    let mut reverse = ranked(b, a, left);
    // Both input lists are still needed while checking reciprocity.
    for (i, hit) in forward.iter_mut().enumerate() {
        if hit.is_some_and(|j| reverse[j] != Some(i)) {
            *hit = None;
        }
    }
    reverse.fill(None);
    let mut run = 0;
    for i in 0..forward.len() {
        let Some(j) = forward[i] else {
            run = 0;
            continue;
        };
        // A file retry may *propose* a short run when reciprocal grids
        // agree exactly. Normal tracking and the final plane check still apply.
        if exact_only {
            if a.grids[i] == b.grids[j] {
                reverse[j] = Some(i);
            }
            continue;
        }
        run = if i > 0 && forward[i - 1].is_some_and(|prev| prev + 1 == j) {
            run + 1
        } else {
            1
        };
        if run == RUN {
            for n in 0..RUN {
                reverse[j - n] = Some(i - n);
            }
        } else if run > RUN {
            reverse[j] = Some(i);
        }
    }
    for (i, hit) in forward.iter_mut().enumerate() {
        if hit.is_some_and(|j| reverse[j] != Some(i)) {
            *hit = None;
        }
    }
    [forward, reverse]
}

#[cfg(test)]
mod tests {
    use super::*;
    fn centers(a: &Clip, b: &Clip) -> Vec<Option<usize>> {
        let [first, _] = paired_centers(
            a,
            b,
            &crate::window::repeats(a),
            &crate::window::repeats(b),
            false,
        );
        first
    }
    fn clip(ids: &[usize]) -> Clip {
        Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: ids
                .iter()
                .map(|&i| Some((i as u64).wrapping_mul(0x9e3779b97f4a7c15)))
                .collect(),
            grids: ids.iter().map(|&i| [i as u16; 256]).collect(),
        }
    }
    #[test]
    fn short_or_repeated_runs_cannot_move_the_window() {
        let a = clip(&[1, 2, 3, 4]);
        assert_eq!(centers(&a, &clip(&[5, 1, 2, 3, 6])), vec![None; 4]);
        assert_eq!(centers(&a, &clip(&[1, 2, 3, 4, 1, 2, 3, 4])), vec![None; 4]);
        assert_eq!(
            centers(&a, &clip(&[9, 1, 2, 3, 4])),
            vec![Some(1), Some(2), Some(3), Some(4)]
        );
    }

    fn same_hash(ids: &[usize]) -> Clip {
        let mut c = clip(ids);
        c.hashes.fill(Some(0x5555_5555_5555_5555));
        c
    }

    #[test]
    fn close_hash_competitors_allow_two_distinct_offsets() {
        let a = same_hash(&[100, 108, 116, 124, 132, 140, 148, 156]);
        let mut b = same_hash(&[101, 109, 117, 125, 133, 141, 149, 157]);
        for (start, count) in [(4, 30), (0, 600)] {
            b.hashes.splice(start..start, vec![None; count]);
            b.grids.splice(start..start, vec![[0; 256]; count]);
        }
        let mut reverse = vec![None; b.hashes.len()];
        let forward: Vec<_> = (0..8)
            .map(|i| {
                let j = i + if i < 4 { 600 } else { 630 };
                reverse[j] = Some(i);
                Some(j)
            })
            .collect();
        assert_eq!(centers(&a, &b), forward);
        assert_eq!(centers(&b, &a), reverse);
    }

    #[test]
    fn require_a_clear_lead_in_both_directions() {
        let a = same_hash(&[100, 140, 180, 220]);
        for rival in [96, 105] {
            // A tie or exactly a 20% lead breaks the only four-frame run.
            let b = same_hash(&[104, 144, 184, 224, rival]);
            assert_eq!(centers(&a, &b), vec![None; 4]);
            assert_eq!(centers(&b, &a), vec![None; 5]);
        }
    }

    #[test]
    fn duplicate_grid_outside_the_hash_neighborhood_blocks_the_run() {
        let a = same_hash(&[100, 140, 180, 220]);
        let mut b = same_hash(&[100, 140, 180, 220, 140]);
        b.hashes[4] = Some(0xaaaa_aaaa_aaaa_aaaa);
        assert_eq!(centers(&a, &b), vec![None; 4]);
        assert_eq!(centers(&b, &a), vec![None; 5]);
    }

    #[test]
    fn saturated_buckets_cannot_steer_either_direction() {
        let a = same_hash(&[100, 108, 116, 124]);
        let b = same_hash(&(0..=MAX_BUCKET).map(|n| 100 + n * 8).collect::<Vec<_>>());
        assert_eq!(centers(&a, &b), vec![None; 4]);
        assert_eq!(centers(&b, &a), vec![None; MAX_BUCKET + 1]);
    }
}

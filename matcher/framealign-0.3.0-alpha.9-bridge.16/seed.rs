// SPDX-License-Identifier: LGPL-2.1-or-later
//! Estimate one 4:5 phase from an empty map. The phase identifies timing
//! candidates. A separate full-resolution test decides what can be scored.
use crate::{
    align::{Alignment, Reason},
    features::Prepared,
    neighborhood,
    regional::{Review, Source},
    trace::{self, GapHint, Hint},
};

const STRIDE: usize = 3072;
type Pair = (usize, usize, u32);

pub(crate) struct Recovery {
    pub added: Vec<[usize; 2]>,
    pub hints: Vec<GapHint>,
}

// Signed phase units are fifths of a source frame. Dividing toward minus
// infinity also handles early deliveries preceding the slower clip.
fn source(j: usize, phase: i32) -> i32 {
    (4 * j as i32 + phase).div_euclid(5)
}

fn steady(slow: &[i64], fast: &[i64]) -> bool {
    if !(16..=128).contains(&slow.len())
        || !(20..=160).contains(&fast.len())
        || (slow.len() * 5).abs_diff(fast.len() * 4) > 5
    {
        return false;
    }
    let cycle = |pts: &[i64], n: usize| {
        let step = i128::from(pts[n]) - i128::from(pts[0]);
        (pts[0] != i64::MIN
            && (32_000..=500_000).contains(&step)
            && pts.windows(2).all(|w| {
                let dt = i128::from(w[1]) - i128::from(w[0]);
                dt > 0 && (dt * n as i128 - step).abs() <= 2_000 * n as i128
            })
            && pts
                .windows(n + 1)
                .all(|w| (i128::from(w[n]) - i128::from(w[0]) - step).abs() <= 2_000))
        .then_some(step)
    };
    matches!((cycle(slow, 4), cycle(fast, 5)), (Some(x), Some(y)) if (x - y).abs() <= 2_000)
}

fn error(a: &[u8], b: &[u8]) -> u32 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| u32::from(x.abs_diff(y)).pow(2))
        .sum()
}

#[derive(Clone, Copy)]
struct Vote {
    index: usize,
    strong: bool,
}
fn vote(slow: &[u8], fast: &[u8]) -> Vote {
    let (mut best, mut second, mut index) = (u32::MAX, u32::MAX, 0);
    for (i, a) in slow.chunks_exact(STRIDE).enumerate() {
        let cost = error(a, fast);
        if cost < best {
            second = best;
            best = cost;
            index = i;
        } else {
            second = second.min(cost);
        }
    }
    Vote {
        index,
        strong: best <= STRIDE as u32 / 2 && second > best && (second - best) * 10 >= second,
    }
}

fn phase(votes: &[Vote]) -> Option<i32> {
    // Count only clear visual winners. Competing phases include one-slot
    // changes in the duplicate position as well as whole-frame shifts.
    let mut tally: Vec<_> = (-60..=64)
        .map(|p| {
            let n = votes
                .iter()
                .enumerate()
                .filter(|(j, v)| v.strong && source(*j, p) == v.index as i32)
                .count();
            (n, p)
        })
        .collect();
    tally.sort_unstable();
    let (n, p) = tally.pop()?;
    (3 * n >= 2 * votes.len() && (n - tally.last()?.0) * 12 >= votes.len()).then_some(p)
}

fn picture(s: Source<'_>, n: usize) -> &[u8] {
    let stride = s.pictures.len() / s.times.len();
    &s.pictures[n * stride..(n + 1) * stride]
}
fn thumb(s: Source<'_>, n: usize) -> &[u8] {
    &s.thumbnails[n * STRIDE..(n + 1) * STRIDE]
}

// Compare the decoded residual with the actual integer perturbation that a
// one-percent blend would produce before encoding. Sub-LSB changes cannot
// vote. Test both signs so offsets and global fades cannot supply support.
fn projection(center: &[u8], candidate: &[u8], neighbor: &[u8]) -> Option<(i64, usize)> {
    let (mut motion, mut dot) = (0i64, 0i64);
    let mut signs = [0usize; 2];
    for ((&a, &b), &other) in center.iter().zip(candidate).zip(neighbor) {
        let d = i64::from(other) - i64::from(a);
        let mix = (d + 50).div_euclid(100);
        if mix == 0 {
            continue;
        }
        signs[usize::from(mix > 0)] += 1;
        motion += mix * mix;
        dot += mix * (i64::from(b) - i64::from(a));
    }
    // Thousandths of a one-percent change. No score if too few pixels
    // survive rounding or the change is nearly all in one direction.
    (signs[0].min(signs[1]) >= 8 && signs[0] + signs[1] >= 24)
        .then(|| (1000 * dot / motion, signs[0].min(signs[1])))
}

// A consistent blend can survive a single-frame test at the most favorable
// points of the codec noise. Check the direction on ALL informative centers,
// including the ones that failed the individual match threshold.
fn balanced(deltas: &mut [i64]) -> bool {
    if deltas.len() < 8 {
        return false;
    }
    deltas.sort_unstable();
    let n = deltas.len();
    let median_twice = deltas[(n - 1) / 2] + deltas[n / 2];
    let negative = deltas.iter().filter(|&&d| d < 0).count();
    let positive = deltas.iter().filter(|&&d| d > 0).count();
    median_twice.abs() < 1000 && 4 * negative.max(positive) < 3 * n
}

// At higher compression the smallest moving edges are often dominated by
// quantization noise. Aggregate the direction using independent support in
// both signs and both neighbors. Limit the influence of any single picture.
fn supported(deltas: &[(i64, usize)]) -> bool {
    let mut sum = 0;
    let mut total = 0;
    let mut strong = 0;
    for &(d, support) in deltas {
        let weight = support.min(128) as i64;
        sum += d * weight;
        total += weight;
        strong += usize::from(support >= 64);
    }
    deltas.len() >= 8
        && strong >= 3
        && sum.abs() < 250 * total
        && [-1, 1].into_iter().all(|sign| {
            4 * deltas.iter().filter(|&&(d, _)| d * sign > 0).count() < 3 * deltas.len()
        })
}

// Require a margin over both adjacent times on the complete YUV picture.
// This verifies timing only. Existing blend, residual and color tests still apply.
fn distinct(a: Source<'_>, b: Source<'_>, i: usize, j: usize) -> bool {
    let candidate = picture(b, j);
    let error = |k| {
        picture(a, k)
            .iter()
            .zip(candidate)
            .map(|(&x, &y)| u64::from(x.abs_diff(y)).pow(2))
            .sum::<u64>()
    };
    let current = error(i);
    i > 0 && i + 1 < a.times.len() && 4 * current < 3 * error(i - 1).min(error(i + 1))
}

// Luma can match even when chroma comes from an adjacent time. Look
// independently for donor motion on each color plane above the noise floor.
fn color(center: &[u8], candidate: &[u8], neighbor: &[u8]) -> bool {
    let (mut motion, mut dot, mut n) = (0i64, 0i64, 0);
    for ((&a, &b), &other) in center.iter().zip(candidate).zip(neighbor) {
        let d = i64::from(other) - i64::from(a);
        if d.abs() >= 4 {
            motion += d * d;
            dot += d * (i64::from(b) - i64::from(a));
            n += 1;
        }
    }
    n >= 16 && 3 * dot.abs() < motion
}

fn confirms(a: Source<'_>, b: Source<'_>, i: usize, j: usize) -> bool {
    let center = picture(a, i);
    let candidate = picture(b, j);
    let mut residual = 0u64;
    for (&x, &y) in center.iter().zip(candidate) {
        let d = x.abs_diff(y);
        if d > 24 {
            return false;
        }
        residual += u64::from(d).pow(2);
    }
    let y = center.len() * 2 / 3;
    let u = y..y + y / 4;
    let v = u.end..center.len();
    residual <= 2 * center.len() as u64
        && [i - 1, i + 1].into_iter().all(|k| {
            let other = picture(a, k);
            [u.clone(), v.clone()].into_iter().all(|plane| {
                color(
                    &center[plane.clone()],
                    &candidate[plane.clone()],
                    &other[plane],
                )
            })
        })
}

fn screen([a, b]: [&Prepared; 2], map: &Alignment, candidates: &[Pair]) -> Vec<Pair> {
    let (Some(x), Some(y)) = (&a.track, &b.track) else {
        return vec![];
    };
    let mut check = Alignment {
        left: map.left.clone(),
        right: map.right.clone(),
        pairs: vec![],
        resolved_left: vec![],
    };
    check.merge_program(candidates);
    let mut review = crate::mixture::filter(&a.clip.grids, &b.clip.grids, &mut check, true, true);
    review.screen_exposures(&a.clip, &b.clip, &mut check);
    crate::excursion::screen(&a.clip.grids, &b.clip.grids, &mut check);
    crate::replay::screen(&a.clip, &b.clip, &a.colors, &b.colors, &mut check);
    crate::chroma::screen(x, y, &mut check);
    check.pairs
}

pub(crate) fn recover(
    map: &mut Alignment,
    inputs: [&Prepared; 2],
    sources: [Source<'_>; 2],
    review: &Review,
) -> Option<Recovery> {
    // Never promote a withheld or contested result, never bootstrap from
    // partial locks. The regional caller has validated dimensions and buffers.
    if !map.pairs.is_empty()
        || !review.initial_withheld.is_empty()
        || !review.ticker_conflicts.is_empty()
        || !review.time_conflicts.is_empty()
        || !review.conflicts.is_empty()
        || !review.phase_conflicts.is_empty()
        || !review.repeats.is_empty()
        || map
            .left
            .iter()
            .chain(&map.right)
            .any(|v| *v != Reason::Ambiguous)
    {
        return None;
    }
    let s = usize::from(map.left.len() > map.right.len());
    let f = 1 - s;
    let (a, b) = (sources[s], sources[f]);
    if !steady(a.times, b.times) {
        return None;
    }
    let votes: Vec<_> = b
        .thumbnails
        .chunks_exact(STRIDE)
        .map(|x| vote(a.thumbnails, x))
        .collect();
    let p = phase(&votes)?;
    let mut groups = vec![vec![]; a.times.len()];
    for j in 0..votes.len() {
        if let Some(slots) = groups.get_mut(source(j, p) as usize) {
            slots.push(j);
        }
    }
    let agrees = |i: usize| {
        !groups[i].is_empty()
            && groups[i]
                .iter()
                .all(|&j| votes[j].strong && votes[j].index == i)
    };
    let mut proposals = vec![];
    let mut deltas = vec![];
    let mut weighted = vec![];
    let mut alternate = vec![];
    let mut hints = vec![];
    for i in 1..groups.len() - 1 {
        let (Some(&l), Some(&j), Some(&r)) = (
            groups[i - 1].first(),
            groups[i].first(),
            groups[i + 1].first(),
        ) else {
            continue;
        };
        let Some(h) = inputs[s].clip.hashes[i] else {
            continue;
        };
        if groups[i].iter().any(|&k| {
            !matches!(inputs[f].clip.hashes[k],Some(v) if (h ^ v).count_ones() <= 8)
                || (votes[k].strong && votes[k].index != i)
                || error(thumb(a, i), thumb(b, k)) > STRIDE as u32 / 2
        }) {
            continue;
        }
        // No extrapolation across low-evidence runs or a local cut.
        if !(i.saturating_sub(3)..i).any(agrees) || !(i + 1..(i + 4).min(groups.len())).any(agrees)
        {
            continue;
        }
        let d = (h ^ inputs[f].clip.hashes[j]?).count_ones();
        let (u, v) = if s == 0 { (i, j) } else { (j, i) };
        let x = [i - 1, i, i + 1].map(|k| thumb(a, k));
        let y = [l, j, r].map(|k| thumb(b, k));
        let evidence = neighborhood::measure(x, y, 32, 32);
        hints.push(Hint {
            i: u,
            j: v,
            distance: d,
            tier: 1,
            scene: false,
            evidence,
        });
        let n = picture(a, i).len() * 2 / 3;
        let [Some((before, left)), Some((after, right))] = [i - 1, i + 1].map(|k| {
            projection(
                &picture(a, i)[..n],
                &picture(b, j)[..n],
                &picture(a, k)[..n],
            )
        }) else {
            continue;
        };
        deltas.push(after - before);
        weighted.push((after - before, left.min(right)));
        // Each residual must favor the exact original over either signed
        // perturbation. Require the same visual phase on five originals.
        if before.abs().max(after.abs()) < 500
            && i >= 2
            && i + 2 < groups.len()
            // One altered copy can disappear under compression. Without any
            // earlier matches, admit single-delivery anchors only.
            && groups[i].len() == 1
            && confirms(a, b, i, j)
        {
            let span = i - 2..=i + 2;
            if span.clone().all(agrees) {
                proposals.push((u, v, d));
            }
            if left.min(right) >= 64
                && before.abs().max(after.abs()) < 400
                && (i - 1..=i + 1).all(agrees)
                && span.clone().filter(|&k| agrees(k)).count() >= 4
                && span.clone().all(|k| {
                    !groups[k].is_empty()
                        && groups[k]
                            .iter()
                            .all(|&slot| votes[slot].index == k && distinct(a, b, k, slot))
                })
            {
                alternate.push((u, v, d));
            }
        }
    }
    let accepted = if !proposals.is_empty() && balanced(&mut deltas) {
        screen(inputs, map, &proposals)
    } else if !alternate.is_empty() && supported(&weighted) {
        screen(inputs, map, &alternate)
    } else {
        Vec::new()
    };
    let added = map.merge_program(&accepted);
    hints.retain(|h| map.left[h.i] == Reason::Ambiguous);
    Some(Recovery {
        added,
        hints: trace::describe(hints, map, sources.map(|s| s.times)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fractional_clocks_accept_origins_but_not_broken_cadence() {
        let slow: Vec<i64> = (0..48).map(|i| i * 1_001_000 / 24).collect();
        let mut fast: Vec<i64> = (0..60).map(|i| 2_000_000 + i * 1_001_000 / 30).collect();
        assert!(steady(&slow, &fast));
        assert!(!steady(&fast, &slow));
        assert!(!steady(&slow[..12], &fast[..15]));
        assert!(!steady(&slow, &fast[..55]));
        fast[20] += 3_000;
        assert!(!steady(&slow, &fast));
        fast[20] = i64::MAX;
        assert!(!steady(&slow, &fast));
        fast[0] = i64::MIN;
        assert!(!steady(&slow, &fast));
    }

    fn delivery_votes(offset: i32) -> Vec<Vote> {
        (0..60)
            .map(|j| {
                let i = (j / 5 * 4 + [0, 1, 1, 2, 3][j % 5]) as i32 + offset;
                Vote {
                    index: i.max(0) as usize,
                    strong: (0..48).contains(&i),
                }
            })
            .collect()
    }

    #[test]
    fn motion_votes_locate_shift_and_refuse_competing_repeat_phases() {
        for n in [-1, 0, 1] {
            assert_eq!(phase(&delivery_votes(n)), Some(1 + 5 * n));
        }
        assert_eq!(source(0, -1), -1);
        assert_eq!(source(0, -5), -1);
        let mut votes = delivery_votes(0);
        for j in (32..60).step_by(5) {
            votes[j].index += 1;
        }
        assert_eq!(phase(&votes), None);
        for v in &mut votes {
            v.strong = false;
        }
        assert_eq!(phase(&votes), None);
    }

    #[test]
    fn rivals_and_flat_ties_have_no_vote() {
        let mut slow = vec![110; STRIDE * 2];
        let candidate = vec![110; STRIDE];
        assert!(!vote(&slow, &candidate).strong);
        slow[STRIDE..].fill(111);
        let win = vote(&slow, &candidate);
        assert!(win.strong);
        assert_eq!(win.index, 0);
        assert!(!vote(&slow, &vec![112; STRIDE]).strong);
    }

    #[test]
    fn signed_quantized_residual_and_channel_timing() {
        let center = [120; 32];
        let other = std::array::from_fn::<_, 32, _>(|p| if p % 2 == 0 { 180 } else { 60 });
        let mix = std::array::from_fn::<_, 32, _>(|p| if p % 2 == 0 { 121 } else { 119 });
        assert_eq!(projection(&center, &center, &other), Some((0, 16)));
        assert_eq!(projection(&center, &mix, &other), Some((1000, 16)));
        assert_eq!(projection(&center, &mix, &[121; 32]), None);
        assert_eq!(projection(&center, &mix, &[200; 32]), None);
        assert!(color(&center, &center, &other));
        assert!(!color(&center, &other, &other));
        assert!(!color(&center, &center, &center));
    }

    #[test]
    fn broad_motion_needs_both_directions_and_several_frames() {
        let mut rows = [
            (50, 100),
            (50, 100),
            (-25, 100),
            (-50, 100),
            (800, 8),
            (800, 8),
            (800, 8),
            (800, 8),
        ];
        assert!(!supported(&rows));
        rows[1].0 = -25;
        assert!(supported(&rows));
        assert!(!supported(&rows[..7]));
        rows[2].1 = 8;
        rows[3].1 = 8;
        assert!(!supported(&rows));
        // One very active picture must not erase a consistent residual.
        assert!(!supported(&[
            (900, 100),
            (900, 100),
            (900, 100),
            (900, 100),
            (900, 100),
            (-100, 100),
            (-100, 100),
            (-100, 10000)
        ]));
    }

    #[test]
    fn full_pixel_vote_requires_a_lead_on_both_neighbors() {
        let source = Source {
            pictures: &[20, 40, 45],
            thumbnails: &[],
            times: &[0, 1, 2],
            sound: None,
        };
        let candidate = Source {
            pictures: &[30, 39, 43],
            ..source
        };
        assert!(distinct(source, candidate, 1, 1));
        assert!(!distinct(source, candidate, 1, 0));
        assert!(!distinct(source, candidate, 1, 2));
        assert!(!distinct(source, candidate, 0, 1));
        assert!(!distinct(source, candidate, 2, 1));
    }

    #[test]
    fn many_weak_changes_in_one_direction_can_veto_an_isolated_match() {
        assert!(!balanced(&mut [0; 7]));
        assert!(balanced(&mut [40, -500, 99, -90, 24, -340, 500, -150]));
        assert!(!balanced(&mut [0, 100, 100, 100, 100, 100, 100, -100]));
        assert!(!balanced(&mut [-900, -700, -900, -700, -900, 5, 7, 9]));
        assert!(!balanced(&mut [900, 700, 900, 700, 900, -5, -7, -9]));
    }
}

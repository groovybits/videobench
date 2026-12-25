// SPDX-License-Identifier: LGPL-2.1-or-later
//! Independent program time under two different moving lower strips.
//! The edit locates candidates only. Each half must beat every rival.
mod joint;
mod step;
mod track;
use super::{aperture_rows, field, Data, Model, Pair, Source};
use crate::regional::{ticker, STRIDE};

// Look for a persistent, broad, moving difference near the bottom. The
// end probes need only be synchronized at the two ends of a single gap.
fn band([a, b]: [Source<'_>; 2]) -> Option<(usize, usize)> {
    let mut active = vec![];
    for y in 24..32 {
        let mut votes = [0; 4];
        for end in [false, true] {
            for n in 0..5 {
                let row = |s: Source<'_>| if end { s.times.len() - 1 - n } else { n };
                let [i, j] = [a, b].map(row);
                for (k, v) in votes.iter_mut().enumerate() {
                    let (mut diff, mut da, mut db) = (0, 0, 0);
                    for p in y * 32 + k * 8..y * 32 + k * 8 + 8 {
                        let at = |s: Source<'_>, t: usize| s.thumbnails[t * STRIDE + p];
                        let next = |t| if end { t - 1 } else { t + 1 };
                        diff += u32::from(at(a, i).abs_diff(at(b, j)));
                        da += u32::from(at(a, i).abs_diff(at(a, next(i))));
                        db += u32::from(at(b, j).abs_diff(at(b, next(j))));
                    }
                    *v += usize::from(diff > 8 * 32 && da > 8 * 4 && db > 8 * 4);
                }
            }
        }
        if votes.iter().filter(|&&v| v >= 6).count() >= 3 {
            active.push(y);
        }
    }
    let (lo, hi) = (*active.first()?, *active.last()?);
    (hi - lo <= 4).then_some((lo.saturating_sub(1), (hi + 2).min(32)))
}

// Keep the original precision of the 4x4 sums. Store the two halves
// contiguously for the reciprocal comparisons.
struct Body([Vec<i32>; 2]);
impl Body {
    fn sample(d: &Data<'_>, m: &Model, k: usize, n: usize) -> Self {
        let p = d.plane(k, n, 0);
        let cols = (d.w / 8).min(88);
        let rows = (d.h * 3 / 16).min(96);
        Self([0, 1].map(|side| {
            let mut v = Vec::with_capacity(rows * cols);
            for r in 0..rows {
                for c in 0..cols {
                    let y = r * (d.h * 3 / 4) / rows;
                    let x = side * (d.w / 2) + c * (d.w / 2) / cols;
                    let mut sum = 0;
                    for j in y..y + 4 {
                        for i in x..x + 4 {
                            sum += i32::from(p.get(i, j, m.crop[k], d.w));
                        }
                    }
                    v.push(sum);
                }
            }
            v
        }))
    }

    fn cost(&self, other: &Self, side: usize, stop: f64) -> f64 {
        let norm = (256 * self.0[side].len()) as f64;
        let bound = (stop * norm).ceil() as u64;
        let mut total = 0u64;
        for (x, y) in self.0[side].chunks(64).zip(other.0[side].chunks(64)) {
            total += x
                .iter()
                .zip(y)
                .map(|(&u, &v)| u64::from(u.abs_diff(v)).pow(2))
                .sum::<u64>();
            if total > bound {
                break;
            }
        }
        total as f64 / norm
    }
}

fn unique(a: &[Body], b: &[Body], (i, j): Pair) -> bool {
    (0..2).all(|side| {
        let win = a[i].cost(&b[j], side, 9.);
        if win > 9. {
            return false;
        }
        let required = win * 1.15 + 0.08;
        a.iter()
            .enumerate()
            .all(|(p, x)| p == i || x.cost(&b[j], side, required) > required)
            && b.iter()
                .enumerate()
                .all(|(q, y)| q == j || y.cost(&a[i], side, required) > required)
    })
}

// Check the residual against each temporal direction independently.
// At the cut include both the physical neighbor and the retained one.
fn quiet(a: &Body, b: &Body, other: [&Body; 2]) -> bool {
    // Opposite residuals can cancel globally. Each half also has to
    // pass by itself, with a noise allowance for sparse moving detail.
    let (mut total, mut net) = (0i64, 0i64);
    for side in 0..2 {
        let (mut energy, mut dot, mut noise, mut n) = (0i64, 0i64, 0i64, 0);
        for p in 0..a.0[side].len() {
            let (x, y) = (a.0[side][p], b.0[side][p]);
            let change = i64::from(other[0].0[side][p] + other[1].0[side][p] - x - y);
            if change.abs() >= 32 * 16 {
                let residual = i64::from(y - x);
                energy += change * change;
                dot += change * residual;
                noise += residual * residual;
                n += 1;
            }
        }
        if n < 12 {
            return false;
        }
        let bias = 2. * dot.abs() as f64 / energy as f64;
        let allowance = 2. * (noise as f64 / (energy as f64 * f64::from(n))).sqrt();
        if bias + allowance >= 0.03 {
            return false;
        }
        total += energy;
        net += dot;
    }
    100 * net.abs() < total
}

// A weak blend can survive compression at far less than its original
// amplitude. Compare the residual with the *difference* of the two
// neighbors, cancelling any common center term. Even a small fraction
// can be systematic across many moving cells. This normalized projection
// is a veto, not a probability (neighboring cells are correlated).
fn balance(a: &Body, b: &Body, before: [&Body; 2], after: [&Body; 2]) -> Option<f64> {
    let (mut energy, mut dot, mut noise, mut n) = (0i64, 0i64, 0i64, 0);
    for side in 0..2 {
        for p in 0..a.0[side].len() {
            let sum = |pair: [&Body; 2]| pair[0].0[side][p] + pair[1].0[side][p];
            let delta = i64::from(sum(after) - sum(before));
            if delta.abs() >= 32 * 16 {
                let residual = i64::from(b.0[side][p] - a.0[side][p]);
                energy += delta * delta;
                dot += delta * residual;
                noise += residual * residual;
                n += 1;
            }
        }
    }
    let signal = f64::from(n) * (dot as f64).powi(2);
    let scale = energy as f64 * noise as f64;
    if signal > 36. * scale {
        return None;
    }
    // Keep the previous veto exact. Retain the sign for the secondary
    // step test only after the original motion screen has passed.
    Some((dot as f64).signum() * (signal / scale.max(1.)).sqrt())
}

fn motion(a: &[Body], b: &[Body], map: &[usize], j: usize) -> Option<f64> {
    let i = map[j];
    // At an outer edge use the center for the absent direction.
    let pair = |q| [&a[map[q]], &b[q]];
    let before = pair(j.saturating_sub(1));
    let after = pair((j + 1).min(b.len() - 1));
    let bias = balance(&a[i], &b[j], before, after)?;
    for q in [j.checked_sub(1), (j + 1 < b.len()).then_some(j + 1)]
        .into_iter()
        .flatten()
    {
        let p = map[q];
        if !quiet(&a[i], &b[j], [&a[p], &b[q]]) {
            return None;
        }
        if p.abs_diff(i) > 1 {
            let donor = &a[if p < i { i - 1 } else { i + 1 }];
            let side = [donor, donor];
            let (left, right) = if p < i { (side, after) } else { (before, side) };
            if !quiet(&a[i], &b[j], side) || balance(&a[i], &b[j], left, right).is_none() {
                return None;
            }
        }
    }
    Some(bias)
}

// Check compact luma AND chroma changes outside the detected strip.
// A static body difference must not disappear into temporal centering.
fn consistent(data: &Data<'_>, m: &Model, band: (usize, usize), (i, j): Pair) -> bool {
    for ch in 0..3 {
        let [a, b] = [data.plane(0, i, ch), data.plane(1, j, ch)];
        let mut sum = 0i64;
        let mut count = 0;
        for y in (0..=a.height - 4).step_by(4) {
            if y < a.height * band.1 / 32 && y + 4 > a.height * band.0 / 32 {
                continue;
            }
            for x in (0..=a.width - 4).step_by(4) {
                let mut diff = 0i32;
                for v in y..y + 4 {
                    for u in x..x + 4 {
                        diff += i32::from(a.get(u, v, m.crop[0], data.w))
                            - i32::from(b.get(u, v, m.crop[1], data.w));
                    }
                }
                if diff.abs() > 16 * 24 {
                    return false;
                }
                sum += i64::from(diff).pow(2);
                count += 1;
            }
        }
        if count == 0 || sum > count * 256 * 12 {
            return false;
        }
    }
    true
}

// Two different crawls can leave the program itself uninterrupted. With
// no cut to locate, demand an unambiguous match over the entire run. Each
// half must independently beat every other picture in both directions.
// Also reject close copies within either deck, even under different text.
fn continuous_body(a: &[Body], b: &[Body]) -> bool {
    a.len() == b.len()
        && (0..a.len()).all(|i| {
            unique(a, b, (i, i))
                && [a, b].iter().all(|deck| {
                    deck[..i]
                        .iter()
                        .all(|other| (0..2).all(|side| deck[i].cost(other, side, 9.) > 9.))
                })
        })
}

fn continuous(data: &Data<'_>, model: &Model, strip: Pair, a: &[Body], b: &[Body]) -> Vec<Pair> {
    if !continuous_body(a, b) {
        return vec![];
    }
    let mut reverse = Data {
        decks: data.decks,
        w: data.w,
        h: data.h,
    };
    reverse.decks.swap(0, 1);
    let mut flipped = model.clone();
    flipped.crop.swap(0, 1);
    let map: Vec<_> = (0..b.len()).collect();
    (0..b.len())
        .filter_map(|i| {
            let pair = (i, i);
            let bias = motion(a, b, &map, i)?;
            // Motion magnitudes and the spatial check are symmetric. The
            // signed residual changes direction when the decks are swapped.
            (consistent(data, model, strip, pair)
                && !step::suspect(data, model, pair, &map, bias)
                && !step::suspect(&reverse, &flipped, pair, &map, -bias))
            .then_some(pair)
        })
        .collect()
}

pub(in crate::regional) fn proposals(mut decks: [Source<'_>; 2], w: usize, h: usize) -> Vec<Pair> {
    let flip = decks[0].times.len() < decks[1].times.len();
    if flip {
        decks.swap(0, 1);
    }
    let [long, short] = decks.map(|s| s.times.len());
    let gap = long - short;
    if short < 16 || long > 128 || gap > short / 4 || w < 128 || h < 96 {
        return vec![];
    }
    let (mut lo, mut hi) = (u64::MAX, 0);
    for d in decks {
        for t in d.times.windows(2) {
            let dt = t[1].abs_diff(t[0]);
            lo = lo.min(dt);
            hi = hi.max(dt);
        }
    }
    if lo < 8000 || hi - lo > 1500 {
        return vec![];
    }
    let Some(strip) = band(decks) else {
        return vec![];
    };
    let data = Data { decks, w, h };
    let model = match aperture_rows(&data, h * 3 / 4) {
        None => Model::default(),
        Some(m) => match field::refine_rows(&data, m, h * 3 / 4) {
            Some(v) => v,
            None => return vec![],
        },
    };
    let [a, b] = [0, 1].map(|k| {
        (0..decks[k].times.len())
            .map(|n| Body::sample(&data, &model, k, n))
            .collect::<Vec<_>>()
    });
    if gap == 0 {
        return continuous(&data, &model, strip, &a, &b);
    }
    let cuts = [0, 1].map(|side| {
        let cost: Vec<_> = b
            .iter()
            .enumerate()
            .map(|(j, y)| [j, j + gap].map(|i| a[i].cost(y, side, f64::INFINITY)))
            .collect();
        ticker::locate(&cost, 9.)
    });
    let [Some(cut), Some(other)] = cuts else {
        return vec![];
    };
    if cut != other {
        return vec![];
    }
    let map: Vec<_> = (0..short)
        .map(|j| if j < cut { j } else { j + gap })
        .collect();
    let support: Vec<_> = map
        .iter()
        .enumerate()
        .map(|(j, &i)| unique(&a, &b, (i, j)))
        .collect();
    for run in [&support[..cut], &support[cut..]] {
        if run.iter().filter(|&&v| v).count() * 4 < run.len() * 3 {
            return vec![];
        }
    }
    map.iter()
        .enumerate()
        .filter_map(|(j, &i)| {
            let (start, end) = if j < cut { (0, cut) } else { (cut, short) };
            let near = &support[start.max(j.saturating_sub(2))..end.min(j + 3)];
            if !support[j] || near.iter().filter(|&&v| v).count() < 3 {
                return None;
            }
            let bias = motion(&a, &b, &map, j)?;
            (consistent(&data, &model, strip, (i, j))
                && !step::suspect(&data, &model, (i, j), &map, bias))
            .then_some(if flip { (j, i) } else { (i, j) })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_static_or_local_bug_is_not_a_pair_of_moving_strips() {
        let t: Vec<_> = (0..20).map(|i| i * 40000).collect();
        let flat = vec![16; 20 * STRIDE];
        let mut a = flat.clone();
        let mut b = flat.clone();
        for i in 0..20 {
            let p = i * STRIDE + 27 * 32;
            a[p..p + 32].fill(if i % 2 == 0 { 25 } else { 80 });
            b[p..p + 32].fill(if i % 2 == 0 { 190 } else { 225 });
        }
        let src = Source {
            pictures: &[],
            thumbnails: &flat,
            times: &t,
            sound: None,
        };
        assert_eq!(
            band([
                Source {
                    thumbnails: &a,
                    ..src
                },
                src
            ]),
            None
        );
        assert_eq!(
            band([
                Source {
                    thumbnails: &a,
                    ..src
                },
                Source {
                    thumbnails: &b,
                    ..src
                }
            ]),
            Some((26, 29))
        );
        for i in 0..20 {
            let p = i * STRIDE + 27 * 32;
            b[p + 8..p + 32].fill(180);
        }
        assert_eq!(
            band([
                Source {
                    thumbnails: &a,
                    ..src
                },
                Source {
                    thumbnails: &b,
                    ..src
                }
            ]),
            None
        );
    }

    fn frame(x: i32, y: i32) -> Body {
        Body([vec![16 * x; 32], vec![16 * y; 32]])
    }
    #[test]
    fn continuous_program_requires_both_halves_and_no_internal_repeats() {
        let a = [frame(40, 50), frame(70, 90), frame(90, 100)];
        let b = [frame(41, 49), frame(69, 91), frame(91, 99)];
        assert!(continuous_body(&a, &b) && continuous_body(&b, &a));
        let shifted = [frame(70, 90), frame(90, 100), frame(40, 50)];
        let wrong_half = [frame(40, 90), frame(70, 50), frame(90, 100)];
        for rival in [&shifted, &wrong_half] {
            assert!(!continuous_body(&a, rival) && !continuous_body(rival, &a));
        }
        let repeated = [frame(40, 50), frame(70, 90), frame(41, 51)];
        assert!(!continuous_body(&repeated, &repeated));

        // All cross-deck winners are distinct, but the left half of the
        // first deck alone has a near repeat.
        let a = [frame(40, 50), frame(42, 90), frame(90, 100)];
        let b = [frame(39, 50), frame(43, 90), frame(90, 100)];
        assert!((0..3).all(|i| unique(&a, &b, (i, i))));
        assert!(!continuous_body(&a, &b) && !continuous_body(&b, &a));
    }

    #[test]
    fn each_half_must_pick_the_same_unique_center() {
        let a = [frame(40, 50), frame(70, 90)];
        let b = [frame(41, 49), frame(70, 90)];
        assert!(unique(&a, &b, (0, 0)));
        let c = [frame(41, 49), frame(40, 90)];
        assert!(!unique(&a, &c, (0, 0)));
        assert!(!unique(&c, &a, (0, 0)));
        assert!(!unique(&a, &[frame(40, 50), frame(40, 50)], (0, 0)));
    }
    #[test]
    fn a_small_consistent_pull_can_hide_below_the_fraction_limit() {
        let (a, b, lo, hi) = (
            frame(100, 100),
            frame(101, 101),
            frame(10, 10),
            frame(190, 190),
        );
        assert!(quiet(&a, &b, [&lo, &lo]) && quiet(&a, &b, [&hi, &hi]));
        assert!(balance(&a, &b, [&lo, &lo], [&hi, &hi]).is_none());
        assert!(balance(&b, &a, [&hi, &hi], [&lo, &lo]).is_none());
        assert!(balance(&a, &a, [&lo, &lo], [&hi, &hi]).is_some());
        assert!(balance(&a, &b, [&hi, &hi], [&hi, &hi]).is_some());
    }

    #[test]
    fn a_blend_or_flat_transition_cannot_confirm_a_time() {
        let (x, y, mix) = (frame(40, 40), frame(140, 140), frame(50, 50));
        assert!(quiet(&x, &x, [&y, &y]));
        assert!(!quiet(&x, &x, [&x, &x]));
        assert!(!quiet(&x, &mix, [&y, &y]));
        let cancel = frame(44, 36);
        assert!(!quiet(&x, &cancel, [&y, &y]));
        let sparse = frame(140, 40);
        assert!(!quiet(&x, &x, [&sparse, &sparse]));
    }
}

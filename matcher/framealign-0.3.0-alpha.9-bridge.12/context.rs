//! Optional before/after checks. These use the same thumbnail grids as tracking.
use crate::align::{Alignment, Reason};
use crate::consensus::Diagonal;
use crate::refine::{Clip, Grid};

#[derive(Clone, Copy, Default, Debug)]
struct Sample {
    slope: f64,
    correlation: f64,
    motion: f64,
    noise: f64,
}

// A signed time projection in frames. The center of each vector is removed
// so uniform exposure changes cannot create a vote. Reversing inputs negates
// the slope but leaves the energy and the decisions unchanged.
fn sample(a: &[Grid], b: &[Grid], i: usize, j: usize) -> Option<Sample> {
    if i == 0 || j == 0 || i + 1 >= a.len() || j + 1 >= b.len() {
        return None;
    }
    let (mut v, mut r, mut vv, mut rr, mut vr) = (0i64, 0i64, 0i64, 0i64, 0i64);
    for k in 0..256 {
        let d = i64::from(a[i + 1][k] + b[j + 1][k]) - i64::from(a[i - 1][k] + b[j - 1][k]);
        let e = i64::from(b[j][k]) - i64::from(a[i][k]);
        v += d;
        r += e;
        vv += d * d;
        rr += e * e;
        vr += d * e;
    }
    // Grids sum four pixels. The derivative also spans two frames and two inputs.
    let m = (256 * vv - v * v) as f64 / (4096. * 4096.);
    let n = (256 * rr - r * r) as f64 / (1024. * 1024.);
    let c = (256 * vr - v * r) as f64 / (4096. * 1024.);
    if m > 40. * 40. || n > 24. * 24. {
        return None;
    }
    Some(Sample {
        slope: c / m.max(1.),
        correlation: c / (m * n).sqrt().max(1.),
        motion: m,
        noise: n,
    })
}

fn median(x: &mut [f64]) -> f64 {
    x.sort_unstable_by(f64::total_cmp);
    (x[(x.len() - 1) / 2] + x[x.len() / 2]) * 0.5
}

pub(crate) fn mixed(a: &[Grid], b: &[Grid], i: usize, j: usize, path: &Diagonal) -> bool {
    let Some(center) = sample(a, b, i, j) else {
        return false;
    };
    if !(0.02..0.55).contains(&center.slope.abs())
        || center.motion < 9.
        || center.noise > 144.
        || !path.consistent(i, j)
    {
        return false;
    }
    let sign = center.slope.signum();
    let mut local = [0.; 17];
    let mut corr = [0.; 17];
    local[0] = center.slope.abs();
    corr[0] = center.correlation * sign;
    let mut bias = 0.0_f64;
    for (side, step) in [-1isize, 1].into_iter().enumerate() {
        let mut distant = [0.; 14];
        let mut count = 0;
        let start = 1 + side * 8;
        for t in 1..=26 {
            let d = step * t;
            let (Some(x), Some(y)) = (i.checked_add_signed(d), j.checked_add_signed(d)) else {
                break;
            };
            if !path.consistent(x, y) {
                break;
            }
            let Some(e) = sample(a, b, x, y) else { break };
            let shift = (e.slope * sign).clamp(-0.55, 0.55);
            if t <= 8 {
                let k = start + t as usize - 1;
                local[k] = shift;
                corr[k] = e.correlation * sign;
            } else if t >= 13 && e.motion >= 1. {
                distant[count] = shift;
                count += 1;
            }
        }
        // Keep the two flanks independent. A persistent codec or camera bias
        // on either flank raises the threshold. Never fill a missing flank.
        if count < 4 || median(&mut local[start..start + 8]) < 0.065 {
            return false;
        }
        bias = bias.max(median(&mut distant[..count]));
    }
    local.iter().filter(|&&s| s > 0.).count() >= 12
        && median(&mut corr) >= 0.04
        && median(&mut local) - bias >= 0.06
}

// Require corresponding motion into and out of the candidate picture.
// Each change must be present in both clips, even in a quiet scene.
fn agrees(a: &Grid, b: &Grid, c: &Grid, d: &Grid) -> bool {
    let (mut aa, mut bb, mut ab) = (0i64, 0i64, 0i64);
    let (mut sx, mut sy) = (0i64, 0i64);
    for k in 0..256 {
        let x = i64::from(a[k]) - i64::from(b[k]);
        let y = i64::from(c[k]) - i64::from(d[k]);
        sx += x;
        sy += y;
        aa += x * x;
        bb += y * y;
        ab += x * y;
    }
    // A uniform brightness ramp is not independent evidence for phase.
    // Reject changes dominated by a uniform fade, including quantization
    // noise that can survive exact mean subtraction.
    if sx * sx > 192 * aa || sy * sy > 192 * bb {
        return false;
    }
    aa = 256 * aa - sx * sx;
    bb = 256 * bb - sy * sy;
    ab = 256 * ab - sx * sy;
    aa.min(bb) >= 256 * 100 && 10 * ab >= aa + bb
}

fn err(a: &Grid, b: &Grid) -> i64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| (i64::from(x) - i64::from(y)).pow(2))
        .sum()
}

// Cancel spatial errors that persist across consecutive encoded pictures.
// Predict the center residual only from the pictures directly on either side.
// Either input may contain the stronger compression.
fn centered(x: &[Grid], y: &[Grid], i: usize, j: usize) -> bool {
    let (mut cost, mut r1, mut r2, mut r3, mut r4) = (0i64, 0i64, 0i64, 0i64, 0i64);
    for k in 0..256 {
        let before = i64::from(x[i - 1][k]) - i64::from(y[j - 1][k]);
        let after = i64::from(x[i + 1][k]) - i64::from(y[j + 1][k]);
        let d = 2 * (i64::from(x[i][k]) - i64::from(y[j][k])) - before - after;
        cost += d * d;
        r1 += (d + 2 * (i64::from(x[i - 1][k]) - i64::from(x[i][k]))).pow(2);
        r2 += (d + 2 * (i64::from(x[i + 1][k]) - i64::from(x[i][k]))).pow(2);
        r3 += (d - 2 * (i64::from(y[j - 1][k]) - i64::from(y[j][k]))).pow(2);
        r4 += (d - 2 * (i64::from(y[j + 1][k]) - i64::from(y[j][k]))).pow(2);
    }
    cost <= 4 * 4096 && r1.min(r2).min(r3).min(r4) > cost + 160.max(cost / 10)
}

pub(crate) fn recover(
    a: &Clip,
    b: &Clip,
    map: &mut Alignment,
    cutoff: u32,
    guard: bool,
) -> Vec<usize> {
    let mut found = Vec::new();
    if map.pairs.len() < 2 {
        return vec![];
    }
    let path = Diagonal::new(a.grids.len(), b.grids.len(), &map.pairs);
    let da = crate::window::repeats(a);
    let db = crate::window::repeats(b);
    let (x, y) = (&a.grids, &b.grids);
    for pair in map.pairs.windows(2) {
        let (lo, start, _) = pair[0];
        let (hi, end, _) = pair[1];
        if hi - lo != end - start || !(2..=24).contains(&(hi - lo)) {
            continue;
        }
        for i in lo + 1..hi {
            let j = start + (i - lo);
            if map.left[i] != Reason::Ambiguous
                || map.right[j] != Reason::Ambiguous
                || da[i].duplicate
                || db[j].duplicate
            {
                continue;
            }
            let (Some(h), Some(g)) = (a.hashes[i], b.hashes[j]) else {
                continue;
            };
            let bits = (h ^ g).count_ones();
            if bits > cutoff {
                continue;
            }
            let dist = err(&x[i], &y[j]);
            // Equal end offsets can hide a deletion and compensating insert.
            // A direct competitor anywhere inside the bracket must still lose.
            if (lo..=hi).any(|u| u != i && err(&x[u], &y[j]) <= dist)
                || (start..=end).any(|v| v != j && err(&x[i], &y[v]) <= dist)
            {
                continue;
            }
            let adjusted = dist <= 4096 * 4 && centered(x, y, i, j);
            if dist > 4096 * 16
                || ![(-1isize), (1isize)].into_iter().all(|offset| {
                    let u = i.checked_add_signed(offset).unwrap();
                    let v = j.checked_add_signed(offset).unwrap();
                    agrees(&x[i], &x[u], &y[j], &y[v])
                        && (adjusted
                            || err(&x[i], &y[v]).min(err(&x[u], &y[j])) > dist + 40.max(dist / 20))
                })
            {
                continue;
            }
            let Some(e) = sample(x, y, i, j) else {
                continue;
            };
            // A denominator floor is useful for noisy votes in a long run.
            // For a single recovery it can make weak movement look artificially
            // well aligned. Require phase agreement at the actual motion energy.
            if e.motion < 0.01
                || e.slope.abs() > 0.08 * e.motion.min(1.)
                || e.correlation.abs() > 0.18 * (e.motion * e.noise).sqrt().min(1.)
                || crate::temporal::displaced(a, b, i, j)
            {
                continue;
            }
            if crate::mixture::reason(x, y, i, j, Some(&path), guard, true).is_none() {
                found.push((i, j, bits));
            }
        }
    }
    let mut accepted = Vec::new();
    for (i, j, bits) in found {
        map.pairs.push((i, j, bits));
        map.left[i] = Reason::Matched;
        map.right[j] = Reason::Matched;
        accepted.push(i);
    }
    map.pairs.sort_unstable_by_key(|v| v.0);
    accepted
}

#[cfg(test)]
mod tests {
    use super::*;
    fn clip(grids: Vec<Grid>) -> Clip {
        Clip {
            hashes: vec![Some(0); grids.len()],
            grids,
            traces: Vec::new(),
            raw: vec![],
        }
    }
    fn ends(n: usize) -> Alignment {
        let mut side = vec![Reason::Ambiguous; n];
        side[0] = Reason::Matched;
        side[n - 1] = Reason::Matched;
        Alignment {
            left: side.clone(),
            right: side,
            pairs: vec![(0, 0, 0), (n - 1, n - 1, 0)],
            resolved_left: vec![],
        }
    }
    #[test]
    fn brightness_alone_must_not_bridge_disjoint_interiors() {
        let ramp = |extra: u16| {
            clip(
                (0..10u16)
                    .map(|t| {
                        std::array::from_fn(|i| {
                            (i % 77) as u16 + 170 + 8 * t + if t > 0 && t < 9 { extra } else { 0 }
                        })
                    })
                    .collect(),
            )
        };
        let x = ramp(0);
        let y = ramp(4);
        for (a, b) in [(&x, &y), (&y, &x)] {
            let mut map = ends(10);
            assert!(recover(a, b, &mut map, 8, true).is_empty());
            assert_eq!(map.pairs.len(), 2);
        }
    }
    #[test]
    fn motion_can_recover_a_unique_picture_but_never_an_exact_repeat() {
        let gen =
            |t: usize| std::array::from_fn(|k| 400 + ((k * 11 + t * 7 + k * t * 9) % 31) as u16);
        let a = clip((0..5).map(gen).collect());
        let mut b = clip(a.grids.clone());
        let mut map = ends(5);
        assert_eq!(recover(&a, &b, &mut map, 8, true), [1, 2, 3]);
        b.grids[2] = b.grids[1];
        let mut map = ends(5);
        let found = recover(&a, &b, &mut map, 8, true);
        assert!(!found.contains(&1) && !found.contains(&2));
    }
    #[test]
    fn both_flanks_required_and_constant_bias_is_discounted() {
        let a: Vec<Grid> = (0..75i32)
            .map(|t| {
                std::array::from_fn(|k| {
                    (512 + (t - 37) * 12 * if k % 2 == 0 { 1 } else { -1 }) as u16
                })
            })
            .collect();
        let make = |all: bool| {
            a.iter()
                .enumerate()
                .map(|(i, f)| {
                    std::array::from_fn(|k| {
                        if all || (26..49).contains(&i) {
                            if k % 2 == 0 {
                                f[k] + 2
                            } else {
                                f[k] - 2
                            }
                        } else {
                            f[k]
                        }
                    })
                })
                .collect::<Vec<Grid>>()
        };
        let b = make(false);
        let p = Diagonal::new(75, 75, &[(10, 10, 0), (37, 37, 0), (62, 62, 0)]);
        for (x, y) in [(&a, &b), (&b, &a)] {
            assert!(mixed(x, y, 37, 37, &p));
            assert!(!mixed(&x[..52], &y[..52], 37, 37, &p));
        }
        assert!(!mixed(&a, &make(true), 37, 37, &p));
        let edit = Diagonal::new(75, 75, &[(21, 20, 0), (37, 37, 0)]);
        assert!(!mixed(&a, &b, 37, 37, &edit));
    }
    #[test]
    fn changing_offset_blocks_context_recovery() {
        let a = clip(
            (0..6)
                .map(|i| std::array::from_fn(|k| 400 + ((i * 11 + k * i * 7) % 37) as u16))
                .collect(),
        );
        let mut map = ends(6);
        map.pairs[1].1 = 4;
        map.right[5] = Reason::Ambiguous;
        map.right[4] = Reason::Matched;
        assert!(recover(&a, &a, &mut map, 8, true).is_empty());
    }
}

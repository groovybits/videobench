// SPDX-License-Identifier: LGPL-2.1-or-later
//! Follow the same texture in both neighbors. Motion compensation provides
//! controls for ordinary coding error. An actual blended exposure contributes
//! at the original pixel location, so keep the donor sample unwarped.
use super::{
    joint::{Moments, Regions},
    Data, Model, Pair,
};
const BLOCK: usize = 16;
const BASE: usize = 11;
const TERMS: usize = BASE + 4;
type Point = (usize, usize);

#[derive(Clone, Copy, Default)]
struct Pixel {
    sum: i16,
    error: i16,
}

struct Patch {
    width: usize,
    height: usize,
    pixels: Vec<Pixel>,
}

impl Patch {
    fn sample(data: &Data<'_>, model: &Model, i: usize, j: usize) -> Self {
        let [a, b] = [data.plane(0, i, 0), data.plane(1, j, 0)];
        // Keep both the search and the per-region statistics bounded at HD/UHD.
        let top = data.h * 3 / 4;
        let stride = data.w.div_ceil(704).max(top.div_ceil(360));
        let (width, height) = (data.w / stride, top / stride);
        let mut pixels = Vec::with_capacity(width * height);
        for y in 0..height {
            for x in 0..width {
                let left = i16::from(a.get(x * stride, y * stride, model.crop[0], data.w));
                let right = i16::from(b.get(x * stride, y * stride, model.crop[1], data.w));
                pixels.push(Pixel {
                    sum: left + right,
                    error: right - left,
                });
            }
        }
        Self {
            width,
            height,
            pixels,
        }
    }

    // Minimize absolute error on the two-deck mean. An L1 distance
    // penalty favors staying still in a flat or repeating patch.
    fn track(&self, other: &Self, (x, y): Point) -> usize {
        let start = y * self.width + x;
        let mut best = (u32::MAX, x, y);
        for step in [4isize, 2, 1] {
            let (_, bx, by) = best;
            for dy in -2..=2 {
                let Some(v) = by.checked_add_signed(dy * step) else {
                    continue;
                };
                if v + BLOCK > self.height {
                    continue;
                }
                for dx in -2..=2 {
                    let Some(u) = bx.checked_add_signed(dx * step) else {
                        continue;
                    };
                    if u + BLOCK > self.width {
                        continue;
                    }
                    let origin = v * self.width + u;
                    let mut cost = (u.abs_diff(x) + v.abs_diff(y)) as u32;
                    for row in (2..BLOCK).step_by(4) {
                        for col in (2..BLOCK).step_by(4) {
                            let off = row * self.width + col;
                            cost += u32::from(
                                self.pixels[start + off]
                                    .sum
                                    .abs_diff(other.pixels[origin + off].sum),
                            );
                        }
                        if cost >= best.0 {
                            break;
                        }
                    }
                    if cost < best.0 {
                        best = (cost, u, v);
                    }
                }
            }
        }
        best.2 * self.width + best.1
    }

    fn region(&self, sides: [&Self; 2], (x, y): Point, support: &mut [usize; 2]) -> Moments<TERMS> {
        let matched = sides.map(|p| self.track(p, (x, y)));
        let w = self.width;
        let mut local = Moments::default();
        let mut active = [false; 2];
        for row in 0..BLOCK {
            for col in 0..BLOCK {
                let off = row * w + col;
                let p = y * w + x + off;
                let here = self.pixels[p];
                let [a, b] = sides.map(|side| i32::from(side.pixels[p].sum - here.sum));
                if a.abs().max(b.abs()) < 16 {
                    continue;
                }
                let [s, t] = [a, b].map(|d| (d + 100).div_euclid(200));
                active[0] |= s != 0;
                active[1] |= t != 0;
                let [lo, hi] = [0, 1].map(|k| sides[k].pixels[matched[k] + off]);
                let mean = |i: usize| f64::from(self.pixels[i].sum) * 0.5;
                let dx = mean(p + 2) - mean(p - 2);
                let curvature = |d| (mean(p + d) + mean(p - d) - 2. * mean(p)) / 20.;
                // First remove spatial blur, a horizontal registration bias
                // and the residuals and brightness changes along the tracks.
                // The extended fit also allows smooth changes at fixed pixels.
                let features = [
                    1.,
                    curvature(2),
                    curvature(2 * w),
                    dx / 40.,
                    dx * ((x + col) as f64 / w as f64 - 0.5) / 20.,
                    f64::from(lo.error) / 2.,
                    f64::from(hi.error) / 2.,
                    f64::from(lo.sum - here.sum) / 40.,
                    f64::from(hi.sum - here.sum) / 40.,
                    f64::from(s),
                    f64::from(t),
                    f64::from(a) / 100.,
                    f64::from(b) / 100.,
                    if a > 0 { 1. } else { -1. },
                    if b > 0 { 1. } else { -1. },
                ];
                local.add(features, i32::from(here.error));
            }
        }
        for (count, seen) in support.iter_mut().zip(active) {
            *count += usize::from(seen);
        }
        local
    }
}

fn check(center: &Patch, sides: [&Patch; 2], candidates: [bool; 2]) -> bool {
    let mut regions = Regions::default();
    let mut support = [0; 2];
    let mut count = 0;
    for y in (4..center.height.saturating_sub(BLOCK + 1)).step_by(BLOCK) {
        for x in (8..center.width.saturating_sub(BLOCK + 1)).step_by(BLOCK) {
            count += 1;
            regions.push(center.region(sides, (x, y), &mut support));
        }
    }
    let total = regions.total();
    // A single donor must dominate. Opposite-signed responses of similar
    // magnitude also occurred on unedited moving edges. These ratios are
    // empirical stability checks, not confidence probabilities.
    (0..2).any(|k| {
        let key = BASE - 2 + k;
        // A few moving edges in an otherwise static image can look very
        // convincing. Require a nonzero step in at least one twelfth of
        // the grid as well as the absolute minimum for small pictures.
        if !candidates[k] || support[k] < 16 || 12 * support[k] < count {
            return false;
        }
        let Some((level, variance)) = regions.estimate(&total, key, BASE) else {
            return false;
        };
        if !(0.45..=1.25).contains(&level) || level * level <= 9. * variance {
            return false;
        }
        let Some((other, _)) = regions.estimate(&total, BASE - 2 + (1 - k), BASE) else {
            return false;
        };
        if level <= 1.5 * other.abs() {
            return false;
        }
        // Require a positive step after the smooth temporal terms enter
        // the fit. A weaker first fit needs stronger confirmation.
        let Some((jump, var)) = regions.estimate(&total, key, TERMS) else {
            return false;
        };
        if level * level > 25. * variance {
            jump > 0. && jump * jump > 4. * var
        } else {
            jump > 0.5 && jump * jump > 9. * var
        }
    })
}

pub(super) fn suspect(data: &Data<'_>, model: &Model, (i, j): Pair, candidates: [bool; 2]) -> bool {
    let [before, center, after] =
        [0, 1, 2].map(|k| Patch::sample(data, model, i + k - 1, j + k - 1));
    check(&center, [&before, &after], candidates)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texture(seed: u32) -> Patch {
        let mut state = seed;
        let pixels = (0..128 * 96)
            .map(|_| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                Pixel {
                    sum: 32 + ((state >> 24) as i16 * 7 / 4),
                    error: (state % 7) as i16 - 3,
                }
            })
            .collect();
        Patch {
            width: 128,
            height: 96,
            pixels,
        }
    }

    #[test]
    fn tracks_translation_and_stays_inside_picture() {
        let p = texture(1);
        let mut q = texture(2);
        for row in 0..16 {
            let a = (12 + row) * 128 + 8;
            let b = (8 + row) * 128;
            q.pixels[b..b + 16].copy_from_slice(&p.pixels[a..a + 16]);
        }
        assert_eq!(p.track(&q, (8, 12)), 8 * 128);
        assert_eq!(q.track(&p, (0, 8)), 12 * 128 + 8);
        assert_eq!(p.track(&p, (112, 80)), 80 * 128 + 112);
    }

    #[test]
    fn sparse_or_flat_regions_abstain() {
        let mut center = texture(1);
        let lo = texture(2);
        let hi = texture(3);
        center.pixels.fill(Pixel { sum: 120, error: 1 });
        assert!(!check(&center, [&center, &center], [true, true]));
        center.width = 48;
        center.height = 32;
        let small = Patch {
            width: 48,
            height: 32,
            pixels: lo.pixels,
        };
        let other = Patch {
            width: 48,
            height: 32,
            pixels: hi.pixels,
        };
        assert!(!check(&center, [&small, &other], [true, true]));
    }

    #[test]
    fn rounded_step_needs_the_same_neighbor_in_both_fits() {
        let neighbors = [texture(2), texture(3)];
        let sides = [&neighbors[0], &neighbors[1]];
        for donor in 0..2 {
            let mut center = texture(1);
            for (i, p) in center.pixels.iter_mut().enumerate() {
                p.error = (sides[donor].pixels[i].sum - p.sum + 100).div_euclid(200);
            }
            assert!(check(&center, sides, [true, true]));
            assert!(!check(&center, sides, [donor != 0, donor != 1]));
        }
    }

    #[test]
    fn smooth_coding_error_is_explained_without_a_step() {
        let mut center = texture(4);
        let mut lo = texture(2);
        let hi = texture(3);
        for (i, p) in center.pixels.iter_mut().enumerate() {
            // Make the residual exactly proportional to temporal contrast.
            let slope = (lo.pixels[i].sum - p.sum) / 64;
            lo.pixels[i].sum = p.sum + 64 * slope;
            p.error = slope;
        }
        assert!(!check(&center, [&lo, &hi], [true, true]));
    }
}

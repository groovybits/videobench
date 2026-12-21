//! Check whether a residual is consistent with a fractional temporal offset.
//! Bias, contrast and horizontal/vertical translations are nuisance variables.
//! Their components are removed from both the residual and the time derivative.
use crate::refine::Grid;

const N: usize = 256;
type Plane = [f64; N];

fn center(x: &mut Plane) {
    let mean = x.iter().sum::<f64>() / N as f64;
    for v in x {
        *v -= mean;
    }
}
fn dot(a: &Plane, b: &Plane) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn remove(x: &mut Plane, basis: &Plane) {
    let energy = dot(basis, basis);
    if energy < 1e-6 {
        return;
    }
    let c = dot(x, basis) / energy;
    for (v, w) in x.iter_mut().zip(basis) {
        *v -= c * w;
    }
}

#[derive(Clone, Copy, Default)]
struct Evidence {
    raw: f64,
    shift: f64,
    correlation: f64,
    agree: usize,
    oppose: usize,
}
impl Evidence {
    fn strong(self, sign: f64) -> bool {
        self.raw * sign >= 0.09
            && (0.10..=0.55).contains(&(self.shift * sign))
            && self.correlation * sign >= 0.18
            && self.agree >= 3
            && self.agree >= 2 * self.oppose
    }
}

fn measure(a: &[Grid], b: &[Grid], i: usize, j: usize) -> Evidence {
    if i == 0 || j == 0 || i >= a.len().saturating_sub(1) || j >= b.len().saturating_sub(1) {
        return Evidence::default();
    }
    let mut residual: Plane =
        std::array::from_fn(|k| (f64::from(b[j][k]) - f64::from(a[i][k])) / 4.);
    let mut motion: Plane = std::array::from_fn(|k| {
        (f64::from(a[i + 1][k]) + f64::from(b[j + 1][k])
            - f64::from(a[i - 1][k])
            - f64::from(b[j - 1][k]))
            / 16.
    });
    let mut light: Plane = std::array::from_fn(|k| f64::from(b[j][k] + a[i][k]) / 8.);
    let mut gx: Plane = std::array::from_fn(|k| match k % 16 {
        0 => light[k + 1] - light[k],
        15 => light[k] - light[k - 1],
        _ => (light[k + 1] - light[k - 1]) / 2.,
    });
    let mut gy: Plane = std::array::from_fn(|k| match k / 16 {
        0 => light[k + 16] - light[k],
        15 => light[k] - light[k - 16],
        _ => (light[k + 16] - light[k - 16]) / 2.,
    });
    for v in [&mut residual, &mut motion, &mut light, &mut gx, &mut gy] {
        center(v);
    }
    remove(&mut gx, &light);
    remove(&mut gy, &light);
    remove(&mut gy, &gx);
    let raw = dot(&motion, &motion);
    let raw_cross = dot(&motion, &residual);
    for basis in [&light, &gx, &gy] {
        remove(&mut motion, basis);
        remove(&mut residual, basis);
    }
    let mm = dot(&motion, &motion);
    let ee = dot(&residual, &residual);
    // Little motion, predominantly spatial motion and large cuts are unsafe.
    if mm < 9. * N as f64 || mm < 0.2 * raw || ee < 0.25 * N as f64 || ee > 144. * N as f64 {
        return Evidence::default();
    }
    let em = dot(&residual, &motion);
    let mut ev = Evidence {
        raw: raw_cross / raw,
        shift: em / mm,
        correlation: em / (ee * mm).sqrt(),
        ..Evidence::default()
    };
    let mut regions = [[0.; 3]; 16];
    for k in 0..N {
        let r = &mut regions[(k / 64) * 4 + (k % 16) / 4];
        r[0] += residual[k] * motion[k];
        r[1] += motion[k] * motion[k];
        r[2] += residual[k] * residual[k];
    }
    for [inner, m, e] in regions {
        if m >= 9. * 16. && inner.abs() >= 0.08 * m && inner.abs() >= 0.15 * (e * m).sqrt() {
            if inner * em > 0. {
                ev.agree += 1;
            } else {
                ev.oppose += 1;
            }
        }
    }
    ev
}

// A signed phase measurement across a dropped frame can look exactly
// like a blend. Stop at a known offset change on either input.
pub struct Diagonal {
    left: Vec<Option<usize>>,
    right: Vec<Option<usize>>,
}

impl Diagonal {
    pub fn new(a: usize, b: usize, pairs: &[(usize, usize, u32)]) -> Self {
        let mut left = vec![None; a];
        let mut right = vec![None; b];
        for &(i, j, _) in pairs {
            left[i] = Some(j);
            right[j] = Some(i);
        }
        Self { left, right }
    }
    pub(crate) fn consistent(&self, i: usize, j: usize) -> bool {
        (-2isize..=2).all(|d| {
            let (Some(x), Some(y)) = (i.checked_add_signed(d), j.checked_add_signed(d)) else {
                return true;
            };
            !self.left.get(x).is_some_and(|v| v.is_some_and(|a| a != y))
                && !self.right.get(y).is_some_and(|v| v.is_some_and(|b| b != x))
        })
    }
}

// Withhold a proposed pair only if the raw and spatially corrected time
// estimates agree in direction. A weak center needs sustained evidence.
pub fn mixed(a: &[Grid], b: &[Grid], i: usize, j: usize, path: &Diagonal) -> bool {
    if !path.consistent(i, j) {
        return false;
    }
    let e = measure(a, b, i, j);
    if !(0.025..=0.55).contains(&e.shift.abs()) || e.correlation.abs() < 0.04 {
        return false;
    }
    if e.raw.abs() < 0.045 || e.raw * e.shift <= 0.0 {
        return false;
    }
    let sign = e.shift.signum();
    let mut strong = 0;
    let mut supported = 0;
    let mut total = 0.0;
    let mut samples = 0;
    for inc in [-1isize, 1] {
        for d in 1..=6 {
            let (Some(x), Some(y)) = (i.checked_add_signed(inc * d), j.checked_add_signed(inc * d))
            else {
                break;
            };
            if !path.consistent(x, y) {
                break;
            }
            let v = measure(a, b, x, y);
            let signed = v.raw * sign;
            if v.shift == 0.0 || signed < -0.045 {
                break;
            }
            if signed >= 0.07
                && v.shift * sign >= 0.05
                && v.correlation * sign >= 0.08
                && v.agree >= 3
            {
                supported += 1;
            }
            // Do not let a spatial shift on its own confirm a blend. Cap
            // individual votes to suppress isolated outliers at a cut.
            if signed > 0.04 && (v.shift * sign <= 0.0 || v.agree < 3) {
                continue;
            }
            total += signed.clamp(-0.3, 0.3);
            samples += 1;
            if v.strong(sign) {
                strong += 1;
            }
        }
    }
    (strong >= 3 && e.raw.abs() >= 0.09 && e.shift.abs() > 0.07)
        || (supported >= 4 && total >= 0.105 * f64::from(samples))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drop_blocks_both_sides_without_rejecting_unknown_positions() {
        let p = Diagonal::new(
            12,
            11,
            &[(0, 0, 0), (3, 3, 1), (5, 4, 3), (6, 5, 1), (9, 8, 1)],
        );
        assert!(p.consistent(1, 1));
        assert!(!p.consistent(3, 3));
        assert!(!p.consistent(5, 4));
        assert!(p.consistent(9, 8));
        assert!(p.consistent(11, 10));
    }
    #[test]
    fn constant_shift_and_missing_motion_do_not_imply_blending() {
        let a: Vec<Grid> = (0..18)
            .map(|i| std::array::from_fn(|k| 100 + ((17 * k + 71 * i) % 800) as u16))
            .collect();
        let b: Vec<_> = a.iter().map(|g| g.map(|v| v + 19)).collect();
        let p = Diagonal::new(a.len(), a.len(), &[]);
        for i in 0..a.len() {
            assert!(!mixed(&a, &b, i, i, &p));
        }
        let still = vec![[512; 256]; 18];
        assert!(!mixed(&still, &a, 0, 0, &p));
        assert!(!mixed(&still, &still, 9, 9, &p));
    }
    #[test]
    fn signed_motion_reverses_when_the_sources_swap() {
        let a: Vec<Grid> = (0..18)
            .map(|i| {
                std::array::from_fn(|k| {
                    512 + (i * 32 - 256) * if (k + k / 16) % 2 == 0 { 1 } else { -1 }
                })
            })
            .map(|g: [i32; 256]| g.map(|v| v as u16))
            .collect();
        let b: Vec<_> = a
            .iter()
            .map(|g| {
                std::array::from_fn(|k| {
                    if (k + k / 16) % 2 == 0 {
                        g[k] + 8
                    } else {
                        g[k] - 8
                    }
                })
            })
            .collect();
        let e = measure(&a, &b, 7, 7);
        let f = measure(&b, &a, 7, 7);
        assert!((e.shift + f.shift).abs() < 1e-9);
        assert_eq!(e.agree, f.agree);
    }
}

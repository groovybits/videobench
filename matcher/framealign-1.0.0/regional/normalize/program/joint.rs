// SPDX-License-Identifier: LGPL-2.1-or-later
//! Check for a rounded contribution from one neighbor even when smooth
//! prediction error pulls the residual in the opposite direction.
//! Both neighbors can share edges. Fit them together, treating a 16x16
//! area as one unit when estimating the variation in the fitted step.

const TERMS: usize = 7;
type Row<const N: usize> = [f64; N];

pub(super) struct Moments<const N: usize = TERMS> {
    gram: [Row<N>; N],
    target: Row<N>,
}

impl<const N: usize> Default for Moments<N> {
    fn default() -> Self {
        Self {
            gram: [[0.; N]; N],
            target: [0.; N],
        }
    }
}

fn dot<const N: usize>(a: &Row<N>, b: &Row<N>) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

impl Moments {
    // d is twice the difference in luma, averaged over the aligned decks.
    // Each side contributes a sign term, a smooth slope and a rounded 1% step.
    fn sample(&mut self, d: [i32; 2], residual: i32) {
        if d[0].abs().max(d[1].abs()) < 16 {
            return;
        }
        let [a, b] = d.map(|v| f64::from(v) / 100.);
        let sign = d.map(|v| f64::from(v.signum()));
        let step = d.map(|v| f64::from((v + 100).div_euclid(200)));
        let row = [1., sign[0], sign[1], a, b, step[0], step[1]];
        self.add(row, residual);
    }
}

impl<const N: usize> Moments<N> {
    pub(super) fn add(&mut self, row: Row<N>, residual: i32) {
        for (i, (&x, out)) in row.iter().zip(&mut self.gram).enumerate() {
            self.target[i] += x * f64::from(residual);
            for (v, y) in out.iter_mut().zip(row) {
                *v += x * y;
            }
        }
    }

    // Solve the normal equations and obtain the donor coefficient's
    // sensitivity to each term. Abstain on singular or weakly supported data.
    fn fit(&self, key: usize, terms: usize) -> Option<(Row<N>, Row<N>)> {
        let mut a = self.gram;
        let mut beta = self.target;
        let mut direction = [0.; N];
        direction[key] = 1.;
        for k in 0..terms {
            let pivot = a[k][k];
            if pivot < 1e-7 * self.gram[0][0].max(1.) {
                return None;
            }
            for t in &mut a[k] {
                *t /= pivot;
            }
            beta[k] /= pivot;
            direction[k] /= pivot;
            let basis = a[k];
            for (i, row) in a.iter_mut().enumerate() {
                if i == k {
                    continue;
                }
                let factor = row[k];
                for (v, x) in row.iter_mut().zip(basis) {
                    *v -= factor * x;
                }
                beta[i] -= factor * beta[k];
                direction[i] -= factor * direction[k];
            }
        }
        beta[terms..].fill(0.);
        direction[terms..].fill(0.);
        Some((beta, direction))
    }
}

#[derive(Default)]
pub(super) struct Regions<const N: usize = TERMS> {
    cells: Vec<Moments<N>>,
}
impl Regions {
    pub(super) fn region(&mut self, pixels: impl Iterator<Item = ([i32; 2], i32)>) {
        let mut local = Moments::default();
        for (delta, error) in pixels {
            local.sample(delta, error);
        }
        self.push(local);
    }
    pub(super) fn supports(&self, donor: usize) -> bool {
        self.estimate(&self.total(), 5 + donor, TERMS)
            .is_some_and(|(beta, variance)| {
                // A smaller step also occurred on an unaltered GOP control.
                beta > 2. / 3. && beta.powi(2) > 2.5f64.powi(2) * variance
            })
    }
}

impl<const N: usize> Regions<N> {
    pub(super) fn push(&mut self, local: Moments<N>) {
        if local.gram[0][0] > 0. {
            self.cells.push(local);
        }
    }

    pub(super) fn total(&self) -> Moments<N> {
        let mut total = Moments::default();
        for cell in &self.cells {
            for (dst, src) in total.gram.iter_mut().zip(&cell.gram) {
                for (a, b) in dst.iter_mut().zip(src) {
                    *a += b;
                }
            }
            for (a, b) in total.target.iter_mut().zip(cell.target) {
                *a += b;
            }
        }
        total
    }

    // A shorter fit uses the leading square submatrix. Coefficients and
    // influence outside that model are zero in the regional residuals.
    pub(super) fn estimate(
        &self,
        total: &Moments<N>,
        key: usize,
        terms: usize,
    ) -> Option<(f64, f64)> {
        if self.cells.len() < 16 {
            return None;
        }
        let (beta, influence) = total.fit(key, terms)?;
        // Errors in the same region may be correlated after prediction.
        // Sum each region's effect before squaring. The multiplier is an
        // empirical stability check, not a probability.
        let variance: f64 = self
            .cells
            .iter()
            .map(|cell| {
                let error = std::array::from_fn(|i| cell.target[i] - dot(&cell.gram[i], &beta));
                dot(&error, &influence).powi(2)
            })
            .sum();
        Some((beta[key], variance))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_opposing_donors_and_smooth_error() {
        for donor in 0..2 {
            let mut regions = Regions::default();
            for k in 0..48 {
                regions.region((0..256).map(|n| {
                    let a = (n * 13 + k * 11) % 201 - 100;
                    let b = (n * 19 + k * 7) % 201 - 100;
                    let steps = [a, b].map(|d: i32| (d + 50).div_euclid(100));
                    ([a * 2, b * 2], steps[donor] - a.signum() + b.signum())
                }));
            }
            assert!(regions.supports(donor));
            assert!(!regions.supports(1 - donor));
        }
    }

    #[test]
    fn correlated_neighbors_or_one_local_patch_cannot_decide() {
        let mut same = Regions::default();
        let mut patch = Regions::default();
        for k in 0..48 {
            same.region((-100..100).map(|x: i32| ([2 * x, 2 * x], (x + 50).div_euclid(100))));
            patch.region((-100..100).map(|x: i32| {
                (
                    [2 * x, (x * 7) % 180],
                    if k == 0 {
                        80 * (x + 50).div_euclid(100)
                    } else {
                        0
                    },
                )
            }));
        }
        assert!(!same.supports(0));
        assert!(!patch.supports(0));
    }
}

#[cfg(test)]
mod nested_tests {
    use super::*;

    #[test]
    fn reduced_model_matches_an_independent_fit() {
        let mut base = Regions::<2>::default();
        let mut full = Regions::<3>::default();
        for k in 0..32 {
            let mut small = Moments::default();
            let mut large = Moments::default();
            for x in -6..=6 {
                let y = (k * 13 + x * 3) % 7;
                let target = 7 + 2 * x + 4 * y;
                small.add([1., f64::from(x)], target);
                large.add([1., f64::from(x), f64::from(y)], target);
            }
            base.push(small);
            full.push(large);
        }
        let total = full.total();
        let reduced = full.estimate(&total, 1, 2).unwrap();
        assert_eq!(base.estimate(&base.total(), 1, 2), Some(reduced));
        let (beta, var) = full.estimate(&total, 1, 3).unwrap();
        assert!((beta - 2.).abs() < 1e-8 && var < 1e-8);
        assert!(reduced.1 > var);
    }
}

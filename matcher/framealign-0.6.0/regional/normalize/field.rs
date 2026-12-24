// SPDX-License-Identifier: LGPL-2.1-or-later
//! Independent motion-consensus recheck on a shared active picture.
use super::{Data, Model, Pair, PROBES, UNIT};

// Estimate a fractional horizontal margin independently at both ends.
// A crop followed by scaling need not remove a whole number of output pixels.
pub(super) fn refine_margin(data: &Data<'_>, model: Model) -> Option<Model> {
    refine_rows(data, model, data.h)
}

pub(super) fn refine_rows(data: &Data<'_>, mut model: Model, height: usize) -> Option<Model> {
    let side = usize::from(model.crop[0] == 0);
    let center = model.crop[side];
    let mut choices = [0usize; 2];
    for (end, best) in choices.iter_mut().enumerate() {
        let mut minimum = u64::MAX;
        for margin in center - UNIT / 2..=center + UNIT / 2 {
            let mut error = 0u64;
            for n in 0..PROBES / 2 {
                let [a, b] = [side, 1 - side].map(|k| data.probe(k, end * PROBES / 2 + n, 0));
                for y in (0..height).step_by((height / 48).max(1)) {
                    for x in (0..data.w).step_by((data.w / 96).max(1)) {
                        error += u64::from(
                            a.get(x, y, margin, data.w)
                                .abs_diff(b.frame[y * data.w + x]),
                        );
                    }
                }
            }
            if error < minimum {
                minimum = error;
                *best = margin;
            }
        }
    }
    if choices[0].abs_diff(choices[1]) > UNIT / 4 {
        return None;
    }
    model.crop[side] = (choices[0] + choices[1]).div_ceil(2);
    Some(model)
}

// Rebuild compact comparison planes from the original decks. No corrected
// pixels are stored in a source deck or passed to a quality filter.
fn common_view(
    data: &Data<'_>,
    model: &Model,
    k: usize,
    hash: Option<crate::features::HashFn>,
) -> Result<crate::features::Prepared, String> {
    let n = data.decks[k].times.len();
    let mut small = Vec::with_capacity(n * crate::STRIDE);
    for t in 0..n {
        for ch in 0..3 {
            let p = data.plane(k, t, ch);
            for y in 0..32 {
                for x in 0..32 {
                    let mut sum = 0u64;
                    let mut count = 0;
                    for v in y * p.height / 32..(y + 1) * p.height / 32 {
                        for u in x * p.width / 32..(x + 1) * p.width / 32 {
                            sum += u64::from(p.get(u, v, model.crop[k], data.w));
                            count += 1;
                        }
                    }
                    let mean = (sum + count / 2) / count;
                    let value = if ch == 0 {
                        ((mean.saturating_sub(16) * 255 + 109) / 219).min(255)
                    } else {
                        mean
                    };
                    small.push(value as u8);
                }
            }
        }
    }
    let config = crate::features::Config {
        refine: true,
        color: true,
        mean64: true,
        texture: false,
        context: true,
        guard_chroma: true,
    };
    crate::features::prepare_with_hash(small.as_slice(), n, config, false, false, hash)
}

// Repeat the temporal, replay and color tests on the shared area, keeping
// fixed pairs only as context. These decisions cannot create a new offset.
pub(super) fn shared(
    data: &Data<'_>,
    model: &Model,
    fine: Vec<Pair>,
    fixed: &[Pair],
    hash: Option<crate::features::HashFn>,
) -> Result<Vec<Pair>, String> {
    use crate::align::{Alignment, Reason};
    let a = common_view(data, model, 0, hash)?;
    let b = common_view(data, model, 1, hash)?;
    let mut map = Alignment {
        pairs: fixed.iter().chain(&fine).map(|&(i, j)| (i, j, 0)).collect(),
        left: vec![Reason::Ambiguous; a.clip.grids.len()],
        right: vec![Reason::Ambiguous; b.clip.grids.len()],
        resolved_left: vec![],
    };
    map.pairs.sort_unstable();
    for &(i, j, _) in &map.pairs {
        map.left[i] = Reason::Matched;
        map.right[j] = Reason::Matched;
    }
    let mut review = crate::mixture::filter(&a.clip.grids, &b.clip.grids, &mut map, true, true);
    review.screen_exposures(&a.clip, &b.clip, &mut map);
    crate::excursion::screen(&a.clip.grids, &b.clip.grids, &mut map);
    crate::replay::screen(&a.clip, &b.clip, &a.colors, &b.colors, &mut map);
    let (Some(left), Some(right)) = (&a.track, &b.track) else {
        return Ok(vec![]);
    };
    crate::chroma::screen(left, right, &mut map);
    Ok(fine
        .into_iter()
        .filter(|&(i, j)| map.left[i] == Reason::Matched && map.right[j] == Reason::Matched)
        .collect())
}

// Require a quiet set of independent luma phase estimates. Cancellation
// across alternating signs cannot lower their mean square.
pub(super) fn stable(phase: &[(usize, usize, i64)]) -> bool {
    phase.len() >= 12
        && phase.iter().all(|&(_, _, v)| v.abs() < 25)
        && phase.iter().map(|&(_, _, v)| v * v).sum::<i64>() <= 100 * phase.len() as i64
}

// Solve for a small number of temporal predictors after projecting out
// spatial effects. Store only the upper triangle of the normal equations.
// Reject poorly determined fits and weak independent motion.
struct Fit<const N: usize> {
    moment: [[f64; N]; N],
}
impl<const N: usize> Default for Fit<N> {
    fn default() -> Self {
        Self {
            moment: [[0.; N]; N],
        }
    }
}
impl<const N: usize> Fit<N> {
    fn add(&mut self, sample: [f64; N]) {
        for (r, row) in self.moment.iter_mut().enumerate() {
            for k in r..N {
                row[k] += sample[r] * sample[k];
            }
        }
    }
    fn temporal<const T: usize>(self) -> Option<[f64; T]> {
        let mut a = self.moment;
        if a[0][0] < 4096. {
            return None;
        }
        let rhs = N - 1;
        let first = rhs - T;
        for i in 0..rhs {
            if a[i][i] <= self.moment[i][i] * 1e-6
                || (i >= first && a[i][i] < 256. * self.moment[0][0])
            {
                return None;
            }
            for j in i + 1..rhs {
                let scale = a[i][j] / a[i][i];
                for k in j..N {
                    a[j][k] -= scale * a[i][k];
                }
            }
        }
        let mut estimate = [0.; T];
        for j in (0..T).rev() {
            let row = &a[first + j];
            // Predictors are sums of the decks. Return fractions of one exposure.
            let mut value = 2. * row[rhs];
            for k in j + 1..T {
                value -= estimate[k] * row[first + k];
            }
            estimate[j] = value / row[first + j];
        }
        Some(estimate)
    }
}
fn within<const T: usize>(terms: [f64; T], each: f64, total: f64) -> bool {
    terms.iter().all(|v| v.abs() < each) && terms.iter().map(|v| v.abs()).sum::<f64>() < total
}

// Three scan lines suffice for the spatial derivatives. Use the same
// design matrix when swapping decks. Only the residual changes sign.
pub(super) fn independent(data: &Data<'_>, m: &Model, i: usize, j: usize) -> bool {
    let decks = [0, 1].map(|k| {
        let n = [i, j][k];
        [n - 1, n, n + 1].map(|t| data.plane(k, t, 0))
    });
    let mut all = Fit::default();
    let mut detail = Fit::default();
    let w = data.w;
    let value =
        |k: usize, t: usize, x: usize, y: usize| i32::from(decks[k][t].get(x, y, m.crop[k], w));
    let sum = |t: usize, x: usize, y: usize| value(0, t, x, y) + value(1, t, x, y);
    let mut rows = vec![0; 3 * w];
    for line in 0..data.h {
        for x in 0..w {
            rows[(line % 3) * w + x] = sum(1, x, line);
        }
        if line < 2 {
            continue;
        }
        let y = line - 1;
        let at = |x: usize, y: usize| rows[(y % 3) * w + x];
        for x in 1..w - 1 {
            let c = at(x, y);
            let dx = at(x + 1, y) - at(x - 1, y);
            let dy = at(x, y + 1) - at(x, y - 1);
            let xx = at(x + 1, y) + at(x - 1, y) - 2 * c;
            let lap = xx + at(x, y + 1) + at(x, y - 1) - 2 * c;
            let sample = [
                1.,
                c as f64,
                dx as f64,
                dy as f64,
                (2. * x as f64 / (w - 1) as f64 - 1.) * dx as f64,
                lap as f64,
                xx as f64,
                (sum(2, x, y) - c) as f64,
                (sum(0, x, y) - c) as f64,
                (c - 2 * value(0, 1, x, y)) as f64,
            ];
            all.add(sample);
            if dx.abs() + dy.abs() + 2 * lap.abs() >= 96 {
                detail.add(sample);
            }
        }
    }
    drop(rows);
    let (Some(a), Some(b)) = (all.temporal::<2>(), detail.temporal::<2>()) else {
        return false;
    };
    // The wider neighborhood must explain the apparent trace in *both*
    // fits. Retain the original test and cap the size of a retry.
    (within(a, 0.005, 0.008) && within(b, 0.005, 0.008))
        || (balanced_halo(a)
            && balanced_halo(b)
            && wide(data, m, (i, j), Context::Continuous) == Evidence::Clean)
}

// A broad spatial halo should resemble both neighbors to a similar
// degree. A directional trace must keep its warning, even if additional
// spatial predictors could absorb it.
fn balanced_halo([left, right]: [f64; 2]) -> bool {
    left * right > 0. && (left - right).abs() < 0.001 && within([left, right], 0.0065, 0.010)
}

// A second spatial scale can explain a halo outside the nearest pixels.
// Recheck only a well-supported first fit. Demand substantial samples of
// both textured and smooth areas in every quadrant of the picture.
const SUPPORT: usize = 8192;
pub(super) fn enough(w: usize, h: usize) -> bool {
    w.saturating_sub(4) * h.saturating_sub(4) >= 8 * SUPPORT
}

enum Context {
    Continuous,
    // The other retained endpoint. One deck also has an unpaired
    // immediate neighbor facing the cut.
    Across(Pair),
    Locked(Pair),
}

#[derive(PartialEq)]
enum Evidence {
    Uncertain,
    Clean,
    Mixed,
}

// Require the same positive contributor in the full interior, on detail,
// and in two independent regions spanning both rows and both columns.
fn direction(v: [f64; 3]) -> Option<usize> {
    (0..3).find(|&k| {
        v[k] > 0.005 && v[k] > 2. * v[(k + 1) % 3].abs() && v[k] > 2. * v[(k + 2) % 3].abs()
    })
}

fn corroborated(votes: [Option<usize>; 4], k: usize) -> bool {
    let yes = votes.map(|v| v == Some(k));
    (yes[0] && yes[3]) || (yes[1] && yes[2])
}

fn wide(data: &Data<'_>, m: &Model, center: Pair, context: Context) -> Evidence {
    let (w, h) = (data.w, data.h);
    if !enough(w, h) {
        return Evidence::Uncertain;
    }
    let locked = matches!(context, Context::Locked(_));
    let (i, j) = center;
    let (other, step, extra) = match context {
        Context::Continuous => ((i + 1, j + 1), (i - 1, j - 1), None),
        Context::Across((u, v)) | Context::Locked((u, v)) => {
            let step = if i < u {
                (i - 1, j - 1)
            } else {
                (i + 1, j + 1)
            };
            let k = usize::from(i.abs_diff(u) == 1);
            let t = [i, j][k];
            let next = if i < u { t + 1 } else { t - 1 };
            ((u, v), step, Some((k, data.plane(k, next, 0))))
        }
    };
    let views = [center, step, other].map(|(u, v)| [data.plane(0, u, 0), data.plane(1, v, 0)]);
    let pixel =
        |k: usize, t: usize, x: usize, y: usize| i32::from(views[t][k].get(x, y, m.crop[k], w));
    let sum = |t: usize, x: usize, y: usize| pixel(0, t, x, y) + pixel(1, t, x, y);
    let mut rows = vec![0; 5 * w];
    let mut support = [[0usize; 2]; 4];
    let mut continuous = [Fit::<12>::default(), Fit::default()];
    let mut boundary = [Fit::<13>::default(), Fit::default()];
    let mut regions: [Fit<13>; 4] = std::array::from_fn(|_| Fit::default());
    for line in 0..h {
        for x in 0..w {
            rows[(line % 5) * w + x] = sum(0, x, line);
        }
        if line < 4 {
            continue;
        }
        let y = line - 2;
        let at = |x: usize, y: usize| rows[(y % 5) * w + x];
        for x in 2..w - 2 {
            let c = at(x, y);
            let dx = at(x + 1, y) - at(x - 1, y);
            let dy = at(x, y + 1) - at(x, y - 1);
            let xx = at(x + 1, y) + at(x - 1, y) - 2 * c;
            let lap = xx + at(x, y + 1) + at(x, y - 1) - 2 * c;
            let detail = usize::from(dx.abs() + dy.abs() + 2 * lap.abs() >= 96);
            let tile = (y * 2 / h) * 2 + x * 2 / w;
            support[tile][detail] += 1;
            let sample = [
                1.,
                c as f64,
                dx as f64,
                dy as f64,
                (2. * x as f64 / (w - 1) as f64 - 1.) * dx as f64,
                lap as f64,
                xx as f64,
                (at(x + 2, y) + at(x - 2, y) - 2 * c) as f64,
                (at(x, y + 2) + at(x, y - 2) - 2 * c) as f64,
                (sum(1, x, y) - c) as f64,
                (sum(2, x, y) - c) as f64,
                (c - 2 * pixel(0, 0, x, y)) as f64,
            ];
            if let Some((k, p)) = &extra {
                let mut row = [0.; 13];
                row[..11].copy_from_slice(&sample[..11]);
                // Center the missing frame on the sum of both centers too.
                // Subtracting just its own deck would inject one-sided noise.
                row[11] = (2 * i32::from(p.get(x, y, m.crop[*k], w)) - c) as f64;
                row[12] = sample[11];
                if locked {
                    regions[tile].add(row);
                }
                for fit in &mut boundary[..=detail] {
                    fit.add(row)
                }
            } else {
                for fit in &mut continuous[..=detail] {
                    fit.add(sample)
                }
            }
        }
    }
    if locked {
        // Pool support only for vetoes. A quiet corner cannot certify a
        // pair, nor should it prevent a review of a previously locked pair.
        if (0..2).any(|k| support.iter().map(|q| q[k]).sum::<usize>() < SUPPORT) {
            return Evidence::Uncertain;
        }
        let [whole, detail] = boundary.map(|fit| fit.temporal::<3>().and_then(direction));
        if let Some(k) = whole {
            if detail == whole
                && corroborated(regions.map(|r| r.temporal::<3>().and_then(direction)), k)
            {
                return Evidence::Mixed;
            }
        }
        return Evidence::Uncertain;
    }
    if !support.iter().flatten().all(|&n| n >= SUPPORT) {
        return Evidence::Uncertain;
    }
    let clean = if extra.is_some() {
        // Whole picture estimates have more support. Require a tighter
        // bound there so that several small contributions cannot accumulate.
        let [all, detail] = boundary;
        all.temporal::<3>().is_some_and(|v| within(v, 0.002, 0.003))
            && detail
                .temporal::<3>()
                .is_some_and(|v| within(v, 0.003, 0.005))
    } else {
        continuous.into_iter().all(|fit| {
            fit.temporal::<2>()
                .is_some_and(|v| within(v, 0.0015, 0.002))
        })
    };
    if clean {
        Evidence::Clean
    } else {
        Evidence::Uncertain
    }
}

pub(super) fn mixed(data: &Data<'_>, model: &Model, center: Pair, other: Pair) -> bool {
    wide(data, model, center, Context::Locked(other)) == Evidence::Mixed
}

pub(super) fn endpoints(data: &Data<'_>, model: &Model, ends: [Pair; 2]) -> bool {
    wide(data, model, ends[0], Context::Across(ends[1])) == Evidence::Clean
        && wide(data, model, ends[1], Context::Across(ends[0])) == Evidence::Clean
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locked_votes_must_be_positive_dominant_and_distributed() {
        assert_eq!(direction([0.005, 0., 0.]), None);
        assert_eq!(direction([-0.02, 0., 0.]), None);
        assert_eq!(direction([0.009, -0.005, 0.]), None);
        assert_eq!(direction([0., 0.009, 0.001]), Some(1));
        assert_eq!(direction([0., 0.001, 0.009]), Some(2));
        let yes = Some(0);
        assert!(corroborated([yes, None, None, yes], 0));
        assert!(corroborated([None, yes, yes, None], 0));
        assert!(!corroborated([None, None, yes, yes], 0));
        assert!(!corroborated([yes, None, yes, None], 0));
        assert!(!corroborated([yes, None, None, Some(1)], 0));
    }

    #[test]
    fn preferential_leakage_cannot_trigger_a_wider_fit() {
        assert!(balanced_halo([0.004, 0.0045]));
        assert!(balanced_halo([-0.0045, -0.004]));
        assert!(!balanced_halo([0.0039, 0.0053]));
        assert!(!balanced_halo([0.0002, -0.0002]));
        assert!(!balanced_halo([0.006, 0.006]));
    }

    #[test]
    fn small_rasters_have_no_second_scale() {
        assert!(!enough(256, 144));
        assert!(!enough(192, 128));
        assert!(enough(704, 480));
    }

    #[test]
    fn opposite_temporal_votes_cannot_cancel_across_the_edit() {
        for slot in 9..12 {
            let mut fit = Fit::<13>::default();
            for n in 0..4096 {
                let mut row = [1.; 13];
                for (k, item) in row.iter_mut().enumerate().take(12).skip(1) {
                    *item = if n & (1 << k) == 0 { 32. } else { -32. };
                }
                row[12] = 0.2 * row[7] - 0.1 * row[8] + 0.005 * row[slot];
                fit.add(row);
            }
            let v = fit.temporal::<3>().unwrap();
            assert!((v[slot - 9] - 0.01).abs() < 1e-9);
            assert!(!within(v, 0.003, 0.005));
        }
        assert!(!within([0.002, -0.002, 0.002], 0.003, 0.005));
    }

    #[test]
    fn stable_requires_low_scatter_and_no_outlier() {
        let mut phase = [(0, 0, 0); 32];
        assert!(!stable(&phase[..11]));
        for (n, r) in phase.iter_mut().enumerate() {
            r.2 = if n % 2 == 0 { 12 } else { -12 };
        }
        assert!(!stable(&phase));
        phase.fill((0, 0, 2));
        assert!(stable(&phase));
        phase[15].2 = -25;
        assert!(!stable(&phase));
    }

    #[test]
    fn separate_light_and_sharpness_from_neighbor_exposure() {
        fn sample(left: f64, right: f64, weak: bool) -> bool {
            let mut fit = Fit::default();
            for n in 0..4096 {
                let mut row = [1.; 10];
                for (k, v) in row.iter_mut().enumerate().take(9).skip(1) {
                    *v = if n & (1 << k) != 0 { 32. } else { -32. };
                }
                if weak {
                    row[7] = row[8];
                }
                row[9] =
                    3. + row[3] * 0.07 - row[5] * 0.11 + (left * row[8] + right * row[7]) * 0.5;
                fit.add(row);
            }
            fit.temporal::<2>().is_some_and(|v| within(v, 0.005, 0.008))
        }
        assert!(sample(0., 0., false));
        assert!(!sample(0., 0., true));
        for sign in [-1., 1.] {
            assert!(!sample(0.01 * sign, 0., false));
            assert!(!sample(0., 0.01 * sign, false));
            assert!(!sample(0.0045 * sign, -0.0045 * sign, false));
        }
    }
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Conditional second look for consistent changes of aperture, levels or
//! border graphics. Only comparison samples change. Both output pictures,
//! timestamps and reported whole-picture distances use the original decks.
mod field;
pub(super) mod innovation;
pub(super) mod locked;
pub(super) mod program;
use super::Source;
type Pair = (usize, usize);
const COLS: usize = 24;
const ROWS: usize = 16;
const CELLS: usize = COLS * ROWS;
const PROBES: usize = 8;
// Fixed point, in sixteenths of a luma sample on each side.
const UNIT: usize = 16;

struct Plane<'a> {
    frame: &'a [u8],
    width: usize,
    height: usize,
}

impl Plane<'_> {
    // Resample the wider field of view at the other deck's pixel centers.
    // Both lattices use the same margin in 1/16 luma sample units.
    fn get(&self, x: usize, y: usize, margin: usize, luma_width: usize) -> u8 {
        let pos = y * self.width + x;
        if margin == 0 {
            return self.frame[pos];
        }
        let luma_width = luma_width * UNIT;
        let at =
            x as u64 * (luma_width - 2 * margin) as u64 + margin as u64 * (self.width - 1) as u64;
        let px = (at / luma_width as u64) as usize;
        let frac = (at % luma_width as u64) as usize;
        let row = &self.frame[y * self.width..(y + 1) * self.width];
        ((row[px] as usize * (luma_width - frac)
            + row[(px + 1).min(self.width - 1)] as usize * frac
            + luma_width / 2)
            / luma_width) as u8
    }
}

struct Data<'a> {
    decks: [Source<'a>; 2],
    w: usize,
    h: usize,
}

impl<'a> Data<'a> {
    fn plane(&self, k: usize, n: usize, ch: usize) -> Plane<'a> {
        let size = self.w * self.h;
        let pos = n * (size + size / 2) + [0, size, size + size / 4][ch];
        let scale = if ch == 0 { 1 } else { 2 };
        let (width, height) = (self.w / scale, self.h / scale);
        Plane {
            frame: &self.decks[k].pictures[pos..pos + width * height],
            width,
            height,
        }
    }

    // The ends supply hypotheses, never pairs. Sample across both ends so
    // an edit in the middle need not skew the inferred spatial transform.
    fn probe(&self, k: usize, n: usize, ch: usize) -> Plane<'a> {
        let count = self.decks[k].times.len();
        let offset = (n.min(PROBES - 1 - n)
            * self.decks[0].times.len().min(self.decks[1].times.len()))
            / (2 * PROBES);
        self.plane(
            k,
            if n < PROBES / 2 {
                offset
            } else {
                count - 1 - offset
            },
            ch,
        )
    }
}

#[derive(Clone)]
struct Model {
    crop: [usize; 2],
    table: [[[u8; 256]; 3]; 2],
    exclude: [bool; CELLS],
}
impl Default for Model {
    fn default() -> Self {
        Self {
            crop: [0; 2],
            table: [[std::array::from_fn(|n| n as u8); 3]; 2],
            exclude: [false; CELLS],
        }
    }
}

fn cell(p: &Plane<'_>, x: usize, y: usize) -> usize {
    y * ROWS / p.height * COLS + x * COLS / p.width
}

fn levels(data: &Data<'_>) -> Option<Model> {
    let mut out = Model::default();
    for ch in [0, 1, 2] {
        let mut sum = [0.; 2];
        let mut square = [0.; 2];
        let mut cross = 0.;
        let mut count = 0.;
        for n in 0..PROBES {
            let p = [0, 1].map(|k| data.probe(k, n, ch));
            for (&a, &b) in p[0]
                .frame
                .iter()
                .zip(p[1].frame)
                .step_by((p[0].frame.len() / 4096).max(1))
            {
                for (k, v) in [a, b].map(f64::from).into_iter().enumerate() {
                    sum[k] += v;
                    square[k] += v * v;
                }
                cross += f64::from(a) * f64::from(b);
                count += 1.;
            }
        }
        let mean = sum.map(|s| s / count);
        let sd = [0, 1].map(|k| (square[k] / count - mean[k] * mean[k]).max(0.).sqrt());
        let small = sd[0].min(sd[1]);
        let large = sd[0].max(sd[1]);
        let corr = cross / count - mean[0] * mean[1];
        let target = (mean[0] + mean[1]) / 2.;
        if ch == 0
            && (small < 12.
                || small < 0.65 * large
                || corr < 0.97 * large * small
                || (mean[0] - mean[1]).abs() < 8.
                || (large - small < large * 0.05 && (mean[0] - mean[1]).abs() < 14.))
        {
            return None;
        }
        if ch > 0 && (small < 3. || corr < 0.75 * large * small || small < 0.4 * large) {
            continue;
        }
        for k in 0..2 {
            out.table[k][ch] = std::array::from_fn(|v| {
                ((v as f64 - mean[k]) * small / sd[k] + target)
                    .round()
                    .clamp(0., 255.) as u8
            });
        }
    }
    Some(out)
}

fn border(data: &Data<'_>) -> Option<Model> {
    let mut votes = [0; CELLS];
    for n in 0..PROBES {
        let [a, b] = [0, 1].map(|k| data.probe(k, n, 0));
        let mut sum = [0u64; CELLS];
        let mut count = [0u64; CELLS];
        for y in (0..a.height).step_by((a.height / 144).max(1)) {
            for x in (0..a.width).step_by((a.width / 256).max(1)) {
                let i = y * a.width + x;
                let r = cell(&a, x, y);
                sum[r] += u64::from(a.frame[i].abs_diff(b.frame[i]));
                count[r] += 1;
            }
        }
        for r in 0..CELLS {
            votes[r] += usize::from(sum[r] > count[r] * 16);
        }
    }
    let mut out = Model::default();
    for (r, &v) in votes.iter().enumerate() {
        if v < PROBES * 3 / 4 {
            continue;
        }
        let (x, y) = (r % COLS, r / COLS);
        if (COLS / 4..3 * COLS / 4).contains(&x) && (ROWS / 4..3 * ROWS / 4).contains(&y) {
            return None;
        }
        // Ignore the codec halo around persistent screen graphics too.
        for j in y.saturating_sub(1)..=(y + 1).min(ROWS - 1) {
            for i in x.saturating_sub(1)..=(x + 1).min(COLS - 1) {
                out.exclude[j * COLS + i] = true;
            }
        }
    }
    let bad = votes.iter().filter(|&&v| v >= PROBES * 3 / 4).count();
    (bad >= 4 && out.exclude.iter().filter(|&&b| b).count() * 5 <= CELLS * 2).then_some(out)
}

fn aperture(data: &Data<'_>) -> Option<Model> {
    aperture_rows(data, data.h)
}

fn aperture_rows(data: &Data<'_>, height: usize) -> Option<Model> {
    // Reject near ties, including symmetric or flat pictures. Compare the
    // independently chosen scale at each end of the clip.
    let limit = (data.w / 24).min(48);
    let mut chosen = None;
    for side in 0..2 {
        let error = |crop: [usize; 2]| {
            let mut sum = 0u64;
            for n in 0..PROBES / 2 {
                let p = [0, 1].map(|k| data.probe(k, n + side * PROBES / 2, 0));
                for y in (1..height).step_by((height / 16).max(1)) {
                    for x in (1..data.w).step_by((data.w / 48).max(1)) {
                        let [a, b] = [0, 1].map(|k| p[k].get(x, y, crop[k], data.w));
                        // In the cropped upper view strong edges carry most of
                        // the scale information on a nearly stationary program.
                        let d = u64::from(a.abs_diff(b));
                        sum += if height == data.h { d } else { d * d };
                    }
                }
            }
            sum
        };
        let plain = error([0, 0]);
        let mut best = (plain, [0, 0]);
        let mut second = plain;
        for margin in 1..=limit {
            for crop in [[margin * UNIT, 0], [0, margin * UNIT]] {
                let e = error(crop);
                if e < best.0 {
                    second = best.0;
                    best = (e, crop);
                } else {
                    second = second.min(e);
                }
            }
        }
        if best.0 * 2 >= plain || best.0 * 11 >= second * 10 || chosen.is_some_and(|c| c != best.1)
        {
            return None;
        }
        chosen = Some(best.1);
    }
    Some(Model {
        crop: chosen?,
        ..Model::default()
    })
}

impl Model {
    fn value(&self, data: &Data<'_>, p: &Plane<'_>, k: usize, ch: usize, x: usize, y: usize) -> u8 {
        self.table[k][ch][p.get(x, y, self.crop[k], data.w) as usize]
    }

    // Use the same field of view in both directions. A second occurrence,
    // even far from the current position, competes with the nearest match.
    fn signature(&self, data: &Data<'_>, k: usize, t: usize) -> [i16; CELLS] {
        let p = data.plane(k, t, 0);
        std::array::from_fn(|r| {
            if self.exclude[r] {
                return 0;
            }
            let (x, y) = (r % COLS, r / COLS);
            let mut sum = 0;
            for j in 0..4 {
                for i in 0..4 {
                    let px = ((8 * x + 2 * i + 1) * data.w) / (8 * COLS);
                    let py = ((8 * y + 2 * j + 1) * data.h) / (8 * ROWS);
                    sum += i16::from(self.value(data, &p, k, 0, px, py));
                }
            }
            (sum + 2) / 4
        })
    }

    // Check both one-sided derivatives on the actual center. In particular,
    // timing and the shape of the surrounding run cannot certify a blend.
    fn center(
        &self,
        data: &Data<'_>,
        i: usize,
        j: usize,
        phase: &mut Vec<(usize, usize, i64)>,
        strict: bool,
    ) -> bool {
        let mut active = false;
        let mut directional = [0i64; 3];
        for (ch, vote) in directional.iter_mut().enumerate() {
            let planes = [0, 1].map(|k| {
                let t = [i, j][k];
                [t - 1, t, t + 1].map(|n| data.plane(k, n, ch))
            });
            let p = &planes[0][1];
            let mut noise = 0i64;
            let mut original = 0i64;
            let mut count = 0i64;
            let mut energy = [0i64; 2];
            let mut dot = [0i64; 2];
            let mut samples = [0i64; 2];
            let (mut shift, mut total, mut edges) = (0i64, 0i64, 0);
            for y in 0..p.height {
                for x in 0..p.width {
                    if self.exclude[cell(p, x, y)] {
                        continue;
                    }
                    let row = |t: usize| {
                        [0, 1].map(|k| i64::from(self.value(data, &planes[k][t], k, ch, x, y)))
                    };
                    let [a, b] = row(1);
                    let delta = b - a;
                    noise += delta * delta;
                    if strict && ch == 0 {
                        let idx = y * p.width + x;
                        original +=
                            i64::from(planes[0][1].frame[idx].abs_diff(planes[1][1].frame[idx]))
                                .pow(2);
                    }
                    count += 1;
                    let flank = [row(0), row(2)];
                    let diff = flank[1][0] + flank[1][1] - flank[0][0] - flank[0][1];
                    if diff.abs() >= 64 {
                        shift += diff * delta;
                        total += diff * diff;
                        edges += 1;
                    }
                    for (dir, [u, v]) in flank.into_iter().enumerate() {
                        let motion = u + v - a - b;
                        if motion.abs() < 64 {
                            continue;
                        }
                        samples[dir] += 1;
                        dot[dir] += motion * delta;
                        energy[dir] += motion * motion;
                    }
                }
            }
            if edges >= 64 {
                *vote = (shift * 20000 / total).clamp(-600, 600);
                if ch == 0 {
                    phase.push((i, j, *vote));
                }
            }
            if count == 0 || noise > count * 64 {
                return false;
            }
            // Spatial smoothing can shift the center toward both adjacent
            // pictures equally. Only tolerate that common component when
            // motion on both sides is strong and the two rates agree.
            let rate = [0, 1].map(|d| dot[d] * 2000 / energy[d].max(1));
            let common = samples.iter().all(|&n| n >= 128)
                && rate[0].abs_diff(rate[1]) <= 25
                && rate.iter().all(|r| r.abs() <= 150);
            if !common
                && (0..2).any(|d| samples[d] >= 64 && rate[d].abs() > if ch == 0 { 60 } else { 80 })
            {
                return false;
            }
            if ch == 0 {
                // A geometry correction must explain the center itself. Demand
                // tight agreement with the time derivative in both directions.
                if strict
                    && (noise * 4 >= original
                        || rate.iter().any(|v| v.abs() > 15)
                        || rate[0].abs_diff(rate[1]) > 10)
                {
                    return false;
                }
                active = samples.iter().all(|&v| v >= 64)
                    && edges >= 128
                    && shift.abs() * 2000 <= 12 * total;
            }
        }
        active && !coherent_shift(directional)
    }
}

// An isolated blend need not repeat with cadence. Even below the
// single-plane cutoff, withhold a center when Y and both chroma planes
// independently lean toward the same exposure by at least half a percent.
// Missing or sparse motion contributes a zero, never a vote.
fn coherent_shift(values: [i64; 3]) -> bool {
    values.iter().all(|&v| v >= 50) || values.iter().all(|&v| v <= -50)
}

#[derive(Clone, Copy)]
struct Best {
    error: i64,
    second: i64,
    at: usize,
}
impl Best {
    fn add(&mut self, e: i64, k: usize) {
        if e < self.error {
            self.second = self.error;
            self.error = e;
            self.at = k;
        } else {
            self.second = self.second.min(e);
        }
    }
    fn clear(self) -> bool {
        self.error * 5 + CELLS as i64 * 4 < self.second * 4 && self.error < CELLS as i64 * 16 * 16
    }
}

// Even a faint recurring blend can be hidden below the noise of one
// exposure. Pool signed luma timing estimates before dropping suspects.
// Check the whole run and each phase of short cadences on either clock.
// A consistent direction is reason to abstain, never evidence for a pair.
fn balanced(samples: &[(usize, usize, i64)]) -> bool {
    if samples.len() < 12 {
        return false;
    }
    for side in 0..2 {
        for period in 1..=8 {
            let mut bins = [(0i64, 0i64, 0i64); 8];
            for &(i, j, x) in samples {
                let bin = &mut bins[[i, j][side] % period];
                bin.0 += x;
                bin.1 += x * x;
                bin.2 += 1;
            }
            if bins
                .iter()
                .any(|&(sum, power, count)| sum.abs() > 20 * count && sum * sum > 12 * power)
            {
                return false;
            }
        }
    }
    true
}

pub(super) fn proposals(
    decks: [Source<'_>; 2],
    w: usize,
    h: usize,
    fixed: &[Pair],
    hash: Option<crate::features::HashFn>,
) -> Result<(Vec<Pair>, Vec<Pair>), String> {
    let n = decks.map(|d| d.times.len());
    let short = n[0].min(n[1]);
    if short < 12
        || n[0].max(n[1]) > 256
        || n[0].abs_diff(n[1]) > short / 4
        || w < 96
        || h < 64
        || fixed.len() * 2 >= short
    {
        return Ok(Default::default());
    }
    let (mut shortest, mut longest) = (u64::MAX, 0u64);
    for src in decks {
        for t in src.times.windows(2) {
            let dt = t[1].abs_diff(t[0]);
            shortest = shortest.min(dt);
            longest = longest.max(dt);
        }
    }
    if shortest < 8000 || longest - shortest > 1500 {
        return Ok(Default::default());
    }
    let data = Data { decks, w, h };
    let Some(model) = levels(&data)
        .or_else(|| border(&data))
        .or_else(|| aperture(&data))
    else {
        return Ok(Default::default());
    };
    let mut cuts = vec![];
    let mut primary = candidates(&data, &model, fixed, false, &mut cuts);
    if primary.is_empty() || model.crop == [0, 0] {
        return Ok((primary, vec![]));
    }
    // Refine interior proposals without changing their coordinates.
    // A single bracketed cut has its own checks below.
    let Some(model) = field::refine_margin(&data, model) else {
        return Ok((primary, vec![]));
    };
    let mut fine = candidates(&data, &model, fixed, true, &mut cuts);
    fine.retain(|p| primary.binary_search(p).is_ok());
    if fine.is_empty() {
        return Ok((primary, vec![]));
    }
    let mut checked: Vec<_> = field::shared(&data, &model, fine, fixed, hash)?
        .into_iter()
        .filter(|&(i, j)| field::independent(&data, &model, i, j))
        .collect();
    // At most one gap, consistent with both complete lengths. Keep the
    // second thumbnail pass bounded independently of the number of cuts.
    if let [ends] = cuts.as_slice() {
        if fits_edit(*ends, n) && supported(*ends, fixed, &checked) {
            let mut context = fixed.to_vec();
            context.extend_from_slice(&primary);
            if super::search::noncrossing(ends.to_vec(), &context).len() == 2 {
                let mut anchors = fixed.to_vec();
                anchors.extend_from_slice(&checked);
                if field::shared(&data, &model, ends.to_vec(), &anchors, hash)?.len() == 2
                    && field::endpoints(&data, &model, *ends)
                {
                    primary.extend(*ends);
                    checked.extend(*ends);
                    primary.sort_unstable();
                    checked.sort_unstable();
                }
            }
        }
    }
    Ok((primary, checked))
}

// A cut removes the reciprocal neighbor needed for a normal three-picture
// proposal. Two intact runs can still bracket both endpoints. Each endpoint
// must independently win on both decks, with exactly one side skipping.
fn bracket(left: Pair, right: Pair) -> Option<[Pair; 2]> {
    let (di, dj) = (right.0.checked_sub(left.0)?, right.1.checked_sub(left.1)?);
    if di.min(dj) != 3 || di == dj {
        return None;
    }
    Some([(left.0 + 1, left.1 + 1), (right.0 - 1, right.1 - 1)])
}

fn fits_edit([(i, j), (u, v)]: [Pair; 2], n: [usize; 2]) -> bool {
    i == j && n[0] - u == n[1] - v
}

// Two verified anchors among three positions on each side. These are
// independent of the two endpoint decisions. A missing anchor is allowed.
fn supported([(i, j), (u, v)]: [Pair; 2], fixed: &[Pair], checked: &[Pair]) -> bool {
    let present = |p| fixed.contains(&p) || checked.binary_search(&p).is_ok();
    i.min(j) >= 3
        && (1..=3).filter(|&n| present((i - n, j - n))).count() >= 2
        && (1..=3).filter(|&n| present((u + n, v + n))).count() >= 2
}

fn candidates(
    data: &Data<'_>,
    model: &Model,
    fixed: &[Pair],
    strict: bool,
    cuts: &mut Vec<[Pair; 2]>,
) -> Vec<Pair> {
    let n = data.decks.map(|d| d.times.len());
    let [a, b] = [0, 1].map(|k| {
        (0..n[k])
            .map(|t| model.signature(data, k, t))
            .collect::<Vec<_>>()
    });
    let [mut left, mut right] = n.map(|len| {
        vec![
            Best {
                error: i64::MAX,
                second: i64::MAX,
                at: 0
            };
            len
        ]
    });
    for (i, u) in a.iter().enumerate() {
        for (j, v) in b.iter().enumerate() {
            let e = u
                .iter()
                .zip(v)
                .map(|(&x, &y)| i64::from(x - y).pow(2))
                .sum();
            left[i].add(e, j);
            right[j].add(e, i);
        }
    }
    let unique = |i: usize, j: usize| {
        left[i].at == j && right[j].at == i && left[i].clear() && right[j].clear()
    };
    let mut result = Vec::new();
    let mut phase = Vec::new();
    for (i, best) in left.iter().enumerate().take(n[0] - 1).skip(1) {
        let j = best.at;
        if j > 0
            && j + 1 < n[1]
            && unique(i, j)
            && unique(i - 1, j - 1)
            && unique(i + 1, j + 1)
            && model.center(data, i, j, &mut phase, strict)
        {
            result.push((i, j));
        }
    }
    if !balanced(&phase) || (strict && !field::stable(&phase)) {
        return vec![];
    }
    // A single isolated picture can be a weak blend even when the match
    // is unique. Demand clean motion at three centers within five ticks.
    let clean = result.clone();
    result.retain(|&(i, j)| {
        let nearby = |k: usize| {
            (0..5)
                .filter(|&d| {
                    i + k >= d && j + k >= d && clean.binary_search(&(i + k - d, j + k - d)).is_ok()
                })
                .count()
        };
        (0..5).any(|k| nearby(k) >= 3)
    });
    if result.len() < 3 {
        return vec![];
    }
    if strict && field::enough(data.w, data.h) {
        for run in result.windows(4) {
            let Some(ends) = bracket(run[1], run[2]) else {
                continue;
            };
            if run[1] != (run[0].0 + 1, run[0].1 + 1) || run[3] != (run[2].0 + 1, run[2].1 + 1) {
                continue;
            }
            if ends
                .iter()
                .all(|&(i, j)| unique(i, j) && model.center(data, i, j, &mut vec![], true))
            {
                cuts.push(ends);
            }
        }
    }
    super::search::noncrossing(result, fixed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_sided_cut_needs_independent_anchors_on_both_runs() {
        for reverse in [false, true] {
            let orient = |a, b| if reverse { (b, a) } else { (a, b) };
            let ends = bracket(orient(19, 19), orient(27, 22)).unwrap();
            assert_eq!(ends, [orient(20, 20), orient(26, 21)]);
            assert!(fits_edit(ends, if reverse { [43, 48] } else { [48, 43] }));
            assert!(!fits_edit(ends, [48, 48]));
            let anchors = [
                orient(17, 17),
                orient(19, 19),
                orient(27, 22),
                orient(29, 24),
            ];
            assert!(supported(ends, &anchors[..2], &anchors[2..]));
            assert!(!supported(ends, &anchors[..1], &anchors[2..]));
            assert!(!supported(ends, &anchors[..2], &anchors[3..]));
        }
        assert_eq!(bracket((19, 19), (22, 22)), None);
        assert_eq!(bracket((19, 19), (24, 25)), None);
        assert_eq!(bracket((19, 19), (18, 22)), None);
        assert_eq!(bracket((19, 19), (24, 21)), None);
    }

    #[test]
    fn weak_same_direction_votes_must_be_independent() {
        assert!(coherent_shift([75, 100, 181]));
        assert!(coherent_shift([-75, -100, -181]));
        assert!(!coherent_shift([75, 100, -181]));
        assert!(!coherent_shift([75, 100, 0]));
    }

    #[test]
    fn coherent_leakage_can_hide_in_a_zero_mean() {
        let rows = |period: usize| {
            (0..96)
                .map(|i| (i, i + 1, if i % period == 0 { 60 } else { -20 }))
                .collect::<Vec<_>>()
        };
        let echo = rows(4);
        assert_eq!(echo.iter().map(|r| r.2).sum::<i64>(), 0);
        assert!(!balanced(&echo));
        assert!(!balanced(
            &echo.iter().map(|&(i, j, v)| (j, i, -v)).collect::<Vec<_>>()
        ));
        assert!(balanced(&[(1, 2, 0); 16]));
        assert!(!balanced(&[(1, 2, 0); 8]));
    }

    #[test]
    fn interpolate_at_pixel_centers_on_both_lattices() {
        let gradient = (0..104).map(|x| (x * 2) as u8).collect::<Vec<_>>();
        for width in [104, 52] {
            let p = Plane {
                frame: &gradient[..width],
                width,
                height: 1,
            };
            for (x, &v) in gradient.iter().enumerate().take(width) {
                assert_eq!(p.get(x, 0, 0, 104), v);
                assert_eq!(
                    u16::from(p.get(x, 0, 4 * UNIT, 104))
                        + u16::from(p.get(width - 1 - x, 0, 4 * UNIT, 104)),
                    2 * (width - 1) as u16
                );
            }
        }
    }

    #[test]
    fn levels_use_original_pixels_and_reject_repeated_content() {
        let (w, h, n) = (128, 80, 24);
        let stride = w * h * 3 / 2;
        let mut seed = 0x37b262e1u32;
        let mut a = vec![128u8; stride * n];
        for frame in a.chunks_exact_mut(stride) {
            for v in &mut frame[..w * h] {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                *v = 16 + ((seed >> 26) as u8) * 3;
            }
        }
        let pts = (0..n as i64).map(|i| i * 40_000).collect::<Vec<_>>();
        let check = |a: &[u8], b: &[u8], fixed: &[(usize, usize)]| {
            let decks = [a, b].map(|pictures| Source {
                pictures,
                thumbnails: &[],
                times: &pts,
                sound: None,
            });
            proposals(decks, w, h, fixed, None).unwrap().0
        };
        let mut b = a.clone();
        for pic in b.chunks_exact_mut(stride) {
            for y in &mut pic[..w * h] {
                *y = (*y - 16) / 3 * 2 + 64;
            }
        }
        let expected: Vec<_> = (1..n - 1).map(|i| (i, i)).collect();
        assert_eq!(check(&a, &b, &[]), expected);
        assert_eq!(check(&b, &a, &[]), expected);
        assert!(check(&a, &a, &[]).is_empty());
        assert!(!check(&a, &b, &[(4, 5)]).contains(&(5, 5)));
        for data in [&mut a, &mut b] {
            data.copy_within(..stride * n / 2, stride * n / 2);
        }
        assert!(check(&a, &b, &[]).is_empty());
    }
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Withhold a recurring partial exposure only when each center independently
//! has a directional residual. Never infer a veto at a hole in the pattern.
use super::Source;

const SUPPORT: usize = 7;
const MAX_STEP: usize = 12;
const RANGE: usize = SUPPORT * MAX_STEP;

#[derive(Clone, Copy, Default)]
struct Evidence {
    slope: f64,
    strong: bool,
    rising: bool,
    distributed: bool,
    bracketed: bool,
    conflicting: bool,
}

const TILE: usize = 16;
const CELLS: usize = TILE * TILE / 4;

#[derive(Default)]
struct Moments {
    xx: f64,
    xy: f64,
    yy: f64,
    direct: f64,
    previous: f64,
}

impl Moments {
    fn add(&mut self, tile: &Self) {
        self.xx += tile.xx;
        self.xy += tile.xy;
        self.yy += tile.yy;
        self.direct += tile.direct;
        self.previous += tile.previous;
    }

    // Test the actual center twice, once without each neighboring
    // residual. Both projections must still point the same way.
    fn survives_either_side(&self, minimum: f64) -> bool {
        let sign = self.xy.signum();
        self.xx > 0.
            && (self.direct - self.previous) * sign >= minimum * self.xx
            && (self.xy + self.previous) * sign >= minimum * self.xx
    }

    fn estimate(&self, cells: usize) -> (Evidence, bool) {
        if self.xx == 0. || self.yy == 0. {
            return (Evidence::default(), false);
        }
        let slope = self.xy / self.xx;
        let supported = self.xx >= cells as f64 * (8. * 4.) * (8. * 4.)
            // Neighbor differences can produce an apparent impulse even if
            // the centers are identical. Require independent center support.
            && self.direct * slope.signum() >= 0.02 * self.xx
            && (0.03..=0.11).contains(&slope.abs());
        let strong = supported && self.xy.abs() >= 0.15 * (self.xx * self.yy).sqrt();
        (
            Evidence {
                slope,
                strong,
                ..Evidence::default()
            },
            supported,
        )
    }
}

// Count distinct full tiles, requiring support across multiple rows and
// columns. Track the directions separately to avoid combining opposite votes.
#[derive(Default)]
struct Coverage {
    origin: Option<(usize, usize)>,
    count: usize,
    rows: bool,
    columns: bool,
}

impl Coverage {
    fn add(&mut self, top: usize, left: usize) {
        let (y, x) = *self.origin.get_or_insert((top, left));
        self.rows |= top != y;
        self.columns |= left != x;
        self.count += 1;
    }

    fn spread(&self) -> bool {
        self.count >= 3 && self.rows && self.columns
    }
}

// Project the center's excess residual onto a time direction independent
// of both center pictures. Static differences and linear drifts cancel.
// Swapping inputs changes the slope's sign but cannot change its magnitude.
fn evidence(a: &[u8], b: &[u8], width: usize, height: usize) -> [Option<Evidence>; 3] {
    let stride = width * height * 3 / 2;
    let mut whole = Moments::default();
    let mut moving = Moments::default();
    let mut coarse = Moments::default();
    let mut coverage = [Coverage::default(), Coverage::default()];
    let mut band = [Coverage::default(), Coverage::default()];
    let mut bilateral = [Coverage::default(), Coverage::default()];
    let mut active = 0;
    let mut bend_power = 0.;
    let (mut bend_motion, mut bend_center, mut texture) = (0., 0., 0_i64);
    for top in (0..height).step_by(TILE) {
        let bottom = (top + TILE).min(height);
        for left in (0..width).step_by(TILE) {
            let right = (left + TILE).min(width);
            let mut tile = Moments::default();
            // Horizontal pairs of cells on the first two rows of a 4x4 block.
            // Tiles begin at multiples of four. Partial blocks are never read.
            let mut pending = [[0.; 3]; TILE / 4];
            for y in (top..bottom).step_by(2) {
                for x in (left..right).step_by(2) {
                    let pos = y * width + x;
                    let sum = |p: &[u8], k: usize| {
                        let u = pos + k * stride;
                        i32::from(p[u])
                            + i32::from(p[u + 1])
                            + i32::from(p[u + width])
                            + i32::from(p[u + width + 1])
                    };
                    let (a0, a1, a2) = (sum(a, 0), sum(a, 1), sum(a, 2));
                    let (b0, b1, b2) = (sum(b, 0), sum(b, 1), sum(b, 2));
                    // Both signals have scale 8: a four-pixel sum and a factor of two.
                    let motion = f64::from(a2 + b2 - a0 - b0);
                    let residual = f64::from(2 * (b1 - a1) - (b0 - a0) - (b2 - a2));
                    let center = f64::from(2 * (b1 - a1));
                    // The even (second difference) component of a mixture is
                    // independent of whether the donor precedes or follows it.
                    let bend = f64::from(a0 + b0 + a2 + b2 - 2 * (a1 + b1));
                    bend_power += bend * bend;
                    bend_motion += bend * motion;
                    bend_center += bend * center;
                    // Four times the within-cell sum of squared deviations.
                    let detail = |plane: &[u8], total: i32| {
                        let u = pos + stride;
                        let square = |v: u8| i32::from(v) * i32::from(v);
                        4 * (square(plane[u])
                            + square(plane[u + 1])
                            + square(plane[u + width])
                            + square(plane[u + width + 1]))
                            - total * total
                    };
                    texture += i64::from(detail(a, a1) - detail(b, b1));
                    // Pool four 2x2 observations before computing products.
                    // This can cancel high-frequency residuals from the encoder.
                    let group = &mut pending[(x - left) / 4];
                    if y % 4 == 0 && x % 4 == 0 {
                        *group = [motion, residual, center];
                    } else {
                        group[0] += motion;
                        group[1] += residual;
                        group[2] += center;
                        if y % 4 == 2 && x % 4 == 2 {
                            let [dx, dy, dc] = *group;
                            coarse.xx += dx * dx;
                            coarse.xy += dx * dy;
                            coarse.yy += dy * dy;
                            coarse.direct += dx * dc;
                        }
                    }
                    tile.previous += motion * f64::from(b0 - a0);
                    tile.direct += motion * center;
                    tile.xx += motion * motion;
                    tile.xy += motion * residual;
                    tile.yy += residual * residual;
                }
            }
            whole.add(&tile);
            // Only complete 16x16 tiles. A lower-motion tile can confirm
            // the spatial spread but never enter the eight-level motion pool.
            if bottom - top == TILE
                && right - left == TILE
                && tile.xx >= CELLS as f64 * (8. * 6.) * (8. * 6.)
            {
                let active_tile = tile.xx >= CELLS as f64 * (8. * 8.) * (8. * 8.);
                if tile.direct * tile.xy > 0.
                    && tile.direct.abs() >= 0.06 * tile.xx
                    && tile.xy.abs() >= 0.40 * (tile.xx * tile.yy).sqrt()
                {
                    let sign = usize::from(tile.xy > 0.);
                    if active_tile {
                        coverage[sign].add(top, left);
                    }
                    if tile.direct.abs() <= 0.20 * tile.xx
                        && tile.xy.abs() <= 0.20 * tile.xx
                        && tile.survives_either_side(0.04)
                    {
                        band[sign].add(top, left);
                        if active_tile && tile.xy.abs() <= 0.15 * tile.xx {
                            bilateral[sign].add(top, left);
                        }
                    }
                }
                if active_tile {
                    moving.add(&tile);
                    active += CELLS;
                }
            }
        }
    }
    let cells = width * height / 4;
    // Abstain on sparse motion. A missing regional measurement cannot
    // contribute a zero to the intervening noise calculation.
    let (mut global, supported) = whole.estimate(cells);
    // Remove the directional component first. A repeated shift from
    // prediction can resemble a donor without smoothing the center.
    // Both signs reverse on input swap. Ties supply no counterevidence.
    let curvature = bend_center * whole.xx - bend_motion * whole.direct;
    global.conflicting = curvature * (texture as f64) < 0.;
    // A quiet lead-in alone supplies timing, never a veto.
    // With forward and incoming changes F and P, motion = F + P and
    // bend = F - P. This tests ||F||² >= 2 ||P||² without another pass.
    // The opposite pattern (lag) also occurs on clean predicted frames.
    global.rising = 6. * bend_motion >= whole.xx + bend_power
        && whole.xx >= cells as f64 * (8. * 2.) * (8. * 2.)
        && (0.03..=0.15).contains(&global.slope.abs())
        && whole.direct * global.slope.signum() >= 0.02 * whole.xx
        && whole.xy.abs() >= 0.15 * (whole.xx * whole.yy).sqrt()
        && global.slope * texture as f64 > 0.;
    // In a quiet picture the motion may be concentrated in a small area.
    // These centers can be withheld only inside an already confirmed rising
    // sequence. Never let them substitute for its two strong anchors.
    global.distributed = global.rising
        && whole.xx < cells as f64 * (8. * 4.) * (8. * 4.)
        && global.slope.abs() <= 0.11
        && !global.conflicting
        && whole.xy.abs() >= 0.30 * (whole.xx * whole.yy).sqrt()
        && coverage[usize::from(global.slope > 0.)].spread();
    let independent = &bilateral[usize::from(global.slope > 0.)];
    let agreement = !global.conflicting && global.slope * texture as f64 > 0.;
    // Two strong tiles may share a row or column only when a third
    // tile confirms both the direction and the spatial spread.
    global.distributed |= global.rising
        && agreement
        && whole.xx < cells as f64 * (8. * 4.) * (8. * 4.)
        && global.slope.abs() <= 0.12
        && whole.xy.abs() >= 0.30 * (whole.xx * whole.yy).sqrt()
        && whole.direct.abs() >= 0.06 * whole.xx
        && whole.survives_either_side(0.05)
        && independent.count >= 2
        && band[usize::from(global.slope > 0.)].spread();
    // A weak intermediate observation may never establish the period.
    // It needs stronger center support and a spread of independent tiles.
    global.bracketed = supported
        && agreement
        && whole.direct.abs() >= 0.03 * whole.xx
        && whole.xy.abs() >= 0.10 * (whole.xx * whole.yy).sqrt()
        && whole.survives_either_side(0.015)
        && independent.spread();
    let corroborate = |mut selected: Evidence| {
        // Restricting the field can recover correlation diluted by background
        // noise. It must not create motion or a donor from an unsupported
        // center, or reverse the direction measured across the full picture.
        selected.conflicting = global.conflicting;
        selected.strong &= supported && selected.slope * global.slope > 0.;
        selected
    };
    let detail = (active >= 5 * CELLS && active * 32 >= cells)
        .then(|| corroborate(moving.estimate(active).0));
    let blocks = (width / 4) * (height / 4);
    let pooled = (blocks >= 16).then(|| {
        // Sums are four times the scale used by estimate(). Account for
        // that factor squared in the RMS floor. Other tests are ratios.
        corroborate(coarse.estimate(16 * blocks).0)
    });
    [Some(global), detail, pooled]
}

// The envelope covers at most 85 centers. Require quiet intervening
// measurements, not merely a series of votes at a codec's prediction period.
#[derive(Clone, Copy)]
enum Pattern {
    Regular,
    Rising,
}

impl Pattern {
    fn excludes(self, e: Evidence) -> bool {
        self.supports(e) && (e.strong || matches!(self, Self::Rising) && e.distributed)
    }

    fn supports(self, e: Evidence) -> bool {
        match self {
            Self::Regular => e.strong,
            Self::Rising => e.rising,
        }
    }
}

// Only consider an interior slot in an already proven regular pattern.
// The immediately preceding and following observations in this view must
// both be strong and agree with the independent whole-picture direction.
fn bracketed(window: &[Option<Evidence>], k: usize, step: usize, center: Evidence) -> bool {
    center.bracketed
        && k >= step
        && k + step < window.len()
        && [k - step, k + step]
            .iter()
            .all(|&n| window[n].is_some_and(|e| e.strong && e.slope * center.slope > 0.))
}

fn supports(window: &[Option<Evidence>], step: usize, pattern: Pattern) -> bool {
    let mut sum = 0_f64;
    let (mut hits, mut noise, mut count) = (0, 0., 0);
    let mut conflicts = 0;
    let mut strong = 0;
    for (k, sample) in window.iter().enumerate() {
        if k % step == 0 {
            if let Some(e) = sample.filter(|&e| pattern.supports(e)) {
                if sum * e.slope < 0. {
                    return false;
                }
                sum += e.slope;
                hits += 1;
                strong += usize::from(e.strong);
                conflicts += usize::from(e.conflicting);
            } else if k == 0 || k + 1 == window.len() {
                return false;
            }
        } else if let Some(e) = sample {
            noise += e.slope.abs();
            count += 1;
        }
    }
    let between = (window.len() - 1) / step * (step - 1);
    let min_slope = match pattern {
        Pattern::Regular => 0.04,
        Pattern::Rising => 0.05,
    };
    hits >= SUPPORT
        && strong >= 2
        && conflicts * 3 < hits * 2
        && sum.abs() >= min_slope * hits as f64
        && count * 10 >= 7 * between
        && noise * hits as f64 <= 0.6 * sum.abs() * count as f64
}

pub(super) fn find(
    [a, b]: [Source<'_>; 2],
    (w, h): (usize, usize),
    pairs: &[(usize, usize, u32)],
) -> Vec<(usize, usize)> {
    if pairs.len() < SUPPORT
        || [a, b].iter().any(|s| {
            super::dimensions(w, h, s.times.len()) != Some(s.pictures.len())
                || s.times.contains(&i64::MIN)
                || s.times.windows(2).any(|t| t[1] <= t[0])
        })
        || pairs
            .iter()
            .any(|&(i, j, _)| i >= a.times.len() || j >= b.times.len())
        || pairs
            .windows(2)
            .any(|p| p[0].0 >= p[1].0 || p[0].1 >= p[1].1)
    {
        return vec![];
    }
    let stride = w * h * 3 / 2;
    let mut samples = vec![None; a.times.len()];
    let mut rejected = vec![false; a.times.len()];
    let offset = |i: usize, j: usize| i128::from(a.times[i]) - i128::from(b.times[j]);
    for &(i, j, _) in pairs {
        if i == 0 || j == 0 || i + 1 >= a.times.len() || j + 1 >= b.times.len() {
            continue;
        }
        let delta = offset(i, j);
        if (offset(i - 1, j - 1) - delta).abs() > 2_000
            || (offset(i + 1, j + 1) - delta).abs() > 2_000
        {
            continue;
        }
        let value = evidence(
            &a.pictures[(i - 1) * stride..(i + 2) * stride],
            &b.pictures[(j - 1) * stride..(j + 2) * stride],
            w,
            h,
        );
        samples[i] = Some((j, delta, value));
    }
    for &(i, j, _) in pairs {
        let Some((_, delta, first)) = samples[i] else {
            continue;
        };
        // Keep support independent across the views. Combining
        // individual votes would manufacture runs that neither view saw.
        for (view, start) in first.iter().enumerate() {
            if !start.is_some_and(|e| e.strong || e.rising) {
                continue;
            }
            let mut window = [None; RANGE + 1];
            // Stop at a time jump or a path change. Missing off-phase pairs
            // count against coverage and never contribute zero-valued evidence.
            let mut length = 0;
            for (k, &sample) in samples[i..].iter().take(RANGE + 1).enumerate() {
                if let Some((other, clock, e)) = sample {
                    if other != j + k || (clock - delta).abs() > 2_000 {
                        break;
                    }
                    window[k] = e[view];
                }
                length += 1;
            }
            for pattern in [Pattern::Regular, Pattern::Rising] {
                if !start.is_some_and(|e| pattern.supports(e)) {
                    continue;
                }
                // Only whole-picture observations can support a rising pattern.
                // Let the seven observations span up to ten slots, still within
                // the same time bound. Never fill a hole from the pattern.
                let (min_step, max_slots) = match pattern {
                    Pattern::Regular => (2, SUPPORT + 1),
                    Pattern::Rising => (3, SUPPORT + 3),
                };
                for step in min_step..=MAX_STEP {
                    for slots in SUPPORT..=max_slots {
                        let end = step * (slots - 1);
                        if end >= length {
                            break;
                        }
                        if supports(&window[..=end], step, pattern) {
                            for k in (0..=end).step_by(step) {
                                let additional = matches!(pattern, Pattern::Regular)
                                    && samples[i + k]
                                        .and_then(|(_, _, x)| x[0])
                                        .is_some_and(|e| bracketed(&window[..=end], k, step, e));
                                if additional || window[k].is_some_and(|e| pattern.excludes(e)) {
                                    rejected[i + k] = true;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    pairs
        .iter()
        .filter(|&&(i, _, _)| rejected[i])
        .map(|&(i, j, _)| (i, j))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIDE: usize = 32;
    const STRIDE: usize = SIDE * SIDE * 3 / 2;
    const N: usize = 27;

    fn frames(amount: i16) -> Vec<u8> {
        let mut buf = vec![128; STRIDE * N];
        for (k, frame) in buf.chunks_exact_mut(STRIDE).enumerate() {
            let base = [32, 56, 80, 120][k % 4];
            let delta = if k % 4 == 1 { amount } else { 0 };
            // Opposite signs of motion in the two halves.
            for (y, row) in frame[..SIDE * SIDE].chunks_exact_mut(SIDE).enumerate() {
                let value = (base + delta) as u8;
                row.fill(if y < SIDE / 2 { value } else { 230 - value });
            }
        }
        buf
    }

    fn deck<'a>(pictures: &'a [u8], times: &'a [i64]) -> Source<'a> {
        Source {
            pictures,
            times,
            thumbnails: &[],
            sound: None,
        }
    }

    fn clock() -> Vec<i64> {
        (0..N as i64).map(|k| k * 33_367).collect()
    }
    fn pairs() -> Vec<(usize, usize, u32)> {
        (0..N).map(|k| (k, k, 0)).collect()
    }
    fn targets() -> Vec<(usize, usize)> {
        (1..N).step_by(4).map(|k| (k, k)).collect()
    }

    #[test]
    fn both_donor_directions_orders_and_provenances() {
        let times = clock();
        let reference = frames(0);
        let a = deck(&reference, &times);
        let size = (SIDE, SIDE);
        for delta in [-3, 3] {
            let changed = frames(delta);
            let b = deck(&changed, &times);
            for decks in [[a, b], [b, a]] {
                let mut review = super::super::Review::default();
                let fixed = &targets()[..3];
                let result = review.screen_temporal(decks, size, fixed, &pairs());
                assert_eq!(result, targets());
                assert_eq!(review.initial_withheld, fixed);
                assert_eq!(review.phase_conflicts, targets()[3..]);
            }
        }
    }

    #[test]
    fn spacing_alone_cannot_exclude_a_clean_center() {
        let times = clock();
        let reference = frames(0);
        let mut changed = frames(3);
        changed[13 * STRIDE..14 * STRIDE].copy_from_slice(&reference[13 * STRIDE..14 * STRIDE]);
        for trial in [reference.clone(), frames(1), changed] {
            let decks = [deck(&reference, &times), deck(&trial, &times)];
            assert!(find(decks, (SIDE, SIDE), &pairs()).is_empty());
        }
    }

    #[test]
    fn no_support_across_missing_centers_clock_jumps_or_invalid_maps() {
        let times = clock();
        let reference = frames(0);
        let changed = frames(3);
        let a = deck(&reference, &times);
        let b = deck(&changed, &times);
        let size = (SIDE, SIDE);
        let mut map = pairs();
        map.remove(13);
        assert!(find([a, b], size, &map).is_empty());
        map.push((usize::MAX, 0, 0));
        assert!(find([a, b], size, &map).is_empty());
        let mut jump = times.clone();
        for t in &mut jump[12..] {
            *t += 10_000;
        }
        assert!(find([a, deck(&changed, &jump)], size, &pairs()).is_empty());
        assert!(find([a, b], (usize::MAX - 1, SIDE), &pairs()).is_empty());
        assert!(find([a, deck(&changed[1..], &times)], size, &pairs()).is_empty());
        let sparse = targets()
            .into_iter()
            .map(|(i, j)| (i, j, 0))
            .collect::<Vec<_>>();
        assert!(find([a, b], size, &sparse).is_empty());
    }

    #[test]
    fn linear_residual_and_static_motion_cancel() {
        let reference = frames(0);
        let mut other = reference.clone();
        for (i, frame) in other.chunks_exact_mut(STRIDE).enumerate() {
            for value in &mut frame[..SIDE * SIDE] {
                *value += i as u8
            }
        }
        let times = clock();
        let still = vec![100; N * STRIDE];
        for (x, y) in [(&reference, &other), (&still, &still)] {
            assert!(find([deck(x, &times), deck(y, &times)], (SIDE, SIDE), &pairs()).is_empty());
        }
    }

    #[test]
    fn neighbors_cannot_condemn_identical_centers() {
        let times = clock();
        let a = frames(0);
        let mut b = frames(3);
        for frame in b.chunks_exact_mut(STRIDE) {
            for (k, pixel) in frame[..SIDE * SIDE].iter_mut().enumerate() {
                if k < SIDE * SIDE / 2 {
                    *pixel -= 3;
                } else {
                    *pixel += 3;
                }
            }
        }
        for (i, _) in targets() {
            assert_eq!(
                a[i * STRIDE..(i + 1) * STRIDE],
                b[i * STRIDE..(i + 1) * STRIDE]
            );
        }
        assert!(find([deck(&a, &times), deck(&b, &times)], (SIDE, SIDE), &pairs()).is_empty());
    }

    #[test]
    fn skip_the_interruption_even_if_both_sides_agree() {
        let times = (0..N + 4).map(|k| k as i64 * 33_367).collect::<Vec<_>>();
        let all = (0..N + 4).map(|k| (k, k, 0)).collect::<Vec<_>>();
        let mut a = frames(0);
        let mut b = frames(3);
        for f in [&mut a, &mut b] {
            f.extend_from_within(3 * STRIDE..7 * STRIDE);
        }
        b[13 * STRIDE..14 * STRIDE].copy_from_slice(&a[13 * STRIDE..14 * STRIDE]);
        let actual = find([deck(&a, &times), deck(&b, &times)], (SIDE, SIDE), &all);
        let expected = (1..N + 4)
            .step_by(4)
            .filter(|&i| i != 13)
            .map(|i| (i, i))
            .collect::<Vec<_>>();
        assert_eq!(actual, expected);
    }

    #[test]
    fn partial_tiles_remain_in_the_whole_frame_only() {
        // 5 full tiles in the first row, with partial right and bottom edges.
        const W: usize = 82;
        const H: usize = 34;
        const SIZE: usize = W * H * 3 / 2;
        let mut a = vec![80_u8; 3 * SIZE];
        let mut b = a.clone();
        for y in 0..H {
            for x in 0..W {
                if y < 16 || x >= 80 || y >= 32 {
                    let k = y * W + x;
                    a[k] = 48;
                    b[k] = 48;
                    a[2 * SIZE + k] = 112;
                    b[2 * SIZE + k] = 112;
                    b[SIZE + k] += if x < 80 && y < 16 { 4 } else { 0 };
                }
            }
        }
        let [whole, moving, _] = evidence(&a, &b, W, H);
        assert_eq!(moving.unwrap().slope, 0.0625);
        assert_eq!(evidence(&a, &b, W, H)[2].unwrap().slope, 0.0625);
        assert!(whole.unwrap().slope < 0.0625);
        // Remove one complete tile. The partial edges cannot replace it.
        for y in 0..16 {
            for x in 0..16 {
                for frame in [0, 1, 2] {
                    a[SIZE * frame + y * W + x] = 80;
                    b[SIZE * frame + y * W + x] = 80;
                }
            }
        }
        assert!(evidence(&a, &b, W, H)[1].is_none());
    }

    #[test]
    fn motion_survives_background_noise_and_protects_clean_interruption() {
        const W: usize = 160;
        const H: usize = 128;
        const SIZE: usize = W * H * 3 / 2;
        let n = N + 4;
        let mut a = vec![100_u8; n * SIZE];
        let mut b = a.clone();
        for k in 0..n {
            for y in 0..H {
                for x in 0..W {
                    let p = k * SIZE + y * W + x;
                    if x < 80 && y < 16 {
                        a[p] = [32, 56, 80, 120][k % 4];
                        b[p] = a[p] + if k % 4 == 1 && k != 13 { 3 } else { 0 };
                    } else {
                        b[p] = if k % 2 == 0 { 94 } else { 106 };
                    }
                }
            }
        }
        let [whole, moving, _] = evidence(&a[..3 * SIZE], &b[..3 * SIZE], W, H);
        assert!(!whole.unwrap().strong);
        assert!(moving.unwrap().strong);
        let times = (0..n).map(|k| k as i64 * 33_367).collect::<Vec<_>>();
        let map = (0..n).map(|k| (k, k, 0)).collect::<Vec<_>>();
        let expected = (1..n)
            .step_by(4)
            .filter(|&i| i != 13)
            .map(|i| (i, i))
            .collect::<Vec<_>>();
        for decks in [
            [deck(&a, &times), deck(&b, &times)],
            [deck(&b, &times), deck(&a, &times)],
        ] {
            assert_eq!(find(decks, (W, H), &map), expected);
        }
    }

    #[test]
    fn pooling_can_reveal_a_blend_under_fine_residual_noise() {
        let a = frames(0);
        let mut b = frames(3);
        for frame in b.chunks_exact_mut(STRIDE).skip(1).step_by(4) {
            for (k, value) in frame[..SIDE * SIDE].iter_mut().enumerate() {
                *value = if k % 4 < 2 { *value + 24 } else { *value - 24 };
            }
        }
        let times = clock();
        for (left, right) in [(&a, &b), (&b, &a)] {
            let [all, tiles, pooled] = evidence(left, right, SIDE, SIDE);
            assert!(!all.unwrap().strong && tiles.is_none());
            let e = pooled.unwrap();
            assert!(e.strong);
            assert_eq!(e.slope.abs(), 1. / 16.);
            assert_eq!(
                find(
                    [deck(left, &times), deck(right, &times)],
                    (SIDE, SIDE),
                    &pairs()
                ),
                targets()
            );
        }
    }

    #[test]
    fn coarse_motion_must_clear_its_own_floor_and_agree_with_the_full_picture() {
        let mut a = vec![100; STRIDE * 3];
        let mut b = a.clone();
        for pos in 0..SIDE * SIDE {
            // Cell changes of +40 and -8 leave 16 levels when pooled.
            let high = pos % 4 < 2;
            a[2 * STRIDE + pos] = if high { 140 } else { 92 };
            b[2 * STRIDE + pos] = a[2 * STRIDE + pos];
            b[STRIDE + pos] = if high { 98 } else { 104 };
        }
        let [all, _, pooled] = evidence(&a, &b, SIDE, SIDE);
        assert!(all.unwrap().strong && all.unwrap().slope < 0.);
        assert_eq!(pooled.unwrap().slope, 1. / 16.);
        assert!(!pooled.unwrap().strong);
        assert!(evidence(&[100; 72], &[100; 72], 4, 4)[2].is_none());
    }

    #[test]
    fn both_one_sided_projections_must_agree_in_either_order() {
        for sign in [-1., 1.] {
            let mut sample = Moments {
                xx: 100.,
                xy: 9. * sign,
                direct: 8. * sign,
                previous: 2. * sign,
                ..Moments::default()
            };
            assert!(sample.survives_either_side(0.05));
            for prev in [4., -5.] {
                sample.previous = prev * sign;
                assert!(!sample.survives_either_side(0.05));
            }
        }
        assert!(!Moments::default().survives_either_side(0.05));
    }

    #[test]
    fn additional_exclusion_cannot_supply_support_or_cross_a_gap() {
        let center = Evidence {
            bracketed: true,
            slope: 0.05,
            ..Evidence::default()
        };
        let strong = Evidence {
            strong: true,
            slope: 0.06,
            ..Evidence::default()
        };
        let mut window = [Some(Evidence::default()); 15];
        for slot in window.iter_mut().step_by(2) {
            *slot = Some(strong);
        }
        window[6] = Some(center);
        assert!(supports(&window, 2, Pattern::Regular));
        assert!(bracketed(&window, 6, 2, center));
        assert!(!bracketed(&window, 6, 2, Evidence::default()));
        assert!(!bracketed(&window, 0, 2, center));
        assert!(!bracketed(&window, 14, 2, center));
        window[4] = Some(Evidence {
            slope: -0.06,
            ..strong
        });
        assert!(!bracketed(&window, 6, 2, center));
        window[4] = None;
        assert!(!supports(&window, 2, Pattern::Regular));
        assert!(!bracketed(&window, 6, 2, center));
    }

    #[test]
    fn distributed_votes_never_supply_the_strong_anchors() {
        let quiet = Evidence {
            slope: 0.08,
            rising: true,
            distributed: true,
            ..Evidence::default()
        };
        let mut window = [Some(Evidence::default()); 19];
        for item in window.iter_mut().step_by(3) {
            *item = Some(quiet);
        }
        assert!(Pattern::Rising.excludes(quiet));
        assert!(!Pattern::Regular.excludes(quiet));
        assert!(!supports(&window, 3, Pattern::Rising));
        window[0].as_mut().unwrap().strong = true;
        assert!(!supports(&window, 3, Pattern::Rising));
        window[18].as_mut().unwrap().strong = true;
        assert!(supports(&window, 3, Pattern::Rising));
        assert!(!Pattern::Rising.excludes(Evidence {
            rising: false,
            ..quiet
        }));
    }

    #[test]
    fn three_moving_tiles_must_span_rows_and_columns_in_either_order() {
        const W: usize = 128;
        const S: usize = W * W * 3 / 2;
        for (origins, expected) in [
            ([(0, 0), (0, 16), (0, 32)], false),
            ([(0, 0), (16, 0), (32, 0)], false),
            ([(0, 0), (0, 16), (16, 0)], true),
        ] {
            let mut a = vec![96; 3 * S];
            let mut b = a.clone();
            for (top, left) in origins {
                for dy in 0..16 {
                    for dx in 0..16 {
                        let p = (top + dy) * W + left + dx;
                        a[2 * S + p] = 112;
                        b[2 * S + p] = 112;
                        a[S + p] = if dx % 2 == 0 { 100 } else { 92 };
                        b[S + p] = if dx % 2 == 0 { 98 } else { 97 };
                    }
                }
            }
            for (first, second) in [(&a, &b), (&b, &a)] {
                let e = evidence(first, second, W, W)[0].unwrap();
                assert!(e.rising && !e.strong);
                assert_eq!(e.distributed, expected);
            }
        }
    }

    #[test]
    fn rising_motion_needs_independent_strong_centers() {
        let mut window = [Some(Evidence::default()); 28];
        for i in [0, 3, 6, 15, 18, 24, 27] {
            window[i] = Some(Evidence {
                slope: 0.08,
                rising: true,
                strong: i == 24,
                ..Evidence::default()
            });
        }
        assert!(!supports(&window, 3, Pattern::Rising));
        window[27].as_mut().unwrap().strong = true;
        assert!(supports(&window, 3, Pattern::Rising));
        assert!(!supports(&window, 3, Pattern::Regular));
        window[6].as_mut().unwrap().slope = -0.08;
        assert!(!supports(&window, 3, Pattern::Rising));
        window[6] = None;
        assert!(!supports(&window, 3, Pattern::Rising));
    }

    #[test]
    fn quiet_lead_ins_supply_only_context_in_both_orders() {
        let mut a = vec![96; N * STRIDE];
        let mut b = a.clone();
        // Keep the flanking transitions in motion so an isolated residual
        // does not dominate an otherwise motionless off-phase measurement.
        for i in (3..N).step_by(4) {
            a[i * STRIDE..(i + 1) * STRIDE].fill(80);
            b[i * STRIDE..(i + 1) * STRIDE].fill(80);
        }
        for (k, i) in (1..N).step_by(4).enumerate() {
            let scale: u8 = if k < 5 { 1 } else { 4 };
            for pos in 0..SIDE * SIDE {
                let j = i * STRIDE + pos;
                // One quarter of the picture moves. The first five centers
                // have three RMS levels and the last two have twelve.
                if pos < SIDE * SIDE / 4 {
                    a[j + STRIDE] += 6 * scale;
                    b[j + STRIDE] += 6 * scale;
                    if pos % 2 == 0 {
                        b[j] += scale;
                    }
                }
                // More texture on the unblended deck, same 2x2 mean.
                a[j] = if pos % 2 == 0 { 100 } else { 92 };
            }
        }
        let times = clock();
        for (l, r) in [(&a, &b), (&b, &a)] {
            let x = evidence(l, r, SIDE, SIDE)[0].unwrap();
            assert!(x.rising && !x.strong);
            let found = find([deck(l, &times), deck(r, &times)], (SIDE, SIDE), &pairs());
            assert_eq!(found, vec![(21, 21), (25, 25)]);
        }
    }

    #[test]
    fn a_pattern_of_opposing_curvature_protects_the_sequence() {
        let mut window = [Some(Evidence::default()); 13];
        for (i, slot) in window.iter_mut().step_by(2).enumerate() {
            *slot = Some(Evidence {
                slope: 0.05,
                strong: true,
                conflicting: i < 5,
                ..Evidence::default()
            });
        }
        assert!(!supports(&window, 2, Pattern::Regular));
        window[0].as_mut().unwrap().conflicting = false;
        assert!(supports(&window, 2, Pattern::Regular));
    }

    #[test]
    fn disagreement_is_invariant_to_order_and_donor_direction() {
        // Motion lives in one half and curvature in the other. One
        // center loses fine detail. Its mean shifts away from the midpoint.
        let mut a = vec![120; 3 * STRIDE];
        let mut b = a.clone();
        for y in 0..SIDE {
            for x in 0..SIDE {
                let p = y * SIDE + x;
                let prefix = 96;
                let suffix = if y < SIDE / 2 { 144 } else { 96 };
                a[p] = prefix;
                b[p] = prefix;
                a[2 * STRIDE + p] = suffix;
                b[2 * STRIDE + p] = suffix;
                a[STRIDE + p] = if x % 2 == 0 { 125 } else { 115 };
                b[STRIDE + p] = 123;
            }
        }
        for _ in 0..2 {
            for (left, right) in [(&a, &b), (&b, &a)] {
                let [whole, _, _] = evidence(left, right, SIDE, SIDE);
                let sample = whole.unwrap();
                assert!(sample.strong && sample.conflicting);
            }
            for p in 0..STRIDE {
                a.swap(p, 2 * STRIDE + p);
                b.swap(p, 2 * STRIDE + p);
            }
        }
    }

    #[test]
    fn a_small_moving_patch_cannot_supply_the_whole_motion_floor() {
        const W: usize = 160;
        const H: usize = 128;
        const SIZE: usize = W * H * 3 / 2;
        let mut a = vec![100_u8; 3 * SIZE];
        let mut b = a.clone();
        // Five tiles pass the local RMS test, but motion over the whole
        // picture is just 3 luma levels. Keep the slope as noise only.
        for y in 0..16 {
            for x in 0..80 {
                let k = y * W + x;
                a[k] = 94;
                b[k] = 94;
                a[2 * SIZE + k] = 106;
                b[2 * SIZE + k] = 106;
                b[SIZE + k] = 101;
            }
        }
        let [whole, detail, _] = evidence(&a, &b, W, H);
        assert!(!whole.unwrap().strong);
        let tile = detail.unwrap();
        assert_eq!(tile.slope, 1. / 12.);
        assert!(!tile.strong);
    }
}

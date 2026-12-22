// SPDX-License-Identifier: LGPL-2.1-or-later
//! Local mixture screen for a retained step between doubled intervals.
//! Read only the input pictures. Never modify locks or generate a new pair.

// Walk three delivery steps each way in a 2,1 cadence. At the center the
// suspected donor at +1 actually occurs in the delivery. Check both clocks,
// including the skipped ticks, to avoid inventing a donor across a PTS gap.
const OFFSETS: [isize; 7] = [-5, -3, -2, 0, 1, 3, 4];

fn window(times: [&[i64]; 2], i: usize, j: usize, direction: isize) -> Option<[(usize, usize); 7]> {
    let time = |deck: usize, center: usize, delta: isize| {
        let pos = center.checked_add_signed(delta * direction)?;
        Some(i128::from(*times[deck].get(pos)?))
    };
    let span = (time(0, i, 5)? - time(0, i, -6)?).abs();
    if span < 11 * 8_000 {
        return None;
    }
    for t in -6..5 {
        let tick = (time(0, i, t + 1)? - time(0, i, t)?).abs();
        if (11 * tick - span).abs() > 11 * 2_000 {
            return None;
        }
    }
    let lag = time(0, i, 0)? - time(1, j, 0)?;
    let mut pairs = [(0, 0); 7];
    for (k, offset) in OFFSETS.into_iter().enumerate() {
        let d = k as isize - 3;
        if (time(0, i, offset)? - time(1, j, d)? - lag).abs() > 2_000 {
            return None;
        }
        pairs[k] = (
            i.checked_add_signed(direction * offset)?,
            j.checked_add_signed(direction * d)?,
        );
    }
    Some(pairs)
}

#[derive(Clone, Copy)]
struct Frame<'a> {
    y: &'a [u8],
    u: &'a [u8],
    v: &'a [u8],
    w: usize,
}
impl<'a> Frame<'a> {
    fn at(raw: &'a [u8], (w, h): (usize, usize), i: usize) -> Self {
        let area = w * h;
        let stride = area + area / 2;
        let (y, uv) = raw[i * stride..(i + 1) * stride].split_at(area);
        let (u, v) = uv.split_at(area / 4);
        Self { y, u, v, w }
    }
    fn luma(self, k: usize) -> [usize; 4] {
        let p = k / (self.w / 2) * 2 * self.w + k % (self.w / 2) * 2;
        [p, p + 1, p + self.w, p + self.w + 1]
    }
    fn change(self, from: Self, k: usize) -> [i64; 2] {
        [delta(self.u, from.u, k), delta(self.v, from.v, k)]
    }
}

fn delta(a: &[u8], b: &[u8], k: usize) -> i64 {
    i64::from(a[k]) - i64::from(b[k])
}

fn power([u, v]: [i64; 2]) -> i64 {
    u * u + v * v
}

// Where a colored feature arrives and leaves again, the current fast
// picture should resemble the background. Test both color planes and
// only the co-sited moving luma samples. Also require that the feature
// is present but attenuated at the actual delivered neighboring position.
fn imprint([prior, x, near, after]: [Frame<'_>; 4], y: Frame<'_>, donor: Frame<'_>) -> bool {
    let mut count = [0_i64; 2];
    let (mut dot, mut energy) = ([0i64; 3], [0i64; 3]);
    let mut retained = 0;
    for k in 0..x.u.len() {
        let change = near.change(x, k);
        if power(change) < 48 * 48
            || power(x.change(prior, k)) >= 16 * 16
            || power(x.change(after, k)) >= 16 * 16
        {
            continue;
        }
        count[1] += 1;
        let residual = y.change(x, k);
        let actual = donor.change(x, k);
        for p in 0..2 {
            dot[p + 1] += change[p] * residual[p];
            energy[p + 1] += change[p] * change[p];
            retained += change[p] * actual[p];
        }
        for pos in x.luma(k) {
            let d = delta(near.y, x.y, pos);
            if d.abs() >= 48
                && delta(prior.y, x.y, pos).abs() < 20
                && delta(after.y, x.y, pos).abs() < 20
            {
                dot[0] += d * delta(y.y, x.y, pos);
                energy[0] += d * d;
                count[0] += 1;
            }
        }
    }
    let color = energy[1] + energy[2];
    // Restrict this detector to faint mixtures. A large residual can
    // instead indicate a different picture or heavy compression.
    count[0] >= 6
        && count[1] >= 3
        && dot[0] > 0
        && 100 * dot[0] <= 15 * energy[0]
        && (1..3).all(|p| energy[p] > 0 && 100 * dot[p] >= 2 * energy[p])
        && (3 * color..=15 * color).contains(&(100 * (dot[1] + dot[2])))
        && (60 * color..=95 * color).contains(&(100 * retained))
}

// Follow the centroid of the moving color samples. Keep channels separate
// so one large luma transition cannot stand in for missing color evidence.
fn motion(
    prev: Frame<'_>,
    x: Frame<'_>,
    next: Frame<'_>,
    y: Frame<'_>,
) -> Option<([i64; 3], usize, usize)> {
    let mut dot = [0i64; 3];
    let mut energy = 0;
    let (mut sx, mut sy, mut count) = (0u64, 0u64, 0u64);
    for k in 0..x.u.len() {
        let change = next.change(prev, k);
        if power(change) < 48 * 48 {
            continue;
        }
        let residual = y.change(x, k);
        energy += power(change);
        dot[1] += change[0] * residual[0];
        dot[2] += change[1] * residual[1];
        for pos in x.luma(k) {
            let d = delta(next.y, prev.y, pos);
            if d.abs() >= 48 {
                dot[0] += d * delta(y.y, x.y, pos);
                energy += d * d;
            }
        }
        count += 1;
        sx += (k % (x.w / 2)) as u64;
        sy += (k / (x.w / 2)) as u64;
    }
    // A single opposing projection above 1% contradicts sustained
    // movement even if six weak votes point the other way.
    if count < 8 || count * 8 > x.u.len() as u64 || 100 * dot.iter().sum::<i64>() < -energy {
        return None;
    }
    Some((dot, (sx / count) as usize, (sy / count) as usize))
}

// Decline a faint-mixture judgment when even the overall correspondence
// is noisy. Compute this only for a plausible local imprint.
fn similar(x: Frame<'_>, y: Frame<'_>) -> bool {
    let squared: i64 =
        x.y.iter()
            .zip(y.y)
            .map(|(&v, &w)| (i64::from(v) - i64::from(w)).pow(2))
            .sum();
    squared <= 12 * 12 * x.y.len() as i64
}

fn track(
    raw: [&[u8]; 2],
    size: (usize, usize),
    pairs: [(usize, usize); 7],
    direction: isize,
) -> bool {
    let frame = |k: usize, pos: usize| Frame::at(raw[k], size, pos);
    let neighbors = |i: usize, d: isize| frame(0, i.checked_add_signed(direction * d).unwrap());
    let (i, j) = pairs[3];
    if !imprint(
        [-1, 0, 1, 2].map(|d| neighbors(i, d)),
        frame(1, j),
        frame(1, pairs[4].1),
    ) {
        return false;
    }
    if pairs[3..=4]
        .iter()
        .any(|&(p, q)| !similar(frame(0, p), frame(1, q)))
    {
        return false;
    }
    let (mut positive, mut votes, mut jumps) = (0, [0; 3], 0);
    let mut last: Option<(usize, usize)> = None;
    for (p, q) in pairs {
        let Some((dot, x, y)) = motion(neighbors(p, -1), frame(0, p), neighbors(p, 1), frame(1, q))
        else {
            return false;
        };
        if let Some((a, b)) = last {
            if x.abs_diff(a) * 10 > size.0 || y.abs_diff(b) * 8 > size.1 {
                jumps += 1;
            }
        }
        last = Some((x, y));
        if dot.iter().sum::<i64>() > 0 {
            positive += 1;
        }
        for k in 0..3 {
            if dot[k] > 0 {
                votes[k] += 1;
            }
        }
    }
    jumps <= 1 && positive >= 6 && votes.into_iter().all(|n| n >= 4)
}

// Dimensions, storage, clocks and input indices are validated by recover().
pub(super) fn conflict(
    raw: [&[u8]; 2],
    times: [&[i64]; 2],
    size: (usize, usize),
    i: usize,
    j: usize,
) -> bool {
    for (a, b, x, y) in [(0, 1, i, j), (1, 0, j, i)] {
        for direction in [-1, 1] {
            if let Some(pairs) = window([times[a], times[b]], x, y, direction) {
                if track([raw[a], raw[b]], size, pairs, direction) {
                    return true;
                }
            }
        }
    }
    false
}
#[cfg(test)]
mod tests {
    use super::conflict;

    const W: usize = 224;
    const H: usize = 64;
    const AREA: usize = W * H;
    const KEEP: [usize; 17] = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 21, 22, 24];

    struct Clip {
        a: Vec<u8>,
        b: Vec<u8>,
        fast: Vec<i64>,
        slow: Vec<i64>,
    }

    impl Clip {
        // A non-overlapping chip moves eight pixels each fast tick. Contrasts
        // of +100, -100, +100 make a seven percent trace exact on all planes.
        fn new(ids: &[usize], side: usize, step: usize, donor: impl Fn(usize) -> i8) -> Self {
            let mut frames = Vec::new();
            for i in 0..26 {
                let mut frame = vec![75; AREA * 3 / 2];
                for (base, scale, background, chip) in [
                    (0, 1, 75, 175),
                    (AREA, 2, 164, 64),
                    (AREA * 5 / 4, 2, 90, 190),
                ] {
                    let w = W / scale;
                    frame[base..base + AREA / (scale * scale)].fill(background);
                    for row in 24 / scale..(24 + side) / scale {
                        let start = base + row * w + (8 + i * step) / scale;
                        frame[start..start + side / scale].fill(chip);
                    }
                }
                frames.push(frame);
            }
            let mut b = Vec::new();
            for &i in ids {
                let neighbor = i.saturating_add_signed(isize::from(donor(i)));
                b.extend(
                    frames[i]
                        .iter()
                        .zip(&frames[neighbor])
                        .map(|(&x, &y)| ((93 * u16::from(x) + 7 * u16::from(y)) / 100) as u8),
                );
            }
            // Independent clock origins with millisecond mux rounding.
            let pts = |i: usize| ((i as i64 * 1000 + 15) / 30) * 1000;
            let fast = (0..frames.len()).map(pts).collect();
            let slow = ids.iter().map(|&i| pts(i) - 853_000).collect();
            Self {
                a: frames.concat(),
                b,
                fast,
                slow,
            }
        }

        fn check(&self, i: usize, j: usize, expected: bool) {
            let size = (W, H);
            assert_eq!(
                conflict([&self.a, &self.b], [&self.fast, &self.slow], size, i, j),
                expected
            );
            assert_eq!(
                conflict([&self.b, &self.a], [&self.slow, &self.fast], size, j, i),
                expected
            );
        }
    }

    #[test]
    fn retained_neighbor_in_either_direction_and_order() {
        // Fast ticks 9 and 10 survive together. Ticks 8 and 11 are missing.
        Clip::new(&KEEP, 8, 8, |_| 1).check(9, 6, true);
        Clip::new(&KEEP, 8, 8, |_| -1).check(10, 7, true);
    }

    #[test]
    fn require_both_center_and_surrounding_evidence() {
        Clip::new(&KEEP, 8, 8, |_| 0).check(9, 6, false);
        Clip::new(&KEEP, 8, 8, |i| i8::from(i != 9)).check(9, 6, false);
        Clip::new(&KEEP, 8, 8, |i| i8::from(i == 9)).check(9, 6, false);
        Clip::new(&KEEP, 2, 8, |_| 1).check(9, 6, false);
        Clip::new(&KEEP, 8, 0, |_| 1).check(9, 6, false);
    }

    #[test]
    fn reject_opposing_motion_and_noisy_correspondence() {
        Clip::new(&KEEP, 8, 8, |i| if i == 6 { -1 } else { 1 }).check(9, 6, false);
        let clip = Clip::new(&KEEP, 8, 8, |_| 1);
        let original = super::Frame::at(&clip.a, (W, H), 9);
        for shift in [12, 13] {
            let mut noisy = clip.a.clone();
            let start = 9 * AREA * 3 / 2;
            for pixel in &mut noisy[start..start + AREA] {
                *pixel += shift;
            }
            let other = super::Frame::at(&noisy, (W, H), 9);
            assert_eq!(super::similar(original, other), shift == 12);
        }
    }

    #[test]
    fn refuse_edges_discontinuities_and_steady_rate() {
        let mut clip = Clip::new(&KEEP, 8, 8, |_| 1);
        clip.check(0, 0, false);
        clip.check(24, 16, false);
        clip.check(9, 6, true);
        for t in &mut clip.slow[7..] {
            *t += 10_000;
        }
        clip.check(9, 6, false);
        let all: Vec<_> = (0..25).collect();
        Clip::new(&all, 8, 8, |_| 1).check(9, 9, false);
    }
}

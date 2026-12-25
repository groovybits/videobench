// SPDX-License-Identifier: LGPL-2.1-or-later
//! Optional second pass for completed, bounded files. Audio can redirect
//! one guess. It cannot bypass the reciprocal picture or replay tests.
mod bracket;
pub use bracket::interior;
mod field_order;
mod guard;
mod half_rate;
mod initial;
mod multi;
mod normalize;
pub use normalize::innovation::synchronous;
mod quiet;
mod repeat_gap;
mod retained;
mod search;
mod sound_support;
mod steady;
mod temporal_mix;
mod ticker;
mod transition;
use crate::{audio, fingerprints, mean64::Mean64, GapHint, Pair, SceneMark, LIMIT, STRIDE};

/// Maximum decoded pixels per deck. The adapter and the CLI share this bound.
pub const PIXELS: usize = 128 * 1024 * 1024;

/// A decoded deck with the exact thumbnails and clocks used by the first pass.
#[derive(Clone, Copy)]
pub struct Source<'a> {
    /// Tightly packed, limited-range, 8-bit YUV420p.
    pub pictures: &'a [u8],
    /// 32x32 gray, Cb, Cr per frame, the same layout as FRAME_BYTES.
    pub thumbnails: &'a [u8],
    /// One timestamp per picture, in microseconds.
    pub times: &'a [i64],
    /// Optional 48 kHz mono float samples and first sample timestamp in microseconds.
    pub sound: Option<(&'a [f32], i64)>,
}

#[derive(Debug, Default)]
pub struct Review {
    /// First-pass pairs with local evidence of partial exposure.
    pub initial_withheld: Vec<(usize, usize)>,
    /// Initial locks contradicted by program motion above a moving strip.
    pub ticker_conflicts: Vec<(usize, usize)>,
    /// Isolated locks contradicted by reciprocal motion on adjacent frames.
    pub time_conflicts: Vec<(usize, usize)>,
    /// Additional pairs and their whole-picture Hamming distances.
    pub added: Vec<(usize, usize, u32)>,
    /// Program pairs verified on both sides above a changing lower strip.
    /// Merge only after reviewing the earlier locked path.
    pub program: Vec<(usize, usize, u32)>,
    /// Subset of additions independently screened on a common aperture.
    /// Only exact motion-consensus warnings may be reconsidered.
    pub aperture_checked: Vec<(usize, usize)>,
    /// Proposals withheld for a competing take.
    pub repeats: Vec<(usize, usize)>,
    /// Proposals withheld for a compact within-pair discrepancy.
    pub conflicts: Vec<(usize, usize)>,
    /// Additions without independent nearby motion on the locked path.
    pub unsupported: Vec<(usize, usize)>,
    /// Proposals with a directional temporal residual.
    pub phase_conflicts: Vec<(usize, usize)>,
    /// Number of acoustic anchors, including those outside a gap.
    pub anchors: usize,
}

impl Review {
    /// Screen the final regional map after removing repeats. Return only new
    /// exclusions. Keep the public counters split by original pair provenance.
    pub fn screen_temporal(
        &mut self,
        sources: [Source<'_>; 2],
        size: (usize, usize),
        fixed: &[(usize, usize)],
        pairs: &[(usize, usize, u32)],
    ) -> Vec<(usize, usize)> {
        let vetoes = temporal_mix::find(sources, size, pairs);
        if !vetoes.is_empty() {
            for &pair in &vetoes {
                if fixed.binary_search(&pair).is_ok() {
                    self.initial_withheld.push(pair);
                } else {
                    self.phase_conflicts.push(pair);
                }
            }
            for ids in [&mut self.initial_withheld, &mut self.phase_conflicts] {
                ids.sort_unstable();
                ids.dedup();
            }
        }
        vetoes
    }

    /// After merging regional proposals, check the accepted path for a
    /// single deletion. Only original locks can be marked as possible mixes.
    /// Pass the same sources and fixed map as recover, and only accepted additions.
    pub fn screen_splice(
        &mut self,
        sources: [Source<'_>; 2],
        size: (usize, usize),
        fixed: &[(usize, usize)],
        added: &[[usize; 2]],
    ) {
        let (w, h) = size;
        if sources
            .iter()
            .any(|s| dimensions(w, h, s.times.len()) != Some(s.pictures.len()))
        {
            return;
        }
        let found = normalize::locked::screen(sources, w, h, fixed, added, &self.initial_withheld);
        if !found.is_empty() {
            self.initial_withheld.extend(found);
            self.initial_withheld.sort_unstable();
            self.initial_withheld.dedup();
        }
        self.ticker_conflicts = ticker::conflicts(sources, fixed);
        self.ticker_conflicts.sort_unstable();
        self.ticker_conflicts.dedup();
        self.ticker_conflicts
            .retain(|p| self.initial_withheld.binary_search(p).is_err());
        let remaining: Vec<_> = fixed
            .iter()
            .copied()
            .filter(|p| {
                self.initial_withheld.binary_search(p).is_err()
                    && self.ticker_conflicts.binary_search(p).is_err()
            })
            .collect();
        self.time_conflicts = quiet::conflicts(sources, size, &remaining, added);
    }
}

/// Return admitted pairs with a second moving occurrence inside an unmatched
/// interval. Supply the complete sorted map after merging the regional passes.
/// This check neither adds nor redirects a pair. It may abstain on long clips.
pub fn repeated_in_gaps(
    sources: [Source<'_>; 2],
    size: (usize, usize),
    pairs: &[(usize, usize, u32)],
) -> Vec<(usize, usize)> {
    let (w, h) = size;
    if pairs.is_empty()
        || sources.iter().any(|s| {
            s.times.len() > 256
                || dimensions(w, h, s.times.len()) != Some(s.pictures.len())
                || s.times.contains(&i64::MIN)
                || s.times.windows(2).any(|t| t[1] <= t[0])
        })
    {
        return Vec::new();
    }
    repeat_gap::find(sources, w, h, pairs)
}

fn dimensions(width: usize, height: usize, count: usize) -> Option<usize> {
    if width < 32
        || height < 32
        || width % 2 != 0
        || height % 2 != 0
        || !(1..=LIMIT).contains(&count)
    {
        return None;
    }
    let area = width.checked_mul(height)?.checked_mul(count)?;
    (area <= PIXELS).then(|| area + area / 2)
}

// Reject compact one-sided changes even when the moving luma detail matches.
// Sum signed residuals over overlapping boxes so ringing can cancel, but a
// coherent color patch cannot hide in a good whole-picture score.
fn conflict(a: &[u8], b: &[u8], width: usize, height: usize) -> bool {
    let plane = width * height;
    for (offset, w, h, limit) in [
        (0, width, height, 56),
        (plane, width / 2, height / 2, 32),
        (plane + plane / 4, width / 2, height / 2, 32),
    ] {
        for y in (0..=h - 4).step_by(2).chain((h % 2 == 1).then_some(h - 4)) {
            for x in (0..=w - 4).step_by(2).chain((w % 2 == 1).then_some(w - 4)) {
                let mut signed = 0i32;
                for r in 0..4 {
                    let off = offset + (y + r) * w + x;
                    for p in off..off + 4 {
                        signed += i32::from(a[p]) - i32::from(b[p]);
                    }
                }
                if signed.abs() > 16 * limit {
                    return true;
                }
            }
        }
    }
    false
}

// A small moving patch alone can track the right instant of a crossfade.
// Ask the *locked* pictures for independent evidence of the same motion.
// Require both signs of change to avoid treating a uniform fade as texture.
fn supported_transition(
    before: [&[u8]; 2],
    after: [&[u8]; 2],
    width: usize,
    height: usize,
) -> bool {
    let pixels = width * height;
    let direction = |pos: usize, minimum: i16| {
        let [x, y] = [0, 1].map(|k| i16::from(after[k][pos]) - i16::from(before[k][pos]));
        if x >= minimum && y >= minimum {
            1
        } else if x <= -minimum && y <= -minimum {
            -1
        } else {
            0
        }
    };
    let mut changes = [[0; 2]; 4];
    for y in 0..height {
        for x in 0..width {
            let d = direction(y * width + x, 16);
            if d != 0 {
                let region = (y * 2 / height) * 2 + x * 2 / width;
                changes[region][usize::from(d > 0)] += 1;
            }
        }
    }
    if changes
        .iter()
        .flatten()
        .all(|&n| n >= (pixels / 4).div_ceil(128))
    {
        return true;
    }
    // A small saturated object can have little visible effect elsewhere.
    // Require both Cb and Cr to move in sync on the same samples.
    let mut color = 0;
    for p in pixels..pixels + pixels / 4 {
        if direction(p, 48) != 0 && direction(p + pixels / 4, 48) != 0 {
            color += 1;
            if color >= 8 {
                return true;
            }
        }
    }
    false
}

fn support(raw: [&[u8]; 2], w: usize, h: usize, fixed: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let size = w * h * 3 / 2;
    let frames = |(i, j): (usize, usize)| {
        [
            &raw[0][i * size..(i + 1) * size],
            &raw[1][j * size..(j + 1) * size],
        ]
    };
    fixed
        .windows(2)
        .filter_map(|row| {
            let (a, b) = (row[0], row[1]);
            (a.0.abs_diff(b.0) <= 5
                && a.1.abs_diff(b.1) <= 5
                && supported_transition(frames(a), frames(b), w, h))
            .then_some(b)
        })
        .collect()
}

// Project the difference between decks onto their shared temporal derivative.
// A small signed bias sustained over several frames can reveal a fractional
// exposure even when both pictures pass the spatial and replay checks. Use
// the sum of derivatives so swapping the two decks only flips the sign.
fn phase(raw: [&[u8]; 2], pixels: usize, i: usize, j: usize, step: [usize; 2]) -> Option<i64> {
    let stride = pixels + pixels / 2;
    let [a, b] = [i, j];
    if a < step[0]
        || b < step[1]
        || a + step[0] >= raw[0].len() / stride
        || b + step[1] >= raw[1].len() / stride
    {
        return None;
    }
    let [a, b] = [0, 1].map(|k| {
        let n = [i, j][k];
        [n - step[k], n, n + step[k]].map(|pos| &raw[k][pos * stride..pos * stride + pixels])
    });
    let (mut dot, mut energy, mut count) = (0_i64, 0_i64, 0);
    for k in 0..pixels {
        let delta =
            i64::from(a[2][k]) + i64::from(b[2][k]) - i64::from(a[0][k]) - i64::from(b[0][k]);
        if delta.abs() > 80 {
            let diff = i64::from(b[1][k]) - i64::from(a[1][k]);
            dot += diff * delta;
            energy += delta * delta;
            count += 1;
        }
    }
    // Millionths of a step against the mean derivative. Bound the product
    // even for full-size inputs. Uninformative neighborhoods do not vote.
    if count < 12 {
        return None;
    }
    Some((2_000_000_i128 * i128::from(dot) / i128::from(energy)) as i64)
}

fn phase_conflict(raw: [&[u8]; 2], pixels: usize, i: usize, j: usize) -> bool {
    phase_at_rate(raw, pixels, i, j, [1, 1])
}

fn phase_at_rate(raw: [&[u8]; 2], pixels: usize, i: usize, j: usize, step: [usize; 2]) -> bool {
    let [da, db] = step;
    if i < 2 * da || j < 2 * db {
        return true;
    }
    let mut values = [0i64; 5];
    let mut n = 0;
    for k in 0..5 {
        if let Some(v) = phase(raw, pixels, i - 2 * da + k * da, j - 2 * db + k * db, step) {
            if k == 2 && v.abs() >= 50_000 {
                return true;
            }
            values[n] = v;
            n += 1;
        }
    }
    if n < 3 {
        return false;
    }
    values[..n].sort_unstable();
    (values[(n - 1) / 2] + values[n / 2]).abs() >= 50_000
}

/// Report additions and first-pass pairs to withhold. Search uses the intact
/// initial map. Supply the original unscored gap hints and sorted locked pairs.
/// Set shared_clock only when the clips share an origin and the second
/// proposal should use their timestamps instead of acoustic anchors.
/// The caller must not treat the withheld rows as picture correspondences.
pub fn recover(
    sources: [Source<'_>; 2],
    width: usize,
    height: usize,
    fixed: &[(usize, usize)],
    hints: &[(usize, usize)],
    shared_clock: bool,
) -> Result<Review, String> {
    recover_with_hash(sources, width, height, fixed, hints, shared_clock, None)
}

/// Let the CLI use its selected hash on reconstructed common-aperture tiles.
#[doc(hidden)]
pub fn recover_with_hash(
    sources: [Source<'_>; 2],
    width: usize,
    height: usize,
    fixed: &[(usize, usize)],
    hints: &[(usize, usize)],
    shared_clock: bool,
    hash: Option<crate::features::HashFn>,
) -> Result<Review, String> {
    for src in sources {
        let n = src.times.len();
        if dimensions(width, height, n) != Some(src.pictures.len())
            || src.thumbnails.len() != n * STRIDE
            || src.times.contains(&i64::MIN)
            || src.times.windows(2).any(|t| t[0] >= t[1])
            || src
                .sound
                .is_some_and(|(x, t)| x.len() > audio::LIMIT || t == i64::MIN)
        {
            return Err(
                "regional recovery needs bounded, equal-size YUV420p and increasing clocks".into(),
            );
        }
    }
    if shared_clock && sources.iter().any(|s| s.sound.is_some()) {
        return Err("choose either common clocks or acoustic guidance".into());
    }
    let mut report = Review::default();
    let sound = match sources.map(|s| s.sound) {
        [Some((x, tx)), Some((y, ty))] => {
            let time =
                |base: i64, k: usize| base.saturating_add((k / fingerprints::HOP) as i64 * 10_000);
            fingerprints::anchors(&fingerprints::extract(x), &fingerprints::extract(y))
                .into_iter()
                .map(|(i, j)| (time(tx, i), time(ty, j)))
                .collect::<Vec<_>>()
        }
        [None, None] => vec![],
        _ => return Err("supply audio on both inputs or neither".into()),
    };
    report.anchors = sound.len();
    let raw = sources.map(|s| s.pictures);
    let proposed = search::proposals(
        raw,
        width,
        height,
        sources.map(|s| s.times),
        fixed,
        hints,
        (!shared_clock).then_some(sound.as_slice()),
    )?;
    report.initial_withheld =
        initial::evaluate(raw, sources.map(|s| s.times), (width, height), fixed, true);
    report.initial_withheld.extend(multi::evaluate(
        raw,
        sources.map(|s| s.times),
        (width, height),
        fixed,
    ));
    report.initial_withheld.sort_unstable();
    report.initial_withheld.dedup();
    let (mut normalized, checked) = normalize::proposals(sources, width, height, fixed, hash)?;
    let same_length = sources[0].times.len() == sources[1].times.len();
    let mut program = if same_length {
        Vec::new()
    } else {
        normalize::program::proposals(sources, width, height)
    };
    // This fallback has no authority to move existing picture locks.
    if fixed.is_empty() && program.is_empty() && normalized.is_empty() {
        normalized = transition::first(sources, width, height);
        // Leave every existing search path and its locks alone. Only look
        // behind independently moving strips after the other searches fail.
        if same_length && normalized.is_empty() && proposed.is_empty() {
            program = normalize::program::proposals(sources, width, height);
        }
    }
    if proposed.is_empty() && normalized.is_empty() && program.is_empty() {
        return Ok(report);
    }
    let [Some(a), Some(b)] = raw.map(|x| guard::replay_mask(x, width, height)) else {
        return Err("invalid regional input".into());
    };
    let size = width * height * 3 / 2;
    let mean = Mean64::new();
    let hash = |k: usize, n: usize| {
        mean.raw(
            sources[k].thumbnails[n * STRIDE..n * STRIDE + 1024]
                .try_into()
                .unwrap(),
        )
    };
    let anchors = support(raw, width, height, fixed);
    let times = sources.map(|s| s.times);
    let half = half_rate::HalfRate::prepare(raw, times, width * height, fixed);
    let projected = search::projected_repeats(raw, width, height, fixed, &proposed);
    for ((i, j), rival) in proposed.into_iter().zip(projected) {
        if a[i] || b[j] || rival {
            report.repeats.push((i, j));
            continue;
        }
        let supported = anchors
            .iter()
            .filter(|&&(p, q)| p.abs_diff(i) <= 64 && q.abs_diff(j) <= 64)
            .nth(2)
            .is_some();
        // A 64-picture radius on the slower clock spans 128 fast pictures.
        // Only the verified 2:1 path can use this extension.
        let half_ok = || half.as_ref().is_some_and(|h| h.rescue(i, j, &anchors));
        if !supported
            && !half_ok()
            && (!report.initial_withheld.is_empty()
                || !sound_support::confirmed(sources, width * height, fixed, &sound, (i, j)))
        {
            report.unsupported.push((i, j));
            continue;
        }
        if conflict(
            &raw[0][i * size..(i + 1) * size],
            &raw[1][j * size..(j + 1) * size],
            width,
            height,
        ) {
            report.conflicts.push((i, j));
            continue;
        }
        if supported
            && phase_conflict(raw, width * height, i, j)
            && !half_ok()
            && !steady::corroborated(raw, times, (width, height), fixed, i, j)
        {
            report.phase_conflicts.push((i, j));
            continue;
        }
        if retained::conflict(raw, times, (width, height), i, j) {
            report.phase_conflicts.push((i, j));
            continue;
        }
        report
            .added
            .push((i, j, (hash(0, i) ^ hash(1, j)).count_ones()));
    }
    if !normalized.is_empty() {
        let mut locked = fixed.to_vec();
        locked.extend(report.added.iter().map(|&(i, j, _)| (i, j)));
        for (i, j) in search::noncrossing(normalized, &locked) {
            if !a[i] && !b[j] {
                report
                    .added
                    .push((i, j, (hash(0, i) ^ hash(1, j)).count_ones()));
            }
        }
        report.added.sort_unstable();
    }
    if !program.is_empty() {
        // Do not let these matches support any earlier restoration or veto.
        let mut locked = fixed.to_vec();
        locked.extend(report.added.iter().map(|&(i, j, _)| (i, j)));
        for (i, j) in search::noncrossing(program, &locked) {
            if !a[i] && !b[j] {
                report
                    .program
                    .push((i, j, (hash(0, i) ^ hash(1, j)).count_ones()));
            }
        }
    }
    if !checked.is_empty() {
        report.aperture_checked = report
            .added
            .iter()
            .map(|&(i, j, _)| (i, j))
            .filter(|p| checked.binary_search(p).is_ok())
            .collect();
    }
    Ok(report)
}

#[repr(C)]
pub struct Deck {
    pictures: *const u8,
    thumbnails: *const u8,
    times: *const i64,
    count: usize,
    pcm: *const f32,
    samples: usize,
    origin: i64,
}

pub(crate) struct Pass<'a> {
    pub sources: [Source<'a>; 2],
    pub width: usize,
    pub height: usize,
    pub shared: bool,
    pub stats: &'a mut [u32; 8],
}

/// Apply the enhanced comparison and its optional regional pass in one call.
/// A successful result includes final step lengths and refreshed hint metadata.
///
/// # Safety
/// Supply two aligned descriptors with count full pictures, count*3072 thumbnail
/// bytes, count timestamps and optional samples f32 values. Pointers must be
/// valid throughout this call. All output spans must be initialized, aligned,
/// writable and disjoint from all other spans. Provide capacity pair entries,
/// optionally capacity hints, optionally count scene marks for both inputs and
/// exactly seven counters. Capacity is the smaller input count.
#[no_mangle]
pub unsafe extern "C" fn framealign_regional_v1(
    decks: *const Deck,
    width: usize,
    height: usize,
    flags: u32,
    output: *mut Pair,
    capacity: usize,
    left: *mut SceneMark,
    right: *mut SceneMark,
    hints: *mut GapHint,
    stats: *mut [u32; 7],
    shared_clock: u32,
) -> i32 {
    if stats.is_null() {
        return -1;
    }
    let mut counters = [0; 8];
    let n = unsafe {
        framealign_regional_v2(
            decks,
            width,
            height,
            flags,
            output,
            capacity,
            left,
            right,
            hints,
            &mut counters,
            shared_clock,
        )
    };
    if n >= 0 {
        unsafe {
            (*stats).copy_from_slice(&counters[..7]);
        }
    }
    n
}

/// Apply the enhanced comparison and its optional regional pass in one call.
/// A successful result includes final step lengths and refreshed hint metadata.
///
/// # Safety
/// Supply two aligned descriptors with count full pictures, count*3072 thumbnail
/// bytes, count timestamps and optional samples f32 values. Pointers must be
/// valid throughout this call. All output spans must be initialized, aligned,
/// writable and disjoint from all other spans. Provide capacity pair entries,
/// optionally capacity hints, optionally count scene marks for both inputs and
/// exactly eight counters. The eighth counts initial exclusions. Capacity is the smaller input count.
#[no_mangle]
pub unsafe extern "C" fn framealign_regional_v2(
    decks: *const Deck,
    width: usize,
    height: usize,
    flags: u32,
    output: *mut Pair,
    capacity: usize,
    left: *mut SceneMark,
    right: *mut SceneMark,
    hints: *mut GapHint,
    stats: *mut [u32; 8],
    shared_clock: u32,
) -> i32 {
    use std::slice::{from_raw_parts, from_raw_parts_mut};
    if decks.is_null()
        || output.is_null()
        || stats.is_null()
        || left.is_null() != right.is_null()
        || !matches!(flags, 63 | 126 | 191 | 254)
        || shared_clock > 1
        || !(1..=LIMIT).contains(&capacity)
    {
        return -1;
    }
    std::panic::catch_unwind(|| {
        let input = |k: usize| -> Option<Source<'_>> {
            let d = unsafe { &*decks.add(k) };
            let size = dimensions(width, height, d.count)?;
            if d.pictures.is_null()
                || d.thumbnails.is_null()
                || d.times.is_null()
                || d.samples > audio::LIMIT
                || (d.samples != 0 && d.pcm.is_null())
            {
                return None;
            }
            Some(unsafe {
                Source {
                    pictures: from_raw_parts(d.pictures, size),
                    thumbnails: from_raw_parts(d.thumbnails, d.count * STRIDE),
                    times: from_raw_parts(d.times, d.count),
                    sound: (!d.pcm.is_null()).then(|| (from_raw_parts(d.pcm, d.samples), d.origin)),
                }
            })
        };
        let decks = [input(0)?, input(1)?];
        let [a, b] = decks;
        if capacity != a.times.len().min(b.times.len()) {
            return None;
        }
        let marks = (!left.is_null()).then(|| unsafe {
            [
                from_raw_parts_mut(left, a.times.len()),
                from_raw_parts_mut(right, b.times.len()),
            ]
        });
        let report = (!hints.is_null()).then(|| unsafe { from_raw_parts_mut(hints, capacity) });
        let pass = Pass {
            sources: decks,
            width,
            height,
            shared: shared_clock == 1,
            stats: unsafe { &mut *stats },
        };
        crate::compare(
            a.thumbnails,
            b.thumbnails,
            [a.times, b.times],
            flags,
            unsafe { from_raw_parts_mut(output, capacity) },
            marks,
            report,
            Some(pass),
        )
        .ok()
        .map(|n| n as i32)
    })
    .ok()
    .flatten()
    .unwrap_or(-1)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persistent_temporal_bias_is_symmetric() {
        let step = 32 * 32 * 3 / 2;
        let mut a = vec![128u8; 9 * step];
        let mut b = a.clone();
        for k in 0..9 {
            let x = if k % 4 < 2 { 40 } else { 200 };
            let delta = if (k + 1) % 4 < 2 { 5 } else { -5 };
            a[k * step..k * step + 32].fill(x);
            b[k * step..k * step + 32].fill(x.saturating_add_signed(delta));
        }
        assert!(phase_conflict([&a, &b], 1024, 4, 4));
        assert!(phase_conflict([&b, &a], 1024, 4, 4));
        assert!(!phase_conflict([&a, &a], 1024, 4, 4));
        for k in 0..9 {
            b[k * step..k * step + 32].fill(a[k * step] + 5);
        }
        // With all motion in one patch, a small exposure difference can
        // mimic a phase offset for three of the five frames. Abstain.
        assert!(phase_conflict([&a, &b], 1024, 4, 4));
        // Balance the rising and falling regions. The same exposure
        // difference is now orthogonal to motion.
        for k in 0..9 {
            let inverse = 240 - a[k * step];
            a[k * step + 32..k * step + 64].fill(inverse);
            b[k * step + 32..k * step + 64].fill(inverse + 5);
        }
        assert!(!phase_conflict([&a, &b], 1024, 4, 4));
    }

    #[test]
    fn trusted_motion_needs_spatial_or_color_confirmation() {
        let previous = vec![128; 1536];
        let mut f = vec![160; 1536];
        let check = |x: &[u8], y: &[u8]| supported_transition([&previous; 2], [x, y], 32, 32);
        assert!(!check(&f, &f));
        for i in [0, 16, 512, 528] {
            f[i..i + 3].fill(48);
        }
        assert!(check(&f, &f));
        assert!(!check(&f, &previous));
        f.fill(128);
        f[1024..1032].fill(200);
        assert!(!check(&f, &f));
        f[1280..1288].fill(64);
        assert!(check(&f, &f));
        let mut opposite = f.clone();
        opposite[1280..1288].fill(192);
        assert!(!check(&f, &opposite));
    }

    #[test]
    fn compact_color_conflict_and_zero_mean_noise() {
        let a = vec![128; 1536];
        let mut b = a.clone();
        for s in b.chunks_mut(2) {
            s.copy_from_slice(&[80, 176]);
        }
        assert!(!conflict(&a, &b, 32, 32));
        for row in 0..4 {
            b[1024 + row * 16..1028 + row * 16].fill(170);
        }
        assert!(conflict(&a, &b, 32, 32));
    }
    #[test]
    fn check_last_chroma_column_on_an_odd_chroma_grid() {
        let a = vec![16; 34 * 34 * 3 / 2];
        let mut b = a.clone();
        for r in 13..17 {
            b[34 * 34 + r * 17 + 16] = 212;
        }
        assert!(conflict(&a, &b, 34, 34));
    }
    #[test]
    fn refuse_overflow_or_untrusted_clock() {
        assert_eq!(dimensions(usize::MAX - 1, 64, 2), None);
        assert_eq!(dimensions(1920, 1080, 100), None);
        let src = Source {
            pictures: &[0; 3072],
            thumbnails: &[0; 6144],
            times: &[4, 4],
            sound: None,
        };
        assert!(recover([src; 2], 32, 32, &[], &[], false).is_err());
    }
}

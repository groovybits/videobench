// SPDX-License-Identifier: LGPL-2.1-or-later
use crate::{compare, Pair};

/// Maximum pictures per side for this bounded API.
pub const MAX_FRAMES: usize = crate::LIMIT;
/// Three tightly packed 32 × 32 planes in the order gray (full range), Cb, Cr.
pub const FRAME_BYTES: usize = crate::STRIDE;

/// Optional checks, all off by default to mirror the filter defaults.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Options {
    /// Look for another matching sequence after a discontinuity.
    pub relock: bool,
    /// Compare finer image detail.
    pub texture: bool,
    /// Screen for motion consistent with temporal mixtures.
    pub blend_guard: bool,
    /// Use movement on either side of a proposed pair.
    pub context: bool,
    /// Withhold suspected repeated runs.
    pub guard_replays: bool,
    /// Screen persistent conflicting color motion.
    pub guard_chroma: bool,
}

impl Options {
    /// Enable the six optional checks of the bridge.10 research profile.
    pub const fn enhanced() -> Self {
        Self {
            relock: true,
            texture: true,
            blend_guard: true,
            context: true,
            guard_replays: true,
            guard_chroma: true,
        }
    }

    fn flags(self) -> u32 {
        self.relock as u32
            | (self.texture as u32) << 1
            | (self.blend_guard as u32) << 2
            | (self.context as u32) << 3
            | (self.guard_replays as u32) << 4
            | (self.guard_chroma as u32) << 5
    }
}

/// Compare two sequences of packed thumbnails and timestamps in microseconds.
///
/// Each input is a concatenation of [`FRAME_BYTES`]-byte pictures. Use the
/// same scaling, range and color conversion on each side. Positions in the
/// resulting pairs are zero-based. An empty vector is a valid result.
/// Missing or non-increasing timestamps disable cadence evidence.
///
/// # Errors
/// Returns an error for an empty or over-limit sequence, a size mismatch, or
/// a comparison error. Each side must have one timestamp per picture.
///
/// ```
/// use framealign::{align_frames, Options, FRAME_BYTES};
/// let flat = vec![128; FRAME_BYTES * 2];
/// let pts = [0, 40_000];
/// let pairs = align_frames(&flat, &pts, &flat, &pts, Options::enhanced())?;
/// assert!(pairs.is_empty());
/// # Ok::<(), String>(())
/// ```
pub fn align_frames(
    reference: &[u8],
    reference_us: &[i64],
    candidate: &[u8],
    candidate_us: &[i64],
    options: Options,
) -> Result<Vec<Pair>, String> {
    for (image, time) in [(reference, reference_us), (candidate, candidate_us)] {
        if !(1..=MAX_FRAMES).contains(&time.len()) || image.len() != time.len() * FRAME_BYTES {
            return Err(format!("expected 1 to {MAX_FRAMES} thumbnails of {FRAME_BYTES} bytes with one timestamp each"));
        }
    }
    let mut out = vec![Pair::default(); reference_us.len().min(candidate_us.len())];
    let count = compare(
        reference,
        candidate,
        [reference_us, candidate_us],
        options.flags(),
        &mut out,
        None,
        None,
    )?;
    out.truncate(count);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_and_flags() {
        assert_eq!(Options::enhanced().flags(), 63);
        assert_eq!(Options::default().flags(), 0);
        let frame = [128; FRAME_BYTES];
        let invalid = |v: &[u8], t: &[i64]| {
            assert!(align_frames(v, t, &frame, &[0], Options::default()).is_err());
            assert!(align_frames(&frame, &[0], v, t, Options::default()).is_err());
        };
        invalid(&[], &[]);
        invalid(&frame[..FRAME_BYTES - 1], &[0]);
        invalid(&frame, &[0, 1]);
        invalid(&frame, &vec![0; MAX_FRAMES + 1]);
    }
}

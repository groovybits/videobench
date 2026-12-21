//! Match bounded sequences of decoded thumbnails in memory.
//!
//! [`align_frames`] offers a safe Rust interface to the same comparison used by
//! the FFmpeg adapter. The standalone CLI handles demuxing and decoding via FFmpeg.
//! A returned pair is a proposal for the same picture. Repeated content, mixed
//! exposures and compression can produce missed or incorrect correspondences.
#![allow(dead_code)]
pub mod adaptive;
mod align;
pub mod audio;
mod api;
pub use api::{align_frames, Options, FRAME_BYTES, MAX_FRAMES};
mod cadence;
mod chroma;
mod consensus;
mod context;
mod engine;
mod excursion;
mod exposure;
mod features;
pub mod fingerprints;
mod hash;
mod mean64;
mod mixture;
mod neighborhood;
mod trace;
pub use trace::GapHint;
mod overlay;
mod recovery;
mod refine;
mod replay;
mod sadd;
mod scenes;
mod sequence;
mod sparse;
mod temporal;
mod texture;
mod window;

const LIMIT: usize = 2048;
const STRIDE: usize = 32 * 32 * 3;

#[repr(C)]
#[derive(Debug, Default, Copy, Clone)]
pub struct Pair {
    pub reference: u32,
    pub candidate: u32,
    pub distance: u32,
    pub left_step: u32,
    pub right_step: u32,
    pub run: u32,
}

// Per-source-frame annotations. A negative index denotes no unique link.
#[repr(C)]
#[derive(Debug, Default, Copy, Clone)]
pub struct SceneMark {
    pub id: u32,
    pub start: u32,
    pub end: u32,
    pub repeat_of: i32,
    pub peer: i32,
    pub recurring: u32,
}

fn mark(shots: &[scenes::Shot], out: &mut [SceneMark]) {
    for (id, shot) in shots.iter().enumerate() {
        out[shot.start..shot.end].fill(SceneMark {
            id: id as u32,
            start: shot.start as u32,
            end: shot.end as u32,
            repeat_of: shot.repeat.map_or(-1, |n| n as i32),
            recurring: u32::from(shot.recurring),
            peer: shot.peer.map_or(-1, |n| n as i32),
        });
    }
}

fn compare(
    a: &[u8],
    b: &[u8],
    clocks: [&[i64]; 2],
    flags: u32,
    out: &mut [Pair],
    annotations: Option<[&mut [SceneMark]; 2]>,
    hints: Option<&mut [GapHint]>,
) -> Result<usize, String> {
    let texture = flags & 2 != 0;
    let relock = flags & 1 != 0;
    let config = features::Config {
        refine: true,
        color: true,
        mean64: true,
        texture,
        context: flags & 8 != 0,
        guard_chroma: flags & 32 != 0,
    };
    let left = features::prepare(a, LIMIT, config)?;
    let right = features::prepare(b, LIMIT, config)?;
    // Same profile as --phash mean64 --temporal --sadd --check-mixes --recover-overlays.
    let tuning = engine::Tuning {
        distance: 8,
        margin: 4,
        radius: 4,
        search: 96,
        global: false,
        relock,
        texture,
        blend_guard: flags & 4 != 0,
        context: flags & 8 != 0,
        guard_replays: flags & 16 != 0,
        refine: true,
        temporal: true,
        sadd: true,
        check_mixes: true,
        recover_overlays: true,
    };
    let result = engine::compare_prepared(&left, &right, &tuning)?;
    let n = result.map.pairs.len();
    if n > out.len() {
        return Err("pair buffer too small".to_owned());
    }
    if let Some(rows) = hints {
        let found = trace::review(&left, &right, [a, b], &result.map, clocks);
        rows.fill(GapHint::default());
        rows[..found.len()].copy_from_slice(&found);
    }
    if let Some([l, r]) = annotations {
        let a = scenes::Input {
            hashes: &left.clip.hashes,
            colors: &left.colors,
        };
        let b = scenes::Input {
            hashes: &right.clip.hashes,
            colors: &right.colors,
        };
        let (mut x, mut y) = (a.shots(), b.shots());
        scenes::link(a, &mut x, b, &mut y);
        mark(&x, l);
        mark(&y, r);
    }
    let steps = cadence::observe(&result.map.pairs, clocks[0], clocks[1]);
    for ((item, (i, j, distance)), step) in out.iter_mut().zip(result.map.pairs).zip(steps) {
        *item = Pair {
            reference: i as u32,
            candidate: j as u32,
            distance,
            left_step: step.left,
            right_step: step.right,
            run: step.run,
        };
    }
    Ok(n)
}

/// Return the pair count or a negative error. An empty map is valid.
/// Flags are bit 0 for distant recovery, bit 1 for texture and bit 2 for
/// the additional blend guard. Bit 3 enables before/after checks. Bit 4 screens replayed runs.
/// Bit 5 screens persistent motion conflicts in chroma.
///
/// # Safety
/// Each non-null input points to count * 3072 initialized bytes. Frames contain
/// a full-range gray plane followed by Cb and Cr, all 32 by 32 and tightly packed.
/// Both position arrays are aligned input slices of count i64 timestamps in microseconds.
/// The output is writable, properly aligned, has capacity entries and cannot
/// overlap either input. The caller retains ownership throughout this call.
#[no_mangle]
pub unsafe extern "C" fn framealign_batch_v1(
    a: *const u8,
    na: usize,
    b: *const u8,
    nb: usize,
    apos: *const i64,
    bpos: *const i64,
    flags: u32,
    out: *mut Pair,
    capacity: usize,
) -> i32 {
    // SAFETY: same preconditions. Neither annotation output is requested.
    unsafe {
        framealign_batch_v2(
            a,
            na,
            b,
            nb,
            apos,
            bpos,
            flags,
            out,
            capacity,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    }
}

/// Optional shot metadata for every input picture, including unmatched ones.
///
/// # Safety
/// The contract of framealign_batch_v1 applies. Both mark pointers must be
/// null or both must point to initialized, writable and aligned arrays of
/// na and nb SceneMarks respectively. No mutable buffers may overlap.
#[no_mangle]
pub unsafe extern "C" fn framealign_batch_v2(
    a: *const u8,
    na: usize,
    b: *const u8,
    nb: usize,
    apos: *const i64,
    bpos: *const i64,
    flags: u32,
    out: *mut Pair,
    capacity: usize,
    left_marks: *mut SceneMark,
    right_marks: *mut SceneMark,
) -> i32 {
    // SAFETY: same inputs and output contracts, with no hint buffer.
    unsafe {
        framealign_batch_v3(
            a,
            na,
            b,
            nb,
            apos,
            bpos,
            flags,
            out,
            capacity,
            left_marks,
            right_marks,
            std::ptr::null_mut(),
        )
    }
}

/// Optionally collect review-only gap hints. The pair count excludes hints.
///
/// # Safety
/// All framealign_batch_v2 requirements apply. Hints must be null or point to
/// capacity initialized, aligned, exclusively writable GapHint entries, disjoint
/// from all other buffers. Stop at the first zero tier or the end of capacity.
#[no_mangle]
pub unsafe extern "C" fn framealign_batch_v3(
    a: *const u8,
    na: usize,
    b: *const u8,
    nb: usize,
    apos: *const i64,
    bpos: *const i64,
    flags: u32,
    out: *mut Pair,
    capacity: usize,
    left_marks: *mut SceneMark,
    right_marks: *mut SceneMark,
    hints: *mut GapHint,
) -> i32 {
    if left_marks.is_null() != right_marks.is_null()
        || a.is_null()
        || b.is_null()
        || out.is_null()
        || apos.is_null()
        || bpos.is_null()
        || flags > 63
        || na == 0
        || nb == 0
        || na > LIMIT
        || nb > LIMIT
        || capacity < na.min(nb)
        || capacity > LIMIT
    {
        return -1;
    }
    let call = std::panic::catch_unwind(|| {
        // SAFETY: see the caller contract. All sizes above are bounded.
        let left = unsafe { std::slice::from_raw_parts(a, na * STRIDE) };
        let right = unsafe { std::slice::from_raw_parts(b, nb * STRIDE) };
        let pairs = unsafe { std::slice::from_raw_parts_mut(out, capacity) };
        let ca = unsafe { std::slice::from_raw_parts(apos, na) };
        let cb = unsafe { std::slice::from_raw_parts(bpos, nb) };
        let marks = (!left_marks.is_null()).then(|| {
            // SAFETY: paired buffers are validated above and provided by caller.
            unsafe {
                [
                    std::slice::from_raw_parts_mut(left_marks, na),
                    std::slice::from_raw_parts_mut(right_marks, nb),
                ]
            }
        });
        // SAFETY: when supplied, capacity is validated and the caller owns this buffer.
        let hints =
            (!hints.is_null()).then(|| unsafe { std::slice::from_raw_parts_mut(hints, capacity) });
        compare(left, right, [ca, cb], flags, pairs, marks, hints)
    });
    match call {
        Ok(Ok(n)) => n as i32,
        Ok(Err(_)) => -2,
        Err(_) => -3,
    }
}

#[cfg(test)]
mod bridge_tests {
    use super::*;
    #[test]
    fn flags_accept_the_chroma_bit_and_reject_unassigned_bits() {
        let buf = [128; STRIDE];
        let pts = [0];
        let mut pair = Pair::default();
        for (flags, expected) in [(0, 0), (31, 0), (32, 0), (63, 0), (64, -1), (u32::MAX, -1)] {
            // SAFETY: Both inputs are initialized single-picture buffers.
            let count = unsafe {
                framealign_batch_v1(
                    buf.as_ptr(),
                    1,
                    buf.as_ptr(),
                    1,
                    pts.as_ptr(),
                    pts.as_ptr(),
                    flags,
                    &mut pair,
                    1,
                )
            };
            assert_eq!(count, expected);
        }
    }
}

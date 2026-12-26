//! Match bounded sequences of decoded thumbnails in memory.
//!
//! [`align_frames`] offers a safe Rust interface to the same comparison used by
//! the FFmpeg adapter. The standalone CLI handles demuxing and decoding via FFmpeg.
//! A returned pair is a proposal for the same picture. Repeated content, mixed
//! exposures and compression can produce missed or incorrect correspondences.
#![allow(dead_code)]
pub mod adaptive;
mod align;
mod api;
pub mod audio;
pub use api::{
    align_cadence_frames, align_file_frames, align_frames, align_rate_frames, Options, FRAME_BYTES,
    MAX_FRAMES,
};
mod cadence;
mod chroma;
mod clock_runs;
mod consensus;
mod context;
mod engine;
mod excursion;
mod exposure;
mod features;
pub mod fingerprints;
mod hash;
mod level_runs;
mod mean64;
mod mixture;
mod motion_runs;
mod neighborhood;
mod trace;
pub use trace::GapHint;
mod overlay;
mod rate_path;
mod rate_repeat;
mod recovery;
mod refine;
pub mod regional;
mod repeat_runs;
mod replay;
mod sadd;
mod scale_runs;
mod scenes;
mod seed;
mod sequence;
mod sparse;
mod temporal;
mod texture;
mod timeline;
mod window;

/// C ABI version shared with framealign/framealign.h. High 16 bits are the
/// compatibility major, low 16 bits count additive extensions.
#[no_mangle]
pub extern "C" fn framealign_abi_version() -> u32 {
    1 << 16
}

const LIMIT: usize = 2048;
// Exclusive ABI selection for the standalone tracker's default settings.
const CLI_DEFAULTS: u32 = 1 << 8;
const RATE_MAP: u32 = 1 << 9;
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

#[allow(clippy::too_many_arguments)]
fn compare(
    a: &[u8],
    b: &[u8],
    clocks: [&[i64]; 2],
    flags: u32,
    out: &mut [Pair],
    annotations: Option<[&mut [SceneMark]; 2]>,
    hints: Option<&mut [GapHint]>,
    regional: Option<regional::Pass<'_>>,
) -> Result<usize, String> {
    let cli_defaults = flags == CLI_DEFAULTS;
    let texture = flags & 2 != 0;
    let relock = flags & 1 != 0;
    let config = features::Config {
        refine: true,
        // The bridge always receives packed gray, Cb and Cr. Consume the full
        // stride even when using only gray for the standalone scoring profile.
        color: true,
        mean64: !cli_defaults,
        texture,
        context: flags & 8 != 0,
        guard_chroma: flags & 32 != 0,
    };
    let file_recovery = flags & 64 != 0;
    let left = features::prepare_batch(a, LIMIT, config, false, file_recovery)?;
    let right = features::prepare_batch(b, LIMIT, config, false, file_recovery)?;
    // Unless standalone defaults are requested, use --phash mean64 --temporal --sadd --check-mixes --recover-overlays.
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
        temporal: !cli_defaults,
        sadd: !cli_defaults,
        check_mixes: !cli_defaults,
        recover_overlays: !cli_defaults,
    };
    let (mut result, _) = engine::compare_prepared(&left, &right, &tuning, file_recovery, clocks)?;
    let mut seed = None;
    if let Some(pass) = regional {
        let first = trace::review(&left, &right, [a, b], &result.map, clocks);
        let fixed: Vec<_> = result.map.pairs.iter().map(|&(i, j, _)| (i, j)).collect();
        let gaps: Vec<_> = first
            .iter()
            .map(|g| (g.reference as usize, g.candidate as usize))
            .collect();
        let mut review = regional::recover(
            pass.sources,
            pass.width,
            pass.height,
            &fixed,
            &gaps,
            pass.shared,
        )?;
        if let Some(summary) = result.review.as_mut() {
            summary.recheck_aperture(&mut result.map, &review.aperture_checked);
        }
        let merged = result.map.merge_regional(&review.added);
        review.screen_splice(pass.sources, (pass.width, pass.height), &fixed, &merged);
        let added = merged.len() + result.map.merge_program(&review.program).len();
        result.map.withhold_initial(&review.initial_withheld);
        result.map.withhold_conflicts(&review.ticker_conflicts);
        result.map.withhold_conflicts(&review.time_conflicts);
        let repeat_gaps =
            regional::repeated_in_gaps(pass.sources, (pass.width, pass.height), &result.map.pairs);
        result.map.withhold_repeated(&repeat_gaps);
        let temporal_mixes = review.screen_temporal(
            pass.sources,
            (pass.width, pass.height),
            &fixed,
            &result.map.pairs,
        );
        if let Some(summary) = result.review.as_mut() {
            summary.record_initial(&result.map, &temporal_mixes);
        }
        result.map.withhold_initial(&temporal_mixes);
        let interior =
            regional::interior(pass.sources, (pass.width, pass.height), &result.map.pairs);
        let interior_count = result.map.merge_program(&interior).len();
        let sync =
            regional::synchronous(pass.sources, (pass.width, pass.height), &result.map.pairs);
        let inside = interior_count + result.map.merge_program(&sync).len();
        let removed_additions = repeat_gaps
            .iter()
            .chain(&temporal_mixes)
            .filter(|p| fixed.binary_search(p).is_err())
            .count();
        if flags & 128 != 0
            && fixed.is_empty()
            && repeat_gaps.is_empty()
            && temporal_mixes.is_empty()
        {
            seed = seed::recover(&mut result.map, [&left, &right], pass.sources, &review);
        }
        *pass.stats = [
            (added - removed_additions + inside) as u32,
            (review.repeats.len() + repeat_gaps.len()) as u32,
            (review.conflicts.len() + review.ticker_conflicts.len() + review.time_conflicts.len())
                as u32,
            review.anchors as u32,
            (review.added.len() + review.program.len() - added) as u32,
            review.unsupported.len() as u32,
            review.phase_conflicts.len() as u32,
            review.initial_withheld.len() as u32,
        ];
    }
    if flags & 128 != 0 && seed.is_none() {
        rate_repeat::recover(
            &mut result.map,
            [&left.clip.hashes, &right.clip.hashes],
            [a, b],
            clocks,
        );
    }
    if flags & RATE_MAP != 0 {
        rate_path::recover(
            [&left, &right],
            clocks,
            &mut result.map,
            tuning.distance,
            tuning.search,
        );
    }
    let n = result.map.pairs.len();
    if n > out.len() {
        return Err("pair buffer too small".to_owned());
    }
    if let Some(rows) = hints {
        let found = seed
            .map(|r| r.hints)
            .unwrap_or_else(|| trace::review(&left, &right, [a, b], &result.map, clocks));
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
/// Bit 9 requests rate mapping with bit 6, excluding bit 7 and CLI defaults.
/// This mode needs capacity for the larger input. One side of a returned
/// pair may repeat when the clocks and pictures support a rate conversion.
/// Flags are bit 0 for distant recovery, bit 1 for texture and bit 2 for
/// the additional blend guard. Bit 3 enables before/after checks. Bit 4 screens replayed runs.
/// Bit 5 screens persistent motion conflicts in chroma. Bit 6 requests
/// conditional recovery on completed files only and conflicts with bit 0.
/// Bit 7 requests 4:5 cadence recovery on completed inputs. It requires all
/// safeguards (bits 1 through 5) and exactly one of bits 0 or 6.
/// Bit 8 requests the standalone CLI's default median63 tracking profile.
/// This option must be used alone, without scene annotations or gap hints.
///
/// # Safety
/// Each non-null input points to count * 3072 initialized bytes. Frames contain
/// a full-range gray plane followed by Cb and Cr, all 32 by 32 and tightly packed.
/// Both position arrays are aligned input slices of count i64 timestamps in microseconds.
/// The output is initialized, writable, properly aligned, has capacity entries and cannot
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
        || (flags & !RATE_MAP) > CLI_DEFAULTS
        || (flags & RATE_MAP != 0
            && (flags & (CLI_DEFAULTS | 128 | 64 | 1) != 64 || capacity < na.max(nb)))
        || (flags == CLI_DEFAULTS && (!left_marks.is_null() || !hints.is_null()))
        || (flags & 128 != 0 && !matches!(flags, 191 | 254))
        || flags & 65 == 65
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
        compare(left, right, [ca, cb], flags, pairs, marks, hints, None)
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
    fn standalone_profile_rejects_scene_and_hint_buffers() {
        let plane = [128; STRIDE];
        let pts = [0];
        let mut pair = Pair::default();
        let mut marks = [SceneMark::default(); 2];
        let mut hint = GapHint::default();
        for scenes in [false, true] {
            let null = std::ptr::null_mut();
            let left = if scenes {
                &mut marks[0] as *mut _
            } else {
                null
            };
            let right = if scenes {
                &mut marks[1] as *mut _
            } else {
                null
            };
            let hints = if scenes {
                std::ptr::null_mut()
            } else {
                &mut hint
            };
            // SAFETY: One complete input per side and separate annotation buffers.
            let count = unsafe {
                framealign_batch_v3(
                    plane.as_ptr(),
                    1,
                    plane.as_ptr(),
                    1,
                    pts.as_ptr(),
                    pts.as_ptr(),
                    CLI_DEFAULTS,
                    &mut pair,
                    1,
                    left,
                    right,
                    hints,
                )
            };
            assert_eq!(count, -1);
        }
    }

    #[test]
    fn flags_accept_the_chroma_bit_and_reject_unassigned_bits() {
        let buf = [128; STRIDE];
        let pts = [0];
        let mut pair = Pair::default();
        for (flags, expected) in [
            (0, 0),
            (31, 0),
            (32, 0),
            (63, 0),
            (64, 0),
            (65, -1),
            (126, 0),
            (127, -1),
            (128, -1),
            (190, -1),
            (191, 0),
            (254, 0),
            (255, -1),
            (256, 0),
            (257, -1),
            (512, -1),
            (576, 0),
            (577, -1),
            (768, -1),
            (u32::MAX, -1),
        ] {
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

fn ordered(map: &[Pair]) -> bool {
    map.windows(2).all(|p| {
        let (i, j) = (p[0].reference, p[0].candidate);
        let (x, y) = (p[1].reference, p[1].candidate);
        x >= i && y >= j && (x, y) != (i, j)
    })
}

/// Stream non-scoring JSON observations to a synchronous FFmpeg log sink.
///
/// # Safety
/// The caller supplies immutable buffers for the duration of this call. Each
/// side has n complete STRIDE-byte thumbnails and n aligned i64 timestamps in
/// microseconds. Unknown times use i64::MIN. The map contains count valid Pair
/// entries. Null is allowed for an empty slice. The sink may read its temporary
/// byte span only during the call, must not mutate inputs and must not unwind.
#[no_mangle]
pub unsafe extern "C" fn framealign_events_v1(
    a: *const u8,
    na: usize,
    b: *const u8,
    nb: usize,
    apos: *const i64,
    bpos: *const i64,
    map: *const Pair,
    count: usize,
    ctx: *mut std::ffi::c_void,
    sink: Option<unsafe extern "C" fn(*mut std::ffi::c_void, *const u8, i32)>,
) -> i32 {
    let Some(send) = sink else { return -1 };
    if na > LIMIT
        || nb > LIMIT
        || count > na.max(nb)
        || (count > 0 && map.is_null())
        || (na > 0 && (a.is_null() || apos.is_null()))
        || (nb > 0 && (b.is_null() || bpos.is_null()))
    {
        return -1;
    }
    std::panic::catch_unwind(|| {
        let side = |ptr, n: usize, pts| {
            if n == 0 {
                return (Vec::new(), None);
            }
            // SAFETY: checked non-null, length bounded by LIMIT, buffers owned by caller.
            let raw: &[u8] = unsafe { std::slice::from_raw_parts(ptr, n * STRIDE) };
            let times = unsafe { std::slice::from_raw_parts(pts, n) };
            let colors = raw
                .chunks_exact(STRIDE)
                .map(|frame| {
                    std::array::from_fn(|k| {
                        sadd::reduce(frame[k * 1024..(k + 1) * 1024].try_into().unwrap())
                    })
                })
                .collect();
            (colors, Some(times))
        };
        let (left, lt) = side(a, na, apos);
        let (right, rt) = side(b, nb, bpos);
        // SAFETY: no zero-sized slice from a null pointer. Length checked above.
        let rows = if count == 0 {
            &[]
        } else {
            unsafe { std::slice::from_raw_parts(map, count) }
        };
        let pairs = rows
            .iter()
            .map(|m| (m.reference as usize, m.candidate as usize));
        if pairs.clone().any(|(i, j)| i >= na || j >= nb) || !ordered(rows) {
            return -1;
        }
        timeline::inspect([&left, &right], [lt, rt], pairs, |line| {
            // SAFETY: the sink consumes only this short record before returning.
            unsafe { send(ctx, line.as_ptr(), line.len() as i32) }
        });
        0
    })
    .unwrap_or(-1)
}

/// Report presentation intervals, decoded scan flags and non-unit pair steps.
///
/// # Safety
/// For each side provide n aligned timestamps (microseconds, i64::MIN if
/// missing) and n bytes of P/T/B/? scan flags. Supply count initialized Pairs.
/// All pointers must be non-null, readable and immutable until return. The
/// synchronous sink may read its byte span only during the call. It must not
/// modify the inputs or unwind.
#[no_mangle]
pub unsafe extern "C" fn framealign_clock_runs_v1(
    lt: *const i64,
    lf: *const u8,
    nl: usize,
    rt: *const i64,
    rf: *const u8,
    nr: usize,
    map: *const Pair,
    count: usize,
    ctx: *mut std::ffi::c_void,
    sink: Option<unsafe extern "C" fn(*mut std::ffi::c_void, *const u8, i32)>,
) -> i32 {
    let Some(send) = sink else {
        return -1;
    };
    if nl > LIMIT
        || nr > LIMIT
        || count > nl.max(nr)
        || map.is_null()
        || lt.is_null()
        || lf.is_null()
        || rt.is_null()
        || rf.is_null()
    {
        return -1;
    }
    std::panic::catch_unwind(|| {
        // SAFETY: caller provides aligned immutable buffers. Lengths checked above.
        let deck = |pts, scan, n| clock_runs::Deck {
            n,
            pts: Some(unsafe { std::slice::from_raw_parts(pts, n) }),
            scan: Some(unsafe { std::slice::from_raw_parts(scan, n) }),
        };
        let rows = unsafe { std::slice::from_raw_parts(map, count) };
        let pairs = rows
            .iter()
            .map(|m| (m.reference as usize, m.candidate as usize));
        if pairs.clone().any(|(i, j)| i >= nl || j >= nr) || !ordered(rows) {
            return -1;
        }
        clock_runs::report([deck(lt, lf, nl), deck(rt, rf, nr)], pairs, |line| {
            // SAFETY: the sink finishes reading the short record before it is dropped.
            unsafe { send(ctx, line.as_ptr(), line.len() as i32) }
        });
        0
    })
    .unwrap_or(-1)
}

#[cfg(test)]
mod event_tests {
    use super::*;
    use std::ffi::c_void;

    unsafe extern "C" fn capture(ctx: *mut c_void, bytes: *const u8, len: i32) {
        // SAFETY: the test supplies an exclusively borrowed vector and the
        // synchronous interface holds the bytes until this function returns.
        let out = unsafe { &mut *ctx.cast::<Vec<String>>() };
        let row = unsafe { std::slice::from_raw_parts(bytes, len as usize) };
        out.push(String::from_utf8_lossy(row).into_owned());
    }

    #[test]
    fn clock_runs_validate_before_emitting() {
        let mut rows = Vec::<String>::new();
        let mut pairs = [Pair::default(); 2];
        let run = |left: &[i64], map: &[Pair], rows: &mut Vec<String>| unsafe {
            framealign_clock_runs_v1(
                left.as_ptr(),
                b"TBBP".as_ptr(),
                left.len(),
                [0, 1, 2, 3].as_ptr(),
                b"PPPP".as_ptr(),
                4,
                map.as_ptr(),
                map.len(),
                (rows as *mut Vec<String>).cast(),
                Some(capture),
            )
        };
        assert_eq!(run(&[0, 1], &pairs, &mut rows), -1);
        assert_eq!(
            run(
                &[0, 1],
                &[Pair {
                    reference: 2,
                    ..Pair::default()
                }],
                &mut rows
            ),
            -1
        );
        assert!(rows.is_empty());
        pairs[1].reference = 1;
        pairs[1].candidate = 2;
        assert_eq!(run(&[0, 1, i64::MIN, 3], &pairs, &mut rows), 0);
        assert_eq!(rows.len(), 7);
        assert!(rows[1].contains("bottom_first"));
        assert!(rows[3].contains("cadence_unavailable"));
        assert!(rows[6].contains("pair_step"));
    }

    #[test]
    fn checked_map_and_missing_timestamps_in_log() {
        let bytes = [127u8; STRIDE * 5];
        let left = [0i64, 10, 10, 9, 20];
        let right = [0, 1, i64::MIN, 2, 3];
        let mut rows = Vec::<String>::new();
        let mut map = [Pair::default(); 2];
        map[1].reference = 4;
        map[1].candidate = 3;
        let run = |map: &[Pair], dst: &mut Vec<String>| unsafe {
            framealign_events_v1(
                bytes.as_ptr(),
                5,
                bytes.as_ptr(),
                5,
                left.as_ptr(),
                right.as_ptr(),
                map.as_ptr(),
                map.len(),
                (dst as *mut Vec<String>).cast(),
                Some(capture),
            )
        };
        assert_eq!(run(&map, &mut rows), 0);
        assert_eq!(rows.len(), 6);
        for (i, kind) in [
            "same_pts",
            "backward_pts",
            "same_thumbnail",
            "clock_unavailable",
            "same_thumbnail",
            "both_unmatched",
        ]
        .iter()
        .enumerate()
        {
            assert!(rows[i].contains(kind));
        }
        assert!(rows[5].contains(r#""left":[1,4],"right":[1,3]"#));
        // A rate conversion may repeat one side while the other advances.
        // The event sink validates map order, not the picture evidence.
        for (a, b) in [(0, 3), (4, 0)] {
            rows.clear();
            map[1].reference = a;
            map[1].candidate = b;
            assert_eq!(run(&map, &mut rows), 0);
            assert!(!rows.is_empty());
        }
        rows.clear();
        map[0].reference = 1;
        map[0].candidate = 1;
        for (a, b) in [(1, 1), (0, 3), (4, 0), (5, 3), (4, 5)] {
            map[1].reference = a;
            map[1].candidate = b;
            assert_eq!(run(&map, &mut rows), -1);
            assert!(rows.is_empty());
        }
    }
}

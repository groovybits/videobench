//! Shared matcher. The CLI and the FFmpeg adapter supply features and retain their own clocks.
use crate::{align, features, mixture, overlay, refine, sadd, temporal, window};

pub struct Tuning {
    pub distance: u32,
    pub margin: u32,
    pub refine: bool,
    pub global: bool,
    pub relock: bool,
    pub texture: bool,
    pub blend_guard: bool,
    pub context: bool,
    pub guard_replays: bool,
    pub temporal: bool,
    pub sadd: bool,
    pub check_mixes: bool,
    pub recover_overlays: bool,
    pub radius: usize,
    pub search: usize,
}

pub struct Outcome {
    pub map: align::Alignment,
    pub context: Vec<usize>,
    pub detail: Vec<usize>,
    pub recovered: Vec<usize>,
    pub picked: Vec<usize>,
    pub overlay: Option<overlay::Review>,
    pub review: Option<mixture::Review>,
}

pub(crate) fn compare_prepared(
    left: &features::Prepared,
    right: &features::Prepared,
    opts: &Tuning,
) -> Result<Outcome, String> {
    let guard = match (&left.track, &right.track) {
        (Some(a), Some(b)) => Some((a, b)),
        (None, None) => None,
        _ => return Err("chroma guard requires both tracks".into()),
    };
    compare(
        &left.clip,
        &right.clip,
        &left.colors,
        &right.colors,
        opts,
        guard,
    )
}

pub fn compare(
    first: &refine::Clip,
    second: &refine::Clip,
    lc: &[sadd::Color],
    rc: &[sadd::Color],
    opts: &Tuning,
    guard: Option<(&crate::chroma::Track, &crate::chroma::Track)>,
) -> Result<Outcome, String> {
    if opts.global
        && first.hashes.len().saturating_mul(second.hashes.len()) > features::MAX_COMPARISONS
    {
        return Err("global comparison budget exceeded. Use tracking or cap --frames".into());
    }
    let mut a = if opts.global {
        let mut map = align::align(&first.hashes, &second.hashes, opts.distance, opts.margin);
        if opts.refine {
            refine::resolve(first, second, &mut map, opts.distance);
        }
        map
    } else {
        window::track_with_relock(
            first,
            second,
            opts.radius,
            opts.search,
            opts.distance,
            opts.margin,
            opts.relock,
        )
    };
    let mut recovered = if opts.temporal {
        temporal::resolve(first, second, &mut a, opts.search, opts.distance)?
    } else {
        Vec::new()
    };
    let mut picked = if opts.sadd {
        sadd::recover(
            lc,
            rc,
            &mut a,
            opts.search,
            &first.hashes,
            &second.hashes,
            opts.distance,
        )?
    } else {
        Vec::new()
    };
    if opts.temporal && opts.sadd {
        recovered.extend(temporal::anchored(
            first,
            second,
            [lc, rc],
            &mut a,
            opts.search,
            opts.distance,
        ));
        recovered.sort_unstable();
    }
    if opts.sadd {
        sadd::opposed_singleton(lc, rc, &mut a);
        if a.pairs.is_empty() {
            picked.clear();
            recovered.clear();
        }
    }
    let overlay = opts
        .recover_overlays
        .then(|| overlay::recover(first, second, &mut a, opts.search, opts.distance));
    let mut detail = if opts.texture {
        crate::texture::recover(first, second, &mut a, opts.search, opts.recover_overlays)
    } else {
        Vec::new()
    };
    let mut review = opts.check_mixes.then(|| {
        mixture::filter(
            &first.grids,
            &second.grids,
            &mut a,
            opts.blend_guard,
            opts.context,
        )
    });
    // Only screened pairs may anchor a new proposal. Never chain proposals.
    let mut context = if opts.context {
        crate::context::recover(first, second, &mut a, opts.distance, opts.blend_guard)
    } else {
        Vec::new()
    };
    // Finish all existing vetoes before extending a sequence. A rejected
    // picture can neither seed a proposal nor be recovered by this pass.
    if let Some(r) = &mut review {
        if opts.context {
            r.screen_exposures(first, second, &mut a);
            crate::excursion::screen(&first.grids, &second.grids, &mut a);
            context.extend(crate::sequence::recover(
                first,
                second,
                &mut a,
                opts.distance,
                opts.blend_guard,
            ));
            context.sort_unstable();
        }
    }
    if opts.guard_replays && !a.pairs.is_empty() {
        crate::replay::screen(first, second, lc, rc, &mut a);
    }
    if let Some((left, right)) = guard {
        crate::chroma::screen(left, right, &mut a);
    }
    if opts.check_mixes || opts.guard_replays || guard.is_some() {
        for list in [&mut context, &mut picked, &mut recovered, &mut detail] {
            list.retain(|&i| a.left[i] == align::Reason::Matched);
        }
    }
    Ok(Outcome {
        map: a,
        context,
        detail,
        recovered,
        picked,
        overlay,
        review,
    })
}

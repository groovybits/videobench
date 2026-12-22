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
    file_recovery: bool,
) -> Result<(Outcome, &'static str), String> {
    let guard = match (&left.track, &right.track) {
        (Some(a), Some(b)) => Some((a, b)),
        (None, None) => None,
        _ => return Err("chroma guard requires both tracks".into()),
    };
    let local = compare(
        &left.clip,
        &right.clip,
        &left.colors,
        &right.colors,
        opts,
        guard,
    )?;
    if !file_recovery {
        return Ok((local, "off"));
    }
    if !needs_index(
        &local.map.pairs,
        [left.clip.hashes.len(), right.clip.hashes.len()],
        opts.search,
    ) {
        return Ok((local, "local"));
    }
    let same = |i: usize, j: usize| {
        left.signatures[i] == right.signatures[j]
            && left.clip.grids[i] == right.clip.grids[j]
            && left.colors[i] == right.colors[j]
    };
    // Ordinary re-encodes rarely agree byte for byte. Require a previously
    // locked run with distributed differences before using the existing
    // sequence search. Never infer compression from an unpaired region.
    let distributed = |rows: &[Match]| {
        diagonal(rows)
            && (0..3).all(|plane| {
                [0, 4, 32, 36].iter().all(|&origin| {
                    rows.iter().any(|&(i, j, _)| {
                        let a = &left.colors[i][plane];
                        let b = &right.colors[j][plane];
                        (0..4).any(|dy| {
                            (0..4).any(|dx| {
                                let k = origin + 8 * dy + dx;
                                a[k] != b[k]
                            })
                        })
                    })
                })
            })
    };
    let noisy = left.clip.hashes.len().max(right.clip.hashes.len()) <= features::FILE_CHECK_LIMIT
        && local.map.pairs.windows(CONFIRM).any(distributed);
    let mode = if noisy {
        window::Recovery::Sequence
    } else {
        window::Recovery::Exact
    };
    let mut retry = compare_inner(
        &left.clip,
        &right.clip,
        &left.colors,
        &right.colors,
        opts,
        guard,
        mode,
    )?;
    if retry.map.pairs == local.map.pairs {
        return Ok((local, "unchanged"));
    }
    // Never splice records from two maps. Distances, vetoes, timing and
    // provenance must all describe one coherent comparison.
    let mut supported = vec![false; left.clip.hashes.len()];
    if noisy {
        // A second complete run on the new diagonal must show the same
        // distributed evidence. Localized marks or a short tail cannot suffice.
        for rows in retry.map.pairs.windows(CONFIRM) {
            if distributed(rows)
                && rows.iter().all(|&(i, j, _)| {
                    local.map.left[i] != align::Reason::Matched
                        && local.map.right[j] != align::Reason::Matched
                })
            {
                supported[rows[0].0..=rows[CONFIRM - 1].0].fill(true);
            }
        }
    }
    if noisy {
        // A single local change can disappear when four samples are pooled.
        // Inspect the original thumbnail before admitting a new pair.
        screen_spikes(&mut retry, &supported, &left.thumbnails, &right.thumbnails);
        if retry.map.pairs == local.map.pairs {
            return Ok((local, "withheld"));
        }
    }
    if preserves(&local.map.pairs, &retry.map.pairs, |i, j| {
        same(i, j) || supported[i]
    }) {
        Ok((retry, "recovered"))
    } else {
        Ok((local, "withheld"))
    }
}

type Match = (usize, usize, u32);
const CONFIRM: usize = 2 * crate::recovery::RUN;

fn screen_spikes(out: &mut Outcome, supported: &[bool], a: &[u8], b: &[u8]) {
    const PLANE: usize = crate::hash::SIDE * crate::hash::SIDE;
    const BYTES: usize = 3 * PLANE;
    let mut begin = 0;
    let map = &mut out.map;
    while begin < map.pairs.len() {
        let mut end = begin + 1;
        while end < map.pairs.len() && diagonal(&map.pairs[end - 1..=end]) {
            end += 1;
        }
        let rows = &map.pairs[begin..end];
        if rows.len() >= CONFIRM && rows.iter().any(|r| supported[r.0]) {
            // Keep luma separate so chroma ringing cannot mask a small mark.
            let peaks: Vec<u8> = rows
                .iter()
                .map(|&(i, j, _)| {
                    a[i * BYTES..i * BYTES + PLANE]
                        .iter()
                        .zip(&b[j * BYTES..j * BYTES + PLANE])
                        .map(|(x, y)| x.abs_diff(*y))
                        .max()
                        .unwrap()
                })
                .collect();
            let mut ordered = peaks.clone();
            let ceiling = ordered
                .select_nth_unstable(rows.len() / 2)
                .1
                .saturating_mul(2);
            for (&(i, j, _), peak) in rows.iter().zip(peaks) {
                if supported[i] && peak > ceiling {
                    map.left[i] = align::Reason::Ambiguous;
                    map.right[j] = align::Reason::Ambiguous;
                }
            }
        }
        begin = end;
    }
    map.pairs
        .retain(|&(i, _, _)| map.left[i] == align::Reason::Matched);
    for list in [
        &mut map.resolved_left,
        &mut out.context,
        &mut out.detail,
        &mut out.recovered,
        &mut out.picked,
    ] {
        list.retain(|&i| map.left[i] == align::Reason::Matched);
    }
}

fn diagonal(rows: &[Match]) -> bool {
    rows.windows(2)
        .all(|w| w[1].0 == w[0].0 + 1 && w[1].1 == w[0].1 + 1)
}

fn needs_index(pairs: &[Match], [n, m]: [usize; 2], search: usize) -> bool {
    let (mut a, mut b) = (0, 0);
    for &(i, j, _) in pairs.iter().chain(std::iter::once(&(n, m, 0))) {
        let x = i.saturating_sub(a);
        let y = j.saturating_sub(b);
        // Also consider a short island beyond the ordinary tracking window.
        if x.min(y) >= 4 || (x.min(y) > 0 && x.max(y) > search) {
            return true;
        }
        (a, b) = (i + 1, j + 1);
    }
    false
}

fn preserves(local: &[Match], retry: &[Match], confirm: impl Fn(usize, usize) -> bool) -> bool {
    let mut prev = local.iter().peekable();
    for row @ &(i, j, _) in retry {
        if prev.peek() == Some(&row) {
            prev.next();
        } else if !confirm(i, j) {
            return false;
        }
    }
    prev.next().is_none()
}

pub fn compare(
    first: &refine::Clip,
    second: &refine::Clip,
    lc: &[sadd::Color],
    rc: &[sadd::Color],
    opts: &Tuning,
    guard: Option<(&crate::chroma::Track, &crate::chroma::Track)>,
) -> Result<Outcome, String> {
    let mode = if opts.relock {
        window::Recovery::Sequence
    } else {
        window::Recovery::Local
    };
    compare_inner(first, second, lc, rc, opts, guard, mode)
}

fn compare_inner(
    first: &refine::Clip,
    second: &refine::Clip,
    lc: &[sadd::Color],
    rc: &[sadd::Color],
    opts: &Tuning,
    guard: Option<(&crate::chroma::Track, &crate::chroma::Track)>,
    mode: window::Recovery,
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
            mode,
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

#[cfg(test)]
mod file_tests {
    use super::*;
    #[test]
    fn gap_policy() {
        let a = [(0, 0, 0), (4, 4, 0)];
        assert!(!needs_index(&a, [5, 500], 96));
        assert!(!needs_index(&a, [500, 5], 96));
        assert!(needs_index(&a, [9, 9], 96));
        assert!(needs_index(&a, [6, 102], 96));
        assert!(needs_index(&[(4, 4, 0)], [5, 5], 96));
        assert!(needs_index(&[], [10, 10], 96));
    }

    #[test]
    fn rollback_changed_or_lost_pairs() {
        let a = [(1, 1, 0), (3, 3, 0)];
        let b = [(0, 0, 0), (1, 1, 0), (3, 3, 0), (4, 4, 0)];
        assert!(preserves(&a, &b, |i, j| i == j));
        assert!(!preserves(&a, &b, |i, _| i != 4));
        assert!(!preserves(&a, &b[2..], |_, _| true));
        assert!(!preserves(&[(1, 1, 1)], &b, |_, _| true));
    }
}

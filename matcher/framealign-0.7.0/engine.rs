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

/// Revisit ambiguity around independently matched runs of
/// pictures. A quiet pair can be hard to separate at 16x16, even when the
/// original three planes still show the same motion on both sides.
fn confirm_order(
    [a, b]: [&features::Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    cutoff: u32,
    radius: usize,
    out: &mut Outcome,
) {
    use align::Reason::Ambiguous;
    const PLANE: usize = crate::hash::SIDE * crate::hash::SIDE;
    const N: usize = PLANE * 3;
    const MAX_RUN: usize = 2;
    let ready = |clip: &features::Prepared, n| {
        n <= features::FILE_CHECK_LIMIT
            && clip.clip.hashes.len() == n
            && clip.thumbnails.len() == n * N
            && clip.signatures.len() == n
    };
    if !ready(a, ta.len()) || !ready(b, tb.len()) || out.map.pairs.len() < 2 {
        return;
    }
    let unique = |clip: &features::Prepared| {
        let mut seen = std::collections::HashMap::new();
        let mut once = vec![true; clip.signatures.len()];
        for (i, &sig) in clip.signatures.iter().enumerate() {
            if let Some(prev) = seen.insert(sig, i) {
                once[prev] = false;
                once[i] = false;
            }
        }
        once
    };
    let (ua, ub) = (unique(a), unique(b));
    // An exchange must increase the joint squared error. Equivalently,
    // the changes on A and B must have a strictly positive dot product.
    let cost = |i: usize, j: usize| {
        let x = &a.thumbnails[i * N..(i + 1) * N];
        let y = &b.thumbnails[j * N..(j + 1) * N];
        x.iter()
            .zip(y)
            .map(|(&u, &v)| u32::from(u.abs_diff(v)).pow(2))
            .sum::<u32>()
    };
    let offset = |i: usize, j: usize| i128::from(ta[i]) - i128::from(tb[j]);

    let eligible = |i: usize, j: usize| {
        let bits = (a.clip.hashes[i]? ^ b.clip.hashes[j]?).count_ones();
        (out.map.left[i] == Ambiguous
            && out.map.right[j] == Ambiguous
            && ua[i]
            && ub[j]
            && bits <= cutoff)
            .then_some(bits)
    };
    let mut add = Vec::new();
    'gap: for anchors in out.map.pairs.windows(2) {
        let (l, r, _) = anchors[0];
        let (u, v, _) = anchors[1];
        if u <= l + 1 || v <= r + 1 || u - l != v - r || u - l > MAX_RUN + 1 {
            continue;
        }
        let mut run = Vec::new();
        if ta[l] == i64::MIN || tb[r] == i64::MIN {
            continue;
        }
        for d in 1..=u - l {
            let (i, j) = (l + d, r + d);
            let step = (i128::from(ta[i]) - i128::from(ta[i - 1]))
                .min(i128::from(tb[j]) - i128::from(tb[j - 1]));
            if step <= 0 || 4 * (offset(i, j) - offset(l, r)).abs() >= step {
                continue 'gap;
            }
            if i == u {
                break;
            }
            let Some(bits) = eligible(i, j) else {
                continue 'gap;
            };
            let best = cost(i, j);
            // Limit absolute distortion, including chroma. Reject the whole
            // interval if either side fits any nearby external ID as well.
            if best > 4 * N as u32
                || (l.saturating_sub(radius)..(u + radius + 1).min(ta.len()))
                    .any(|k| (k <= l || k >= u) && cost(k, j) <= best)
                || (r.saturating_sub(radius)..(v + radius + 1).min(tb.len()))
                    .any(|k| (k <= r || k >= v) && cost(i, k) <= best)
            {
                continue 'gap;
            }
            for &(p, q, _) in &run {
                if cost(i, q) + cost(p, j) <= best + cost(p, q) {
                    continue 'gap;
                }
            }
            run.push((i, j, bits));
        }
        add.extend(run);
    }
    // Extend each stable lock into the preceding and following gaps. A cut
    // can leave the two anchors on different diagonals. Stop at their
    // boundaries and discard incompatible proposals instead of bridging it.
    const RUN: usize = crate::recovery::RUN;
    let pairs = &out.map.pairs;
    let winner = |i: usize, j: usize| {
        let bits = eligible(i, j)?;
        let best = cost(i, j);
        if best > 4 * N as u32
            || (i.saturating_sub(radius)..(i + radius + 1).min(ta.len()))
                .any(|k| k != i && cost(k, j) <= best)
            || (j.saturating_sub(radius)..(j + radius + 1).min(tb.len()))
                .any(|k| k != j && cost(i, k) <= best)
        {
            return None;
        }
        Some((i, j, bits))
    };
    for pos in 0..=pairs.len() {
        let (l, r) = pos
            .checked_sub(1)
            .map_or((0, 0), |p| (pairs[p].0 + 1, pairs[p].1 + 1));
        let (u, v) = pairs.get(pos).map_or((ta.len(), tb.len()), |p| (p.0, p.1));
        let n = u.saturating_sub(l).min(v.saturating_sub(r));
        if n < RUN {
            continue;
        }
        let mut found = Vec::new();
        for back in [false, true] {
            let locked = if back {
                pairs.get(pos..pos + RUN)
            } else {
                pos.checked_sub(RUN).map(|p| &pairs[p..pos])
            };
            if !locked.is_some_and(diagonal) {
                continue;
            }
            let (x, y) = if back { (u, v) } else { (l - 1, r - 1) };
            if ta[x] == i64::MIN || tb[y] == i64::MIN {
                continue;
            }
            let mut pending = Vec::new();
            let (mut last_a, mut last_b) = (x, y);
            for d in 1..=n {
                let (i, j) = if back { (x - d, y - d) } else { (x + d, y + d) };
                let direction = if back { -1 } else { 1 };
                let step = (direction * (i128::from(ta[i]) - i128::from(ta[last_a])))
                    .min(direction * (i128::from(tb[j]) - i128::from(tb[last_b])));
                if ta[i] == i64::MIN
                    || tb[j] == i64::MIN
                    || step <= 0
                    || 4 * (offset(i, j) - offset(x, y)).abs() >= step
                {
                    break;
                }
                (last_a, last_b) = (i, j);
                if let Some(row) = winner(i, j) {
                    pending.push(row);
                } else {
                    if pending.len() >= RUN {
                        found.append(&mut pending);
                    }
                    pending.clear();
                }
            }
            if pending.len() >= RUN {
                found.extend(pending);
            }
        }
        found.sort_unstable();
        found.dedup();
        if found.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1) {
            add.extend(found);
        }
    }
    add.sort_unstable();
    add.dedup();
    if !add.is_empty() {
        let accepted = out.map.merge_program(&add);
        out.map.resolved_left.extend(accepted.iter().map(|p| p[0]));
        out.map.resolved_left.sort_unstable();
        let mut new = vec![false; ta.len()];
        for [i, _] in accepted {
            new[i] = true;
        }
        screen_spikes(out, &new, &a.thumbnails, &b.thumbnails);
    }
}

pub(crate) fn compare_prepared(
    left: &features::Prepared,
    right: &features::Prepared,
    opts: &Tuning,
    file_recovery: bool,
    clocks: [&[i64]; 2],
) -> Result<(Outcome, &'static str), String> {
    let (mut result, label) = compare_tracked(left, right, opts, file_recovery)?;
    if file_recovery && opts.sadd && opts.refine && !opts.global {
        let count = result.map.pairs.len();
        confirm_order(
            [left, right],
            clocks,
            opts.distance,
            opts.radius,
            &mut result,
        );
        if result.map.pairs.len() > count {
            return Ok((result, "recovered"));
        }
    }
    Ok((result, label))
}

fn compare_tracked(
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
        // A weak isolated suggestion must not veto a whole independent
        // sequence. Filter the retry only, keeping all original locks subject
        // to the final unchanged-map check below.
        withhold_unsupported(&local.map, &mut retry.map, |i, j| {
            same(i, j) || supported[i]
        });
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

// screen_spikes prunes the pairs and all per-pair annotations together.
fn withhold_unsupported(
    local: &align::Alignment,
    retry: &mut align::Alignment,
    confirmed: impl Fn(usize, usize) -> bool,
) {
    use align::Reason::{Ambiguous, Distant, Matched};
    let open = |reason| matches!(reason, Ambiguous | Distant);
    for &(i, j, _) in &retry.pairs {
        let (a, b) = (local.left[i], local.right[j]);
        // A changed original lock must still trigger rollback in preserves().
        if a == Matched || b == Matched {
            continue;
        }
        if !open(a) || !open(b) || !confirmed(i, j) {
            retry.left[i] = if open(a) { Ambiguous } else { a };
            retry.right[j] = if open(b) { Ambiguous } else { b };
        }
    }
}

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
    fn cards(ids: &[u8]) -> features::Prepared {
        let mut bytes = vec![];
        for &id in ids {
            for i in 0..1024 {
                let level = if (i / 8 + i / 256) % 2 == 0 { 45 } else { 175 };
                bytes.push(level + id);
            }
            bytes.extend(vec![115 + id; 1024]);
            bytes.extend(vec![132; 1024]);
        }
        features::prepare_batch(
            &bytes[..],
            64,
            features::Config {
                refine: true,
                color: true,
                mean64: true,
                texture: false,
                context: false,
                guard_chroma: false,
            },
            false,
            true,
        )
        .unwrap()
    }

    fn locks(n: usize, m: usize, anchors: &[(usize, usize)]) -> Outcome {
        let mut map = align::Alignment {
            pairs: vec![],
            resolved_left: vec![],
            left: vec![align::Reason::Ambiguous; n],
            right: vec![align::Reason::Ambiguous; m],
        };
        map.merge_program(&anchors.iter().map(|&(i, j)| (i, j, 0)).collect::<Vec<_>>());
        Outcome {
            map,
            context: vec![],
            detail: vec![],
            recovered: vec![],
            picked: vec![],
            overlay: None,
            review: None,
        }
    }
    #[test]
    fn order_requires_picture_evidence_and_matching_clocks() {
        let a = cards(&[0, 10, 11, 20]);
        let t = [0, 40, 80, 120];
        for (ids, times, expected) in [
            ([0, 10, 11, 20], t, 4),
            ([0, 11, 10, 20], t, 2),
            ([0, 10, 10, 20], t, 2),
            ([0, 25, 26, 20], t, 2),
            ([0, 10, 11, 20], [0, 40, 120, 160], 2),
            ([0, 10, 11, 20], [0, 40, 40, 120], 2),
            ([0, 10, 11, 20], [i64::MIN, 40, 80, 120], 2),
        ] {
            let mut out = locks(4, 4, &[(0, 0), (3, 3)]);
            confirm_order([&a, &cards(&ids)], [&t, &times], 8, 4, &mut out);
            assert_eq!(out.map.pairs.len(), expected, "{ids:?} {times:?}");
        }
        let mut out = locks(4, 4, &[(0, 0), (3, 3)]);
        out.map.right[1] = align::Reason::ChromaConflict;
        confirm_order([&a, &a], [&t, &t], 8, 4, &mut out);
        assert_eq!(out.map.pairs, [(0, 0, 0), (3, 3, 0)]);
    }

    #[test]
    fn locks_on_each_side_of_an_insert_are_independent() {
        let ids: Vec<u8> = (0..16).map(|i| i * 3).collect();
        let mut edit = ids.clone();
        edit.splice(8..8, [60, 63, 66]);
        let (a, b) = (cards(&ids), cards(&edit));
        let ts: Vec<i64> = (0..19).map(|i| i * 40).collect();
        let expected: Vec<Match> = (0..16)
            .map(|i| (i, if i < 8 { i } else { i + 3 }, 0))
            .collect();
        for reverse in [false, true] {
            let rows: Vec<_> = expected
                .iter()
                .map(|&(i, j, d)| if reverse { (j, i, d) } else { (i, j, d) })
                .collect();
            let bounds: Vec<_> = rows
                .iter()
                .enumerate()
                .filter(|(k, _)| !(4..12).contains(k))
                .map(|(_, p)| (p.0, p.1))
                .collect();
            let [x, y] = if reverse { [&b, &a] } else { [&a, &b] };
            let (n, m) = (x.colors.len(), y.colors.len());
            let mut out = locks(n, m, &bounds);
            confirm_order([x, y], [&ts[..n], &ts[..m]], 8, 4, &mut out);
            assert_eq!(out.map.pairs, rows);
            assert_eq!(out.map.resolved_left.len(), 8);
        }
    }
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
    fn independent_file_run_survives_a_weak_tail_without_replacing_locks() {
        use align::Reason::{Ambiguous, ChromaConflict, Distant, Matched};
        let local = align::Alignment {
            pairs: vec![(0, 0, 0)],
            resolved_left: vec![],
            left: vec![Matched, Distant, Distant, ChromaConflict],
            right: vec![Matched, Distant, Ambiguous, Distant],
        };
        let mut retry = align::Alignment {
            pairs: (0..4).map(|i| (i, i, 0)).collect(),
            resolved_left: vec![1, 2, 3],
            left: vec![Matched; 4],
            right: vec![Matched; 4],
        };
        withhold_unsupported(&local, &mut retry, |i, _| i == 1 || i == 3);
        let mut out = Outcome {
            map: retry,
            context: vec![],
            detail: vec![1, 2],
            recovered: vec![1, 3],
            picked: vec![],
            overlay: None,
            review: None,
        };
        screen_spikes(&mut out, &[false, true, false, true], &[], &[]);
        assert_eq!(out.map.pairs, [(0, 0, 0), (1, 1, 0)]);
        assert_eq!(out.map.left, [Matched, Matched, Ambiguous, ChromaConflict]);
        assert_eq!(out.map.right, [Matched, Matched, Ambiguous, Ambiguous]);
        assert_eq!(out.map.resolved_left, [1]);
        assert_eq!(out.detail, [1]);
        assert_eq!(out.recovered, [1]);
        assert!(preserves(&local.pairs, &out.map.pairs, |i, _| i == 1));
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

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
    pub holds: Vec<crate::repeat_runs::Hold>,
    pub context: Vec<usize>,
    pub detail: Vec<usize>,
    pub recovered: Vec<usize>,
    pub picked: Vec<usize>,
    pub overlay: Option<overlay::Review>,
    pub review: Option<mixture::Review>,
}

// Check every off-diagonal pair once. Stop accumulating error as soon
// as that pair cannot qualify. Bound the total work even for quiet clips.
fn only_diagonal(a: &[u8], b: &[u8], bytes: usize, direct: &[u32]) -> bool {
    let mut budget = features::MAX_COMPARISONS;
    for (i, x) in a.chunks_exact(bytes).enumerate() {
        for (j, y) in b.chunks_exact(bytes).enumerate() {
            if i == j {
                continue;
            }
            // Require every alternative to be more than twice as far
            // as either direct match. The stored costs are squared.
            let limit = 4 * direct[i].max(direct[j]);
            let mut error = 0u32;
            for (u, v) in x.chunks(32).zip(y.chunks(32)) {
                if budget == 0 {
                    return false;
                }
                budget -= 1;
                error += u
                    .iter()
                    .zip(v)
                    .map(|(&p, &q)| u32::from(p.abs_diff(q)).pow(2))
                    .sum::<u32>();
                if error > limit {
                    break;
                }
            }
            if error <= limit {
                return false;
            }
        }
    }
    true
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
    const MAX_RUN: usize = 3;
    let ready = |clip: &features::Prepared, n| {
        n <= features::FILE_CHECK_LIMIT
            && clip.clip.hashes.len() == n
            && clip.thumbnails.len() == n * N
            && clip.signatures.len() == n
    };
    if !ready(a, ta.len()) || !ready(b, tb.len()) {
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

    let eligible = |map: &align::Alignment, i: usize, j: usize| {
        let bits = (a.clip.hashes[i]? ^ b.clip.hashes[j]?).count_ones();
        (map.left[i] == Ambiguous && map.right[j] == Ambiguous && ua[i] && ub[j] && bits <= cutoff)
            .then_some(bits)
    };
    let screen = |out: &mut Outcome, mut batch: Vec<Match>, min_run| {
        if batch.is_empty() {
            return;
        }
        batch.sort_unstable();
        batch.dedup();
        let accepted = out.map.merge_program(&batch);
        out.map.resolved_left.extend(accepted.iter().map(|p| p[0]));
        out.map.resolved_left.sort_unstable();
        let mut new = vec![false; ta.len()];
        for [i, _] in accepted {
            new[i] = true;
        }
        screen_spikes(out, &new, &a.thumbnails, &b.thumbnails, min_run);
    };

    if out.map.pairs.is_empty() {
        // No starting lock. Require every picture to be the only close
        // candidate in the entire other file, in both directions. A single
        // repeated picture, veto, time jump, or alternative blocks this path.
        if ta.len() != tb.len() || ta.len() < CONFIRM {
            return;
        }
        let mut run = Vec::with_capacity(ta.len());
        let mut direct = Vec::with_capacity(ta.len());
        for i in 0..ta.len() {
            let Some(bits) = eligible(&out.map, i, i) else {
                return;
            };
            let distance = cost(i, i);
            if ta[i] == i64::MIN || tb[i] == i64::MIN || distance > 4 * N as u32 {
                return;
            }
            if i > 0 {
                let step = (i128::from(ta[i]) - i128::from(ta[i - 1]))
                    .min(i128::from(tb[i]) - i128::from(tb[i - 1]));
                if step <= 0 || 4 * (offset(i, i) - offset(0, 0)).abs() >= step {
                    return;
                }
            }
            direct.push(distance);
            run.push((i, i, bits));
        }
        if only_diagonal(&a.thumbnails, &b.thumbnails, N, &direct) {
            screen(out, run, ta.len());
        }
        return;
    }
    if out.map.pairs.len() < 2 {
        return;
    }
    let mut add = Vec::new();
    let mut triples = Vec::new();
    'gap: for anchors in out.map.pairs.windows(2) {
        let (l, r, _) = anchors[0];
        let (u, v, _) = anchors[1];
        if u <= l + 1 || v <= r + 1 || u - l != v - r || u - l > MAX_RUN + 1 {
            continue;
        }
        let missing = u - l - 1;
        let mut run = Vec::with_capacity(missing);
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
            let Some(bits) = eligible(&out.map, i, j) else {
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
                let (cross_a, cross_b, prior) = (cost(i, q), cost(p, j), cost(p, q));
                // Pairwise swaps cannot rule out a cheaper three-cycle.
                // For three holes each cross-match must lose to both
                // diagonal pairs, giving strict winners in both directions.
                if missing == 3 {
                    if cross_a.min(cross_b) <= best.max(prior) {
                        continue 'gap;
                    }
                } else if cross_a + cross_b <= best + prior {
                    continue 'gap;
                }
            }
            run.push((i, j, bits));
        }
        if missing == 3 {
            triples.extend(run);
        } else {
            add.extend(run);
        }
    }
    // Extend each stable lock into the preceding and following gaps. A cut
    // can leave the two anchors on different diagonals. Stop at their
    // boundaries and discard incompatible proposals instead of bridging it.
    const RUN: usize = crate::recovery::RUN;
    let mut original = vec![false; ta.len()];
    for &(i, _, _) in &out.map.pairs {
        original[i] = true;
    }
    #[derive(Clone, Copy, PartialEq)]
    enum Pass {
        Original,
        Completed,
        Edited,
        Boundary,
    }
    let extend = |map: &align::Alignment, pass: Pass| {
        let mut more = Vec::new();
        let pairs = &map.pairs;
        let winner = |i: usize, j: usize| {
            let bits = eligible(map, i, j)?;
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
            if pass == Pass::Boundary {
                // A short remnant next to an insertion can belong to
                // either lock. Require both locks, an actual offset change,
                // and a complete set of independent winners on one side.
                if !(1..RUN).contains(&n)
                    || (u - l).abs_diff(v - r) == 0
                    || (u - l).abs_diff(v - r) > radius
                    || pos < RUN
                    || pos + RUN > pairs.len()
                    || !diagonal(&pairs[pos - RUN..pos])
                    || !diagonal(&pairs[pos..pos + RUN])
                {
                    continue;
                }
            } else if n < RUN {
                continue;
            }
            let mut found = Vec::new();
            for back in [false, true] {
                let locked = if back {
                    pairs.get(pos..pos + RUN)
                } else {
                    pos.checked_sub(RUN).map(|p| &pairs[p..pos])
                };
                let Some(lock) = locked.filter(|rows| diagonal(rows)) else {
                    continue;
                };
                // Only revisit an original boundary whose four-picture
                // support was completed by the first, screened pass.
                if pass == Pass::Completed {
                    let edge = if back { lock[0] } else { lock[RUN - 1] };
                    if !original[edge.0] || lock.iter().all(|p| original[p.0]) {
                        continue;
                    }
                }
                let (x, y) = if back { (u, v) } else { (l - 1, r - 1) };
                if ta[x] == i64::MIN || tb[y] == i64::MIN {
                    continue;
                }
                // Try a small change in either direction only after the
                // original offset has had both chances. Require twice the
                // evidence to start a new run across an edit.
                let edited = pass == Pass::Edited;
                let limit = if edited { radius.min(RUN) as isize } else { 0 };
                let needed = match pass {
                    Pass::Boundary => n,
                    Pass::Edited => CONFIRM,
                    _ => RUN,
                };
                for shift in -limit..=limit {
                    if edited && shift == 0 {
                        continue;
                    }
                    let (da, db) = ((-shift).max(0) as usize, shift.max(0) as usize);
                    let len = (u - l).saturating_sub(da).min((v - r).saturating_sub(db));
                    if len < needed {
                        continue;
                    }
                    let (mut last_a, mut last_b) = (x, y);
                    let mut expected = offset(x, y);
                    let mut pending = Vec::new();
                    for d in 1..=len {
                        let (i, j) = if back {
                            (x - d - da, y - d - db)
                        } else {
                            (x + d + da, y + d + db)
                        };
                        let direction = if back { -1 } else { 1 };
                        let step = (direction * (i128::from(ta[i]) - i128::from(ta[last_a])))
                            .min(direction * (i128::from(tb[j]) - i128::from(tb[last_b])));
                        if ta[i] == i64::MIN || tb[j] == i64::MIN || step <= 0 {
                            break;
                        }
                        if edited && d == 1 {
                            expected = offset(i, j);
                        }
                        if 4 * (offset(i, j) - expected).abs() >= step {
                            break;
                        }
                        (last_a, last_b) = (i, j);
                        if let Some(row) = winner(i, j) {
                            pending.push(row);
                        } else {
                            if pending.len() >= needed {
                                found.append(&mut pending);
                            }
                            pending.clear();
                        }
                    }
                    if pending.len() >= needed {
                        found.extend(pending);
                    }
                }
            }
            found.sort_unstable();
            found.dedup();
            if found.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1) {
                more.extend(found);
            }
        }
        more
    };
    // Joining two runs can shift their median luma error. Finish the
    // existing spike checks before screening the new three-picture gaps.
    add.extend(extend(&out.map, Pass::Original));
    let count = out.map.pairs.len();
    screen(out, add, 1);
    screen(out, triples, MAX_RUN);
    if out.map.pairs.len() > count {
        let extra = extend(&out.map, Pass::Completed);
        screen(out, extra, RUN);
    }
    let edited = extend(&out.map, Pass::Edited);
    screen(out, edited, CONFIRM);
    let edges = extend(&out.map, Pass::Boundary);
    screen(out, edges, 1);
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
        if needs_index(
            &result.map.pairs,
            [clocks[0].len(), clocks[1].len()],
            opts.search,
        ) {
            crate::level_runs::recover([left, right], clocks, &mut result.map, opts.distance);
            crate::motion_runs::recover(
                [left, right],
                clocks,
                &mut result.map,
                opts.distance,
                opts.radius,
            );
        }
        result.holds = crate::repeat_runs::scan([left, right], clocks, &mut result.map);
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
        screen_spikes(
            &mut retry,
            &supported,
            &left.thumbnails,
            &right.thumbnails,
            1,
        );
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

fn screen_spikes(out: &mut Outcome, supported: &[bool], a: &[u8], b: &[u8], min_run: usize) {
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
            // Recheck the length of each surviving proposal. Existing
            // locks delimit new runs and can never be removed here.
            let mut pos = 0;
            while pos < rows.len() {
                if !supported[rows[pos].0] {
                    pos += 1;
                    continue;
                }
                let start = pos;
                while pos < rows.len() && supported[rows[pos].0] && peaks[pos] <= ceiling {
                    pos += 1;
                }
                if pos - start >= min_run {
                    continue;
                }
                // An isolated spike also needs to advance the cursor.
                pos = pos.max(start + 1);
                for &(i, j, _) in &rows[start..pos] {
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
        holds: Vec::new(),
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
        color_cards(ids.iter().map(|&id| (id, id)))
    }

    fn color_cards(levels: impl IntoIterator<Item = (u8, u8)>) -> features::Prepared {
        let mut bytes = vec![];
        for (y, u) in levels {
            for i in 0..1024 {
                let level = if (i / 8 + i / 256) % 2 == 0 { 45 } else { 175 };
                bytes.push(level + y);
            }
            bytes.extend(vec![115 + u; 1024]);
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
            holds: Vec::new(),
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
    fn rate_map_reuses_only_the_slow_clock_and_preserves_inserted_pictures_as_gaps() {
        let slow: Vec<_> = (1..=14).map(|i| i * 5).collect();
        let mut fast: Vec<_> = slow.iter().flat_map(|&v| [v, v]).collect();
        fast.splice(12..12, [0, 0, 0]);
        let (a, b) = (cards(&slow), cards(&fast));
        let ts: Vec<_> = (0..14).map(|i| i * 40000 - 120).collect();
        let tf: Vec<_> = (0..31).map(|j| j * 20000 + 81).collect();
        let expected: Vec<_> = (0..28)
            .map(|j| (j / 2, if j < 12 { j } else { j + 3 }, 0))
            .collect();
        let mut out = locks(14, 31, &[(1, 3), (10, 23)]);
        let add = crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16);
        assert_eq!(add.len(), 26);
        assert_eq!(out.map.pairs, expected);
        assert!(out.map.right[12..15]
            .iter()
            .all(|&r| r != align::Reason::Matched));
        let mut rev = locks(31, 14, &[(3, 1), (23, 10)]);
        crate::rate_path::recover([&b, &a], [&tf, &ts], &mut rev.map, 8, 16);
        assert!(rev
            .map
            .pairs
            .iter()
            .map(|&(i, j, d)| (j, i, d))
            .eq(expected));
    }

    #[test]
    fn rate_map_does_not_score_a_surplus_copy_on_rounded_clocks() {
        let slow: Vec<_> = (0..30).map(|i| i * 2).collect();
        let mut fast: Vec<_> = slow.iter().flat_map(|&v| [v, v]).collect();
        fast.insert(32, slow[15]);
        let (a, b) = (cards(&slow), cards(&fast));
        for (num, den) in [(30000, 1001), (24, 1), (30, 1)] {
            let ts: Vec<i64> = (0..30).map(|i| i * 1000000 * den / num).collect();
            let tf: Vec<i64> = (0..61).map(|j| j * 1000000 * den / (num * 2)).collect();
            let mut out = locks(30, 61, &[]);
            crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16);
            assert!(out.map.right[30..33]
                .iter()
                .all(|&r| r != align::Reason::Matched));
            assert_eq!(out.map.pairs.len(), 58);
            let mut rev = locks(61, 30, &[]);
            crate::rate_path::recover([&b, &a], [&tf, &ts], &mut rev.map, 8, 16);
            assert!(rev
                .map
                .pairs
                .iter()
                .map(|&(i, j, d)| (j, i, d))
                .eq(out.map.pairs));
        }
    }

    #[test]
    fn levels_require_two_way_color_identity_and_keep_unadjusted_values() {
        let a = color_cards((0..20).map(|i| (i + 30, i)));
        let b = color_cards((0..20).map(|i| (i, i)));
        let times: Vec<i64> = (0..20).map(|i| i * 40000).collect();
        for (x, y) in [(&a, &b), (&b, &a)] {
            let mut out = locks(20, 20, &[(10, 10)]);
            out.map.left[3] = align::Reason::ChromaConflict;
            crate::level_runs::recover([x, y], [&times, &times], &mut out.map, 20);
            assert_eq!(out.map.pairs.len(), 19);
            assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j && i != 3));
            assert_eq!(out.map.resolved_left.len(), 18);
            assert_eq!(out.map.left[3], align::Reason::ChromaConflict);
        }
        assert_eq!(a.thumbnails[0].abs_diff(b.thumbnails[0]), 30);
        assert_eq!(a.colors[2][0][0].abs_diff(b.colors[2][0][0]), 30);
        let mut crossed = locks(20, 20, &[(3, 4)]);
        crate::level_runs::recover([&a, &b], [&times, &times], &mut crossed.map, 20);
        assert_eq!(crossed.map.pairs, [(3, 4, 0)]);
    }

    #[test]
    fn levels_do_not_cover_a_cut_or_claim_a_repeated_color_tile() {
        let a = color_cards((0..24).map(|i| (i + 25, i)));
        let b = color_cards((0..24).map(|i| (i, i)).chain([(3, 10)]));
        let times: Vec<i64> = (0..25).map(|i| i * 40000).collect();
        let mut out = locks(24, 25, &[]);
        crate::level_runs::recover([&a, &b], [&times[..24], &times], &mut out.map, 20);
        assert_eq!(out.map.pairs.len(), 23);
        assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j && i != 10));

        let cut = color_cards((0..24).map(|i| (if i == 7 { 70 } else { i }, i)));
        let mut out = locks(24, 24, &[]);
        let t = &times[..24];
        crate::level_runs::recover([&a, &cut], [t, t], &mut out.map, 20);
        assert!(out.map.pairs.is_empty());
        let flat = color_cards((0..24).map(|i| (i, 0)));
        crate::level_runs::recover([&a, &flat], [t, t], &mut out.map, 20);
        assert!(out.map.pairs.is_empty());
    }

    #[test]
    fn levels_tolerate_independent_color_rounding_but_not_color_ties() {
        let a = color_cards((0..16).map(|i| (i + 30, i * 4)));
        let b = color_cards((0..16).map(|i| (i, i * 4 + 1)));
        let times: Vec<i64> = (0..16).map(|i| i * 40000).collect();
        for (x, y) in [(&a, &b), (&b, &a)] {
            let mut out = locks(16, 16, &[]);
            crate::level_runs::recover([x, y], [&times, &times], &mut out.map, 20);
            assert_eq!(out.map.pairs.len(), 16);
            assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j));
        }
        let ambiguous = color_cards((0..16).map(|i| (i, i * 4 + 2)));
        let mut out = locks(16, 16, &[]);
        crate::level_runs::recover([&a, &ambiguous], [&times, &times], &mut out.map, 20);
        assert!(out.map.pairs.is_empty());
    }

    #[test]
    fn motion_can_identify_a_run_after_an_edit_with_a_stable_lock() {
        let ids = [
            4, 21, 55, 12, 45, 38, 5, 34, 46, 9, 13, 70, 25, 14, 42, 17, 7, 25, 14, 52, 64, 30, 19,
            62,
        ];
        let a = cards(&ids);
        let mut edited = vec![35, 22, 40];
        edited.extend_from_slice(&ids);
        let b = cards(&edited);
        let times: Vec<i64> = (0..edited.len() as i64).map(|i| i * 40000).collect();
        let source = &times[..ids.len()];
        for reversed in [false, true] {
            let (clips, t, anchors) = if reversed {
                (
                    [&b, &a],
                    [&times[..], source],
                    [(23, 20), (24, 21), (25, 22), (26, 23)],
                )
            } else {
                (
                    [&a, &b],
                    [source, &times[..]],
                    [(20, 23), (21, 24), (22, 25), (23, 26)],
                )
            };
            let mut out = locks(t[0].len(), t[1].len(), &anchors);
            crate::motion_runs::recover(clips, t, &mut out.map, 20, 8);
            assert_eq!(out.map.pairs.len(), ids.len());
            assert!(out.map.pairs.iter().all(|&(i, j, _)| if reversed {
                i == j + 3
            } else {
                j == i + 3
            }));
            let mut warned = locks(t[0].len(), t[1].len(), &anchors);
            warned.map.left[9] = align::Reason::PossibleReplay;
            crate::motion_runs::recover(clips, t, &mut warned.map, 20, 8);
            assert_eq!(warned.map.left[9], align::Reason::PossibleReplay);
            assert_eq!(warned.map.pairs.len(), anchors.len());
            let mut empty = locks(t[0].len(), t[1].len(), &[]);
            crate::motion_runs::recover(clips, t, &mut empty.map, 20, 8);
            assert!(empty.map.pairs.is_empty());
        }
    }

    #[test]
    fn motion_rejects_equal_cycles_and_another_background() {
        let ids = [
            4, 21, 55, 12, 45, 38, 5, 34, 46, 9, 13, 70, 25, 14, 42, 17, 7, 25, 14, 52, 64, 30, 19,
            62,
        ];
        let cycle = cards(&[2, 30].repeat(12));
        let a = cards(&ids);
        let b = color_cards(ids.iter().map(|&id| (id, id + 25)));
        let times: Vec<_> = (0..24).map(|i| i * 40000).collect();
        for clips in [[&cycle, &cycle], [&a, &b]] {
            let mut out = locks(24, 24, &[(20, 20), (21, 21), (22, 22), (23, 23)]);
            crate::motion_runs::recover(clips, [&times, &times], &mut out.map, 20, 8);
            assert_eq!(out.map.pairs.len(), 4);
        }
    }

    #[test]
    fn short_windows_compare_local_changes_in_both_directions() {
        // A fixed shift makes some neighbors closer in absolute levels.
        let ids = [6, 40, 14, 57, 21, 63, 12, 11, 48, 16, 41, 54, 19, 24, 51, 8];
        let a = cards(&ids);
        let b = cards(&ids.map(|id| id + 2));
        let times: Vec<_> = (0..16).map(|i| i * 40000).collect();
        let left = [(0, 0), (1, 1), (2, 2), (3, 3)];
        let right = [(12, 12), (13, 13), (14, 14), (15, 15)];
        let anchors = [left, right].concat();
        for clips in [[&a, &b], [&b, &a]] {
            for fixed in [&left[..], &right, &anchors] {
                let mut out = locks(16, 16, fixed);
                crate::scale_runs::recover(clips, [&times, &times], &mut out.map, 20, 8);
                assert_eq!(out.map.resolved_left, (4..12).collect::<Vec<_>>());
                assert_eq!(out.map.pairs.len(), fixed.len() + 8);
                assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j));
            }
            let mut veto = locks(16, 16, &anchors);
            veto.map.right[6] = align::Reason::PossibleReplay;
            crate::scale_runs::recover(clips, [&times, &times], &mut veto.map, 20, 8);
            assert_eq!(veto.map.pairs.len(), anchors.len());
            let mut late = times.clone();
            late[10] += 15000;
            let mut drift = locks(16, 16, &anchors);
            crate::scale_runs::recover(clips, [&times, &late], &mut drift.map, 20, 8);
            assert_eq!(drift.map.pairs.len(), anchors.len());
        }
    }

    #[test]
    fn short_windows_reject_swaps_repeats_and_unrelated_backgrounds() {
        let ids = [6, 40, 14, 57, 21, 63, 12, 11, 48, 16, 41, 54, 19, 24, 51, 8];
        let a = cards(&ids);
        let times: Vec<_> = (0..16).map(|i| i * 40000).collect();
        let anchors = [
            (0, 0),
            (1, 1),
            (2, 2),
            (3, 3),
            (12, 12),
            (13, 13),
            (14, 14),
            (15, 15),
        ];
        let mut swapped = ids;
        swapped.swap(6, 7);
        let mut repeated = ids;
        repeated[14] = ids[8];
        for b in [
            cards(&swapped),
            cards(&repeated),
            cards(&ids.map(|id| id + 8)),
        ] {
            let mut out = locks(16, 16, &anchors);
            crate::scale_runs::recover([&a, &b], [&times, &times], &mut out.map, 20, 8);
            assert_eq!(out.map.pairs.len(), anchors.len());
            assert!(out.map.resolved_left.is_empty());
        }
        // A center that hardly differs from its local mean cannot
        // establish phase, even if the surrounding pictures are strong.
        let mut faint = ids;
        faint[10] = 31;
        let c = cards(&faint);
        let mut out = locks(16, 16, &anchors);
        crate::scale_runs::recover([&c, &c], [&times, &times], &mut out.map, 20, 8);
        assert_eq!(out.map.pairs.len(), anchors.len());
    }

    #[test]
    fn quiet_motion_needs_evidence_on_both_sides_of_each_picture() {
        // A slow ramp with a constant luma difference. On alternate
        // pictures the preceding ID ties the real one, but over the
        // complete sequence the correct position wins in both directions.
        let ids = (1..=40).map(|i| i + i / 2).collect::<Vec<u8>>();
        let a = cards(&ids);
        let b = color_cards(ids.iter().map(|&id| (id + 1, id)));
        let times: Vec<_> = (0..40).map(|i| i * 40000).collect();
        for clips in [[&a, &b], [&b, &a]] {
            for start in [0, 36] {
                let anchors: Vec<_> = (start..start + 4).map(|i| (i, i)).collect();
                let mut out = locks(40, 40, &anchors);
                crate::scale_runs::recover(clips, [&times, &times], &mut out.map, 20, 8);
                let expected = if start == 0 { 4..38 } else { 2..36 };
                assert_eq!(out.map.resolved_left, expected.collect::<Vec<_>>());
                assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j));
            }
        }
    }

    #[test]
    fn quiet_edges_stop_at_a_swap_and_reject_a_hold_or_clock_break() {
        let ids = (1..=40).collect::<Vec<u8>>();
        let a = cards(&ids);
        let times: Vec<_> = (0..40).map(|i| i * 40000).collect();
        let mut jump = times.clone();
        for t in &mut jump[16..] {
            *t += 40000;
        }
        let mut swapped = ids.clone();
        swapped.swap(12, 13);
        let mut repeated = ids.clone();
        repeated[12] = repeated[11];
        let anchors = [(0, 0), (1, 1), (2, 2), (3, 3)];
        let hold = cards(&repeated);
        // A different diagonal wins for this ramp, despite equal clocks.
        let shifted = cards(&(2..=41).collect::<Vec<_>>());
        for (b, t) in [(&hold, &times), (&a, &jump), (&shifted, &times)] {
            let mut out = locks(40, 40, &anchors);
            crate::scale_runs::recover([&a, b], [t, t], &mut out.map, 20, 8);
            assert!(out.map.resolved_left.is_empty());
        }
        let mut out = locks(40, 40, &anchors);
        let b = cards(&swapped);
        crate::scale_runs::recover([&a, &b], [&times, &times], &mut out.map, 20, 8);
        assert_eq!(out.map.resolved_left, (4..12).collect::<Vec<_>>());

        // A single omitted picture near the end leaves a competing
        // correspondence, even though the preceding run remains close.
        let mut slipped = ids.clone();
        slipped.remove(30);
        slipped.push(41);
        let mut out = locks(40, 40, &anchors);
        let b = cards(&slipped);
        crate::scale_runs::recover([&a, &b], [&times, &times], &mut out.map, 20, 8);
        assert_eq!(out.map.resolved_left, (4..30).collect::<Vec<_>>());
    }

    #[test]
    fn multiscale_lock_needs_every_picture_and_a_stable_clock() {
        let ids: Vec<u8> = (0..44).map(|i| (1 + i * 17 % 47) as u8).collect();
        let a = cards(&ids);
        let b = color_cards(ids.iter().map(|&id| (id + 1, id - 1)));
        let anchors = [(40, 40), (41, 41), (42, 42), (43, 43)];
        let t: Vec<i64> = (0..44).map(|i| i * 40000).collect();
        for clips in [[&a, &b], [&b, &a]] {
            let mut out = locks(44, 44, &anchors);
            crate::scale_runs::recover(clips, [&t, &t], &mut out.map, 20, 8);
            assert_eq!(out.map.pairs.len(), 44);
            assert_eq!(out.map.resolved_left, (0..40).collect::<Vec<_>>());
            assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j));
            let mut veto = locks(44, 44, &anchors);
            veto.map.left[17] = align::Reason::PossibleReplay;
            crate::scale_runs::recover(clips, [&t, &t], &mut veto.map, 20, 8);
            assert_eq!(veto.map.pairs.len(), anchors.len());
            let mut late = t.clone();
            late[40] += 15000;
            let mut drift = locks(44, 44, &anchors);
            crate::scale_runs::recover(clips, [&t, &late], &mut drift.map, 20, 8);
            assert_eq!(drift.map.pairs.len(), anchors.len());
        }
    }

    #[test]
    fn multiscale_rejects_a_neighbor_swap_or_a_distant_duplicate() {
        let ids: Vec<u8> = (0..44).map(|i| (i * 17 % 47) as u8).collect();
        let a = cards(&ids);
        let t: Vec<i64> = (0..44).map(|i| i * 40000).collect();
        let mut swapped = ids.clone();
        swapped.swap(11, 12);
        let mut repeated = ids.clone();
        repeated[43] = ids[3];
        // Shifting eleven places lowers the level by one, so a luma-only
        // offset ties a distant window despite winning locally.
        let tied = color_cards(ids.iter().map(|&id| (id + 1, id)));
        for b in [cards(&swapped), cards(&repeated), tied] {
            let mut out = locks(44, 44, &[(40, 40), (41, 41), (42, 42), (43, 43)]);
            crate::scale_runs::recover([&a, &b], [&t, &t], &mut out.map, 20, 8);
            assert_eq!(out.map.pairs.len(), 4);
            assert!(out.map.resolved_left.is_empty());
        }
    }

    #[test]
    fn rate_map_rejects_touching_phases_with_one_surplus_copy() {
        let slow: Vec<u8> = (0..24).map(|i| i * 3).collect();
        let mut fast: Vec<_> = (0..24)
            .flat_map(|i| (i * 60 / 25..(i + 1) * 60 / 25).map(move |_| (i * 3) as u8))
            .collect();
        fast.insert(38, 45);
        let ts: Vec<i64> = (0..24).map(|i| i * 40000).collect();
        let tf: Vec<i64> = (0..fast.len() as i64).map(|j| j * 1000000 / 60).collect();
        let (a, b) = (cards(&slow), cards(&fast));
        let mut out = locks(ts.len(), tf.len(), &[]);
        crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16);
        assert!(out.map.right[36..39]
            .iter()
            .all(|&r| r != align::Reason::Matched));
        assert!(out.map.pairs.len() >= 40);
    }

    #[test]
    fn rate_map_accepts_individually_rounded_delivery_ticks_only_with_picture_evidence() {
        // Quantizing the timestamps to milliseconds before resampling shifts
        // the position of a repeated picture by one tick in some cycles.
        let ts: Vec<i64> = (0..24).map(|i| ((i * 1000 + 12) / 24) * 1000).collect();
        let tf: Vec<i64> = (0..30).map(|j| (j * 1000000 + 15) / 30).collect();
        let slow: Vec<_> = (1..=24).map(|i| i * 3).collect();
        let mut fast = Vec::new();
        for (i, &t) in ts.iter().enumerate() {
            let stop = ts.get(i + 1).copied().unwrap_or(1000000);
            for _ in (t * 30 + 500000) / 1000000..(stop * 30 + 500000) / 1000000 {
                fast.push(slow[i]);
            }
        }
        let (a, b) = (cards(&slow), cards(&fast));
        let mut out = locks(24, 30, &[]);
        crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16);
        assert_eq!(out.map.pairs.len(), 30);
        assert!(out.map.pairs.iter().all(|&(i, j, _)| slow[i] == fast[j]));
        fast[10] = 0;
        let mut edit = locks(24, 30, &[]);
        crate::rate_path::recover([&a, &cards(&fast)], [&ts, &tf], &mut edit.map, 8, 16);
        assert_ne!(edit.map.right[10], align::Reason::Matched);
    }

    #[test]
    fn rate_map_preserves_warnings_and_requires_consistent_clocks() {
        let slow: Vec<_> = (1..=12).map(|v| 5 * v).collect();
        let fast: Vec<_> = slow.iter().flat_map(|&v| [v, v]).collect();
        let (a, b) = (cards(&slow), cards(&fast));
        let ts: Vec<_> = (0..12).map(|i| i * 40000).collect();
        let mut tf: Vec<_> = (0..24).map(|i| i * 20000).collect();
        let mut out = locks(12, 24, &[(1, 3)]);
        out.map.right[10] = align::Reason::ChromaConflict;
        tf[7] += 5000;
        assert!(crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16).is_empty());
        assert_eq!(out.map.pairs, [(1, 3, 0)]);
        tf[7] -= 5000;
        crate::rate_path::recover([&a, &b], [&ts, &tf], &mut out.map, 8, 16);
        assert_eq!(out.map.right[10], align::Reason::ChromaConflict);
        assert_eq!(out.map.pairs.len(), 22);
        let mut out = locks(12, 24, &[]);
        let slate = cards(&[6; 24]);
        assert!(
            crate::rate_path::recover([&a, &slate], [&ts, &tf], &mut out.map, 8, 16).is_empty()
        );
    }

    #[test]
    fn repeated_pictures_follow_equal_runs_and_relative_clocks_only() {
        let clip = cards(&[0, 0, 0, 20, 20, 0, 0]);
        let t = [0, 40, 80, 120, 160, 200, 240];
        let u = t.map(|time| time + 1032);
        let mut out = locks(7, 7, &[(3, 3)]);
        let spans = crate::repeat_runs::scan([&clip, &clip], [&t, &u], &mut out.map);
        assert_eq!(spans.len(), 3);
        assert_eq!(spans[1].left, [3, 5]);
        assert_eq!(out.map.resolved_left, [0, 1, 2, 4, 5, 6]);
        assert!(out
            .map
            .pairs
            .iter()
            .enumerate()
            .all(|(i, &xy)| xy == (i, i, 0)));
        let mut bad_clock = u;
        bad_clock[4] += 1;
        let mut off = locks(7, 7, &[]);
        crate::repeat_runs::scan([&clip, &clip], [&t, &bad_clock], &mut off.map);
        assert!(off.map.pairs.is_empty());
        off.map.right[4] = align::Reason::ChromaConflict;
        crate::repeat_runs::scan([&clip, &clip], [&t, &u], &mut off.map);
        assert!(off.map.pairs.is_empty());
        let mut prior = locks(7, 7, &[(0, 1)]);
        assert!(crate::repeat_runs::scan([&clip, &clip], [&t, &u], &mut prior.map).is_empty());
        assert_eq!(prior.map.pairs, [(0, 1, 0)]);
    }

    #[test]
    fn a_longer_hold_has_a_span_but_no_guessed_insert_position() {
        let a = cards(&[2, 5, 7, 8, 9]);
        let b = cards(&[2, 5, 7, 7, 7, 7, 8, 9]);
        let t = [0, 40, 80, 120, 160];
        let u = [0, 40, 80, 120, 160, 200, 240, 280];
        let mut out = locks(5, 8, &[(1, 1), (3, 6)]);
        let spans = crate::repeat_runs::scan([&a, &b], [&t, &u], &mut out.map);
        assert_eq!(
            spans,
            [crate::repeat_runs::Hold {
                left: [2, 3],
                right: [2, 6]
            }]
        );
        assert_eq!(out.map.pairs, [(1, 1, 0), (3, 6, 0)]);
        let mut back = locks(8, 5, &[(1, 1), (6, 3)]);
        let reverse = crate::repeat_runs::scan([&b, &a], [&u, &t], &mut back.map);
        assert_eq!(reverse[0].left, spans[0].right);
        assert_eq!(back.map.pairs.len(), 2);
    }

    #[test]
    fn constant_slates_and_different_transitions_are_not_anchors() {
        let t = [0, 40, 80, 120, 160];
        let mut out = locks(5, 5, &[]);
        let a = cards(&[3; 5]);
        let b = cards(&[3, 3, 12, 3, 3]);
        let c = color_cards([(3, 3), (3, 3), (12, 13), (3, 3), (3, 3)]);
        for (x, y) in [(&a, &a), (&a, &b), (&b, &c)] {
            assert!(crate::repeat_runs::scan([x, y], [&t, &t], &mut out.map).is_empty());
            assert!(out.map.pairs.is_empty());
        }
        let mut flash = cards(&[3, 3, 12, 3, 3]);
        flash.clip.hashes[2] = None;
        out.map.left[2] = align::Reason::Flat;
        out.map.right[2] = align::Reason::Flat;
        crate::repeat_runs::scan([&flash, &flash], [&t, &t], &mut out.map);
        assert_eq!(out.map.resolved_left, [0, 1, 3, 4]);
        assert_eq!(out.map.left[2], align::Reason::Flat);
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
    fn three_picture_gap_requires_reciprocal_winners_and_stable_time() {
        let ids = [0, 10, 12, 14, 20];
        let a = cards(&ids);
        let t = [0, 40, 80, 120, 160];
        for (other, clock, accept) in [
            ([0, 10, 12, 15, 20], t, true),
            ([0, 11, 12, 14, 20], t, false), // tied with another interior ID
            ([0, 12, 13, 14, 20], t, false), // closer to a different ID
            ([0, 10, 10, 14, 20], t, false),
            ([0, 12, 10, 14, 20], t, false),
            (ids, [0, 40, 80, 80, 160], false),
            (ids, [0, 40, 80, 120, 170], false),
        ] {
            let b = cards(&other);
            for (clips, clocks) in [([&a, &b], [&t, &clock]), ([&b, &a], [&clock, &t])] {
                let mut out = locks(5, 5, &[(0, 0), (4, 4)]);
                confirm_order(clips, clocks.map(|ts| ts.as_slice()), 20, 4, &mut out);
                let want = if accept { &[1, 2, 3][..] } else { &[] };
                assert_eq!(out.map.resolved_left, want, "{other:?} {clock:?}");
                assert_eq!(out.map.pairs.len(), 2 + want.len());
                assert!(out.map.pairs.iter().all(|&(i, j, _)| i == j));
            }
        }
    }

    #[test]
    fn three_picture_gap_does_not_change_a_neighboring_spike_check() {
        let ids: Vec<u8> = (0..12).map(|i| 5 * i).collect();
        let mut other = ids.clone();
        // The last eight pictures have a median peak of one. Joining
        // four exact pictures lowers it to zero and would veto ID 9.
        for id in &mut other[8..] {
            *id += 1;
        }
        other[9] += 1;
        let t: Vec<i64> = (0..12).map(|i| i * 40).collect();
        let anchors = [0, 4, 5, 6, 7, 8, 10, 11].map(|i| (i, i));
        let mut out = locks(12, 12, &anchors);
        confirm_order([&cards(&ids), &cards(&other)], [&t, &t], 20, 4, &mut out);
        assert_eq!(out.map.resolved_left, [1, 2, 3, 9]);
    }

    #[test]
    fn three_picture_gap_keeps_the_whole_interval_open_on_a_veto() {
        use align::Reason::{Ambiguous, ChromaConflict};
        let ids = [0, 10, 12, 14, 20];
        let a = cards(&ids);
        let mut b = cards(&ids);
        let t = [0, 40, 80, 120, 160];
        let hash = a.clip.hashes[2].unwrap();
        for (other, reason) in [
            (None, Ambiguous),
            (Some(hash ^ ((1 << 21) - 1)), Ambiguous),
            (Some(hash), ChromaConflict),
        ] {
            b.clip.hashes[2] = other;
            let mut out = locks(5, 5, &[(0, 0), (4, 4)]);
            out.map.right[2] = reason;
            confirm_order([&a, &b], [&t, &t], 20, 4, &mut out);
            assert_eq!(out.map.pairs, [(0, 0, 0), (4, 4, 0)]);
            assert_eq!(out.map.right[2], reason);
            assert!(out.map.resolved_left.is_empty());
        }
    }

    #[test]
    fn three_picture_gap_rejects_a_cheaper_cycle_even_when_every_swap_loses() {
        // In units of one plane, the diagonal costs 17, each swap costs 19
        // and assigning the interior pictures in order 3, 1, 2 costs 15.
        let a = color_cards([(0, 0), (10, 10), (10, 11), (11, 11), (20, 20)]);
        let b = color_cards([(0, 0), (10, 12), (12, 13), (13, 10), (20, 20)]);
        let t = [0, 40, 80, 120, 160];
        for clips in [[&a, &b], [&b, &a]] {
            let mut out = locks(5, 5, &[(0, 0), (4, 4)]);
            confirm_order(clips, [&t, &t], 20, 4, &mut out);
            assert_eq!(out.map.pairs, [(0, 0, 0), (4, 4, 0)]);
        }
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
    fn recovered_neighbors_complete_a_short_lock_in_either_direction() {
        let ids: Vec<_> = (0..14).map(|i| i * 5).collect();
        let mut shifted = vec![71, 76];
        shifted.extend_from_slice(&ids);
        let (a, b) = (cards(&ids), cards(&shifted));
        let t: Vec<i64> = (0..16).map(|i| i * 40).collect();
        for bounds in [[0, 1, 2, 3, 8, 9], [4, 5, 10, 11, 12, 13]] {
            let anchors: Vec<_> = bounds.iter().map(|&i| (i, i + 2)).collect();
            let mut out = locks(14, 16, &anchors);
            confirm_order([&a, &b], [&t[..14], &t], 8, 4, &mut out);
            assert_eq!(
                out.map.pairs,
                (0..14).map(|i| (i, i + 2, 0)).collect::<Vec<_>>()
            );
            assert_eq!(out.map.resolved_left.len(), 8);

            let mut blocked = locks(14, 16, &anchors);
            blocked.map.right[8] = align::Reason::ChromaConflict;
            confirm_order([&a, &b], [&t[..14], &t], 8, 4, &mut blocked);
            assert_eq!(blocked.map.pairs.len(), anchors.len());
        }
    }

    #[test]
    fn shifted_run_requires_independent_picture_and_time_evidence() {
        let ids: Vec<_> = (0..16).map(|i| i * 4).collect();
        let mut edit = ids.clone();
        edit.splice(4..4, [70, 72]);
        let t: Vec<i64> = (0..18).map(|i| i * 40).collect();
        let anchors: Vec<_> = (0..4).map(|i| (i, i)).collect();
        let a = cards(&ids);
        for reverse in [false, true] {
            let check = |other: &[u8], times: &[i64]| {
                let b = cards(other);
                let [x, y] = if reverse { [&b, &a] } else { [&a, &b] };
                let ts = if reverse {
                    [times, &t[..16]]
                } else {
                    [&t[..16], times]
                };
                let mut out = locks(x.colors.len(), y.colors.len(), &anchors);
                confirm_order([x, y], ts, 8, 4, &mut out);
                out.map.pairs
            };
            let expected: Vec<_> = (0..16)
                .map(|i| {
                    let j = if i < 4 { i } else { i + 2 };
                    if reverse {
                        (j, i, 0)
                    } else {
                        (i, j, 0)
                    }
                })
                .collect();
            assert_eq!(check(&edit, &t), expected);
            let mut repeated = edit.clone();
            repeated[12] = repeated[11];
            assert_eq!(check(&repeated, &t).len(), 4);
            let mut jump = t.clone();
            jump[12] += 40;
            assert_eq!(check(&edit, &jump).len(), 4);
            let unrelated = [70; 18];
            assert_eq!(check(&unrelated, &t).len(), 4);
        }
    }

    #[test]
    fn a_short_remnant_needs_two_locks_and_a_unique_side() {
        let a = cards(&[0, 5, 10, 15, 20, 25, 30, 35, 40]);
        let t: Vec<i64> = (0..11).map(|i| i * 40).collect();
        let anchors = [
            (0, 0),
            (1, 1),
            (2, 2),
            (3, 3),
            (5, 7),
            (6, 8),
            (7, 9),
            (8, 10),
        ];
        for (extra, expected) in [
            ([20, 60, 70], Some(4)),
            ([60, 70, 20], Some(6)),
            ([20, 60, 20], None),
            ([60, 20, 70], None),
        ] {
            let mut ids = [0, 5, 10, 15, 0, 0, 0, 25, 30, 35, 40];
            ids[4..7].copy_from_slice(&extra);
            let mut out = locks(9, 11, &anchors);
            confirm_order([&a, &cards(&ids)], [&t[..9], &t], 8, 4, &mut out);
            assert_eq!(
                out.map.pairs.iter().find(|p| p.0 == 4).map(|p| p.1),
                expected
            );
        }
    }

    #[test]
    fn no_lock_requires_unambiguous_picture_evidence_across_the_entire_file() {
        let ids: Vec<u8> = (0..12).map(|i| 6 * i).collect();
        let a = cards(&ids);
        let t: Vec<i64> = (0..12).map(|i| i * 40).collect();
        let check = |other: &[u8], times: &[i64]| {
            let mut out = locks(ids.len(), other.len(), &[]);
            confirm_order([&a, &cards(other)], [&t, times], 8, 4, &mut out);
            out.map.pairs
        };
        let other: Vec<u8> = ids.iter().map(|i| i + 1).collect();
        assert_eq!(
            check(&other, &t),
            (0..12).map(|i| (i, i, 0)).collect::<Vec<_>>()
        );
        let mut pts = t.clone();
        pts[8] += 31;
        assert!(check(&other, &pts).is_empty());
        assert!(check(&other[..11], &t[..11]).is_empty());
        let mut repeat = other.clone();
        repeat[11] = repeat[0];
        assert!(check(&repeat, &t).is_empty());
        let mut cut = other.clone();
        cut[4] = 75;
        assert!(check(&cut, &t).is_empty());
        let mut close = ids.clone();
        close[11] = 2;
        let c = cards(&close);
        let d = cards(&close.iter().map(|n| n + 1).collect::<Vec<_>>());
        let mut out = locks(12, 12, &[]);
        confirm_order([&c, &d], [&t, &t], 8, 4, &mut out);
        assert!(out.map.pairs.is_empty());
        out.map.right[2] = align::Reason::ChromaConflict;
        confirm_order([&a, &a], [&t, &t], 8, 4, &mut out);
        assert!(out.map.pairs.is_empty());
    }

    #[test]
    fn spiking_picture_cannot_leave_fragments_of_an_unverified_lock() {
        let a = cards(&[0, 6, 12, 18, 24, 30, 36, 42]);
        let b = cards(&[0, 7, 12, 18, 24, 30, 36, 42]);
        let t: Vec<i64> = (0..8).map(|i| i * 40).collect();
        let mut out = locks(8, 8, &[]);
        confirm_order([&a, &b], [&t, &t], 8, 4, &mut out);
        assert!(out.map.pairs.is_empty());
        assert!(out.map.resolved_left.is_empty());
        let b = cards(&[0, 6, 12, 18, 70, 72, 24, 31, 36, 42, 48, 54, 60, 66]);
        let a = cards(&[0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66]);
        let t: Vec<i64> = (0..14).map(|i| i * 40).collect();
        let mut out = locks(12, 14, &[(0, 0), (1, 1), (2, 2), (3, 3)]);
        confirm_order([&a, &b], [&t[..12], &t], 8, 4, &mut out);
        assert_eq!(out.map.pairs, [(0, 0, 0), (1, 1, 0), (2, 2, 0), (3, 3, 0)]);
        assert!(out.map.resolved_left.is_empty());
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
            holds: Vec::new(),
            map: retry,
            context: vec![],
            detail: vec![1, 2],
            recovered: vec![1, 3],
            picked: vec![],
            overlay: None,
            review: None,
        };
        screen_spikes(&mut out, &[false, true, false, true], &[], &[], 1);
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

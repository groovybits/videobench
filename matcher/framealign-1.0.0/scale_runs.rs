//! Cross-check compressed file runs at two spatial scales and in the
//! original thumbnail sequence. Never adjust the pictures used for scoring.
use crate::{
    align::{Alignment, Reason},
    features::{Prepared, MAX_COMPARISONS},
    hash::SIDE,
    recovery::RUN,
    refine,
};
use std::collections::HashSet;
const PLANE: usize = SIDE * SIDE;
const SIZE: usize = 3 * PLANE;
const WINDOW: usize = 32;

fn frame(c: &Prepared, i: usize) -> &[u8] {
    &c.thumbnails[i * SIZE..(i + 1) * SIZE]
}

fn cost(x: &[u8], y: &[u8]) -> u32 {
    x.iter()
        .zip(y)
        .map(|(p, q)| u32::from(p.abs_diff(*q)).pow(2))
        .sum()
}

// Keep sums rather than rounding means. One grid uses 2x2 blocks, the
// other 4x4. Both include the original chroma planes.
struct View {
    fine: Vec<u16>,
    coarse: Vec<u16>,
}

impl View {
    fn new(frame: &[u8]) -> Self {
        let mut fine = Vec::with_capacity(SIZE / 4);
        let mut coarse = Vec::with_capacity(SIZE / 16);
        for plane in frame.chunks_exact(PLANE) {
            let grid = refine::pool(plane.try_into().unwrap());
            fine.extend_from_slice(&grid);
            for rows in grid.chunks_exact(SIDE) {
                for col in (0..SIDE / 2).step_by(2) {
                    coarse.push(
                        rows[col] + rows[col + 1] + rows[col + SIDE / 2] + rows[col + SIDE / 2 + 1],
                    );
                }
            }
        }
        Self { fine, coarse }
    }

    fn error(&self, other: &Self) -> [u64; 2] {
        let dist = |a: &[u16], b: &[u16]| {
            a.iter()
                .zip(b)
                .map(|(p, q)| u64::from(p.abs_diff(*q)).pow(2))
                .sum()
        };
        [
            dist(&self.fine, &other.fine),
            dist(&self.coarse, &other.coarse),
        ]
    }
}

// RMS of the block means must stay within three levels on the fine
// grid and two on the coarse grid for every admitted picture.
fn close(error: [u64; 2]) -> bool {
    error[0] <= (9 * 4 * SIZE) as u64 && error[1] <= (4 * 16 * SIZE) as u64
}

// Rank all possible windows of the other recording, including previously
// claimed positions. Reuse individual picture errors across overlaps.
fn distinct(a: &Prepared, b: &Prepared, l: usize, r: usize, len: usize) -> bool {
    let m = b.clip.hashes.len();
    let mut errors = vec![0u32; len * m];
    for (k, row) in errors.chunks_exact_mut(m).enumerate() {
        let x = frame(a, l + k);
        for (j, item) in row.iter_mut().enumerate() {
            *item = cost(x, frame(b, j));
        }
    }
    for i in 0..=len - WINDOW {
        let sum = |j: usize| {
            (0..WINDOW)
                .map(|k| u64::from(errors[(i + k) * m + j + k]))
                .sum::<u64>()
        };
        // Require a lead greater than one average picture of error.
        let best = sum(r + i);
        let limit = best + best / WINDOW as u64;
        if (0..=m - WINDOW).any(|j| j != r + i && sum(j) <= limit) {
            return false;
        }
    }
    true
}

fn nearby(c: &Prepared, start: usize, len: usize, radius: usize) -> (usize, Vec<View>) {
    let origin = start.saturating_sub(radius);
    let stop = (start + len + radius).min(c.clip.hashes.len());
    (
        start - origin,
        (origin..stop).map(|i| View::new(frame(c, i))).collect(),
    )
}

fn beats_neighbors(
    src: &View,
    others: &[View],
    index: usize,
    radius: usize,
    best: [u64; 2],
) -> bool {
    (index.saturating_sub(radius)..(index + radius + 1).min(others.len())).all(|k| {
        if k == index {
            return true;
        }
        let rival = src.error(&others[k]);
        rival[0] > best[0] && rival[1] > best[1]
    })
}

fn unique(c: &Prepared) -> Vec<bool> {
    let mut seen = HashSet::new();
    let mut repeated = HashSet::new();
    for &sig in &c.signatures {
        if !seen.insert(sig) {
            repeated.insert(sig);
        }
    }
    c.signatures.iter().map(|s| !repeated.contains(s)).collect()
}

// A short interval cannot supply a full sequence of WINDOW pictures.
// Compare the center of each smaller window relative to its own local
// mean. A persistent encoding difference cancels in this view. Also
// compare the original windows, so similar motion alone cannot win.
const SPAN: usize = 2 * RUN + 1;

fn residual(c: &Prepared, start: usize) -> Vec<i16> {
    // Keep sums. Each signed value is bounded by (SPAN - 1) * 255.
    let mut out: Vec<_> = frame(c, start + RUN)
        .iter()
        .map(|&p| i16::from(p) * SPAN as i16)
        .collect();
    for i in start..start + SPAN {
        for (value, &p) in out.iter_mut().zip(frame(c, i)) {
            *value -= i16::from(p);
        }
    }
    out
}

fn centered_winner(a: &Prepared, b: &Prepared, i: usize, j: usize, radius: usize) -> bool {
    let spatial = View::new(frame(a, i)).error(&View::new(frame(b, j)));
    if !close(spatial) {
        return false;
    }
    // The surrounding motion must not conceal an exchanged or held center.
    // Check the original pixels before subtracting the local means.
    let raw_cost = |p, q| cost(frame(a, p), frame(b, q));
    for (p, q) in [(i - 1, j - 1), (i + 1, j + 1)] {
        if raw_cost(i, q) + raw_cost(p, j) <= raw_cost(i, j) + raw_cost(p, q) {
            return false;
        }
    }
    let (l, r) = (i - RUN, j - RUN);
    let (x, y) = (residual(a, l), residual(b, r));
    let energy = |v: &[i16]| v.iter().map(|&p| i64::from(p).pow(2)).sum::<i64>();
    let diff = |x: &[i16], y: &[i16]| {
        x.iter()
            .zip(y)
            .map(|(&p, &q)| i64::from(p - q).pow(2))
            .sum::<i64>()
    };
    let (ex, ey, best) = (energy(&x), energy(&y), diff(&x, &y));
    // Require motion on both sides, close agreement on its direction
    // and amplitude, and an RMS residual error of at most two levels.
    let limit = (4 * SIZE * SPAN * SPAN) as i64;
    if ex.min(ey) < limit || best > limit || 10 * best > ex + ey {
        return false;
    }
    let window_cost = |p, q| {
        (0..SPAN)
            .map(|k| u64::from(cost(frame(a, p + k), frame(b, q + k))))
            .sum::<u64>()
    };
    let raw = window_cost(l, r);
    let rival_limit = raw + raw / SPAN as u64;
    let starts = |c: &Prepared, s: usize| {
        s.saturating_sub(radius)..=(s + radius).min(c.clip.hashes.len() - SPAN)
    };
    starts(a, l)
        .all(|p| p == l || (diff(&residual(a, p), &y) > best && window_cost(p, r) > rival_limit))
        && starts(b, r).all(|q| {
            q == r || (diff(&x, &residual(b, q)) > best && window_cost(l, q) > rival_limit)
        })
}

// A quiet shot can be unique as a sequence even when a single
// thumbnail is closer to its neighbor. Compare actual pixel changes.
// A positive dot product means exchanging the two pictures would
// increase error. Require several agreeing samples, not a lone speck.
fn ordered_change(a: &[u8], b: &[u8], x: &[u8], y: &[u8], same_phase: bool) -> bool {
    // A single crossed pair beating both proposed pairs can indicate a
    // local slip even when the entire window still ranks first.
    if cost(a, y).min(cost(x, b)) < cost(a, b).min(cost(x, y)) {
        return false;
    }
    let (mut agree, mut disagree, mut dot, mut energy) = (0, 0, 0i64, 0i64);
    for ((&p, &q), (&u, &v)) in a.iter().zip(b).zip(x.iter().zip(y)) {
        let dx = i64::from(p) - i64::from(u);
        let dy = i64::from(q) - i64::from(v);
        agree += usize::from(dx * dy > 0);
        disagree += usize::from(dx * dy < 0);
        dot += dx * dy;
        energy += dx * dx + dy * dy;
    }
    // On alternating fields, compare changes across a complete cycle
    // as well. The common motion must explain at least half the energy.
    agree >= RUN && agree > disagree && dot > 0 && (!same_phase || 4 * dot >= energy)
}

// Only extend an existing lock into an equal, open file end. The
// input run has already passed the hash, uniqueness and clock checks.
fn quiet_edge(
    [a, b]: [&Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    run: &[(usize, usize, u32)],
    tail: bool,
) -> usize {
    let (l, r, _) = run[0];
    let len = run.len();
    let (u, v) = (l + len, r + len);
    let steady = |t: &[i64], start: usize, stop: usize| {
        let times = if tail {
            &t[start - RUN..stop]
        } else {
            &t[start..stop + RUN]
        };
        let step = i128::from(times[1]) - i128::from(times[0]);
        times.windows(2).all(|w| {
            let delta = i128::from(w[1]) - i128::from(w[0]);
            4 * (delta - step).abs() < step
        })
    };
    // Require at most one level RMS error in the original three planes
    // and a unique winner for every overlapping window in both files.
    if !steady(ta, l, u)
        || !steady(tb, r, v)
        || run
            .iter()
            .any(|&(i, j, _)| cost(frame(a, i), frame(b, j)) > SIZE as u32)
        || !distinct(a, b, l, r, len)
        || !distinct(b, a, r, l, len)
    {
        return 0;
    }
    // Demand support on both sides. Stop at the first uncertain
    // change. Later pictures cannot inherit the lock through it.
    let mut count = 0;
    for k in 0..len - 2 {
        let (i, j, _) = run[if tail { k } else { len - 1 - k }];
        let check =
            |p, q, phase| ordered_change(frame(a, i), frame(b, j), frame(a, p), frame(b, q), phase);
        if !check(i - 1, j - 1, false)
            || !check(i + 1, j + 1, false)
            || !check(i - 2, j - 2, true)
            || !check(i + 2, j + 2, true)
        {
            break;
        }
        count += 1;
    }
    count
}

// Called only for validated, bounded file thumbnails and increasing clocks.
pub(super) fn recover(
    [a, b]: [&Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    map: &mut Alignment,
    cutoff: u32,
    radius: usize,
) {
    if a.signatures.len() != ta.len()
        || b.signatures.len() != tb.len()
        || map.pairs.len() < RUN
        || radius == 0
    {
        return;
    }
    let pairs = &map.pairs;
    let locked = |pos: usize| {
        pairs.get(pos..pos + RUN).is_some_and(|seq| {
            seq.windows(2)
                .all(|w| w[0].0 + 1 == w[1].0 && w[0].1 + 1 == w[1].1)
        })
    };
    let mut budget = MAX_COMPARISONS / SIZE;
    // Keep short intervals from consuming the long-window budget.
    let mut short_budget = MAX_COMPARISONS / SIZE;
    let mut uniqueness = None;
    let mut proposals = vec![];
    let radius = radius.max(RUN).min(ta.len().max(tb.len()));
    'gap: for pos in 0..=pairs.len() {
        let (l, r) = pos
            .checked_sub(1)
            .map_or((0, 0), |k| (pairs[k].0 + 1, pairs[k].1 + 1));
        let (u, v) = pairs.get(pos).map_or((ta.len(), tb.len()), |p| (p.0, p.1));
        let len = u.saturating_sub(l);
        // A lock supplies the interval to inspect, never the decision.
        let before = pos.checked_sub(RUN).is_some_and(locked);
        let after = locked(pos);
        if len < RUN || len != v.saturating_sub(r) || !(before || after) {
            continue;
        }
        let short = len < WINDOW;
        let (remaining, work) = if short {
            // Use only complete windows within the interval and its
            // verified flanks. Never extrapolate beyond the file edges.
            let support = len + RUN * (usize::from(before) + usize::from(after));
            if support < SPAN + RUN - 1 {
                continue;
            }
            // Bound comparisons of the original and centered samples in
            // both directions. Include the center and its adjacent swaps.
            (&mut short_budget, len * (4 * radius + 2) * (2 * SPAN + 4))
        } else {
            (&mut budget, len * (ta.len() + tb.len() + 2 * radius))
        };
        if work > *remaining {
            continue;
        }
        *remaining -= work;
        let (ua, ub) = uniqueness.get_or_insert_with(|| (unique(a), unique(b)));
        let mut run = Vec::with_capacity(len);
        let open = |r| matches!(r, Reason::Distant | Reason::Ambiguous);
        let offset = |i: usize, j: usize| i128::from(ta[i]) - i128::from(tb[j]);
        let step = (i128::from(ta[l + 1]) - i128::from(ta[l]))
            .min(i128::from(tb[r + 1]) - i128::from(tb[r]));
        if (before && 4 * (offset(l - 1, r - 1) - offset(l, r)).abs() >= step)
            || (after && 4 * (offset(u, v) - offset(l, r)).abs() >= step)
        {
            continue;
        }
        for k in 0..len {
            let (i, j) = (l + k, r + k);
            let (Some(x), Some(y)) = (a.clip.hashes[i], b.clip.hashes[j]) else {
                continue 'gap;
            };
            let bits = (x ^ y).count_ones();
            if bits > cutoff || !ua[i] || !ub[j] || !open(map.left[i]) || !open(map.right[j]) {
                continue 'gap;
            }
            if k > 0 {
                let step = (i128::from(ta[i]) - i128::from(ta[i - 1]))
                    .min(i128::from(tb[j]) - i128::from(tb[j - 1]));
                if 4 * (offset(i, j) - offset(l, r)).abs() >= step {
                    continue 'gap;
                }
            }
            run.push((i, j, bits));
        }
        if short {
            let first = if before { 0 } else { RUN };
            let end = if after { len } else { len - RUN };
            let supported = &run[first..end];
            if supported
                .iter()
                .all(|&(i, j, _)| centered_winner(a, b, i, j, radius))
            {
                proposals.extend_from_slice(supported);
            }
            continue;
        }
        // Keep the quiet check separate from the high-motion path.
        if run.iter().skip(1).any(|&(i, j, _)| {
            cost(frame(a, i), frame(a, i - 1)).min(cost(frame(b, j), frame(b, j - 1)))
                < (4 * SIZE) as u32
        }) {
            if (pos == 0 || pos == pairs.len())
                && run.iter().all(|&(i, j, _)| {
                    map.left[i] == Reason::Ambiguous && map.right[j] == Reason::Ambiguous
                })
            {
                let n = quiet_edge([a, b], [ta, tb], &run, before);
                if n >= RUN {
                    proposals.extend_from_slice(if before { &run[..n] } else { &run[len - n..] });
                }
            }
            continue;
        }
        let (p, x) = nearby(a, l, len, radius);
        let (q, y) = nearby(b, r, len, radius);
        for k in 0..len {
            let (first, second) = (&x[p + k], &y[q + k]);
            let best = first.error(second);
            if !close(best)
                || !beats_neighbors(first, &y, q + k, radius, best)
                || !beats_neighbors(second, &x, p + k, radius, best)
            {
                continue 'gap;
            }
        }
        if distinct(a, b, l, r, len) && distinct(b, a, r, l, len) {
            proposals.extend(run);
        }
    }
    if !proposals.is_empty() {
        let accepted = map.merge_program(&proposals);
        map.resolved_left
            .extend(accepted.into_iter().map(|pair| pair[0]));
        map.resolved_left.sort_unstable();
    }
}

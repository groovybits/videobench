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
        if len < WINDOW || len != v.saturating_sub(r) || !(before || after) {
            continue;
        }
        let work = len * (ta.len() + tb.len() + 2 * radius);
        if work > budget {
            continue;
        }
        budget -= work;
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
                if 4 * (offset(i, j) - offset(l, r)).abs() >= step
                    || cost(frame(a, i), frame(a, i - 1)).min(cost(frame(b, j), frame(b, j - 1)))
                        < (4 * SIZE) as u32
                {
                    continue 'gap;
                }
            }
            run.push((i, j, bits));
        }
        let (p, x) = nearby(a, l, len, radius);
        let (q, y) = nearby(b, r, len, radius);
        for k in 0..len {
            let (first, second) = (&x[p + k], &y[q + k]);
            let best = first.error(second);
            // RMS of the block means must stay within three levels on
            // the fine grid and two on the coarse grid for every picture.
            if best[0] > (9 * 4 * SIZE) as u64
                || best[1] > (4 * 16 * SIZE) as u64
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

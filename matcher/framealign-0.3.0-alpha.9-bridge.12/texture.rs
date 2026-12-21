//! An opt-in fallback for fine moving patterns that are weak in the low DCT band.
//! Compare all alternatives in a bounded strip and require a reciprocal run.
use crate::align::{Alignment, Reason};
use crate::refine::{Clip, Grid};
use std::collections::HashSet;

const PIXELS: u32 = 1024;
const RUN: usize = 4;

fn contrast(grid: &Grid) -> bool {
    let n = grid.len() as i64;
    let (sum, square) = grid.iter().fold((0i64, 0i64), |(s, q), &x| {
        let v = i64::from(x);
        (s + v, q + v * v)
    });
    // A grid value sums four luma samples.
    n * square - sum * sum >= n * n * (4 * 20) * (4 * 20)
}

#[derive(Clone, Copy)]
struct Candidate {
    index: usize,
    best: u32,
    other: u32,
}
impl Candidate {
    const EMPTY: Self = Self {
        index: 0,
        best: u32::MAX,
        other: u32::MAX,
    };
    fn add(&mut self, index: usize, score: u32) {
        if score < self.best {
            self.other = self.best;
            self.best = score;
            self.index = index;
        } else {
            self.other = self.other.min(score);
        }
    }
    fn clear(&self, masked: bool) -> bool {
        // Masking loses information. Require a much smaller residual
        // and use all the visible area when evaluating the runner-up.
        if masked {
            return self.best <= PIXELS * 3 / 2
                && self.other != u32::MAX
                && self.other >= 3 * PIXELS
                && self.other >= 3 * self.best;
        }
        self.best <= 6 * PIXELS
            && self.other != u32::MAX
            && self.other >= 12 * PIXELS
            && self.other >= 3 * self.best
    }
}

// A residual that points along motion is unsafe even if the pair is far
// better than all alternatives. Use a symmetric, mean-free derivative.
fn fractional(a: &[Grid], b: &[Grid], i: usize, j: usize) -> bool {
    if i == 0 || j == 0 || i + 1 >= a.len() || j + 1 >= b.len() {
        return false;
    }
    let (mut x, mut y, mut xy, mut yy) = (0i64, 0i64, 0i64, 0i64);
    for k in 0..256 {
        let e = i64::from(b[j][k]) - i64::from(a[i][k]);
        let d = i64::from(a[i + 1][k]) + i64::from(b[j + 1][k])
            - i64::from(a[i - 1][k])
            - i64::from(b[j - 1][k]);
        x += e;
        y += d;
        xy += e * d;
        yy += d * d;
    }
    // The derivative spans two frames from two streams. Veto offsets
    // of a tenth of a frame or larger, including degenerate motion.
    40 * (256 * xy - x * y).abs() >= 256 * yy - y * y
}

// Find a small, steady patch in only one input. Infer the region from
// temporal variation before looking up any candidate frame correspondences.
fn stationary(a: &[Grid], b: &[Grid]) -> Option<[usize; 4]> {
    if a.len().min(b.len()) < 32 {
        return None;
    }
    let variance = |frames: &[Grid], k: usize| {
        let n = frames.len() as f64;
        let (sum, sq) = frames.iter().fold((0., 0.), |(s, q), g| {
            let v = f64::from(g[k]) * 0.25;
            (s + v, q + v * v)
        });
        sq / n - (sum / n).powi(2)
    };
    let (mut x, mut y, mut r, mut s, mut count) = (16, 16, 0, 0, 0);
    let mut side = None;
    for k in 0..256 {
        let left = variance(a, k);
        let right = variance(b, k);
        if left.min(right) > 16. || left.max(right) < 144. {
            continue;
        }
        let here = left < right;
        if side.is_some_and(|v| v != here) {
            return None;
        }
        side = Some(here);
        x = x.min(k % 16);
        y = y.min(k / 16);
        r = r.max(k % 16 + 1);
        s = s.max(k / 16 + 1);
        count += 1;
    }
    if count < 6 || 2 * count < (r - x) * (s - y) {
        return None;
    }
    let rect = [
        x.saturating_sub(1),
        y.saturating_sub(1),
        (r + 1).min(16),
        (s + 1).min(16),
    ];
    ((rect[2] - rect[0]) * (rect[3] - rect[1]) <= 48).then_some(rect)
}

fn cover(grids: &[Grid], [x, y, r, s]: [usize; 4]) -> Vec<Grid> {
    let mut out = grids.to_vec();
    for g in &mut out {
        for row in y..s {
            g[row * 16 + x..row * 16 + r].fill(4 * 128);
        }
    }
    out
}

fn repeats(grids: &[Grid]) -> HashSet<&Grid> {
    let mut seen = HashSet::new();
    grids.iter().filter(|&g| !seen.insert(g)).collect()
}

pub fn recover(
    a: &Clip,
    b: &Clip,
    map: &mut Alignment,
    search: usize,
    overlays: bool,
) -> Vec<usize> {
    let (n, m) = (a.grids.len(), b.grids.len());
    if n < RUN
        || m < RUN
        || n.min(m).saturating_mul((2 * search + 1).min(n.max(m)))
            > crate::features::MAX_COMPARISONS
    {
        return Vec::new();
    }
    let masked = overlays
        .then(|| stationary(&a.grids, &b.grids))
        .flatten()
        .map(|rect| (cover(&a.grids, rect), cover(&b.grids, rect)));
    let (aa, bb) = masked
        .as_ref()
        .map_or((&a.grids, &b.grids), |(x, y)| (x, y));
    let dup_a = repeats(aa);
    let dup_b = repeats(bb);
    let mut left = vec![Candidate::EMPTY; n];
    let mut right = vec![Candidate::EMPTY; m];
    for (i, x) in aa.iter().enumerate() {
        for j in i.saturating_sub(search)..(i + search + 1).min(m) {
            let error = x
                .iter()
                .zip(&bb[j])
                .map(|(x, y)| u32::from(x.abs_diff(*y)))
                .sum();
            left[i].add(j, error);
            right[j].add(i, error);
        }
    }
    let mut support = vec![None; n];
    for (i, c) in left.iter().enumerate() {
        let j = c.index;
        if c.clear(masked.is_some())
            && right[j].clear(masked.is_some())
            && !dup_a.contains(&aa[i])
            && !dup_b.contains(&bb[j])
            && right[j].index == i
            && i.abs_diff(j) < search
            && contrast(&aa[i])
            && contrast(&bb[j])
            && !fractional(aa, bb, i, j)
        {
            support[i] = Some(j);
        }
    }
    let mut confirmed = vec![false; n];
    for (start, run) in support.windows(RUN).enumerate() {
        if let Some(j) = run[0] {
            if run.iter().enumerate().all(|(k, v)| *v == Some(j + k)) {
                confirmed[start..start + RUN].fill(true);
            }
        }
    }
    // Respect the preexisting map. Reject both members of any crossing
    // between new proposals so that swapping inputs cannot select a winner.
    let mut additions = Vec::new();
    for (i, &ok) in confirmed.iter().enumerate() {
        if !ok {
            continue;
        }
        let j = left[i].index;
        if matches!(map.left[i], Reason::Matched | Reason::Conflict)
            || matches!(map.right[j], Reason::Matched | Reason::Conflict)
        {
            continue;
        }
        let pos = map.pairs.partition_point(|r| r.0 < i);
        if pos > 0 && map.pairs[pos - 1].1 >= j || pos < map.pairs.len() && map.pairs[pos].1 <= j {
            continue;
        }
        additions.push((i, j, (a.raw[i] ^ b.raw[j]).count_ones()));
    }
    let mut mask = vec![true; additions.len()];
    let mut hi = None;
    for (k, &(_, j, _)) in additions.iter().enumerate() {
        if hi.is_some_and(|x| x >= j) {
            mask[k] = false;
        }
        hi = hi.max(Some(j));
    }
    let mut lo = usize::MAX;
    for (k, &(_, j, _)) in additions.iter().enumerate().rev() {
        if j >= lo {
            mask[k] = false;
        }
        lo = lo.min(j);
    }
    let mut added = Vec::new();
    for ((i, j, d), ok) in additions.into_iter().zip(mask) {
        if !ok {
            continue;
        }
        map.left[i] = Reason::Matched;
        map.right[j] = Reason::Matched;
        map.pairs.push((i, j, d));
        added.push(i);
    }
    map.pairs.sort_unstable_by_key(|v| v.0);
    added
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steady_logo_requires_a_moving_background_on_only_one_side() {
        let a: Vec<Grid> = (0..50)
            .map(|i| std::array::from_fn(|k| ((i * 87 + k * 17) % 920) as u16))
            .collect();
        let mut b = a.clone();
        for g in &mut b {
            for y in 2..5 {
                g[16 * y + 7..16 * y + 10].fill(400);
            }
        }
        assert_eq!(stationary(&a, &b), Some([6, 1, 11, 6]));
        assert_eq!(stationary(&b, &a), stationary(&a, &b));
        assert_eq!(stationary(&b, &b), None);
        assert_eq!(stationary(&a[..12], &b[..12]), None);
    }

    #[test]
    fn ties_and_blank_grids_are_ineligible() {
        let mut c = Candidate::EMPTY;
        c.add(1, 0);
        c.add(4, 0);
        assert!(!c.clear(false) && !c.clear(true));
        assert!(!contrast(&[500; 256]));
        let grids = vec![[1; 256], [2; 256], [1; 256]];
        assert!(repeats(&grids).contains(&grids[0]));
    }
}

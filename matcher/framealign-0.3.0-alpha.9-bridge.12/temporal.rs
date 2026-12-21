//! Optional second pass for subtle motion. An offset has to win reciprocal
//! comparisons of whole motion sequences as well as pass local picture checks.
use crate::align::{Alignment, Reason};
use crate::hash::SIDE;
use crate::refine::{Clip, Grid};
use crate::window::repeats;

const LEN: usize = 13;
const CELLS: usize = SIDE * SIDE / 4;
// Each grid cell is the sum of four grayscale values.
const SCALE: f64 = (16 * CELLS) as f64;
const BLOCK_SCALE: f64 = SCALE * (LEN * LEN) as f64;

fn squared(x: &Grid, y: &Grid) -> u64 {
    x.iter()
        .zip(y)
        .map(|(&a, &b)| {
            let d = u32::from(a.abs_diff(b));
            u64::from(d * d)
        })
        .sum()
}

struct Block {
    sum: Grid,
    motion: f64,
    usable: bool,
}

// Center each cell over time. This suppresses fixed spatial differences
// between encodes while retaining the direction and magnitude of movement.
// A single change surrounded by a nearly static hold cannot establish
// phase. Count transitions with distributed motion or a distinct detail.
fn moving(a: &Grid, b: &Grid) -> bool {
    let mut total = 0u32;
    for (x, y) in a.iter().zip(b) {
        let step = x.abs_diff(*y);
        total += u32::from(step);
        if step >= 8 || total >= 96 {
            return true;
        }
    }
    false
}

fn blocks(clip: &Clip) -> Vec<Block> {
    let mask = repeats(clip);
    let active: Vec<_> = clip
        .grids
        .windows(2)
        .map(|w| moving(&w[0], &w[1]))
        .collect();
    clip.grids
        .windows(LEN)
        .enumerate()
        .map(|(start, frames)| {
            let mut sum = [0; CELLS];
            let mut energy = 0;
            for grid in frames {
                for (s, v) in sum.iter_mut().zip(grid) {
                    *s += *v;
                }
                energy += squared(grid, &[0; CELLS]);
            }
            let motion = (energy * LEN as u64 - squared(&sum, &[0; CELLS])) as f64 / BLOCK_SCALE;
            let usable = active[start..start + LEN - 1]
                .iter()
                .filter(|&&x| x)
                .count()
                >= LEN / 2
                && (start..start + LEN).all(|i| clip.hashes[i].is_some() && !mask[i].duplicate);
            Block {
                sum,
                motion,
                usable,
            }
        })
        .collect()
}

#[derive(Clone, Copy)]
struct Best {
    index: usize,
    first: f64,
    second: f64,
}
impl Best {
    const EMPTY: Self = Self {
        index: 0,
        first: f64::INFINITY,
        second: f64::INFINITY,
    };
    fn add(&mut self, index: usize, cost: f64) {
        if cost < self.first {
            self.second = self.first;
            self.first = cost;
            self.index = index;
        } else {
            self.second = self.second.min(cost);
        }
    }
    fn clear(self, margin: f64) -> bool {
        self.second.is_finite() && self.second - self.first >= margin
    }
}

#[derive(Default, Clone, Copy)]
struct Votes {
    index: Option<usize>,
    conflict: bool,
    aligned: bool,
    before: bool,
    after: bool,
}

impl Votes {
    fn add(&mut self, index: usize, k: usize, aligned: bool) {
        self.conflict |= self.index.is_some_and(|v| v != index);
        self.index = Some(index);
        // A fractional offset can contradict another block near an edit.
        // Keep its veto even though it cannot establish a match.
        self.aligned |= aligned;
        self.before |= aligned && k >= LEN - 3;
        self.after |= aligned && k <= 2;
    }
}

// A single swapped, frozen or missing picture can hide in a good block.
// Check the direction and energy of the transitions touching each picture.
fn transition(a: &[Grid], b: &[Grid]) -> bool {
    let (mut aa, mut ab, mut bb) = (0i64, 0i64, 0i64);
    for k in 0..CELLS {
        let x = i64::from(a[1][k]) - i64::from(a[0][k]);
        let y = i64::from(b[1][k]) - i64::from(b[0][k]);
        aa += x * x;
        bb += y * y;
        ab += x * y;
    }
    aa.min(bb) as f64 >= 0.01 * SCALE
        && aa.min(bb) * 3 >= aa.max(bb)
        && ab as f64 > 0.1 * ((aa * bb) as f64).sqrt()
}

// Compare four consecutive changes. Spatial quantization can raise the
// absolute error while preserving the direction and timing of motion.
fn motion_similarity(a: &[Grid], b: &[Grid]) -> f64 {
    let (mut cross, mut power) = (0_i64, 0_i64);
    for t in 0..4 {
        for k in 0..CELLS {
            let x = i64::from(a[t + 1][k]) - i64::from(a[t][k]);
            let y = i64::from(b[t + 1][k]) - i64::from(b[t][k]);
            cross += 2 * x * y;
            power += x * x + y * y;
        }
    }
    cross as f64 / power.max(1) as f64
}

fn motion_peak(a: &[Grid], b: &[Grid]) -> bool {
    let score = motion_similarity(&a[1..], &b[1..]);
    // The center must beat a shift in either input in both directions.
    score >= 0.50
        && [0, 2].into_iter().all(|off| {
            score >= motion_similarity(&a[1..], &b[off..]) + 0.08
                && score >= motion_similarity(&a[off..], &b[1..]) + 0.08
        })
}

// Check for fractional-frame displacement. Fit the midpoint residual to
// the mean of the two clips' temporal derivatives. Center both signals per
// cell so a static luma offset cannot look like a timing difference.
fn phase_terms(a: &[Grid], b: &[Grid]) -> (i64, i64) {
    let n = (LEN - 1) as i64;
    let (mut projection, mut energy) = (0i64, 0i64);
    for k in 0..CELLS {
        let (mut velocity_sum, mut residual_sum) = (0i64, 0i64);
        for t in 1..LEN {
            let (x0, x1) = (i64::from(a[t - 1][k]), i64::from(a[t][k]));
            let (y0, y1) = (i64::from(b[t - 1][k]), i64::from(b[t][k]));
            let velocity = (x1 - x0) + (y1 - y0);
            let residual = (x1 - y1) + (x0 - y0);
            velocity_sum += velocity;
            residual_sum += residual;
            projection += n * velocity * residual;
            energy += n * velocity * velocity;
        }
        projection -= velocity_sum * residual_sum;
        energy -= velocity_sum * velocity_sum;
    }
    (projection, energy)
}

fn same_phase(a: &[Grid], b: &[Grid]) -> bool {
    let (projection, energy) = phase_terms(a, b);
    // Reject an indeterminate fit or a lag of at least 1/8 picture.
    projection.abs() * 8 < energy
}

// Two interleaved sets of pictures can have reciprocal nearest neighbors
// while sharing no frames. Require consistent evidence on both sides so
// a single cut or dropped frame cannot veto the adjacent correct run.
pub(crate) fn displaced(a: &Clip, b: &Clip, i: usize, j: usize) -> bool {
    phase_veto(a, b, i, j, false)
}

pub(crate) fn phase_veto(a: &Clip, b: &Clip, i: usize, j: usize, weak: bool) -> bool {
    let before = i.min(j);
    let after = (a.grids.len() - i).min(b.grids.len() - j);
    if before + after < LEN {
        return false;
    }
    let lag = |back: usize| {
        let (p, e) = phase_terms(&a.grids[i - back..], &b.grids[j - back..]);
        // Weak spatial evidence cannot overrule a large one-sided lag.
        if weak && e > 0 && 3 * p.abs() >= e {
            2 * p.signum()
        } else if e > 0 && 5 * p.abs() >= e {
            p.signum()
        } else {
            0
        }
    };
    let first = lag(before.min(LEN - 1));
    let last = lag(LEN.saturating_sub(after));
    first.abs() == 2 || last.abs() == 2 || (first != 0 && last == first)
}

fn compare(a: &Clip, b: &Clip, search: usize) -> (Vec<Best>, Vec<Best>, Vec<Votes>, Vec<Votes>) {
    let (n, m) = (a.grids.len(), b.grids.len());
    let (x, y) = (blocks(a), blocks(b));
    let (mut ax, mut by) = (vec![Best::EMPTY; x.len()], vec![Best::EMPTY; y.len()]);
    let (mut left, mut right) = (vec![Best::EMPTY; n], vec![Best::EMPTY; m]);
    // Walk each diagonal once. Residual variance equals mean squared error
    // minus the squared mean residual. Keep both sums exact until division.
    for offset in -(search as isize)..=search as isize {
        let i0 = (-offset).max(0) as usize;
        let j0 = offset.max(0) as usize;
        let mut recent = [0; LEN];
        let mut total = 0;
        for k in 0..n.saturating_sub(i0).min(m.saturating_sub(j0)) {
            let (i, j) = (i0 + k, j0 + k);
            let d = squared(&a.grids[i], &b.grids[j]);
            let error = d as f64 / SCALE;
            left[i].add(j, error);
            right[j].add(i, error);
            total = total - recent[k % LEN] + d;
            recent[k % LEN] = d;
            if k + 1 < LEN {
                continue;
            }
            let (u, v) = (i + 1 - LEN, j + 1 - LEN);
            let cost = (total * LEN as u64 - squared(&x[u].sum, &y[v].sum)) as f64 / BLOCK_SCALE;
            ax[u].add(v, cost);
            by[v].add(u, cost);
        }
    }
    let (mut forward, mut reverse) = (vec![Votes::default(); n], vec![Votes::default(); m]);
    for (u, p) in ax.iter().enumerate() {
        let v = p.index;
        let margin = 0.001_f64.max(0.01 * p.first);
        // Invalid blocks still compete. They can veto a match but never vote.
        if !x[u].usable
            || !y[v].usable
            || by[v].index != u
            || !p.clear(margin)
            || !by[v].clear(margin)
            || p.first >= 0.3 * (x[u].motion + y[v].motion)
        {
            continue;
        }
        let aligned = same_phase(&a.grids[u..], &b.grids[v..]);
        for k in 0..LEN {
            forward[u + k].add(v + k, k, aligned);
            reverse[v + k].add(u + k, k, aligned);
        }
    }
    (left, right, forward, reverse)
}

pub fn resolve(
    a: &Clip,
    b: &Clip,
    map: &mut Alignment,
    search: usize,
    cutoff: u32,
) -> Result<Vec<usize>, String> {
    let (n, m) = (a.grids.len(), b.grids.len());
    // A single inexact match without a unique hash is too weak to
    // establish an offset for a whole sequence. Let motion confirm it.
    if n >= LEN && m >= LEN && map.pairs.len() == 1 {
        let (i, j, d) = map.pairs[0];
        if map.resolved_left.contains(&i) && (d > 0 || a.grids[i] != b.grids[j]) {
            map.pairs.clear();
            map.resolved_left.clear();
            map.left[i] = Reason::Ambiguous;
            map.right[j] = Reason::Ambiguous;
        }
    }
    if n <= LEN
        || m <= LEN
        || !map.left.contains(&Reason::Ambiguous)
        || !map.right.contains(&Reason::Ambiguous)
    {
        return Ok(Vec::new());
    }
    if n.min(m).saturating_mul((search * 2 + 1).min(n.max(m))) > crate::features::MAX_COMPARISONS {
        return Err("temporal comparison budget exceeded. Reduce --frames or --search".into());
    }
    let (left, right, forward, reverse) = compare(a, b, search);
    let mut extra = Vec::new();
    for (i, vote) in forward.iter().enumerate() {
        let Some(j) = vote.index else { continue };
        if !vote.aligned
            || vote.conflict
            || reverse[j].conflict
            // Keep the outermost offsets as competitors only. When a crop
            // exceeds the radius, the last offset may win by default.
            || i.abs_diff(j) >= search
            || map.left[i] != Reason::Ambiguous
            || map.right[j] != Reason::Ambiguous
        {
            continue;
        }
        let (Some(h), Some(k)) = (a.hashes[i], b.hashes[j]) else {
            continue;
        };
        let bits = (h ^ k).count_ones();
        if bits > cutoff {
            continue;
        }
        let direct = left[i].index == j
            && right[j].index == i
            && left[i].clear(0.05)
            && right[j].clear(0.05);
        // A weak individual match needs windows mostly before and after.
        // These two votes guarantee at least ten pictures on either side.
        // Also step back three pictures from any disagreement near an edit.
        if !direct
            && (!vote.before
                || !vote.after
                || (0..7).any(|k| {
                    let (u, v) = (i - 3 + k, j - 3 + k);
                    forward[u].conflict || reverse[v].conflict || forward[u].index != Some(v)
                }))
        {
            continue;
        }
        let d = squared(&a.grids[i], &b.grids[j]) as f64 / SCALE;
        // A noisy picture needs an independent win in both image searches
        // and agreement from windows spanning both sides of the picture.
        let noisy = direct
            && vote.before
            && vote.after
            && left[i].clear(d * 0.20)
            && right[j].clear(d * 0.20);
        let nearest = left[i].first.min(right[j].first);
        let spatial = d <= (if noisy { 6.0 } else { 0.7 }) && d <= 1.4 * nearest + 0.01;
        // A change in codec can add a spatial bias. Require two
        // independent phase votes and a sharp motion peak before
        // accepting a noisy pair. Do not propagate across a hold.
        let motion = !spatial
            && vote.before
            && vote.after
            && d <= 16.0
            && d <= 1.6 * nearest + 0.05
            && motion_peak(&a.grids[i - 3..], &b.grids[j - 3..]);
        if !(spatial || motion)
            || displaced(a, b, i, j)
            || (i > 0 && j > 0 && !transition(&a.grids[i - 1..], &b.grids[j - 1..]))
            || (i + 1 < n && j + 1 < m && !transition(&a.grids[i..], &b.grids[j..]))
        {
            continue;
        }
        // Protect every established match. No recovered pair can displace it.
        let at = map.pairs.partition_point(|p| p.0 < i);
        if (at > 0 && map.pairs[at - 1].1 >= j) || (at < map.pairs.len() && map.pairs[at].1 <= j) {
            continue;
        }
        extra.push((i, j, bits));
    }
    // An offset supported by only one or two isolated pictures can
    // also occur when two encodes sample alternating source frames.
    // Require a local cluster before trusting a new temporal offset.
    let mut support = vec![None; n];
    for &(i, j, _) in map.pairs.iter().chain(extra.iter()) {
        support[i] = Some(j);
    }
    extra.retain(|&(i, j, _)| {
        (i.saturating_sub(6)..(i + 7).min(n))
            .filter(|&u| support[u].is_some_and(|v| u + j == v + i))
            .take(3)
            .count()
            == 3
    });
    // Reject both ends of all crossings, including nested ones.
    let mut high = 0;
    for &(i, j, _) in &extra {
        if j < high {
            map.left[i] = Reason::Conflict;
        }
        high = high.max(j);
    }
    let mut low = usize::MAX;
    let mut recovered = Vec::new();
    for &(i, j, d) in extra.iter().rev() {
        if j > low || map.left[i] == Reason::Conflict {
            map.left[i] = Reason::Conflict;
            map.right[j] = Reason::Conflict;
        } else {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
            map.pairs.push((i, j, d));
            recovered.push(i);
        }
        low = low.min(j);
    }
    recovered.reverse();
    map.pairs.sort_unstable_by_key(|p| p.0);
    map.resolved_left.extend_from_slice(&recovered);
    map.resolved_left.sort_unstable();
    Ok(recovered)
}

// Recover only inside a short span where previously accepted endpoints
// agree on displacement. Time consistency alone cannot establish identity.
// Require movement touching both sides of each candidate and independent
// confirmation from image detail or a sharp motion peak.
pub(crate) fn anchored(
    a: &Clip,
    b: &Clip,
    colors: [&[crate::sadd::Color]; 2],
    map: &mut Alignment,
    search: usize,
    cutoff: u32,
) -> Vec<usize> {
    if map.pairs.len() < 2 {
        return Vec::new();
    }
    let [x, y] = colors.map(|input| {
        let mut quiet = vec![false; input.len()];
        for [s, e] in crate::sadd::quiet_spans(input) {
            quiet[s..e].fill(true);
        }
        quiet
    });
    let (dup_a, dup_b) = (repeats(a), repeats(b));
    let mut accepted = Vec::new();
    for ends in map.pairs.windows(2) {
        let [(lo, idx, _), (hi, last, _)] = [ends[0], ends[1]];
        if hi - lo != last - idx || !(2..=24).contains(&(hi - lo)) || lo.abs_diff(idx) >= search {
            continue;
        }
        for i in lo + 1..hi {
            let j = idx + (i - lo);
            if x[i]
                || y[j]
                || dup_a[i].duplicate
                || dup_b[j].duplicate
                || map.left[i] != Reason::Ambiguous
                || map.right[j] != Reason::Ambiguous
            {
                continue;
            }
            let (Some(h), Some(k)) = (a.hashes[i], b.hashes[j]) else {
                continue;
            };
            let bits = (h ^ k).count_ones();
            if bits > cutoff
                || !transition(&a.grids[i - 1..], &b.grids[j - 1..])
                || !transition(&a.grids[i..], &b.grids[j..])
                || displaced(a, b, i, j)
            {
                continue;
            }
            let d = squared(&a.grids[i], &b.grids[j]);
            if d as f64 > 16.0 * SCALE {
                continue;
            }
            let alt = [i - 1, i + 1]
                .into_iter()
                .map(|u| squared(&a.grids[u], &b.grids[j]))
                .chain(
                    [j - 1, j + 1]
                        .into_iter()
                        .map(|v| squared(&a.grids[i], &b.grids[v])),
                )
                .min()
                .unwrap();
            let peak = i.min(j) >= 3
                && i + 3 < a.grids.len()
                && j + 3 < b.grids.len()
                && motion_peak(&a.grids[i - 3..], &b.grids[j - 3..]);
            let direct = alt > d + (d / 20).max(40);
            if !direct && (!peak || d > alt * 3 / 2 + 40) {
                continue;
            }
            accepted.push((i, j, bits));
        }
    }
    let mut recovered = Vec::with_capacity(accepted.len());
    for (i, j, bits) in accepted {
        map.pairs.push((i, j, bits));
        map.left[i] = Reason::Matched;
        map.right[j] = Reason::Matched;
        recovered.push(i);
    }
    map.pairs.sort_unstable_by_key(|p| p.0);
    map.resolved_left.extend(&recovered);
    map.resolved_left.sort_unstable();
    recovered
}

#[cfg(test)]
mod tests {
    use super::*;

    // One moving detail contributes little to mean luma. A fixed brightness
    // offset changes every grid, and the hash cannot distinguish positions.
    fn clip(ids: impl IntoIterator<Item = usize>, bias: u16) -> Clip {
        let grids: Vec<Grid> = ids
            .into_iter()
            .map(|i| {
                let mut grid = std::array::from_fn(|k| 100 + (k % 16) as u16 * 10 + bias);
                grid[i] += 8;
                grid
            })
            .collect();
        Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: vec![Some(0); grids.len()],
            grids,
        }
    }

    fn gap(last: usize) -> Alignment {
        let mut map = Alignment {
            pairs: vec![(0, 0, 0), (7, last, 0)],
            left: vec![Reason::Ambiguous; 8],
            right: vec![Reason::Ambiguous; 8],
            resolved_left: vec![],
        };
        for &(i, j, _) in &map.pairs {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
        }
        map
    }

    #[test]
    fn recovered_matches_need_consistent_endpoints_and_motion() {
        let f = clip(0..8, 0);
        let moving: Vec<_> = (0..8).map(|i| [[i * 10; 64]; 3]).collect();
        let held = [[[40; 64]; 3]; 8];
        let mut map = gap(7);
        assert_eq!(
            anchored(&f, &f, [&moving, &moving], &mut map, 96, 8),
            [1, 2, 3, 4, 5, 6]
        );
        assert_eq!(map.pairs, (0..8).map(|i| (i, i, 0)).collect::<Vec<_>>());
        assert_eq!(map.resolved_left, [1, 2, 3, 4, 5, 6]);
        assert!(anchored(&f, &f, [&moving, &held], &mut gap(7), 96, 8).is_empty());
        assert!(anchored(&f, &f, [&moving, &moving], &mut gap(6), 96, 8).is_empty());
    }

    #[test]
    fn recovery_cannot_claim_duplicates_or_swapped_frames() {
        let f = clip(0..8, 0);
        let moving: Vec<_> = (0..8).map(|i| [[i * 10; 64]; 3]).collect();
        for ids in [[0, 1, 2, 4, 3, 5, 6, 7], [0, 1, 2, 3, 3, 5, 6, 7]] {
            let b = clip(ids, 0);
            let recovered = anchored(&f, &b, [&moving, &moving], &mut gap(7), 96, 8);
            assert!(!recovered.iter().any(|&i| i == 3 || i == 4));
        }
    }

    fn check(a: &Clip, b: &Clip, search: usize) -> Alignment {
        let mut map = crate::window::track(a, b, 1, search, 8, 4);
        assert!(map.pairs.is_empty());
        let newly = resolve(a, b, &mut map, search, 8).unwrap();
        assert_eq!(map.resolved_left, newly);
        map
    }

    #[test]
    fn sharp_changes_can_survive_spatial_bias_but_a_hold_cannot() {
        let a = clip(0..9, 0);
        let b = clip(0..9, 12);
        assert!(motion_peak(&a.grids, &b.grids));
        assert!(!motion_peak(&a.grids, &b.grids[1..]));
        let hold = [a.grids[0]; 7];
        assert!(!motion_peak(&hold, &hold));
    }

    #[test]
    fn compressed_sequence_requires_evidence_on_both_sides() {
        let a = clip(0..64, 0);
        let b = clip(0..64, 12);
        let result = check(&a, &b, 10);
        assert!(result.pairs.len() >= 40);
        assert!(result
            .pairs
            .iter()
            .all(|&(i, j, _)| i == j && (10..54).contains(&i)));
    }

    #[test]
    fn small_correlated_quantization_steps_do_not_prove_motion() {
        let mut b = [120; CELLS];
        b[..8].fill(124);
        assert!(!moving(&[120; CELLS], &b));
    }

    #[test]
    fn interleaved_motion_veto_is_symmetric() {
        let mut a = clip(0..48, 0);
        let mut b = clip(0..48, 0);
        for i in 0..48 {
            for k in 0..CELLS {
                let sample = |t: usize| (400.0 + 120.0 * ((t + k) as f64 * 0.15).sin()) as u16;
                a.grids[i][k] = sample(2 * i);
                b.grids[i][k] = sample(2 * i + 1);
            }
        }
        for i in 0..48 {
            assert!(displaced(&a, &b, i, i));
            assert!(displaced(&b, &a, i, i));
            assert!(!displaced(&a, &a, i, i));
        }
    }

    #[test]
    fn reject_half_frame_displacements_in_either_direction() {
        let a = clip(0..LEN + 1, 0);
        let mut b = clip(0..LEN, 1);
        assert!(same_phase(&a.grids, &b.grids));
        for (i, grid) in b.grids.iter_mut().enumerate() {
            for (k, value) in grid.iter_mut().enumerate() {
                *value = 1 + (a.grids[i][k] + a.grids[i + 1][k]) / 2;
            }
        }
        assert!(!same_phase(&a.grids, &b.grids));
        assert!(!same_phase(&b.grids, &a.grids));
    }

    #[test]
    fn slow_motion_needs_a_clear_offset_inside_the_radius() {
        let a = clip(0..64, 0);
        let b = clip(7..64, 1);
        let result = check(&a, &b, 12);
        assert!(!result.pairs.is_empty());
        assert!(result.pairs.iter().all(|&(i, j, d)| i == j + 7 && d == 0));
        assert!(check(&a, &b, 6).pairs.is_empty());
        assert!(check(&a, &b, 7).pairs.is_empty());
        let reverse = check(&b, &a, 12);
        assert_eq!(result.left, reverse.right);
        assert_eq!(result.right, reverse.left);
    }

    #[test]
    fn edits_break_consensus_and_shuffled_frames_are_not_filled() {
        let a = clip(0..96, 0);
        let b = clip((0..48).chain(49..96), 1);
        let result = check(&a, &b, 12);
        assert!(result.pairs.iter().any(|&(i, j, _)| i == j));
        assert!(result.pairs.iter().any(|&(i, j, _)| i == j + 1));
        assert!(result
            .pairs
            .iter()
            .all(|&(i, j, _)| i == j + usize::from(j >= 48)));
        let shuffled = clip((0..96).rev(), 1);
        assert!(check(&a, &shuffled, 12).pairs.is_empty());
    }

    #[test]
    fn repeated_flat_and_distant_frames_remain_gaps() {
        let a = clip(0..96, 0);
        let mut b = clip(0..96, 1);
        b.grids[84] = b.grids[24];
        b.hashes[45] = None;
        b.hashes[64] = Some(511);
        let result = check(&a, &b, 12);
        assert!(!result.pairs.is_empty());
        for j in [24, 45, 64, 84] {
            assert_ne!(result.right[j], Reason::Matched);
        }
        assert_eq!(result.right[45], Reason::Flat);
        assert!(result.pairs.iter().all(|&(i, j, d)| i == j && d == 0));
    }

    #[test]
    fn constant_rate_brightness_change_has_no_unique_motion_signature() {
        let mut a = clip(0..48, 0);
        let mut b = clip(0..48, 0);
        for i in 0..48 {
            a.grids[i].fill(100 + i as u16);
            b.grids[i].fill(104 + i as u16);
            b.grids[i][0] += 1;
        }
        assert!(check(&a, &b, 12).pairs.is_empty());
    }
}

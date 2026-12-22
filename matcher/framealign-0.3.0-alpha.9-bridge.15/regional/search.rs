// SPDX-License-Identifier: LGPL-2.1-or-later
//! Two reciprocal guesses per unmatched picture, following the frozen
//! dual_hints.py experiment. A sound offset may redirect the second guess.
//! All additions require picture evidence. Replay screening follows this pass.

const MAX_FRAMES: usize = 2048;
const MAX_PIXELS: usize = 268_435_456;
const BAND: usize = 64;
const TILE: usize = 8;
const PATCH: usize = 3 * TILE;

type Pair = (usize, usize);
type Stamp = (i64, i64);
type Slots = [Option<usize>; 2];

// Only use anchors bracketing the proposed pair in both clocks. Signed
// differences need to remain defined even for extreme input timestamps.
pub(super) fn suggests(t: i64, u: i64, nearby: &[Stamp]) -> bool {
    let (mut before, mut after) = (false, false);
    for &(x, y) in nearby {
        if x.abs_diff(t) > 90_000 || y.abs_diff(u) > 90_000 {
            continue;
        }
        let (dt, du) = (i128::from(x) - i128::from(t), i128::from(y) - i128::from(u));
        if dt.abs_diff(du) <= 6_000 {
            before |= dt < 0 && du < 0;
            after |= dt > 0 && du > 0;
            if before && after {
                return true;
            }
        }
    }
    false
}

// Equivalent to bracketing both positions with virtual common-clock anchors
// every 10 ms. Compute this directly so long timestamp gaps cost no memory.
fn same_clock(t: i64, u: i64, start: i64, end: i64) -> bool {
    if t.abs_diff(u) > 6000 {
        return false;
    }
    let tick = 10_000i128;
    let lo = (i128::from(t.min(u)) - 1).div_euclid(tick) * tick;
    let hi = (i128::from(t.max(u)).div_euclid(tick) + 1) * tick;
    lo >= i128::from(start) && hi <= i128::from(end)
}

fn choices(
    pts: [&[i64]; 2],
    fixed: &[Pair],
    hints: &[Pair],
    sound: &[Stamp],
    shared: bool,
) -> Vec<Slots> {
    let [times, other] = pts;
    let mut rows = vec![[None; 2]; times.len()];
    for (i, &t) in times.iter().enumerate() {
        let n = fixed.partition_point(|&(p, _)| p < i);
        let prev = fixed[..n].last().copied();
        let next = fixed.get(n).copied();
        if next.is_some_and(|(p, _)| p == i) {
            continue;
        }
        let lo = i.saturating_sub(BAND).max(prev.map_or(0, |(_, q)| q + 1));
        let hi = (i + BAND + 1).min(next.map_or(other.len(), |(_, q)| q));
        if hi <= lo {
            continue;
        }

        // Minimize (lock distance, signed offset). Only the two enclosing
        // locks can win, even if there are many locks inside the search band.
        let edges = [prev, next]
            .into_iter()
            .flatten()
            .filter(|&(p, _)| i.abs_diff(p) <= BAND);
        let offset = edges
            .clone()
            .map(|(p, q)| (i.abs_diff(p), q as isize - p as isize))
            .min()
            .map_or(0, |(_, d)| d);
        let predicted = i as isize + offset;
        let first = (lo..hi)
            .min_by_key(|&j| {
                (
                    hints.binary_search(&(i, j)).is_err(),
                    predicted.abs_diff(j as isize),
                    j,
                )
            })
            .unwrap();
        rows[i][0] = Some(first);
        if hi - lo < 2 {
            continue;
        }

        // An unambiguous acoustic alternative has priority over the opposite
        // visual lock. A tie or a vote for the first guess keeps picture search.
        let start = sound.partition_point(|&(x, _)| x < t.saturating_sub(90_000));
        let end = sound.partition_point(|&(x, _)| x <= t.saturating_add(90_000));
        if shared || end - start >= 2 {
            let mut acoustic = (lo..hi).filter(|&j| {
                if shared {
                    same_clock(
                        t,
                        other[j],
                        times[0].max(other[0]),
                        times[times.len() - 1].min(other[other.len() - 1]),
                    )
                } else {
                    suggests(t, other[j], &sound[start..end])
                }
            });
            if let (Some(j), None) = (acoustic.next(), acoustic.next()) {
                if j != first {
                    rows[i][1] = Some(j);
                    continue;
                }
            }
        }
        // Keep the earlier lock on equal distances, as in the original search.
        let mut alternate = first;
        for (p, q) in edges {
            if let Some(j) = (i + q).checked_sub(p) {
                if (lo..hi).contains(&j) && j.abs_diff(first) > alternate.abs_diff(first) {
                    alternate = j;
                }
            }
        }
        rows[i][1] = Some(if alternate != first {
            alternate
        } else if first > lo {
            first - 1
        } else {
            first + 1
        });
    }
    rows
}

// Borrow three to five luma planes. Use twice the median residual to keep
// exact half-step values for a four-picture window at a boundary.
struct Window<'a> {
    planes: [&'a [u8]; 5],
    count: usize,
    center: &'a [u8],
}

impl Window<'_> {
    #[inline]
    fn delta(&self, k: usize) -> i16 {
        let [a, b, c, d, e] = self.planes.map(|p| i16::from(p[k]));
        let [lo, hi] = [a.min(b), a.max(b)];
        let median2 = if self.count == 3 {
            2 * c.clamp(lo, hi)
        } else {
            // The two middle values of a,b,c,d in either order.
            let x = lo.max(c.min(d));
            let y = hi.min(c.max(d));
            if self.count == 4 {
                x + y
            } else {
                2 * e.clamp(x.min(y), x.max(y))
            }
        };
        2 * i16::from(self.center[k]) - median2
    }
}

struct Deck<'a> {
    raw: &'a [u8],
    width: usize,
    height: usize,
    // Cache only the position of each strongest patch. Recompute the small
    // patch on demand instead of keeping a full residual movie in memory.
    origins: Vec<Option<usize>>,
}

impl<'a> Deck<'a> {
    fn plane(&self, n: usize) -> &'a [u8] {
        let area = self.width * self.height;
        let start = n * (area + area / 2);
        &self.raw[start..start + area]
    }

    fn window(&self, n: usize) -> Window<'a> {
        let lo = n.saturating_sub(2);
        let hi = (n + 3).min(self.origins.len());
        Window {
            planes: std::array::from_fn(|p| self.plane((lo + p).min(hi - 1))),
            count: hi - lo,
            center: self.plane(n),
        }
    }

    fn origin(&mut self, n: usize, window: &Window<'_>) -> usize {
        if let Some(origin) = self.origins[n] {
            return origin;
        }
        let (w, h) = (self.width, self.height);
        let (mut best, mut count, mut origin) = (0, 1, 0);
        for y in (0..h).step_by(TILE) {
            for x in (0..w).step_by(TILE) {
                let mut energy = 0;
                let rows = TILE.min(h - y);
                let cols = TILE.min(w - x);
                for row in y..y + rows {
                    for col in x..x + cols {
                        let d = i32::from(window.delta(row * w + col));
                        energy += d * d;
                    }
                }
                // Normalize clipped edge tiles and keep row-major tie order.
                let pixels = (rows * cols) as i32;
                if energy * count > best * pixels {
                    best = energy;
                    count = pixels;
                    origin = y.saturating_sub(TILE).min(h - PATCH) * w
                        + x.saturating_sub(TILE).min(w - PATCH);
                }
            }
        }
        self.origins[n] = Some(origin);
        origin
    }

    fn conflicts(&self, j: usize, other: &Self, k: usize) -> bool {
        let (a, b) = (self.plane(j), other.plane(k));
        let (w, h) = (self.width, self.height);
        for y in (0..h).step_by(TILE) {
            for x in (0..w).step_by(TILE) {
                let rows = TILE.min(h - y);
                let cols = TILE.min(w - x);
                let mut sum = 0;
                for row in y..y + rows {
                    for col in x..x + cols {
                        let p = row * w + col;
                        sum += usize::from(a[p].abs_diff(b[p]));
                    }
                }
                if sum > 24 * rows * cols {
                    return true;
                }
            }
        }
        false
    }
}

fn similarity(a: &mut Deck<'_>, b: &mut Deck<'_>, i: usize, j: usize) -> f64 {
    let (x, y) = (a.window(i), b.window(j));
    let (left, right) = (a.origin(i, &x), b.origin(j, &y));
    let mut score: f64 = 1.0;
    // Both independently chosen regions must agree, including on low motion.
    for start in [left, right] {
        let (mut uu, mut vv, mut uv) = (0, 0, 0);
        for row in 0..PATCH {
            let k = start + row * a.width;
            for idx in k..k + PATCH {
                let u = i32::from(x.delta(idx));
                let v = i32::from(y.delta(idx));
                uu += u * u;
                vv += v * v;
                uv += u * v;
            }
        }
        if uu.min(vv) < 4 * (PATCH * PATCH) as i32 * 25 {
            return -1.0;
        }
        score = score.min(f64::from(uv) / (f64::from(uu) * f64::from(vv)).sqrt());
        if left == right {
            break;
        }
    }
    score
}

fn visual(a: &mut Deck<'_>, b: &mut Deck<'_>, i: usize, j: usize) -> bool {
    if i < 2
        || j < 2
        || i + 2 >= a.origins.len()
        || j + 2 >= b.origins.len()
        || a.conflicts(i, b, j)
    {
        return false;
    }
    let score = similarity(a, b, i, j);
    score >= 0.80
        && [i - 2, i - 1, i + 1, i + 2]
            .into_iter()
            .all(|p| similarity(a, b, p, j) <= score - 0.12)
        && [j - 2, j - 1, j + 1, j + 2]
            .into_iter()
            .all(|q| similarity(a, b, i, q) <= score - 0.12)
}

fn ordered((i, j): Pair, (p, q): Pair) -> bool {
    (i < p && j < q) || (i > p && j > q)
}

// Do not resolve a conflict by traversal order. Reject both endpoints.
pub(super) fn noncrossing(mut pool: Vec<Pair>, locked: &[Pair]) -> Vec<Pair> {
    pool.retain(|&a| locked.iter().all(|&b| ordered(a, b)));
    pool.iter()
        .copied()
        .filter(|&a| pool.iter().all(|&b| a == b || ordered(a, b)))
        .collect()
}

fn reverse<T: Copy + Ord>(rows: &[(T, T)]) -> Vec<(T, T)> {
    let mut rev: Vec<_> = rows.iter().map(|&(i, j)| (j, i)).collect();
    rev.sort_unstable();
    rev
}

/// Return new pairs only, ordered by source index. Each input holds tightly
/// packed 8-bit YUV420p frames of the same geometry. Supply the original
/// microsecond clocks. None means shared clocks, Some(&[]) picture only.
/// Existing matches remain locked. A separate guard must screen for replay.
///
/// # Errors
/// Reject invalid dimensions, inconsistent buffer lengths, excessive sizes,
/// out-of-range positions, and duplicate or crossing fixed matches.
pub fn proposals(
    raw: [&[u8]; 2],
    width: usize,
    height: usize,
    pts: [&[i64]; 2],
    fixed: &[Pair],
    hints: &[Pair],
    guidance: Option<&[Stamp]>,
) -> Result<Vec<Pair>, String> {
    let sound = guidance.unwrap_or_default();
    let lens = pts.map(<[i64]>::len);
    if width < PATCH
        || height < PATCH
        || width % 2 != 0
        || height % 2 != 0
        || lens.iter().any(|&n| !(1..=MAX_FRAMES).contains(&n))
        || fixed.len() > MAX_FRAMES
        || hints.len() > MAX_FRAMES
        || sound.len() > MAX_FRAMES
    {
        return Err("invalid two-slot geometry or input count".into());
    }
    let area = width
        .checked_mul(height)
        .filter(|&area| area <= MAX_PIXELS / (lens[0] + lens[1]))
        .ok_or("two-slot pixel limit exceeded")?;
    if (0..2).any(|k| raw[k].len() != (area + area / 2) * lens[k]) {
        return Err("two-slot YUV data and clock counts differ".into());
    }
    if fixed
        .iter()
        .chain(hints)
        .any(|&(i, j)| i >= lens[0] || j >= lens[1])
    {
        return Err("two-slot picture position out of range".into());
    }
    let mut locks = fixed.to_vec();
    locks.sort_unstable();
    if locks.windows(2).any(|x| !ordered(x[0], x[1])) {
        return Err("crossing or duplicate fixed pair".into());
    }
    let mut hint = hints.to_vec();
    hint.sort_unstable();
    let mut audio = sound.to_vec();
    audio.sort_unstable();
    let f = choices(pts, &locks, &hint, &audio, guidance.is_none());
    let r = choices(
        [pts[1], pts[0]],
        &reverse(&locks),
        &reverse(&hint),
        &reverse(&audio),
        guidance.is_none(),
    );
    let [mut a, mut b] = [0, 1].map(|k| Deck {
        raw: raw[k],
        width,
        height,
        origins: vec![None; lens[k]],
    });
    let (mut primary, mut all) = (Vec::new(), Vec::new());
    for (i, row) in f.iter().enumerate() {
        for &j in row.iter().flatten() {
            // Visual evidence is symmetric. Test it once per reciprocal proposal.
            if r[j].contains(&Some(i)) && visual(&mut a, &mut b, i, j) {
                all.push((i, j));
                if row[0] == Some(j) && r[j][0] == Some(i) {
                    primary.push((i, j));
                }
            }
        }
    }
    // Both directional bands already exclude collisions with fixed pairs.
    let mut keep = noncrossing(primary, &[]);
    keep.extend(noncrossing(all, &keep));
    keep.sort_unstable();
    Ok(keep)
}

// When compression obscures the full-field motion, use the nearest confirmed
// offsets on either side to predict where a second occurrence would fall.
// Compare each occurrence WITHIN its own stream, using its strongest moving
// patch. This is only a veto. Projected positions never become new proposals.
pub(super) fn projected_repeats(
    raw: [&[u8]; 2],
    width: usize,
    height: usize,
    fixed: &[Pair],
    added: &[Pair],
) -> Vec<bool> {
    let size = width * height * 3 / 2;
    let mut locks = fixed.to_vec();
    locks.sort_unstable();
    let make = |k: usize| Deck {
        raw: raw[k],
        width,
        height,
        origins: vec![None; raw[k].len() / size],
    };
    let mut one = [make(0), make(1)];
    let mut two = [make(0), make(1)];
    added
        .iter()
        .map(|&(i, j)| {
            let p = locks.partition_point(|&(x, _)| x < i);
            locks[p.saturating_sub(1)..(p + 1).min(locks.len())]
                .iter()
                .any(|&(x, y)| {
                    let jump = (y as isize - x as isize) - (j as isize - i as isize);
                    if !(4..=96).contains(&jump.unsigned_abs()) {
                        return false;
                    }
                    [(i, x, -jump), (j, y, jump)].into_iter().enumerate().any(
                        |(k, (n, anchor, shift))| {
                            let Some(other) = n.checked_add_signed(shift) else {
                                return false;
                            };
                            let count = one[k].origins.len();
                            if other < 2 || other + 2 >= count || anchor.abs_diff(n) > BAND {
                                return false;
                            }
                            let same = |idx: usize| &raw[k][idx * size..(idx + 1) * size];
                            if similarity(&mut one[k], &mut two[k], n, other) < 0.80
                                || super::conflict(same(n), same(other), width, height)
                            {
                                return false;
                            }
                            // Demand motion support on at least one adjacent picture.
                            [(n - 1, other - 1), (n + 1, other + 1)]
                                .into_iter()
                                .any(|(a, b)| similarity(&mut one[k], &mut two[k], a, b) >= 0.7)
                        },
                    )
                })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_clock_requires_bracketing_and_agreement() {
        assert!(same_clock(66000, 67000, 0, 200000));
        assert!(!same_clock(66000, 75000, 0, 200000));
        assert!(!same_clock(0, 0, 0, 200000));
        assert!(!same_clock(i64::MAX, i64::MAX, 0, i64::MAX));
        assert!(!same_clock(i64::MIN, i64::MIN, i64::MIN, 0));
    }
    #[test]
    fn median_residuals_cover_three_four_and_five_frames() {
        let mut values = [0_u8; 5];
        for code in 0..4_usize.pow(5) {
            for (k, v) in values.iter_mut().enumerate() {
                *v = ((code >> (2 * k)) % 4) as u8 * 85;
            }
            let planes = std::array::from_fn(|p| &values[p..p + 1]);
            for count in 3..=5 {
                let w = Window {
                    planes,
                    count,
                    center: planes[2],
                };
                let mut sorted = values;
                sorted[..count].sort_unstable();
                let expected = 2 * i16::from(values[2])
                    - i16::from(sorted[(count - 1) / 2])
                    - i16::from(sorted[count / 2]);
                assert_eq!(w.delta(0), expected);
            }
        }
    }

    #[test]
    fn both_clocks_must_be_bracketed_and_tied_votes_keep_the_picture_guess() {
        let t = [0, 33_000, 67_000, 100_000, 133_000, 167_000];
        let anchors = [(43_000, 76_000), (82_000, 115_000)];
        let row = |a: &[Stamp]| choices([&t, &t], &[], &[], a, false)[2];
        assert_eq!(row(&[]), [Some(2), Some(1)]);
        assert_eq!(row(&anchors[..1]), row(&[]));
        assert_eq!(row(&anchors), [Some(2), Some(3)]);
        let tied = [
            (43_000, 76_000),
            (50_000, 117_000),
            (82_000, 115_000),
            (84_000, 151_000),
        ];
        assert_eq!(row(&tied), row(&[]));
        assert_eq!(row(&[(i64::MIN, i64::MAX), (i64::MAX, i64::MIN)]), row(&[]));
    }

    #[test]
    fn primary_and_opposite_lock_stay_inside_the_open_band() {
        let t = [0; 11];
        let locks = [(2, 1), (8, 9)];
        let rows = choices([&t, &t], &locks, &[], &[], false);
        assert_eq!(rows[2], [None; 2]);
        assert_eq!(rows[5], [Some(4), Some(6)]);
        // A timing hint gets priority. Equal-distance alternatives prefer
        // the earlier video lock. Out-of-band hints cannot cross a lock.
        let rows = choices([&t, &t], &locks, &[(5, 1), (5, 5), (5, 9)], &[], false);
        assert_eq!(rows[5], [Some(5), Some(4)]);
        let rows = choices([&t, &t], &[(2, 4), (8, 6)], &[], &[], false);
        assert_eq!(rows[5], [Some(5), None]);
    }

    #[test]
    fn no_candidate_can_replace_a_lock_or_win_a_conflict_by_iteration_order() {
        let pool = vec![
            (0, 0),
            (1, 3),
            (2, 2),
            (3, 4),
            (3, 5),
            (4, 6),
            (5, 6),
            (7, 7),
        ];
        assert_eq!(noncrossing(pool.clone(), &[]), [(0, 0), (7, 7)]);
        assert_eq!(noncrossing(pool, &[(1, 3)]), [(0, 0), (7, 7)]);
    }

    #[test]
    fn displaced_flash_needs_picture_evidence_in_both_directions() {
        // Partial tiles on the right and lower edges are valid inputs.
        const W: usize = 42;
        const H: usize = 38;
        const BYTES: usize = W * H * 3 / 2;
        let flash = |at: usize| {
            let mut v = vec![0; 7 * BYTES];
            for y in H - 6..H {
                let end = at * BYTES + (y + 1) * W;
                v[end - 6..end].fill(255);
            }
            v
        };
        let (a, mut b) = (flash(3), flash(4));
        let t = [0, 33_000, 67_000, 100_000, 133_000, 167_000, 200_000];
        let recover = |x: &[u8], y: &[u8], hint, locks: &[Pair]| {
            proposals([x, y], W, H, [&t, &t], locks, &[hint], Some(&[])).unwrap()
        };
        let fixed = [(0, 0), (6, 6)];
        assert_eq!(recover(&a, &b, (3, 4), &fixed), [(3, 4)]);
        assert_eq!(recover(&b, &a, (4, 3), &fixed), [(4, 3)]);
        assert!(recover(&a, &b, (3, 4), &[(3, 4)]).is_empty());
        let flat = vec![0; 7 * BYTES];
        assert!(recover(&flat, &flat, (3, 4), &fixed).is_empty());
        // The flash still matches, but a distant persistent mark conflicts.
        for frame in b.chunks_exact_mut(BYTES) {
            for row in frame.chunks_exact_mut(W).take(8) {
                row[..8].fill(25);
            }
        }
        assert!(recover(&a, &b, (3, 4), &fixed).is_empty());
    }

    #[test]
    fn reject_bad_geometry_lengths_and_lock_maps() {
        let raw = [0; 24 * 24 * 3];
        let pts = [i64::MIN, i64::MAX];
        let test = |width, frames: &[u8], locks: &[Pair], hints: &[Pair]| {
            proposals(
                [frames, &raw],
                width,
                24,
                [&pts, &pts],
                locks,
                hints,
                Some(&[]),
            )
        };
        assert!(test(24, &raw, &[], &[]).unwrap().is_empty());
        assert!(test(24, &raw[1..], &[], &[]).is_err());
        assert!(test(usize::MAX - 1, &raw, &[], &[]).is_err());
        assert!(test(23, &raw, &[], &[]).is_err());
        assert!(test(24, &raw, &[(1, 0), (0, 1)], &[]).is_err());
        assert!(test(24, &raw, &[(1, 1), (1, 1)], &[]).is_err());
        assert!(test(24, &raw, &[], &[(0, 2)]).is_err());
    }
}

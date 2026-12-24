// SPDX-License-Identifier: LGPL-2.1-or-later
//! Interior recovery only. A third anchor confirms cadence, never identity.
//! No new pair can act as an anchor in this pass.
use super::{conflict, dimensions, guard, Mean64, Source, STRIDE};
type Lock = (usize, usize, u32);

fn span(a: Lock, b: Lock) -> Option<(usize, usize)> {
    let x = b.0.checked_sub(a.0)?;
    let y = b.1.checked_sub(a.1)?;
    if x == 0 || y == 0 {
        return None;
    }
    if x == 2 * y {
        Some((2, 1))
    } else if y == 2 * x {
        Some((1, 2))
    } else {
        None
    }
}

// Real timestamps must support the same elapsed time across all three
// anchors. Check individual ticks as well, so compensating jumps cannot hide.
fn clock(t: &[i64], lo: usize, hi: usize) -> Option<i128> {
    let ticks = t.get(lo..=hi)?;
    let duration = i128::from(t[hi]) - i128::from(t[lo]);
    let step = duration / (hi - lo) as i128;
    if step < 8000
        || ticks
            .windows(2)
            .any(|x| (i128::from(x[1]) - i128::from(x[0])).abs_diff(step) > 1500)
    {
        return None;
    }
    Some(duration)
}
fn interval(s: [Source<'_>; 2], a: Lock, b: Lock) -> Option<(usize, usize)> {
    let step = span(a, b)?;
    let x = clock(s[0].times, a.0, b.0)?;
    let y = clock(s[1].times, a.1, b.1)?;
    (x.abs_diff(y) <= 2000).then_some(step)
}

// A portrait picture inside a landscape raster may occupy just the middle
// three cells. Only adjust voting when both decks have matching, symmetric
// black pillars throughout the clip. Preserve the whole-picture checks.
fn pillars(sources: [Source<'_>; 2], w: usize, h: usize) -> Option<usize> {
    let mut narrow = w;
    let mut wide = 0;
    for deck in sources {
        let mut left = w;
        let mut right = w;
        for frame in deck.pictures.chunks_exact(w * h * 3 / 2) {
            for row in frame[..w * h].chunks_exact(w) {
                left = row[..left].iter().take_while(|&&v| v <= 24).count();
                right = row[w - right..]
                    .iter()
                    .rev()
                    .take_while(|&&v| v <= 24)
                    .count();
                if left.min(right) < w / 8 {
                    return None;
                }
            }
        }
        narrow = narrow.min(left).min(right);
        wide = wide.max(left).max(right);
    }
    (wide <= 3 * w / 8 && wide - narrow <= (w / 64).max(2)).then_some(narrow)
}

struct Grid {
    tiles: [Vec<usize>; 9],
    w: usize,
}
impl Grid {
    fn new(w: usize, h: usize, inset: usize) -> Self {
        let pitch = 2 * w.div_ceil(256).max(h.div_ceil(144));
        let (nx, ny) = ((w - 2 * inset) / pitch / 3, h / pitch / 3);
        let tiles = std::array::from_fn(|k| {
            let tile_x = (w - 3 * nx * pitch) / 2 + k % 3 * nx * pitch;
            let tile_y = (h - 3 * ny * pitch) / 2 + k / 3 * ny * pitch;
            (0..ny)
                .flat_map(|y| (0..nx).map(move |x| (tile_y + y * pitch) * w + tile_x + x * pitch))
                .collect()
        });
        Self { tiles, w }
    }
    fn luma(&self, frame: &[u8], p: usize) -> i64 {
        i64::from(frame[p])
            + i64::from(frame[p + 1])
            + i64::from(frame[p + self.w])
            + i64::from(frame[p + self.w + 1])
    }
    fn confirms(&self, a: [&[u8]; 3], b: [&[u8]; 3], active: Option<&Grid>) -> bool {
        if self.tiles[0].is_empty() {
            return false;
        }
        let mut sums = [0_i64; 5];
        let mut total = [0_i64; 4];
        let mut votes = [0; 4];
        for tile in &self.tiles {
            let mut energy = [0_i64; 4];
            let mut margin = [0_i64; 4];
            for &p in tile {
                let [l, x, r] = a.map(|f| self.luma(f, p));
                let [u, y, v] = b.map(|f| self.luma(f, p));
                for (s, t) in sums.iter_mut().zip([x, y, x * x, y * y, x * y]) {
                    *s += t;
                }
                for (k, delta) in [l - x, r - x, y - u, y - v].into_iter().enumerate() {
                    energy[k] += delta * delta;
                    margin[k] += delta * (delta - 4 * (y - x));
                }
            }
            for k in 0..4 {
                // 2x2 sums scale squared luma units by sixteen.
                if energy[k] > 16 * tile.len() as i64 && margin[k] > 0 {
                    votes[k] += 1;
                }
                total[k] += margin[k];
            }
        }
        let [x, y, xx, yy, xy] = sums;
        let n = 9 * self.tiles[0].len() as i64;
        total.iter().all(|&m| m > 0)
            && (n * xy - x * y) as f64
                > 0.98 * ((n * xx - x * x) as f64 * (n * yy - y * y) as f64).sqrt()
            && (votes.iter().all(|&count| count >= 5)
                || active.is_some_and(|inner| inner.confirms(a, b, None)))
    }
}

/// Propose additional picture pairs only inside a checked, monotone map.
/// The caller still applies its exclusion masks when merging the result.
pub fn interior(sources: [Source<'_>; 2], size: (usize, usize), pairs: &[Lock]) -> Vec<Lock> {
    let (w, h) = size;
    if pairs.len() < 3
        || sources.iter().any(|s| {
            let n = s.times.len();
            n > 256
                || dimensions(w, h, n) != Some(s.pictures.len())
                || s.thumbnails.len() != n * STRIDE
                || s.times.contains(&i64::MIN)
        })
        || pairs
            .windows(2)
            .any(|p| p[0].0 >= p[1].0 || p[0].1 >= p[1].1)
        || pairs
            .last()
            .is_some_and(|p| p.0 >= sources[0].times.len() || p.1 >= sources[1].times.len())
    {
        return vec![];
    }
    let mut candidates = vec![];
    let steps: Vec<_> = pairs
        .windows(2)
        .map(|p| interval(sources, p[0], p[1]))
        .collect();
    for (k, step) in steps.iter().enumerate() {
        let Some((dx, dy)) = *step else { continue };
        if !(k > 0 && steps[k - 1] == *step || steps.get(k + 1) == Some(step)) {
            continue;
        }
        let (i, j, _) = pairs[k];
        for t in 1..(pairs[k + 1].0 - i) / dx {
            candidates.push((i + t * dx, j + t * dy));
        }
    }
    if candidates.is_empty() {
        return vec![];
    }
    let [Some(a), Some(b)] = sources.map(|s| guard::replay_mask(s.pictures, w, h)) else {
        return vec![];
    };
    let stride = w * h * 3 / 2;
    let around = |k: usize, i: usize| {
        [i - 1, i, i + 1].map(|p| &sources[k].pictures[p * stride..(p + 1) * stride])
    };
    let grid = Grid::new(w, h, 0);
    let inset = pillars(sources, w, h).map(|crop| Grid::new(w, h, crop));
    let mean = Mean64::new();
    let hash = |k: usize, i: usize| {
        mean.raw(
            sources[k].thumbnails[i * STRIDE..i * STRIDE + 1024]
                .try_into()
                .unwrap(),
        )
    };
    candidates
        .into_iter()
        .filter_map(|(i, j)| {
            if a[i] || b[j] {
                return None;
            }
            let (x, y) = (around(0, i), around(1, j));
            (grid.confirms(x, y, inset.as_ref()) && !conflict(x[1], y[1], w, h))
                .then(|| (i, j, (hash(0, i) ^ hash(1, j)).count_ones()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_clock_break_or_reversed_indices() {
        assert_eq!(span((3, 1, 0), (7, 3, 0)), Some((2, 1)));
        assert_eq!(span((3, 1, 0), (3, 2, 0)), None);
        assert_eq!(span((7, 3, 0), (3, 1, 0)), None);
        assert_eq!(clock(&[0, 20000, 40000, 60000], 0, 3), Some(60000));
        assert_eq!(clock(&[0, 20000, 51000, 60000], 0, 3), None);
    }
    #[test]
    fn three_anchors_both_orders_and_reject_holds() {
        const STR: usize = 36 * 36 * 3 / 2;
        let mut state = 1_u32;
        let raw: Vec<u8> = (0..STR * 25)
            .map(|p| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                if p % STR >= 36 * 36 {
                    128
                } else {
                    (state >> 24) as u8
                }
            })
            .collect();
        let half: Vec<u8> = raw
            .chunks_exact(STR)
            .step_by(2)
            .flatten()
            .copied()
            .collect();
        let fast: Vec<i64> = (0..25).map(|p| 20000 * p).collect();
        let slow: Vec<i64> = (0..13).map(|p| 40000 * p + 400000).collect();
        let thumbs = vec![128; 25 * STRIDE];
        let a = Source {
            pictures: &raw,
            times: &fast,
            thumbnails: &thumbs,
            sound: None,
        };
        let b = Source {
            pictures: &half,
            times: &slow,
            thumbnails: &thumbs[..13 * STRIDE],
            sound: None,
        };
        let locks = [(0, 0, 0), (2, 1, 0), (24, 12, 0)];
        let swapped = locks.map(|(i, j, d)| (j, i, d));
        let expected: Vec<_> = (2..12).map(|j| (2 * j, j, 0)).collect();
        assert!(interior([a, b], (36, 36), &locks[1..]).is_empty());
        assert_eq!(interior([a, b], (36, 36), &locks), expected);
        assert_eq!(
            interior([b, a], (36, 36), &swapped),
            expected
                .iter()
                .map(|&(i, j, d)| (j, i, d))
                .collect::<Vec<_>>()
        );
        assert_eq!(pillars([a, b], 36, 36), None);
        let mut padded = raw.clone();
        for frame in padded.chunks_exact_mut(STR) {
            for row in frame[..36 * 36].chunks_exact_mut(36) {
                row[..12].fill(16);
                row[24..].fill(16);
            }
        }
        let pillar = Source {
            pictures: &padded,
            ..a
        };
        assert_eq!(pillars([pillar, pillar], 36, 36), Some(12));
        assert_eq!(pillars([pillar, b], 36, 36), None);
        let half_pad: Vec<_> = padded
            .chunks_exact(STR)
            .step_by(2)
            .flatten()
            .copied()
            .collect();
        let other = Source {
            pictures: &half_pad,
            ..b
        };
        assert_eq!(interior([pillar, other], (36, 36), &locks), expected);
        padded[24 * STR + 35] = 128;
        assert_eq!(
            pillars(
                [
                    Source {
                        pictures: &padded,
                        ..a
                    },
                    other
                ],
                36,
                36
            ),
            None
        );
        let mut hold = half.clone();
        hold.copy_within(4 * STR..5 * STR, 5 * STR);
        let held = Source {
            pictures: &hold,
            ..b
        };
        assert!(!interior([a, held], (36, 36), &locks)
            .iter()
            .any(|p| p.1 == 4 || p.1 == 5));
        let mut times = slow.clone();
        times[5] += 10_000;
        assert!(interior([a, Source { times: &times, ..b }], (36, 36), &locks).is_empty());
    }
}

//! Resolve hash ambiguity only when coarse images give strong independent evidence.
use crate::align::{Alignment, Reason};
use crate::hash::SIDE;

const CELLS: usize = SIDE * SIDE / 4;
const PIXELS: u32 = (SIDE * SIDE) as u32;

// A cell holds the sum of four grayscale samples. Keeping sums avoids rounding.
pub type Grid = [u16; CELLS];

pub fn pool(frame: &[u8; SIDE * SIDE]) -> Grid {
    std::array::from_fn(|k| {
        let i = k / (SIDE / 2) * 2 * SIDE + 2 * (k % (SIDE / 2));
        [i, i + 1, i + SIDE, i + SIDE + 1]
            .into_iter()
            .map(|j| u16::from(frame[j]))
            .sum()
    })
}

#[derive(Clone, Copy)]
struct Choice {
    index: usize,
    first: u32,
    second: u32,
}

impl Choice {
    const EMPTY: Self = Self {
        index: 0,
        first: u32::MAX,
        second: u32::MAX,
    };
    fn add(&mut self, j: usize, error: u32) {
        if error < self.first {
            self.second = self.first;
            self.first = error;
            self.index = j;
        } else {
            self.second = self.second.min(error);
        }
    }

    fn reliable(&self) -> bool {
        // Mean error at most 1.5 gray levels. Require both a ratio and an absolute lead.
        self.first <= PIXELS * 3 / 2
            && self.second >= 3 * self.first
            && self.second >= self.first + PIXELS / 2
    }
}

fn error(a: &Grid, b: &Grid) -> u32 {
    let mut sum = 0u32;
    for (p, q) in a.chunks_exact(32).zip(b.chunks_exact(32)) {
        sum += p
            .iter()
            .zip(q)
            .map(|(x, y)| u32::from(x.abs_diff(*y)))
            .sum::<u32>();
        // Larger costs cannot affect either the acceptance test or its runner-up.
        if sum > 5 * PIXELS {
            break;
        }
    }
    sum
}

#[derive(Debug)]
pub struct Clip {
    pub raw: Vec<u64>,
    pub hashes: Vec<Option<u64>>,
    pub grids: Vec<Grid>,
    pub(crate) traces: Vec<crate::sparse::Trace>,
}

pub fn resolve(a: &Clip, b: &Clip, map: &mut Alignment, cutoff: u32) {
    if !map.left.contains(&Reason::Ambiguous) || !map.right.contains(&Reason::Ambiguous) {
        return;
    }
    let mut left = vec![Choice::EMPTY; a.hashes.len()];
    let mut right = vec![Choice::EMPTY; b.hashes.len()];
    // Every usable frame competes, including those with existing matches. Never
    // promote a second choice just because the first choice was already claimed.
    for (i, x) in a.grids.iter().enumerate() {
        if a.hashes[i].is_none() {
            continue;
        }
        for (j, y) in b.grids.iter().enumerate() {
            if b.hashes[j].is_none()
                || (map.left[i] != Reason::Ambiguous && map.right[j] != Reason::Ambiguous)
            {
                continue;
            }
            let cost = error(x, y);
            left[i].add(j, cost);
            right[j].add(i, cost);
        }
    }
    let mut extra = Vec::new();
    for (i, x) in left.iter().enumerate() {
        if map.left[i] != Reason::Ambiguous || !x.reliable() {
            continue;
        }
        let j = x.index;
        if map.right[j] != Reason::Ambiguous || !right[j].reliable() || right[j].index != i {
            continue;
        }
        let (Some(ha), Some(hb)) = (a.hashes[i], b.hashes[j]) else {
            continue;
        };
        let bits = (ha ^ hb).count_ones();
        if bits > cutoff {
            continue;
        }
        // Stay strictly between the surrounding hash anchors.
        let at = map.pairs.partition_point(|p| p.0 < i);
        if (at > 0 && map.pairs[at - 1].1 >= j) || (at < map.pairs.len() && map.pairs[at].1 <= j) {
            map.left[i] = Reason::Conflict;
            map.right[j] = Reason::Conflict;
            continue;
        }
        extra.push((i, j, bits));
    }
    // Reject both participants of a crossing among the extra candidates.
    let mut high = 0;
    for &(i, j, _) in &extra {
        if j < high {
            map.left[i] = Reason::Conflict;
        }
        high = high.max(j);
    }
    let mut low = usize::MAX;
    for &(i, j, bits) in extra.iter().rev() {
        if j > low || map.left[i] == Reason::Conflict {
            map.left[i] = Reason::Conflict;
            map.right[j] = Reason::Conflict;
        } else {
            map.left[i] = Reason::Matched;
            map.right[j] = Reason::Matched;
            map.resolved_left.push(i);
            map.pairs.push((i, j, bits));
        }
        low = low.min(j);
    }
    map.resolved_left.reverse();
    map.pairs.sort_unstable_by_key(|p| p.0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::align::align;
    fn fixture(values: &[u16]) -> Clip {
        Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: vec![Some(0); values.len()],
            grids: values.iter().map(|&v| [v; CELLS]).collect(),
        }
    }
    #[test]
    fn pooling_keeps_spatial_layout() {
        let arr = pool(&std::array::from_fn(|i| (i % 256) as u8));
        assert_eq!((arr[0], arr[1], arr[16]), (66, 74, 322));
    }
    #[test]
    fn ambiguous_hashes_need_both_image_margins() {
        let a = fixture(&[40, 80, 120, 150, 151]);
        let b = fixture(&[41, 80, 80, 127, 150, 151]);
        let mut m = align(&a.hashes, &b.hashes, 8, 4);
        resolve(&a, &b, &mut m, 8);
        assert_eq!(m.pairs, vec![(0, 0, 0)]);
        assert_eq!(m.resolved_left, vec![0]);
        assert_eq!(m.left[1], Reason::Ambiguous);
    }
    #[test]
    fn disambiguation_respects_order_and_hash_cutoff() {
        let a = fixture(&[40, 80, 120, 160]);
        let mut b = fixture(&[40, 120, 80, 160]);
        b.hashes[3] = Some(3);
        let mut m = align(&a.hashes, &b.hashes, 1, 4);
        resolve(&a, &b, &mut m, 1);
        assert_eq!(m.pairs, vec![(0, 0, 0)]);
        assert_eq!(
            m.left,
            [
                Reason::Matched,
                Reason::Conflict,
                Reason::Conflict,
                Reason::Ambiguous
            ]
        );
    }
}

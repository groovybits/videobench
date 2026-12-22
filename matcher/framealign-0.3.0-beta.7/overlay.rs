//! Recover pairs when a fixed overlay is the only thumbnail difference.
use crate::align::{Alignment, Reason};
use crate::refine::{Clip, Grid};
use std::collections::HashMap;
use std::fmt::Write;

type Rect = [usize; 4];

fn bounds(a: &Grid, b: &Grid) -> Option<Rect> {
    let (mut x, mut y, mut right, mut bottom) = (16, 16, 0, 0);
    let mut changed = 0;
    for (k, (u, v)) in a.iter().zip(b).enumerate() {
        if u != v {
            changed += 1;
            x = x.min(k % 16);
            y = y.min(k / 16);
            right = right.max(k % 16 + 1);
            bottom = bottom.max(k / 16 + 1);
        }
    }
    if changed < 4 || (right - x) * (bottom - y) > a.len() / 4 {
        return None;
    }
    Some([x, y, right, bottom])
}

fn masked(grid: &Grid, [x, y, r, s]: Rect) -> Grid {
    let mut key = *grid;
    for row in y..s {
        key[row * 16 + x..row * 16 + r].fill(0);
    }
    key
}

// A repeated key on either side cannot establish identity, even if one
// of its copies already has a partner. The map checks full key equality.
fn index(grids: &[Grid], rect: Rect) -> HashMap<Grid, Option<usize>> {
    let mut keys = HashMap::new();
    for (i, grid) in grids.iter().enumerate() {
        keys.entry(masked(grid, rect))
            .and_modify(|v| *v = None)
            .or_insert(Some(i));
    }
    keys
}

pub struct Review {
    rect: Option<Rect>,
    added: Vec<usize>,
}

pub fn recover(a: &Clip, b: &Clip, map: &mut Alignment, radius: usize, cutoff: u32) -> Review {
    let mut review = Review {
        rect: None,
        added: Vec::new(),
    };
    let mut votes = HashMap::new();
    for &(i, j, _) in &map.pairs {
        if let Some(r) = bounds(&a.grids[i], &b.grids[j]) {
            *votes.entry(r).or_insert(0usize) += 1;
        }
    }
    let Some((rect, _)) = votes
        .into_iter()
        .find(|&(_, n)| n >= 8 && n * 4 >= map.pairs.len() * 3)
    else {
        return review;
    };
    review.rect = Some(rect);
    let left = index(&a.grids, rect);
    let right = index(&b.grids, rect);
    let mut support = vec![None; a.grids.len()];
    let mut added = Vec::new();
    for (i, g) in a.grids.iter().enumerate() {
        let key = masked(g, rect);
        if left[&key] != Some(i) {
            continue;
        }
        let Some(&Some(j)) = right.get(&key) else {
            continue;
        };
        if i.abs_diff(j) > radius || bounds(g, &b.grids[j]) != Some(rect) {
            continue;
        }
        let (Some(h), Some(k)) = (a.hashes[i], b.hashes[j]) else {
            continue;
        };
        let bits = (h ^ k).count_ones();
        let at = map.pairs.partition_point(|p| p.0 < i);
        if map.pairs.get(at).is_some_and(|p| (p.0, p.1) == (i, j)) {
            support[i] = Some(j);
            continue;
        }
        if map.left[i] == Reason::Matched
            || map.right[j] == Reason::Matched
            || (at > 0 && map.pairs[at - 1].1 >= j)
            || (at < map.pairs.len() && map.pairs[at].1 <= j)
        {
            continue;
        }
        support[i] = Some(j);
        // Neighboring motion can support a match even if an individual
        // neighbor is beyond the whole-picture hash limit.
        if bits <= cutoff {
            added.push((i, j, bits));
        }
    }
    // Require three consistent pairs with visible changes in the
    // unmasked area. Reject the entire extension if any new pairs cross.
    if !added.windows(2).all(|w| w[0].1 < w[1].1) {
        return review;
    }
    for (i, j, bits) in added {
        let key = masked(&a.grids[i], rect);
        let moving = (i.saturating_sub(3)..(i + 4).min(support.len()))
            .filter(|&t| {
                if !support[t].is_some_and(|v| v + i == j + t) {
                    return false;
                }
                let other = masked(&a.grids[t], rect);
                key.iter()
                    .zip(other)
                    .filter(|(p, q)| p.abs_diff(*q) >= 4)
                    .take(8)
                    .count()
                    == 8
            })
            .take(2)
            .count();
        if moving != 2 {
            continue;
        }
        map.left[i] = Reason::Matched;
        map.right[j] = Reason::Matched;
        map.pairs.push((i, j, bits));
        review.added.push(i);
    }
    map.pairs.sort_unstable_by_key(|p| p.0);
    review
}

impl Review {
    pub fn append(mut self, out: &mut String, map: &Alignment) {
        self.added.retain(|&i| map.left[i] == Reason::Matched);
        let rect = self
            .rect
            .map_or_else(|| "null".to_string(), |r| format!("{r:?}"));
        out.truncate(out.trim_end().len() - 1);
        write!(out,",\n  \"overlay\": {{\"grid\":[16,16],\"bounds\":{rect},\"recovered_left\":{:?}}}\n}}\n",self.added).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn masking_does_not_change_input_or_select_a_duplicate() {
        let mut x = [31; 256];
        x[0..4].fill(600);
        let y = [31; 256];
        let r = bounds(&x, &y).unwrap();
        assert_eq!(r, [0, 0, 4, 1]);
        assert_eq!(index(&[x, y], r)[&masked(&x, r)], None);
        assert_eq!(x[0], 600);
        assert_eq!(bounds(&x, &x), None);
        assert_eq!(bounds(&x, &[98; 256]), None);
    }
    #[test]
    fn recover_a_gap_with_distinct_backgrounds() {
        let a = Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: vec![Some(123); 12],
            grids: (0..12).map(|n| [n * 15 + 70; 256]).collect(),
        };
        let b = Clip {
            traces: Vec::new(),
            raw: Vec::new(),
            hashes: a.hashes.clone(),
            grids: a
                .grids
                .iter()
                .map(|g| {
                    let mut h = *g;
                    h[60..64].fill(700);
                    h
                })
                .collect(),
        };
        let mut map = Alignment {
            pairs: (0..12).filter(|i| *i != 6).map(|i| (i, i, 0)).collect(),
            left: vec![Reason::Matched; 12],
            right: vec![Reason::Matched; 12],
            resolved_left: vec![],
        };
        map.left[6] = Reason::Ambiguous;
        map.right[6] = Reason::Ambiguous;
        assert_eq!(recover(&a, &b, &mut map, 8, 8).added, [6]);
        assert_eq!(map.pairs.len(), 12);
        assert_eq!(map.pairs[6], (6, 6, 0));
    }
}

//! Competing occurrences in either input can make a visually correct
//! comparison unsuitable for a measurement requiring unique source frames.
use crate::align::{Alignment, Reason};
use crate::refine::{Clip, Grid};
use crate::sadd::{delta, Color};
use crate::scenes::Input;
use std::collections::HashMap;

const RUN: usize = 6;
const HORIZON: usize = 96;
// A cell is the sum of four 8-bit luma values. Bound the RMS error
// between two occurrences to four levels before comparing motion.
const MAX_ERROR: u64 = 256 * 4 * 4 * 4 * 4;

fn energy(a: &Grid, b: &Grid) -> u64 {
    a.iter()
        .zip(b)
        .map(|(&x, &y)| u64::from(x.abs_diff(y)).pow(2))
        .sum()
}

// Compare two spans inside one stream. Every step must move on both
// occasions. Its RMS change must exceed twice the larger endpoint error.
// This rejects a slide, a slow drift and incidental single-picture ties.
fn scan(
    grids: &[Grid],
    colors: &[Color],
    mut i: usize,
    mut j: usize,
    n: usize,
    marks: &mut [bool],
) {
    let mut len = 0;
    let mut last = 0;
    for _ in 0..n {
        let [y, u, v, ..] = delta(&colors[i], &colors[j]);
        let error = if y <= 4 * 64 && u.max(v) <= 2 * 64 {
            energy(&grids[i], &grids[j])
        } else {
            MAX_ERROR + 1
        };
        if error > MAX_ERROR {
            len = 0;
        } else {
            if len > 0 {
                let limit = 4 * error.max(last);
                if energy(&grids[i - 1], &grids[i]) <= limit
                    || energy(&grids[j - 1], &grids[j]) <= limit
                {
                    len = 0;
                }
            }
            len += 1;
            if len == RUN {
                marks[i + 1 - RUN..=i].fill(true);
                marks[j + 1 - RUN..=j].fill(true);
            } else if len > RUN {
                marks[i] = true;
                marks[j] = true;
            }
        }
        last = error;
        i += 1;
        j += 1;
    }
}

fn competing(clip: &Clip, colors: &[Color]) -> Vec<bool> {
    let n = clip.grids.len();
    let mut marks = vec![false; n];
    for lag in RUN..=HORIZON.min(n.saturating_sub(RUN)) {
        scan(&clip.grids, colors, 0, lag, n - lag, &mut marks);
    }
    // A partial replay can start mid-shot, beyond the local lag search.
    // Use only the previous identical non-flat hash as a hint. Verify every
    // six-frame span containing that hint with the same motion and color
    // checks as a local replay. This adds at most 2 * RUN - 1 tests per frame.
    if n > HORIZON + RUN {
        let mut previous = HashMap::new();
        for (j, &hash) in clip.hashes.iter().enumerate() {
            let Some(key) = hash else { continue };
            let Some(i) = previous.insert(key, j) else {
                continue;
            };
            if j - i <= HORIZON {
                continue;
            }
            let before = i.min(RUN - 1);
            let len = before + (n - j).min(RUN);
            if len >= RUN {
                scan(&clip.grids, colors, i - before, j - before, len, &mut marks);
            }
        }
    }
    // The shot index can nominate a more distant occurrence. A shot
    // label alone never removes a pair. Check the entire candidate run.
    let shots = Input {
        hashes: &clip.hashes,
        colors,
    }
    .shots();
    for shot in &shots {
        if let Some(k) = shot.repeat {
            let old = &shots[k];
            let len = shot.end - shot.start;
            if shot.start - old.start > HORIZON && len == old.end - old.start {
                scan(&clip.grids, colors, old.start, shot.start, len, &mut marks);
            }
        }
    }
    marks
}

pub(crate) fn screen(a: &Clip, b: &Clip, lc: &[Color], rc: &[Color], map: &mut Alignment) {
    let left = competing(a, lc);
    let right = competing(b, rc);
    map.pairs.retain(|&(i, j, _)| {
        if left[i] || right[j] {
            map.left[i] = Reason::PossibleReplay;
            map.right[j] = Reason::PossibleReplay;
            false
        } else {
            true
        }
    });
    map.resolved_left
        .retain(|&i| map.left[i] == Reason::Matched);
}

#[cfg(test)]
mod tests {
    use super::*;
    fn partial_replay(count: usize, collision: bool) -> Vec<bool> {
        let mut clip = Clip {
            raw: Vec::new(),
            hashes: vec![None; 144],
            grids: vec![[90; 256]; 144],
            traces: Vec::new(),
        };
        // One matching hash in the middle. Both runs start inside a shot.
        clip.grids[120..].fill([175; 256]);
        clip.hashes[12] = Some(0x5555);
        clip.hashes[132] = Some(0x5555);
        for k in 0..count {
            let value = 100 + k as u16 * 35;
            clip.grids[10 + k] = [value; 256];
            clip.grids[130 + k] = [value + if collision { 35 } else { 2 }; 256];
        }
        competing(&clip, &vec![[[90; 64]; 3]; 144])
    }

    #[test]
    fn distant_partial_replay_does_not_require_matching_shot_boundaries() {
        let mut expected = vec![false; 144];
        expected[10..16].fill(true);
        expected[130..136].fill(true);
        assert_eq!(partial_replay(6, false), expected);
    }

    #[test]
    fn distant_anchor_requires_motion_and_six_verified_frames() {
        assert!(!partial_replay(5, false).contains(&true));
        assert!(!partial_replay(6, true).contains(&true));
    }

    fn checked(a: &[u16], b: &[u16]) -> Vec<bool> {
        let x: Vec<Grid> = a.iter().chain(b).map(|&v| [v; 256]).collect();
        let mut found = vec![false; x.len()];
        scan(
            &x,
            &vec![[[90; 64]; 3]; x.len()],
            0,
            a.len(),
            b.len(),
            &mut found,
        );
        found
    }
    #[test]
    fn both_occurrences_include_the_first_and_last_frame() {
        let a = [100, 140, 180, 220, 260, 300, 340, 380, 420];
        let b = a.map(|x| x + 4);
        assert_eq!(checked(&a, &b), vec![true; 18]);
        assert_eq!(checked(&a[..5], &b[..5]), vec![false; 10]);
        let mut broken = b;
        broken[4] += 32;
        assert_eq!(checked(&a, &broken), vec![false; 18]);
    }
    #[test]
    fn stills_and_uncertain_motion_do_not_count() {
        assert_eq!(checked(&[12; 8], &[12; 8]), vec![false; 16]);
        let a = [20, 28, 36, 44, 52, 60, 68, 76];
        assert_eq!(checked(&a, &a.map(|v| v + 4)), vec![false; 16]);
        let x: Vec<Grid> = a.iter().cycle().take(16).map(|&v| [v; 256]).collect();
        let mut found = [false; 16];
        let mut color = [[[90; 64]; 3]; 16];
        color[12][1].fill(93);
        scan(&x, &color, 0, 8, 8, &mut found);
        assert_eq!(found, [false; 16]);
    }
}

//! Competing occurrences in either input can make a visually correct
//! comparison unsuitable for a measurement requiring unique source frames.
use crate::align::{Alignment, Reason};
use crate::refine::{Clip, Grid};
use crate::sadd::{delta, Color};
use crate::scenes::Input;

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

//! Describe consecutive matched steps on actual input clocks. Clock agreement
//! is supporting evidence for sampling, never a reason to create a new pair.
use std::fmt::Write;

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Step {
    pub left: u32,
    pub right: u32,
    pub run: u32,
}

pub fn observe(map: &[(usize, usize, u32)], a: &[i64], b: &[i64]) -> Vec<Step> {
    let mut out = vec![Step::default(); map.len()];
    if a.is_empty()
        || b.is_empty()
        || [a, b]
            .iter()
            .any(|pts| pts[0] == i64::MIN || pts.windows(2).any(|w| w[1] <= w[0]))
    {
        return out;
    }
    // A 60 to 24 conversion can alternate two- and three-frame strides.
    // Check elapsed time across a whole repeated cycle, rather than labeling
    // each individual stride a discontinuity. Require three complete periods
    // when inferring a multi-step cadence.
    let span = |start: usize, end: usize| {
        let (i, j, _) = map[start];
        let (x, y, _) = map[end];
        (x - i, y - j)
    };
    let agrees = |start: usize, end: usize| {
        let (i, j, _) = map[start];
        let (x, y, _) = map[end];
        let dt = i128::from(a[x]) - i128::from(a[i]);
        let du = i128::from(b[y]) - i128::from(b[j]);
        dt.max(du) <= 500_000 && (dt - du).abs() <= 2_000
    };
    for end in 1..map.len() {
        for period in 1..=end.min(6) {
            let (di, dj) = span(end - period, end);
            if di > 12 || dj > 12 || !agrees(end - period, end) {
                continue;
            }
            if period > 1 {
                if end < 3 * period {
                    continue;
                }
                let start = end - 3 * period;
                if !(start..end - period)
                    .all(|i| span(i, i + 1) == span(i + period, i + period + 1))
                    || !(0..3).all(|n| agrees(start + n * period, start + (n + 1) * period))
                {
                    continue;
                }
            }
            let (left, right) = (di as u32, dj as u32);
            let prev = out[end - 1];
            let run = if (left, right) == (prev.left, prev.right) {
                prev.run + 1
            } else {
                1
            };
            out[end] = Step { left, right, run };
            break;
        }
    }
    out
}

pub fn append(out: &mut String, steps: &[Step]) {
    out.truncate(out.trim_end().len() - 1);
    out.push_str(",\n  \"matched_steps\": [");
    for (i, v) in steps.iter().enumerate() {
        if i != 0 {
            out.push(',');
        }
        write!(out, "[{},{},{}]", v.left, v.right, v.run).unwrap();
    }
    out.push_str("]\n}\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn alternating_strides_need_three_cycles_and_matching_time() {
        let m: Vec<_> = (0..12).map(|i| (i * 5 / 2, i, 0)).collect();
        let x: Vec<_> = (0..30).map(|i| i * 1_000_000 / 60).collect();
        let y: Vec<_> = (0..12).map(|i| i * 1_000_000 / 24).collect();
        let z: Vec<_> = (0..12).map(|i| i * 1_000_000 / 30).collect();
        let obs = observe(&m, &x, &y);
        assert!(obs[..6].iter().all(|s| s.run == 0));
        assert_eq!(
            obs[11],
            Step {
                left: 5,
                right: 2,
                run: 6
            }
        );
        // Some isolated 2:1 steps fit a 30 Hz clock. They must never
        // build a sustained run or produce the 5:2 cadence.
        let other = observe(&m, &x, &z);
        assert!(other
            .iter()
            .all(|s| s.run <= 1 && (s.left, s.right) != (5, 2)));
        assert!(other.iter().any(|s| s.run == 1));
    }
    #[test]
    fn sampling_requires_both_clocks_and_resets_on_edits() {
        let m = [(0, 0, 0), (2, 1, 0), (4, 2, 0), (5, 3, 0)];
        let a = [0, 16667, 33333, 50000, 66667, 83333];
        let b = [0, 33333, 66667, 100000];
        let e = observe(&m, &a, &b);
        assert_eq!(
            e[2],
            Step {
                left: 2,
                right: 1,
                run: 2
            }
        );
        assert_eq!(e[3], Step::default());
        assert_eq!(
            observe(&m, &a, &[0, 0, 33333, 66667]),
            vec![Step::default(); 4]
        );
    }
}

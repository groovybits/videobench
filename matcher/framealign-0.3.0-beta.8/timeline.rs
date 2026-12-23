// SPDX-License-Identifier: LGPL-2.1-or-later
//! Observations only. Never change accepted pairs or infer a missing picture.
use crate::sadd::{quiet_spans, Color};

fn clock(side: &str, n: usize, pts: Option<&[i64]>, emit: &mut impl FnMut(&str)) {
    let Some(times) = pts.filter(|p| n != 0 && p.len() == n && !p.contains(&i64::MIN)) else {
        emit(&format!(
            r#"{{"kind":"clock_unavailable","side":"{side}"}}"#
        ));
        return;
    };
    // Work on positive observed intervals, independent of the starting offset.
    // Ignore regular rounding jitter. A long interval may be legitimate VFR.
    let mut steps: Vec<u64> = times
        .windows(2)
        .filter(|p| p[1] > p[0])
        .map(|p| p[1].abs_diff(p[0]))
        .collect();
    let mid = steps.len() / 2;
    let typical = (steps.len() >= 3).then(|| *steps.select_nth_unstable(mid).1);
    for (i, p) in times.windows(2).enumerate() {
        let (before, after) = (p[0], p[1]);
        let kind = if after == before {
            "same_pts"
        } else if after < before {
            "backward_pts"
        } else if typical.is_some_and(|t| after.abs_diff(before) > t.saturating_mul(2)) {
            "long_step"
        } else {
            continue;
        };
        let at = i + 1;
        let baseline = typical.map_or_else(|| "null".into(), |t| t.to_string());
        emit(&format!(
            r#"{{"kind":"{kind}","side":"{side}","at":{at},"before_us":{before},"after_us":{after},"median_step_us":{baseline}}}"#
        ));
    }
}

pub(crate) fn inspect(
    colors: [&[Color]; 2],
    times: [Option<&[i64]>; 2],
    pairs: impl Iterator<Item = (usize, usize)>,
    mut emit: impl FnMut(&str),
) {
    for (k, side) in ["left", "right"].into_iter().enumerate() {
        let c = colors[k];
        clock(side, c.len(), times[k], &mut emit);
        // Equality on 8x8 samples is weaker than equality on decoded pictures.
        let mut start = 0;
        for end in 1..=c.len() {
            if end == c.len() || c[end] != c[start] {
                if end - start >= 2 {
                    emit(&format!(
                        r#"{{"kind":"same_thumbnail","side":"{side}","range":[{start},{end}]}}"#
                    ));
                }
                start = end;
            }
        }
        for [start, end] in quiet_spans(c) {
            emit(&format!(
                r#"{{"kind":"quiet_run","side":"{side}","range":[{start},{end}]}}"#
            ));
        }
    }
    // Only intervals bounded on both ends by accepted correspondences.
    let mut prev = None;
    for (l, r) in pairs {
        if let Some((i, j)) = prev {
            if i < l && j < r {
                emit(&format!(
                    r#"{{"kind":"both_unmatched","left":[{i},{l}],"right":[{j},{r}]}}"#
                ));
            }
        }
        prev = Some((l + 1, r + 1));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn readings(times: &[i64]) -> Vec<String> {
        let mut v = Vec::new();
        clock("left", times.len(), Some(times), &mut |s| {
            v.push(s.to_owned())
        });
        v
    }
    #[test]
    fn unavailable_clock_never_shifts_indices() {
        for p in [&[][..], &[1, i64::MIN, 1]] {
            assert_eq!(
                readings(p),
                [r#"{"kind":"clock_unavailable","side":"left"}"#]
            );
        }
        for p in [None, Some(&[1, 1][..])] {
            let mut out = vec![];
            clock("right", 3, p, &mut |s| out.push(s.to_owned()));
            assert_eq!(out, [r#"{"kind":"clock_unavailable","side":"right"}"#]);
        }
    }
    #[test]
    fn clock_edges_and_extreme_offsets() {
        let v = readings(&[-5, 5, 5, -15, -5, 5, 100]);
        assert_eq!(v.len(), 3);
        for (row, kind, at) in [
            (&v[0], "same_pts", 2),
            (&v[1], "backward_pts", 3),
            (&v[2], "long_step", 6),
        ] {
            assert!(
                row.contains(kind)
                    && row.contains(&format!(r#""at":{at},"#))
                    && row.contains(r#""median_step_us":10"#)
            );
        }
        let m = i64::MAX;
        assert_eq!(readings(&[-m, -m + 1, -m + 2, -m + 3, m]).len(), 1);
        assert!(readings(&[m - 7, m - 6, m - 5, m - 3, m - 2]).is_empty());
        assert!(readings(&[0, 33_333, 66_667, 100_000, 133_333]).is_empty());
        assert!(readings(&[0, 1, 1000]).is_empty());
    }
    #[test]
    fn clips_without_anchors_or_one_sided_gaps_are_not_substitutions() {
        let c = [[[64u8; 64]; 3]; 8];
        for (map, expected) in [
            (vec![], 0),
            (vec![(1, 1)], 0),
            (vec![(1, 1), (2, 4)], 0),
            (vec![(1, 1), (5, 3)], 1),
        ] {
            let mut v = vec![];
            inspect([&c, &c], [None, None], map.into_iter(), |s| {
                v.push(s.to_string())
            });
            assert_eq!(
                v.iter().filter(|s| s.contains("both_unmatched")).count(),
                expected
            );
            if expected == 1 {
                assert_eq!(
                    v.last().unwrap(),
                    r#"{"kind":"both_unmatched","left":[2,5],"right":[2,3]}"#
                );
            }
            assert_eq!(v.iter().filter(|s| s.contains("quiet_run")).count(), 2);
            assert_eq!(v.iter().filter(|s| s.contains("same_thumbnail")).count(), 2);
            assert!(v.iter().all(|s| !s.contains("substitution")));
        }
    }
}

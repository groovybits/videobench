// SPDX-License-Identifier: LGPL-2.1-or-later
//! An independently clocked crawl can make a wrong lock look excellent.
//! The upper picture can contradict it, but cannot authorize a new pair.
use super::{Source, STRIDE};

const BODY: usize = 24 * 32;
const Y: usize = 32 * 32;

fn luma(s: Source<'_>, i: usize) -> &[u8] {
    &s.thumbnails[i * STRIDE..i * STRIDE + Y]
}

// Require broad motion in the lower band, not just a small bug or clock.
fn dominated(s: Source<'_>) -> bool {
    let mut upper = 0_u32;
    let mut lower = [0_u32; 4];
    for i in 1..s.times.len() {
        for (p, (&a, &b)) in luma(s, i).iter().zip(luma(s, i - 1)).enumerate() {
            let d = u32::from(a.abs_diff(b));
            if p < BODY {
                upper += d;
            } else {
                lower[p % 32 / 8] += d;
            }
        }
    }
    let n = (s.times.len() - 1) as u32;
    upper < 2 * n * BODY as u32
        && lower
            .iter()
            .filter(|&&v| v > 3 * n * 64 && 3 * v > upper)
            .count()
            >= 3
}

fn mean(s: Source<'_>) -> [f64; BODY] {
    let mut sums = [0.; BODY];
    for i in 0..s.times.len() {
        for (v, &y) in sums.iter_mut().zip(luma(s, i)) {
            *v += f64::from(y);
        }
    }
    sums.map(|v| v / s.times.len() as f64)
}

// A single internal deletion gives two candidate diagonals. Require an
// unambiguous switch and strong independent evidence on *both* sides.
fn splice(cost: &[[f64; 2]]) -> Option<usize> {
    locate(cost, 4.)
}

pub(super) fn locate(cost: &[[f64; 2]], ceiling: f64) -> Option<usize> {
    let mut prefix = 0.;
    let mut best = 0.;
    let mut runner = f64::NEG_INFINITY;
    let mut cut = 0;
    for (j, &[early, late]) in cost.iter().enumerate() {
        prefix += late - early;
        if prefix > best {
            runner = best;
            best = prefix;
            cut = j + 1;
        } else {
            runner = runner.max(prefix);
        }
    }
    if cut < 6 || cost.len() - cut < 6 || best - runner < 0.15 {
        return None;
    }
    for (k, side) in [&cost[..cut], &cost[cut..]].iter().enumerate() {
        let avg = |idx: usize| side.iter().map(|p| p[idx]).sum::<f64>() / side.len() as f64;
        let win = avg(k);
        let alt = avg(1 - k);
        if win > ceiling || alt < 2. * win || alt - win < 0.5 {
            return None;
        }
    }
    Some(cut)
}

pub(super) fn conflicts(
    mut sources: [Source<'_>; 2],
    fixed: &[(usize, usize)],
) -> Vec<(usize, usize)> {
    let flip = sources[0].times.len() < sources[1].times.len();
    if flip {
        sources.swap(0, 1);
    }
    let [a, b] = sources;
    let long = a.times.len();
    let short = b.times.len();
    let gap = long - short;
    if fixed.is_empty()
        || long > 256
        || short < 16
        || gap == 0
        || gap > short / 4
        || sources
            .iter()
            .any(|s| s.thumbnails.len() != s.times.len() * STRIDE)
    {
        return vec![];
    }
    let mut lo = i64::MAX;
    let mut hi = i64::MIN;
    for s in sources {
        for w in s.times.windows(2) {
            let dt = w[1].saturating_sub(w[0]);
            lo = lo.min(dt);
            hi = hi.max(dt);
        }
    }
    if lo < 8000 || hi - lo > 1500 || !dominated(a) || !dominated(b) {
        return vec![];
    }
    // Subtract each deck's stationary image. This reduces the influence
    // of fixed edge offsets when the two SD apertures differ.
    let [ma, mb] = sources.map(mean);
    let body = |i, j| {
        let (x, y) = (luma(a, i), luma(b, j));
        (0..BODY)
            .map(|p| {
                let d = (f64::from(x[p]) - ma[p]) - (f64::from(y[p]) - mb[p]);
                d * d
            })
            .sum::<f64>()
            / BODY as f64
    };
    let strip = |i, j| {
        luma(a, i)[BODY..]
            .iter()
            .zip(&luma(b, j)[BODY..])
            .map(|(&x, &y)| u32::from(x.abs_diff(y)))
            .sum::<u32>()
    };
    let cost: Vec<_> = (0..short).map(|j| [body(j, j), body(j + gap, j)]).collect();
    let Some(cut) = splice(&cost) else {
        return vec![];
    };
    fixed
        .iter()
        .copied()
        .filter(|&(u, v)| {
            let (i, j) = if flip { (v, u) } else { (u, v) };
            if i >= long || j >= short {
                return false;
            }
            let side = usize::from(j >= cut);
            let expected = j + side * gap;
            // Demand opposed evidence on this very pair. Ambiguous or
            // uninformative differences must leave the lock untouched.
            i != expected
                && strip(i, j) + ((Y - BODY) as u32) < strip(expected, j)
                && body(i, j) > cost[j][side] + 0.25
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ambiguous_and_edge_cuts_abstain() {
        let mut costs = vec![[0., 3.]; 24];
        assert_eq!(splice(&costs), None);
        costs[12..].fill([3., 0.]);
        assert_eq!(splice(&costs), Some(12));
        costs[12] = [1., 1.];
        assert_eq!(splice(&costs), None);
        costs[3..].fill([3., 0.]);
        assert_eq!(splice(&costs), None);
    }

    #[test]
    fn opposing_clocks_veto_only_the_contradicted_locks() {
        let t: Vec<_> = (0..40).map(|n| n * 40000).collect();
        let frames = |n: usize, ticker: bool| {
            let mut data = vec![0; n * STRIDE];
            for i in 0..n {
                let pos = if n < 40 && i >= 14 { i + 3 } else { i };
                data[i * STRIDE..i * STRIDE + BODY].fill(pos as u8);
                if ticker {
                    data[i * STRIDE + BODY..i * STRIDE + Y].fill((i % 2 * 180) as u8);
                }
            }
            data
        };
        let a = frames(40, true);
        let b = frames(37, true);
        let plain = frames(37, false);
        let x = Source {
            thumbnails: &a,
            pictures: &[],
            times: &t,
            sound: None,
        };
        let y = Source {
            thumbnails: &b,
            times: &t[..37],
            ..x
        };
        let locks = [(4, 4), (16, 16), (25, 22)];
        assert_eq!(conflicts([x, y], &locks), vec![(16, 16)]);
        assert_eq!(
            conflicts([y, x], &[(4, 4), (16, 16), (22, 25)]),
            vec![(16, 16)]
        );
        assert!(conflicts(
            [
                x,
                Source {
                    thumbnails: &plain,
                    ..y
                }
            ],
            &locks
        )
        .is_empty());
        assert!(conflicts([x, x], &locks).is_empty());
        let mut uneven = t.clone();
        uneven[8] += 5000;
        assert!(conflicts(
            [
                Source {
                    times: &uneven,
                    ..x
                },
                y
            ],
            &locks
        )
        .is_empty());
    }
}

//! Additional file correspondences for steady but different presentation rates.
//! Work on the slower clock regardless of which deck is the reference. A
//! confirmed hold can use a slow picture more than once, never a fast one.
use crate::{
    align::{Alignment, Reason},
    features::{Prepared, FILE_CHECK_LIMIT},
};

const SIZE: usize = 3 * crate::hash::SIDE * crate::hash::SIDE;
// Two occurrences of a 24 -> 25 duplication can be 24 slow ticks apart.
const LOOK: usize = 32;
const MAX_ERROR: u32 = 9 * SIZE as u32; // RMS <= 3 code values per thumbnail sample

fn period(t: &[i64]) -> Option<i128> {
    if !(4..=FILE_CHECK_LIMIT).contains(&t.len()) || t[0] == i64::MIN {
        return None;
    }
    let elapsed = |i: usize| i128::from(t[i]) - i128::from(t[0]);
    let last = t.len() - 1;
    let span = elapsed(last);
    // Allow a millisecond of container rounding, not discontinuities or VFR.
    (span > 0
        && (1..=last).all(|i| {
            t[i] > t[i - 1]
                && (elapsed(i) * last as i128 - span * i as i128).abs() <= 1000 * last as i128
        }))
    .then(|| (span + last as i128 / 2) / last as i128)
}

fn picture(c: &Prepared, i: usize) -> &[u8] {
    &c.thumbnails[i * SIZE..(i + 1) * SIZE]
}

fn cost(a: &[u8], b: &[u8]) -> u32 {
    let mut sum = 0;
    for (x, y) in a.chunks_exact(32).zip(b.chunks_exact(32)) {
        sum += x
            .iter()
            .zip(y)
            .map(|(&p, &q)| u32::from(p.abs_diff(q)).pow(2))
            .sum::<u32>();
        if sum > 2 * MAX_ERROR {
            break;
        }
    }
    sum
}

#[derive(Clone, Copy)]
struct Hit {
    fast: usize,
    error: u32,
    bits: u32,
}

// Compete against pictures before and after the nominal source time, even
// if those competitors are already claimed or ineligible for promotion.
fn candidates(
    [s, f]: [&Prepared; 2],
    [ts, tf]: [&[i64]; 2],
    limit: u32,
    search: usize,
) -> Vec<Vec<Hit>> {
    let mut rows = vec![Vec::<Hit>::new(); ts.len()];
    let mut min_error = vec![u32::MAX; ts.len()];
    let mut mid = 0;
    for (j, &t) in tf.iter().enumerate() {
        let elapsed = t.abs_diff(tf[0]);
        while mid + 1 < ts.len() && ts[mid + 1].abs_diff(ts[0]) <= elapsed {
            mid += 1;
        }
        let mut first = u32::MAX;
        let mut second = u32::MAX;
        let mut at = 0;
        for i in mid.saturating_sub(search)..(mid + search + 2).min(ts.len()) {
            let err = cost(picture(s, i), picture(f, j));
            min_error[i] = min_error[i].min(err);
            if err < first {
                second = first;
                first = err;
                at = i;
            } else {
                second = second.min(err);
            }
        }
        if first > MAX_ERROR || 2 * first >= second {
            continue;
        }
        if let (Some(x), Some(y)) = (s.clip.hashes[at], f.clip.hashes[j]) {
            let bits = (x ^ y).count_ones();
            if bits <= limit {
                rows[at].push(Hit {
                    fast: j,
                    error: first,
                    bits,
                });
            }
        }
    }
    for (r, min) in rows.iter_mut().zip(min_error) {
        // If an exact copy exists, do not expand it into near neighbours.
        r.retain(|h| h.error <= min.saturating_mul(4));
        if r.windows(2).any(|w| w[1].fast != w[0].fast + 1) {
            r.clear();
        }
    }
    rows
}

// Some converters round *each* timestamp to a delivery tick. With a
// millisecond container clock the duplicates can then fall 3 and 5 pictures
// apart instead of every 4. Accept that phase only if every independently
// identified group, both edges and the measured duration agree throughout.
fn follows_clock(rows: &[Vec<Hit>], t: &[i64], n: usize, slow: i128, fast: i128) -> bool {
    let tick = |us: i128| (us + fast / 2) / fast;
    let time = |i: usize| i128::from(t[i]) - i128::from(t[0]);
    rows.len() >= 8
        && tick(time(t.len() - 1) + slow) == n as i128
        && rows.iter().enumerate().all(|(i, row)| {
            let start = tick(time(i));
            let stop = if i + 1 == t.len() {
                n as i128
            } else {
                tick(time(i + 1))
            };
            !row.is_empty() && row[0].fast as i128 == start && start + row.len() as i128 == stop
        })
}

// Adjacent phases can look plausible on either side of an edit. If an
// uninterrupted region contains too many copies for its duration, do not
// attribute those extra copies to either phase. Check the shortest spans
// first so one long freeze does not veto the entire surrounding sequence.
fn withhold_surplus(rows: &mut [Vec<Hit>], slow: i128, fast: i128) {
    for width in 1..=LOOK.min(rows.len()) {
        let mut disputed = vec![false; rows.len()];
        for (start, span) in rows.windows(width).enumerate() {
            if span[0].is_empty()
                || span.iter().any(Vec::is_empty)
                || span
                    .windows(2)
                    .any(|w| w[0].last().unwrap().fast + 1 != w[1][0].fast)
            {
                continue;
            }
            let steps = span[width - 1].last().unwrap().fast - span[0][0].fast;
            if steps as i128 * fast >= width as i128 * slow {
                for (k, r) in span.iter().enumerate() {
                    if r.len() > 1 {
                        disputed[start + k] = true;
                    }
                }
            }
        }
        for (r, bad) in rows.iter_mut().zip(disputed) {
            if bad {
                r.clear();
            }
        }
    }
}

// Use every local starting offset, including after edits. Consecutive
// observations must fit one sampling phase. A missing or disputed picture
// can interrupt the run but cannot be manufactured by the clock.
fn supported(rows: &[Vec<Hit>], slow: i128, fast: i128) -> Vec<bool> {
    let mut ok = vec![false; rows.len()];
    for start in 0..rows.len() {
        if rows[start].is_empty() {
            continue;
        }
        let mut lo = i128::MAX;
        let mut hi = i128::MIN;
        let mut count = 0;
        let mut copies = 0;
        let mut prev = None;
        for (i, row) in rows.iter().enumerate().skip(start).take(LOOK) {
            if row.is_empty() {
                if i - start + 1 - count > 2 {
                    break;
                }
                continue;
            }
            if prev.is_some_and(|p| p >= row[0].fast) {
                break;
            }
            prev = Some(row.last().unwrap().fast);
            let offset = |j: usize| j as i128 * fast - i as i128 * slow;
            lo = lo.min(offset(row[0].fast));
            hi = hi.max(offset(prev.unwrap()));
            // A phase spanning a full slow period contains a surplus copy.
            if hi - lo >= slow {
                break;
            }
            count += 1;
            copies += usize::from(row.len() > 1);
            if count >= 4 {
                for k in start..=i {
                    if rows[k].len() == 1 || copies >= 2 {
                        ok[k] = true;
                    }
                }
            }
        }
    }
    ok
}

pub(crate) fn recover(
    clips: [&Prepared; 2],
    times: [&[i64]; 2],
    map: &mut Alignment,
    limit: u32,
    search: usize,
) -> Vec<[usize; 2]> {
    let (Some(a), Some(b)) = (period(times[0]), period(times[1])) else {
        return vec![];
    };
    let (slow, fast) = (a.max(b), a.min(b));
    if slow * 100 < fast * 104 || slow * 100 > fast * 401 || fast < 1000 {
        return vec![];
    }
    let s = usize::from(a < b);
    let f = 1 - s;
    let reasons = [&map.left, &map.right];
    for d in 0..2 {
        let n = times[d].len();
        if clips[d].clip.hashes.len() != n
            || clips[d].thumbnails.len() != n * SIZE
            || reasons[d].len() != n
        {
            return vec![];
        }
    }
    let mut rows = candidates(
        [clips[s], clips[f]],
        [times[s], times[f]],
        limit,
        search.min(128),
    );
    let orient = |i, j| if s == 0 { (i, j) } else { (j, i) };
    let locks: Vec<_> = map.pairs.iter().map(|&(i, j, _)| orient(i, j)).collect();
    let eligible = |r| matches!(r, Reason::Matched | Reason::Ambiguous | Reason::Distant);
    for (i, row) in rows.iter_mut().enumerate() {
        let before = locks.partition_point(|&(k, _)| k < i);
        let after = locks.partition_point(|&(k, _)| k <= i);
        if !eligible(reasons[s][i])
            || row.iter().any(|h| {
                !eligible(reasons[f][h.fast])
                    || (before > 0 && locks[before - 1].1 >= h.fast)
                    || (after < locks.len() && locks[after].1 <= h.fast)
            })
            || locks[before..after]
                .iter()
                .any(|&(_, j)| !row.iter().any(|h| h.fast == j))
        {
            row.clear();
        }
    }
    // Bound the ratio from below. Endpoint quantization must never turn
    // e.g. 2.0004 observed samples per picture into permission for a third.
    let uncertainty = |t: &[i64]| {
        let tick = if t.iter().all(|v| v % 1000 == 0) {
            1000
        } else {
            1
        };
        1 + tick / (t.len() - 1) as i128
    };
    let support = if follows_clock(&rows, times[s], times[f].len(), slow, fast) {
        vec![true; rows.len()]
    } else {
        withhold_surplus(
            &mut rows,
            slow - uncertainty(times[s]),
            fast + uncertainty(times[f]),
        );
        supported(&rows, slow, fast)
    };
    let mut added = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        if !support[i] {
            continue;
        }
        for h in row {
            let (l, r) = orient(i, h.fast);
            if locks.binary_search(&(i, h.fast)).is_ok() {
                continue;
            }
            added.push((l, r, h.bits));
        }
    }
    let mut all = map.pairs.clone();
    all.extend_from_slice(&added);
    all.sort_unstable();
    if all.windows(2).any(|w| {
        let (l, r) = orient(w[0].0, w[0].1);
        let (i, j) = orient(w[1].0, w[1].1);
        i < l || j <= r
    }) {
        return vec![];
    }
    map.pairs = all;
    for &(l, r, _) in &added {
        map.left[l] = Reason::Matched;
        map.right[r] = Reason::Matched;
    }
    added.into_iter().map(|(i, j, _)| [i, j]).collect()
}

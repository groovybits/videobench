//! Compare the order of consecutive identical Y/Cb/Cr thumbnails. A repeat
//! is evidence about its span, not a new, independently recognizable anchor.
use crate::{
    align::{Alignment, Reason},
    features::Prepared,
};
const BYTES: usize = 3 * crate::hash::SIDE * crate::hash::SIDE;

#[derive(Debug, PartialEq)]
pub(crate) struct Hold {
    pub left: [usize; 2],
    pub right: [usize; 2],
}

fn runs(clip: &Prepared, clock: &[i64]) -> Option<Vec<[usize; 2]>> {
    let n = clock.len();
    if !(2..=crate::features::FILE_CHECK_LIMIT).contains(&n)
        || clip.clip.hashes.len() != n
        || clip.thumbnails.len() != n * BYTES
        || clock[0] == i64::MIN
        || clock.windows(2).any(|w| w[1] <= w[0])
    {
        return None;
    }
    let mut out = Vec::new();
    let mut first = 0;
    for i in 1..n {
        if clip.thumbnails[(i - 1) * BYTES..i * BYTES]
            != clip.thumbnails[i * BYTES..(i + 1) * BYTES]
        {
            out.push([first, i]);
            first = i;
        }
    }
    out.push([first, n]);
    // A whole clip of just one picture provides no transition.
    (out.len() > 1).then_some(out)
}

pub(crate) fn scan(
    [a, b]: [&Prepared; 2],
    [ta, tb]: [&[i64]; 2],
    map: &mut Alignment,
) -> Vec<Hold> {
    let (Some(x), Some(y)) = (runs(a, ta), runs(b, tb)) else {
        return vec![];
    };
    if x.len() != y.len() || map.left.len() != ta.len() || map.right.len() != tb.len() {
        return vec![];
    }
    let mut holds = vec![];
    let mut equal = true;
    let mut locks = map.pairs.iter().peekable();
    for (&[i, e], &[j, f]) in x.iter().zip(&y) {
        if a.thumbnails[i * BYTES..(i + 1) * BYTES] != b.thumbnails[j * BYTES..(j + 1) * BYTES] {
            return vec![];
        }
        // No new pairing can contradict an existing lock.
        while let Some(&&(l, r, _)) = locks.peek() {
            if l >= e {
                break;
            }
            if r < j || r >= f || (e - i == f - j && l - i != r - j) {
                return vec![];
            }
            locks.next();
        }
        if e - i > 1 || f - j > 1 {
            holds.push(Hold {
                left: [i, e],
                right: [j, f],
            });
            equal &= e - i == f - j;
        }
    }
    if holds.is_empty() || locks.next().is_some() {
        return vec![];
    }
    // Do not decide where the surplus belongs inside a hold, even if all
    // thumbnails agree. A shift in delivery rate needs a distinct mapping.
    if !equal
        || ta
            .iter()
            .zip(tb)
            .any(|(&t, &u)| t.abs_diff(ta[0]) != u.abs_diff(tb[0]))
    {
        return holds;
    }
    // Compare by order only when the entire sequence including every
    // transition and relative timestamp agrees. Flat or vetoed pictures
    // cannot be added. There is no invented Hamming distance for a flat.
    let mut additions = vec![];
    for i in 0..ta.len() {
        match (map.left[i], map.right[i]) {
            (Reason::Matched, Reason::Matched) | (Reason::Flat, Reason::Flat) => continue,
            (Reason::Ambiguous, Reason::Ambiguous) => match (a.clip.hashes[i], b.clip.hashes[i]) {
                (Some(a), Some(b)) if a == b => additions.push((i, i, 0)),
                _ => return holds,
            },
            _ => return holds,
        }
    }
    let added = map.merge_program(&additions);
    map.resolved_left.extend(added.into_iter().map(|[i, _]| i));
    map.resolved_left.sort_unstable();
    holds
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Review original locks next to a single deletion, after all accepted
//! additions are known. The shorter deck supplies the direction of the mix.
use super::{aperture, field, Data, Model, Pair, Source};

fn step(pairs: &[Pair], long: usize, short: usize) -> Option<[Pair; 2]> {
    let gap = long.checked_sub(short)?;
    if gap == 0
        || pairs.len() < 4
        || pairs.iter().any(|&(i, j)| i >= long || j >= short)
        || pairs
            .windows(2)
            .any(|p| p[0].0 >= p[1].0 || p[0].1 >= p[1].1)
    {
        return None;
    }
    let n = pairs.iter().take_while(|&&(i, j)| i == j).count();
    if n < 2
        || pairs.len() - n < 2
        || pairs[n].1 - pairs[n - 1].1 > 6
        || pairs[n..].iter().any(|&(i, j)| i != j + gap)
    {
        return None;
    }
    Some([pairs[n - 1], pairs[n]])
}

// The opposite endpoint may itself have been withheld. Check its physical
// neighbor against both hypotheses before using it as a predictor.
fn crosses(data: &Data<'_>, model: &Model, (i, j): Pair, other: Pair) -> bool {
    let deleted = if other.0 > i { i + 1 } else { i - 1 };
    let [far, missing] = [other.0, deleted].map(|t| data.plane(0, t, 0));
    let near = data.plane(1, other.1, 0);
    let mut error = [0u64; 2];
    for y in 0..data.h {
        for x in 0..data.w {
            let b = near.get(x, y, model.crop[1], data.w);
            for (k, p) in [&far, &missing].iter().enumerate() {
                let diff = p.get(x, y, model.crop[0], data.w).abs_diff(b);
                error[k] += u64::from(diff).pow(2);
            }
        }
    }
    j.abs_diff(other.1) == 1 && 4 * error[0] < error[1]
}

pub(in crate::regional) fn screen(
    decks: [Source<'_>; 2],
    w: usize,
    h: usize,
    fixed: &[Pair],
    added: &[[usize; 2]],
    withheld: &[Pair],
) -> Vec<Pair> {
    let flip = decks[0].times.len() < decks[1].times.len();
    let orient = |(i, j)| if flip { (j, i) } else { (i, j) };
    let decks = if flip { [decks[1], decks[0]] } else { decks };
    let [long, short] = decks.map(|s| s.times.len());
    if w < 96
        || h < 64
        || !field::enough(w, h)
        || short < 12
        || long > 256
        || long == short
        || long - short > short / 4
        || fixed.len() + added.len() > short
    {
        return vec![];
    }
    let mut path: Vec<_> = fixed
        .iter()
        .copied()
        .filter(|p| withheld.binary_search(p).is_err())
        .chain(added.iter().map(|&[i, j]| (i, j)))
        .map(orient)
        .collect();
    path.sort_unstable();
    let Some(ends) = step(&path, long, short) else {
        return vec![];
    };
    if !ends.iter().any(|&p| fixed.contains(&orient(p))) {
        return vec![];
    }
    let (mut lo, mut hi) = (u64::MAX, 0);
    for deck in decks {
        for t in deck.times.windows(2) {
            if t[0] >= t[1] {
                return vec![];
            }
            let dt = t[1].abs_diff(t[0]);
            lo = lo.min(dt);
            hi = hi.max(dt);
        }
    }
    if lo < 8000 || hi - lo > 1500 {
        return vec![];
    }
    let data = Data { decks, w, h };
    let Some(model) = aperture(&data).and_then(|m| field::refine_margin(&data, m)) else {
        return vec![];
    };
    let mut out = vec![];
    for (i, j) in ends {
        if !fixed.contains(&orient((i, j))) {
            continue;
        }
        // Two supported diagonals guarantee a neighbor on each side.
        let other = if i == j {
            (i + (long - short) + 1, j + 1)
        } else {
            (i - (long - short) - 1, j - 1)
        };
        if crosses(&data, &model, (i, j), other) && field::mixed(&data, &model, (i, j), other) {
            out.push(orient((i, j)));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_one_bracketed_jump_in_final_map() {
        let base = [(0, 0), (20, 20), (27, 22), (47, 42)];
        assert_eq!(step(&base, 48, 43), Some([base[1], base[2]]));
        assert_eq!(step(&base[..3], 48, 43), None);
        assert_eq!(step(&base, 49, 43), None);
        assert_eq!(step(&base, 48, 48), None);
        for p in [
            (26, 22),
            (28, 23 + 1),
            (32, 27),
            (20, 20),
            (48, 43),
            (usize::MAX, 0),
        ] {
            assert_eq!(step(&[base[0], base[1], p, base[3]], 48, 43), None);
        }
    }
}

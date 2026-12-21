//! Optional hard cuts and recurring shots. This module does not edit the pair map.
use crate::sadd::{delta, Color};
use std::fmt::Write;

const HISTORY: usize = 64;
const CROSS_LIMIT: usize = 1_000_000;
const SAMPLES: usize = 5;

#[derive(Debug)]
pub struct Shot {
    pub start: usize,
    pub end: usize,
    pub bits: Option<u32>,
    pub abs: [i32; 3],
    pub repeat: Option<usize>,
    pub recurring: bool,
    pub peer: Option<usize>,
    samples: [usize; SAMPLES],
}

#[derive(Clone, Copy)]
pub struct Input<'a> {
    pub hashes: &'a [Option<u64>],
    pub colors: &'a [Color],
}

fn bits(a: Option<u64>, b: Option<u64>) -> Option<u32> {
    Some((a? ^ b?).count_ones())
}

fn change(a: &Color, b: &Color) -> [i32; 3] {
    let [y, u, v, ..] = delta(a, b);
    [y, u, v]
}

fn energy([y, u, v]: [i32; 3]) -> i32 {
    y + u + v
}

impl Input<'_> {
    // A local spike needs a change in spatial layout, a large chroma
    // step, or a transition involving a flat picture. Require persistent
    // contrast across the boundary to suppress a one-picture flash.
    fn cut(&self, i: usize, d: [i32; 3], h: Option<u32>) -> bool {
        let c = self.colors;
        let e = energy(d);
        if e < 16 * 64
            || !(h.is_some_and(|n| n >= 17)
                || d[1] + d[2] >= 20 * 64
                || (h.is_none() && d[0] >= 32 * 64))
        {
            return false;
        }
        let dist = |x, y| energy(change(&c[x], &c[y]));
        if i >= 2 && (dist(i - 2, i - 1) * 2 >= e || dist(i - 2, i) * 2 < e) {
            return false;
        }
        if i + 1 < c.len() && (dist(i, i + 1) * 2 >= e || dist(i - 1, i + 1) * 2 < e) {
            return false;
        }
        true
    }

    pub fn shots(self) -> Vec<Shot> {
        assert_eq!(self.hashes.len(), self.colors.len());
        let mut shots = Vec::new();
        let mut push = |start, end, bits, abs| {
            let mut shot = Shot {
                start,
                end,
                bits,
                abs,
                peer: None,
                repeat: None,
                recurring: false,
                samples: std::array::from_fn(|k| {
                    start + (2 * k + 1) * (end - start) / (2 * SAMPLES)
                }),
            };
            shot.repeat = (shots.len().saturating_sub(HISTORY)..shots.len())
                .rev()
                .find(|&j| similar(self, &shots[j], self, &shot));
            if let Some(j) = shot.repeat {
                shot.recurring = true;
                shots[j].recurring = true;
            }
            shots.push(shot);
        };
        let (mut start, mut h, mut d) = (0, None, [0; 3]);
        for i in 1..self.colors.len() {
            let jump = change(&self.colors[i - 1], &self.colors[i]);
            let distance = bits(self.hashes[i - 1], self.hashes[i]);
            if self.cut(i, jump, distance) {
                push(start, i, h, d);
                (start, h, d) = (i, distance, jump);
            }
        }
        if !self.colors.is_empty() {
            push(start, self.colors.len(), h, d);
        }
        shots
    }
}

// Relative sample positions preserve order. Check color layout independently
// of the perceptual hash. Blank slates and very short shots cannot qualify.
fn similar(a: Input<'_>, x: &Shot, b: Input<'_>, y: &Shot) -> bool {
    let (m, n) = (x.end - x.start, y.end - y.start);
    if m.min(n) < 8 || m.abs_diff(n) > m.min(n) / 10 {
        return false;
    }
    x.samples
        .iter()
        .zip(&y.samples)
        .filter(|&(&i, &j)| {
            bits(a.hashes[i], b.hashes[j]).is_some_and(|v| v <= 10)
                && change(&a.colors[i], &b.colors[j])
                    .iter()
                    .all(|&v| v <= 6 * 64)
        })
        .count()
        >= 4
}

// Never choose one of several plausible occurrences. A partial search
// would make the remaining candidates look unique, so skip it entirely.
pub fn link(a: Input<'_>, x: &mut [Shot], b: Input<'_>, y: &mut [Shot]) -> bool {
    if x.len().saturating_mul(y.len()) > CROSS_LIMIT {
        return false;
    }
    let mut left = vec![0; x.len()];
    let mut right = vec![0; y.len()];
    for (i, s) in x.iter_mut().enumerate() {
        for (j, t) in y.iter_mut().enumerate() {
            if similar(a, s, b, t) {
                left[i] += 1;
                right[j] += 1;
                s.peer = Some(j);
                t.peer = Some(i);
            }
        }
    }
    for (i, s) in x.iter_mut().enumerate() {
        s.peer = s.peer.filter(|&j| left[i] == 1 && right[j] == 1);
    }
    for (j, t) in y.iter_mut().enumerate() {
        t.peer = t.peer.filter(|&i| right[j] == 1 && left[i] == 1);
    }
    true
}

fn blocks(shots: &[Shot]) -> Vec<[usize; 3]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < shots.len() {
        let Some(prev) = shots[i].repeat else {
            i += 1;
            continue;
        };
        let mut n = 1;
        while n < i - prev && i + n < shots.len() && shots[i + n].repeat == Some(prev + n) {
            n += 1;
        }
        if n >= 2 {
            out.push([prev, i, n]);
        }
        i += n;
    }
    out
}

// Extra material between two unique links to consecutive shots in the
// other input. This cannot tell an insertion from a deletion or classify ads.
fn extra_ranges(shots: &[Shot]) -> Vec<[usize; 2]> {
    let mut out = Vec::new();
    let mut last: Option<(usize, usize)> = None;
    for (i, s) in shots.iter().enumerate() {
        if let Some(j) = s.peer {
            if let Some((prev, other)) = last {
                if i > prev + 1 && j == other + 1 {
                    out.push([shots[prev].end, s.start]);
                }
            }
            last = Some((i, j));
        }
    }
    out
}

fn json(out: &mut String, input: Input<'_>, shots: &[Shot], pts: Option<&[i64]>) {
    let number = |v: Option<usize>| v.map_or_else(|| "null".into(), |n| n.to_string());
    write!(out, r#"{{"frames":{},"shots":["#, input.colors.len()).unwrap();
    for (idx, s) in shots.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let time = pts.map_or_else(|| "null".into(), |t| t[s.start].to_string());
        write!(out,r#"{{"start":{},"end":{},"start_us":{},"cut_bits":{},"cut_sadd":{:?},"repeat_of":{},"recurring":{},"peer":{},"phash":["#,
            s.start,s.end,time,number(s.bits.map(|n|n as usize)),s.abs,number(s.repeat),s.recurring,number(s.peer)).unwrap();
        for (k, &i) in s.samples.iter().enumerate() {
            if k > 0 {
                out.push(',');
            }
            if let Some(h) = input.hashes[i] {
                write!(out, r#""{h:016x}""#).unwrap();
            } else {
                out.push_str("null");
            }
        }
        out.push_str("]}");
    }
    write!(
        out,
        r#"],"repeated_blocks":{:?},"extra_ranges":{:?}}}"#,
        blocks(shots),
        extra_ranges(shots)
    )
    .unwrap();
}

pub fn report(
    a: Input<'_>,
    b: Option<Input<'_>>,
    times: [Option<&[i64]>; 2],
    mean: bool,
) -> String {
    let mut x = a.shots();
    let mut y = b.map(Input::shots).unwrap_or_default();
    let linked = b.is_some_and(|other| link(a, &mut x, other, &mut y));
    let method = if mean { "mean64" } else { "median63" };
    let mut out = format!(r#"{{"hash":"{method}","compared":{linked},"left":"#);
    json(&mut out, a, &x, times[0]);
    if let Some(other) = b {
        out.push_str(r#","right":"#);
        json(&mut out, other, &y, times[1]);
    }
    out.push('}');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(labels: &[u8], n: usize) -> (Vec<Option<u64>>, Vec<Color>) {
        let frames = labels.iter().flat_map(|&k| std::iter::repeat(k).take(n));
        let hashes = frames
            .clone()
            .map(|k| Some(if k % 2 == 0 { 0 } else { u64::MAX }))
            .collect();
        let colors = frames.map(|k| [[k * 40; 64]; 3]).collect();
        (hashes, colors)
    }
    #[test]
    fn repeats_are_ambiguous_even_at_first_occurrence() {
        let (h, c) = run(&[0, 1, 2, 0, 1, 3], 10);
        let a = Input {
            hashes: &h,
            colors: &c,
        };
        let (k, d) = run(&[0, 1, 2, 3], 10);
        let b = Input {
            hashes: &k,
            colors: &d,
        };
        let (mut x, mut y) = (a.shots(), b.shots());
        assert!(link(a, &mut x, b, &mut y));
        assert_eq!(blocks(&x), [[0, 3, 2]]);
        assert!(x[0].recurring && x[4].recurring);
        assert_eq!(x[0].peer, None);
        assert_eq!(y[0].peer, None);
        assert_eq!(x[5].peer, Some(3));
        assert_eq!(extra_ranges(&x), [[30, 50]]);
        assert!(extra_ranges(&y).is_empty());
    }
    #[test]
    fn chroma_cut_and_flat_slates() {
        let (_, mut c) = run(&[0, 1, 0], 10);
        for frame in &mut c {
            frame[0] = [125; 64];
        }
        let h = vec![None; c.len()];
        let shots = Input {
            hashes: &h,
            colors: &c,
        }
        .shots();
        assert_eq!(shots.len(), 3);
        assert_eq!(shots[1].start, 10);
        assert_eq!(shots[1].bits, None);
        assert!(!shots[2].recurring);
    }
    #[test]
    fn flash_and_regular_motion_are_not_cuts() {
        let (mut h, mut c) = run(&[0], 20);
        h[9] = None;
        c[9] = [[230; 64]; 3];
        assert_eq!(
            Input {
                hashes: &h,
                colors: &c
            }
            .shots()
            .len(),
            1
        );
        let (h, c) = run(&[0, 1, 0, 1, 0, 1], 1);
        assert_eq!(
            Input {
                hashes: &h,
                colors: &c
            }
            .shots()
            .len(),
            1
        );
    }
    #[test]
    fn cut_needs_both_structure_and_absolute_change_for_luma() {
        let (h, mut c) = run(&[0, 1], 10);
        for f in &mut c {
            f[1] = [10; 64];
            f[2] = [100; 64];
        }
        let observed = |c: &[Color]| {
            Input {
                hashes: &h,
                colors: c,
            }
            .shots()
        };
        assert_eq!(observed(&c)[1].bits, Some(64));
        for f in &mut c {
            f[0] = [11; 64];
        }
        assert_eq!(observed(&c).len(), 1);
    }
    #[test]
    fn singleton_has_no_fabricated_boundary_or_clock() {
        let (h, c) = run(&[1], 1);
        let a = Input {
            hashes: &h,
            colors: &c,
        };
        let shots = a.shots();
        assert_eq!((shots[0].start, shots[0].end), (0, 1));
        assert!(report(a, None, [None, None], true).contains(r#""start_us":null"#));
    }
    #[test]
    fn oversized_search_never_confers_uniqueness() {
        let labels: Vec<_> = (0..1001).map(|i| (i % 2) as u8).collect();
        let (h, c) = run(&labels, 8);
        let a = Input {
            hashes: &h,
            colors: &c,
        };
        let (mut x, mut y) = (a.shots(), a.shots());
        assert!(!link(a, &mut x, a, &mut y));
        assert!(x.iter().chain(&y).all(|s| s.peer.is_none()));
    }
}

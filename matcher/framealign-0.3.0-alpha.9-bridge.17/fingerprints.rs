//! Compact acoustic landmarks for local search. Each bit describes a relative
//! spectral feature. A landmark is a timing clue, never a scored media pair.
use crate::audio::LIMIT;
use std::f64::consts::TAU;

pub const HOP: usize = 480;
const FRAME: usize = HOP * 4;
// Integer Goertzel bins on a 40 ms Hann window, at 25 Hz intervals.
const BINS: [usize; 33] = [
    4, 6, 8, 10, 12, 14, 17, 20, 23, 27, 31, 36, 42, 48, 55, 63, 72, 82, 93, 105, 118, 132, 148,
    166, 186, 208, 232, 258, 286, 316, 348, 384, 424,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Landmark {
    /// Start of the current 40 ms window on the 48 kHz clock.
    pub sample: usize,
    pub bits: u64,
}

/// Compare energy across 33 frequencies and against the preceding window.
/// Skip weak or narrow-band patches. Positive gain and polarity cancel out.
pub fn extract(pcm: &[f32]) -> Vec<Landmark> {
    if pcm.len() > LIMIT || pcm.iter().any(|x| !x.is_finite() || x.abs() > 64.) {
        return vec![];
    }
    let weights: [f64; FRAME] =
        std::array::from_fn(|i| 0.5 - 0.5 * (TAU * i as f64 / FRAME as f64).cos());
    let coeff = BINS.map(|k| 2. * (TAU * k as f64 / FRAME as f64).cos());
    let mut history = [[0.; 33]; 4];
    let mut prints = Vec::new();
    for (step, frame) in pcm.windows(FRAME).step_by(HOP).enumerate() {
        let mut a = [0.; 33];
        let mut b = [0.; 33];
        for (&v, &weight) in frame.iter().zip(&weights) {
            let sample = f64::from(v) * weight;
            for k in 0..33 {
                let y = sample + coeff[k] * a[k] - b[k];
                b[k] = a[k];
                a[k] = y;
            }
        }
        let mut band = [0.; 33];
        for i in 0..33 {
            band[i] = a[i] * a[i] + b[i] * b[i] - coeff[i] * a[i] * b[i];
        }
        let prev = std::mem::replace(&mut history[step % 4], band);
        let energy = band.iter().sum::<f64>();
        let past = prev.iter().sum::<f64>();
        if energy.min(past) < 1e-4 || band.iter().filter(|x| **x > energy * 0.001).count() < 5 {
            continue;
        }
        let mut bits = 0;
        for i in 0..32 {
            bits |= u64::from(band[i] > band[i + 1]) << i;
            bits |= u64::from(band[i] * past > prev[i] * energy) << (32 + i);
        }
        prints.push(Landmark {
            sample: step * HOP,
            bits,
        });
    }
    prints
}

fn best(a: &[Landmark], b: &[Landmark]) -> Vec<Option<usize>> {
    a.iter()
        .map(|f| {
            let (mut nearest, mut second, mut pos) = (65, 65, 0);
            for (j, g) in b.iter().enumerate() {
                let d = (f.bits ^ g.bits).count_ones();
                if d < nearest {
                    second = nearest;
                    nearest = d;
                    pos = j;
                } else {
                    second = second.min(d);
                }
            }
            (nearest <= 14 && second >= nearest + 4).then_some(pos)
        })
        .collect()
}

/// Return reciprocal, unambiguous local offsets with at least three other
/// agreements within 150 ms. Offsets are quantized to a 10 ms grid.
pub fn anchors(a: &[Landmark], b: &[Landmark]) -> Vec<(usize, usize)> {
    if a.len().max(b.len()) > LIMIT / HOP {
        return vec![];
    }
    let rev = best(b, a);
    let hits: Vec<_> = best(a, b)
        .into_iter()
        .enumerate()
        .filter_map(|(i, hit)| {
            let j = hit?;
            (rev[j] == Some(i)).then_some((a[i].sample, b[j].sample))
        })
        .collect();
    hits.iter()
        .copied()
        .filter(|&(x, y)| {
            hits.iter()
                .filter(|&&(u, v)| {
                    x.abs_diff(u) <= 15 * HOP && u as i128 - x as i128 == v as i128 - y as i128
                })
                .take(4)
                .count()
                == 4
        })
        .collect()
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Anchor {
    pub reference: u32,
    pub candidate: u32,
}

/// Collect sample positions for the optional FFmpeg diagnostic.
/// # Safety
/// Both PCM arrays must be readable for the specified lengths. The output
/// must be writable for capacity anchors and disjoint from the input arrays.
#[no_mangle]
pub unsafe extern "C" fn framealign_anchors_v1(
    a: *const f32,
    na: usize,
    b: *const f32,
    nb: usize,
    out: *mut Anchor,
    capacity: usize,
) -> i32 {
    if a.is_null() || b.is_null() || out.is_null() || na.max(nb) > LIMIT {
        return -1;
    }
    let x = extract(unsafe { std::slice::from_raw_parts(a, na) });
    let y = extract(unsafe { std::slice::from_raw_parts(b, nb) });
    let pairs = anchors(&x, &y);
    if pairs.len() > capacity {
        return -1;
    }
    for (k, &(i, j)) in pairs.iter().enumerate() {
        unsafe {
            out.add(k).write(Anchor {
                reference: i as u32,
                candidate: j as u32,
            })
        };
    }
    pairs.len() as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changing_offset_and_repeats() {
        let mut seed = 682u32;
        let x: Vec<f32> = (0..48000)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                (seed as i32) as f32 / 3e9
            })
            .collect();
        let mut y: Vec<_> = x.iter().map(|s| -s * 0.5).collect();
        y.drain(24000..28800);
        let (a, b) = (extract(&x), extract(&y));
        let pairs = anchors(&a, &b);
        assert!(pairs.iter().filter(|(x, y)| x == y).count() >= 35);
        assert!(pairs.iter().filter(|(x, y)| *x == *y + 4800).count() >= 25);
        assert_eq!(
            pairs,
            anchors(&b, &a)
                .into_iter()
                .map(|(y, x)| (x, y))
                .collect::<Vec<_>>()
        );
        let looped = extract(&x[..4800].repeat(6));
        assert!(anchors(&looped, &looped).is_empty());
        assert!(extract(&vec![0.; 48000]).is_empty());
    }
}

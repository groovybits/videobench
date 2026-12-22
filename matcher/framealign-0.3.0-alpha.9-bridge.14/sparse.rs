//! Use a small intersection of moving samples when most of the image is still.
//! Selection takes place independently on each side, before pooling the luma.
use crate::{consensus::Diagonal, hash::SIDE, refine::Grid};

const PIXELS: usize = SIDE * SIDE;
const KEEP: usize = 32;
type Image = [u8; PIXELS];
type Vector = [f64; KEEP];

#[derive(Debug)]
pub(crate) struct Trace {
    index: [u16; KEEP],
    triples: [[u8; 3]; KEEP],
    sums: [i32; 3],
    concentrated: bool,
}

impl Trace {
    pub(crate) fn new(previous: &Image, center: &Image, next: &Image) -> Self {
        let frames = [previous, center, next];
        let sums = frames.map(|row| row.iter().map(|&v| i32::from(v)).sum::<i32>());
        // Subtract uniform brightness changes in fixed point. Break activity
        // ties by location so the top set never depends on the other input.
        let mut ranked: [(i32, u16); PIXELS] = std::array::from_fn(|k| {
            let change = |t: usize| {
                let delta = i32::from(frames[t][k]) - i32::from(center[k]);
                (delta * PIXELS as i32 - (sums[t] - sums[1])).abs()
            };
            (-change(0).max(change(2)), k as u16)
        });
        ranked.select_nth_unstable(KEEP);
        // The same 32 samples can represent a tiny moving subject or just
        // the fastest part of a busy scene. Measure their share of activity.
        let power = |v: &[(i32, u16)]| v.iter().map(|p| i64::from(p.0).pow(2)).sum::<i64>();
        let total = power(&ranked);
        let concentrated = total > 0 && 3 * power(&ranked[..KEEP]) >= 2 * total;
        let mut index = std::array::from_fn(|k| ranked[k].1);
        index.sort_unstable();
        let triples = index.map(|k| frames.map(|f| f[k as usize]));
        Self {
            index,
            triples,
            sums,
            concentrated,
        }
    }

    fn values(&self, k: usize) -> [f64; 3] {
        std::array::from_fn(|t| {
            f64::from(self.triples[k][t]) - f64::from(self.sums[t]) / PIXELS as f64
        })
    }
}

fn dot(a: &Vector, b: &Vector) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn remove(x: &mut Vector, y: &Vector) {
    let scale = dot(x, y) / dot(y, y).max(1.);
    for (a, b) in x.iter_mut().zip(y) {
        *a -= scale * b;
    }
}

#[derive(Default)]
struct Vote {
    lag: f64,
    correlation: f64,
    explained: f64,
    center: bool,
    nearby: bool,
}

#[derive(Default)]
struct Common {
    motion: Vector,
    bend: Vector,
    light: Vector,
    error: Vector,
    cross: f64,
    energy: f64,
    fourth: f64,
    n: usize,
    speed: f64,
}

fn common(a: &Trace, b: &Trace) -> Common {
    let (mut i, mut j, mut n) = (0, 0, 0);
    let mut motion = [0.; KEEP];
    let mut bend = [0.; KEEP];
    let mut light = [0.; KEEP];
    let mut error = [0.; KEEP];
    let (mut cross, mut energy, mut fourth) = (0., 0., 0.);
    while i < KEEP && j < KEEP {
        if a.index[i] < b.index[j] {
            i += 1;
        } else if a.index[i] > b.index[j] {
            j += 1;
        } else {
            let [p, x, q] = a.values(i);
            let [r, y, s] = b.values(j);
            let (dx, dy) = (q - p, s - r);
            motion[n] = (dx + dy) * 0.25;
            bend[n] = ((q - x) + (s - y) + (p - x) + (r - y)) * 0.25;
            error[n] = y - x;
            light[n] = x + y;
            cross += 2. * dx * dy;
            energy += dx * dx + dy * dy;
            fourth += motion[n].powi(4);
            n += 1;
            i += 1;
            j += 1;
        }
    }
    let speed = dot(&motion, &motion);
    Common {
        motion,
        bend,
        light,
        error,
        cross,
        energy,
        fourth,
        n,
        speed,
    }
}

// A missing mixture warning is insufficient evidence of identity. Test seven
// adjacent centers on the original 32x32 changes, before pooling. Each
// screen uses only the strongest locations independently selected by both
// inputs. Badly compressed motion may not have enough shared locations.
pub(crate) fn synchronized(a: &[Trace], b: &[Trace], i: usize, j: usize) -> bool {
    // Trace k describes picture k+1. A seven-center test needs nine pictures.
    if i < 4 || j < 4 || i + 2 >= a.len() || j + 2 >= b.len() {
        return false;
    }
    let (mut cross, mut power, mut absolute, mut close) = (0., 0., 0., 0);
    for center in 0..7 {
        let v = common(&a[i - 4 + center], &b[j - 4 + center]);
        if v.n < 6 || v.speed < 4. * v.n as f64 || v.cross < 0.6 * v.energy {
            return false;
        }
        let projection = dot(&v.motion, &v.error);
        let lag = projection.abs() / v.speed;
        if center == 3 && lag > 0.05 {
            return false;
        }
        if lag <= 0.025 {
            close += 1;
        }
        absolute += lag;
        cross += projection;
        power += v.speed;
    }
    close >= 4 && absolute <= 7. * 0.04 && cross.abs() <= 0.02 * power
}

fn measure(a: &Trace, b: &Trace) -> Vote {
    let Common {
        mut motion,
        bend,
        mut light,
        error,
        cross,
        energy,
        fourth,
        n,
        speed,
    } = common(a, b);
    let residual = dot(&error, &error);
    if n < 12 || speed < 16. * n as f64 || residual < 1. || cross < 0.8 * energy {
        return Vote::default();
    }
    let projection = dot(&motion, &error);
    let lag = projection / speed;
    let correlation = projection.abs() / (speed * residual).sqrt();
    // Require a similar signed projection after removing curvature (shared
    // blur) and the component aligned with the current picture (contrast).
    remove(&mut motion, &bend);
    remove(&mut light, &bend);
    remove(&mut motion, &light);
    let remaining = dot(&motion, &motion).max(1.);
    let adjusted = dot(&motion, &error) * lag.signum();
    let support = adjusted / (remaining * residual).sqrt();
    let nearby = (0.07..=0.36).contains(&lag.abs()) && correlation >= 0.30 && support >= 0.18;
    let center = nearby
        && n >= 16
        && speed >= 100. * n as f64
        && cross >= 0.9 * energy
        && (0.085..=0.34).contains(&lag.abs())
        && correlation >= 0.60
        && support >= 0.40
        && (0.05..=0.45).contains(&(adjusted / remaining))
        && remaining >= 0.35 * speed
        && speed * speed >= 5. * fourth;
    Vote {
        lag,
        correlation,
        explained: lag * lag * speed / n as f64,
        center,
        nearby,
    }
}

pub(crate) fn suspect(
    a: &[Trace],
    b: &[Trace],
    i: usize,
    j: usize,
    path: &Diagonal,
    grids: [&Grid; 2],
) -> bool {
    // Trace k describes picture k+1. The three closest centers must agree
    // and one more must corroborate the shift. This spans at most nine pictures.
    if i < 4
        || j < 4
        || i + 2 >= a.len()
        || j + 2 >= b.len()
        || !path.consistent(i - 2, j - 2)
        || !path.consistent(i + 2, j + 2)
    {
        return false;
    }
    let sample = |k: usize| measure(&a[i - 4 + k], &b[j - 4 + k]);
    let center = sample(3);
    if !center.center {
        return false;
    }
    if !a[i - 1].concentrated || !b[j - 1].concentrated {
        // In broad motion, require the local signal to exceed the RMS
        // difference over the whole image by a factor of at least 1.5.
        if center.explained < 2.25 * background(grids[0], grids[1]) {
            return false;
        }
    }
    if translated(grids[0], grids[1]) {
        return false;
    }
    let consistent = |e: &Vote| (e.lag - center.lag).abs() <= 0.5 * center.lag.abs();
    [2, 4]
        .into_iter()
        .map(sample)
        .all(|v| v.nearby && consistent(&v))
        && [1, 5, 0, 6]
            .into_iter()
            .map(sample)
            .any(|v| v.correlation >= 0.3 && consistent(&v))
}

fn background(a: &Grid, b: &Grid) -> f64 {
    let (mut sum, mut energy) = (0., 0.);
    for (&x, &y) in a.iter().zip(b) {
        // A grid entry is the sum of four gray values.
        let r = (f64::from(x) - f64::from(y)) * 0.25;
        sum += r;
        energy += r * r;
    }
    let n = a.len() as f64;
    energy / n - (sum / n).powi(2)
}

// A translated picture can look like a lag on a moving edge. Test a simple
// displacement along each spatial gradient on the *whole* pooled picture.
// Keep the prior decision if either component plausibly explains the error.
fn translated(a: &Grid, b: &Grid) -> bool {
    const WIDTH: usize = SIDE / 2;
    let mean = |k: usize| (f64::from(a[k]) + f64::from(b[k])) * 0.5;
    [1, WIDTH].into_iter().any(|step| {
        let (mut g, mut r, mut gg, mut rr, mut gr) = (0., 0., 0., 0., 0.);
        for k in 0..a.len() {
            let grad = match k / step % WIDTH {
                0 => mean(k + step) - mean(k),
                p if p == WIDTH - 1 => mean(k) - mean(k - step),
                _ => (mean(k + step) - mean(k - step)) * 0.5,
            };
            let residual = f64::from(b[k]) - f64::from(a[k]);
            g += grad;
            r += residual;
            gg += grad * grad;
            rr += residual * residual;
            gr += grad * residual;
        }
        let n = a.len() as f64;
        let signal = n * gg - g * g;
        let error = n * rr - r * r;
        let cross = n * gr - g * r;
        // At least one tenth of a pooled cell and |correlation| >= 0.30.
        signal > 0.
            && error > 0.
            && cross.abs() >= 0.1 * signal
            && cross * cross >= 0.09 * signal * error
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    fn wave(lag: f64) -> Vec<Image> {
        (0..9)
            .map(|t| {
                std::array::from_fn(|k| {
                    if k >= KEEP {
                        128
                    } else {
                        let phase = k as f64 * TAU / KEEP as f64 + (t as f64 + lag) * 0.8;
                        (128. + 70. * phase.cos()).round() as u8
                    }
                })
            })
            .collect()
    }

    fn traces(frames: &[Image]) -> Vec<Trace> {
        frames
            .windows(3)
            .map(|f| Trace::new(&f[0], &f[1], &f[2]))
            .collect()
    }

    #[test]
    fn compact_trace_and_brightness_ties() {
        let still = Trace::new(&[80; PIXELS], &[120; PIXELS], &[100; PIXELS]);
        assert_eq!(still.index, std::array::from_fn(|i| i as u16));
        assert!(!measure(&still, &still).nearby);
        assert!(!still.concentrated);
        assert!(std::mem::size_of::<Trace>() <= 176);
    }

    #[test]
    fn require_sustained_shift_in_either_order_and_no_edit() {
        let a = traces(&wave(0.));
        let b = traces(&wave(0.15));
        let path = Diagonal::new(9, 9, &[]);
        let blank = [0u16; 256];
        let grids = [&blank, &blank];
        assert!(suspect(&a, &b, 4, 4, &path, grids));
        assert!(suspect(&b, &a, 4, 4, &path, grids));
        assert!(!suspect(&a, &a, 4, 4, &path, grids));
        assert!(!suspect(&a, &b, 3, 3, &path, grids));
        let cut = Diagonal::new(9, 9, &[(1, 2, 0)]);
        assert!(!suspect(&a, &b, 4, 4, &cut, grids));
        let mut one = wave(0.);
        one[4] = wave(0.15)[4];
        assert!(!suspect(&a, &traces(&one), 4, 4, &path, grids));
    }

    #[test]
    fn global_residual_ignores_brightness_and_uses_gray_units() {
        let a = [200; 256];
        let b = std::array::from_fn(|i| if i % 2 == 0 { 204 } else { 212 });
        assert_eq!(background(&a, &b), 1.);
        assert_eq!(background(&b, &a), 1.);
        assert_eq!(background(&a, &[220; 256]), 0.);
    }

    #[test]
    fn reject_a_spatial_explanation_for_timing() {
        let a = std::array::from_fn(|i| 500 + (i % 16) as u16 * (i % 16) as u16);
        let b = std::array::from_fn(|i| a[i] + 2 * (i % 16) as u16);
        assert!(translated(&a, &b) && translated(&b, &a));
        assert!(!translated(&a, &a));
    }

    #[test]
    fn feature_reader_keeps_the_right_center() {
        let pics = wave(0.);
        let bytes: Vec<_> = pics.iter().flatten().copied().collect();
        for enabled in [false, true] {
            let (clip, _) =
                crate::features::read_planes(&bytes[..], 9, true, false, true, false, enabled)
                    .unwrap();
            assert_eq!(clip.traces.len(), if enabled { 7 } else { 0 });
            for (trace, window) in clip.traces.iter().zip(pics.windows(3)) {
                let direct = Trace::new(&window[0], &window[1], &window[2]);
                assert_eq!(trace.index, direct.index);
                assert_eq!(trace.triples, direct.triples);
                assert_eq!(trace.sums, direct.sums);
            }
        }
    }
}

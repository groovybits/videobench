//! Bounded constant-offset estimate for mono floating-point PCM at 48 kHz.
//! Lag is candidate index minus reference index. Never used to accept a picture.
pub const RATE: usize = 48_000;
pub const LIMIT: usize = 12 * RATE;
const SEARCH: i32 = 2 * RATE as i32;
const STEP: usize = 32;
const MIN: usize = RATE / 2;

#[derive(Debug, PartialEq, Clone, Copy)]
#[repr(C)]
pub struct Alignment {
    pub lag: i32,
    pub overlap: u32,
    pub correlation: f64,
    pub rms_difference: f64,
    pub gain_db: f64,
}

fn overlap<'a>(a: &'a [f32], b: &'a [f32], lag: i32) -> (&'a [f32], &'a [f32]) {
    let a = a.get((-lag).max(0) as usize..).unwrap_or_default();
    let b = b.get(lag.max(0) as usize..).unwrap_or_default();
    let n = a.len().min(b.len());
    (&a[..n], &b[..n])
}

#[derive(Default)]
struct Moments {
    x: f64,
    y: f64,
    xx: f64,
    yy: f64,
    xy: f64,
    n: f64,
}

impl Moments {
    fn measure(a: &[f32], b: &[f32], stride: usize) -> Self {
        let mut s = Self::default();
        for (&x, &y) in a.iter().zip(b).step_by(stride) {
            let (x, y) = (x as f64, y as f64);
            s.x += x;
            s.y += y;
            s.xx += x * x;
            s.yy += y * y;
            s.xy += x * y;
            s.n += 1.;
        }
        s
    }

    fn corr(&self) -> f64 {
        let vx = self.xx - self.x * self.x / self.n;
        let vy = self.yy - self.y * self.y / self.n;
        if vx.min(vy) < 1e-10 * self.n {
            return 0.;
        }
        ((self.xy - self.x * self.y / self.n) / (vx * vy).sqrt()).clamp(-1., 1.)
    }
}

// A low-rate waveform signature. Subtract adjoining block means to reduce
// sensitivity to DC and slow changes in level. Verify on original samples.
fn signature(a: &[f32]) -> Vec<f32> {
    let sums: Vec<_> = a
        .chunks_exact(STEP)
        .map(|x| x.iter().sum::<f32>())
        .collect();
    sums.windows(2).map(|w| w[1] - w[0]).collect()
}

/// Require a distinct coarse peak and consistent signed correlation in four
/// quarters of the common interval. Reject short, periodic or conflicting inputs.
pub fn align(a: &[f32], b: &[f32]) -> Option<Alignment> {
    let min = MIN.max(a.len().min(b.len()) / 2);
    if a.len().min(b.len()) < MIN
        || a.len().max(b.len()) > LIMIT
        || a.iter().chain(b).any(|x| !x.is_finite() || x.abs() > 64.)
    {
        return None;
    }
    let (x, y) = (signature(a), signature(b));
    let radius = SEARCH / STEP as i32;
    let mut peaks = Vec::new();
    for lag in -radius..=radius {
        let (u, v) = overlap(&x, &y, lag);
        if (u.len() + 1) * STEP >= min.saturating_sub(STEP) {
            peaks.push((lag, Moments::measure(u, v, 1).corr().abs()));
        }
    }
    let &(peak, score) = peaks.iter().max_by(|a, b| a.1.total_cmp(&b.1))?;
    if score < 0.18
        || peaks
            .iter()
            .any(|&(lag, s)| (lag - peak).abs() > 2 && s + 0.08 >= score)
    {
        return None;
    }
    let center = peak * STEP as i32;
    let mut best = (0, 0.);
    let range = 2 * STEP as i32;
    for lag in (center - range).max(-SEARCH)..=(center + range).min(SEARCH) {
        let (u, v) = overlap(a, b, lag);
        if u.len() < min {
            continue;
        }
        let c = Moments::measure(u, v, 1 + u.len() / 32_000).corr().abs();
        if c > best.1 {
            best = (lag, c);
        }
    }
    let lag = best.0;
    let (u, v) = overlap(a, b, lag);
    let m = Moments::measure(u, v, 1);
    let c = m.corr();
    if c.abs() < 0.85 {
        return None;
    }
    for k in 0..4 {
        let block = k * u.len() / 4..(k + 1) * u.len() / 4;
        if Moments::measure(&u[block.clone()], &v[block], 1).corr() * c.signum() < 0.8 {
            return None;
        }
    }
    Some(Alignment {
        lag,
        overlap: u.len() as u32,
        correlation: c,
        rms_difference: ((m.xx + m.yy - 2. * m.xy).max(0.) / m.n).sqrt(),
        gain_db: 10. * (m.yy / m.xx).log10(),
    })
}

/// Return 1 for a verified common interval and 0 for unavailable timing.
///
/// # Safety
/// The two PCM arrays must be readable for their stated lengths and out must
/// point to one writable Alignment, disjoint from both input arrays.
#[no_mangle]
pub unsafe extern "C" fn framealign_audio_v1(
    a: *const f32,
    na: usize,
    b: *const f32,
    nb: usize,
    out: *mut Alignment,
) -> i32 {
    if a.is_null() || b.is_null() || out.is_null() || na.max(nb) > LIMIT {
        return 0;
    }
    let a = unsafe { std::slice::from_raw_parts(a, na) };
    let b = unsafe { std::slice::from_raw_parts(b, nb) };
    match align(a, b) {
        Some(hit) => {
            unsafe { out.write(hit) };
            1
        }
        None => 0,
    }
}

/// Candidate minus reference, including the decoder start times, in microseconds.
/// A positive value means the candidate arrives later.
#[no_mangle]
pub extern "C" fn framealign_delay_us(lag: i32, a: i64, b: i64) -> i64 {
    if a == i64::MIN || b == i64::MIN {
        return i64::MIN;
    }
    let samples = (f64::from(lag) * 1e6 / RATE as f64).round() as i64;
    b.checked_sub(a)
        .and_then(|n| n.checked_add(samples))
        .unwrap_or(i64::MIN)
}
/// Withhold a differential offset for unstable video delays. This does not
/// measure absolute lip sync. i64::MIN means unavailable.
#[no_mangle]
pub extern "C" fn framealign_av_us(audio: i64, low: i64, high: i64, count: usize) -> i64 {
    if count < 3 || audio == i64::MIN || low == i64::MIN || high < low || high.abs_diff(low) > 2000
    {
        return i64::MIN;
    }
    audio
        .checked_sub(low + (high - low) / 2)
        .unwrap_or(i64::MIN)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn signal(n: usize) -> Vec<f32> {
        let mut state = 51u32;
        (0..n)
            .map(|_| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                (state as i32) as f32 / 3e9
            })
            .collect()
    }
    #[test]
    fn exact_and_inverted() {
        let a = signal(33000);
        let mut b = vec![0.; 1763];
        b.extend(a.iter().map(|v| -0.5 * v));
        let f = align(&a, &b).unwrap();
        let r = align(&b, &a).unwrap();
        assert_eq!((f.lag, r.lag, f.overlap), (1763, -1763, 33000));
        assert!((f.gain_db + 6.0206).abs() < 0.001 && f.correlation < -0.999);
    }
    #[test]
    fn ambiguous() {
        let a = signal(600).repeat(60);
        assert!(align(&a, &a).is_none());
        let a = vec![0.; MIN];
        assert!(align(&a, &a).is_none());
        let mut x = signal(32000);
        let y = x.clone();
        x[24000..].rotate_left(96);
        assert!(align(&x, &y).is_none());
        x[0] = f32::NAN;
        assert!(align(&x, &y).is_none());
        assert!(align(&x[..99], &y).is_none());
        assert!(align(&y, &vec![0.; LIMIT + 1]).is_none());
    }

    #[test]
    fn report_only_stable_differences() {
        assert_eq!(framealign_delay_us(480, 20000, 10000), 0);
        assert_eq!(framealign_av_us(10000, 1000, 3000, 3), 8000);
        assert_eq!(framealign_av_us(10000, 1000, 3001, 3), i64::MIN);
        assert_eq!(framealign_av_us(10000, 0, 0, 2), i64::MIN);
    }
}

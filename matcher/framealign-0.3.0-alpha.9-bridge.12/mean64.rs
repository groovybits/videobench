//! FFmpeg phash comparison for identical 32x32 luma samples.
//! Supply the thumbnail separately. This module does no scaling or range conversion.
use std::array;
use std::f64::consts::PI;

const N: usize = 32;
const FREQ: usize = 8;

pub struct Mean64 {
    basis: [[f64; N]; FREQ],
}

impl Mean64 {
    pub fn new() -> Self {
        let basis = array::from_fn(|k| {
            let norm = if k == 0 { 1.0 } else { 2.0 };
            let scale = (norm / N as f64).sqrt();
            array::from_fn(|i| scale * (PI * (i as f64 + 0.5) * k as f64 / N as f64).cos())
        });
        Self { basis }
    }

    fn spectrum(&self, luma: &[u8; N * N]) -> [f32; FREQ * FREQ] {
        let mut rows = [[0.0; FREQ]; N];
        for (y, output) in rows.iter_mut().enumerate() {
            let line = &luma[y * N..(y + 1) * N];
            for (u, kernel) in self.basis.iter().enumerate() {
                let baseline = if u == 0 { 0.0 } else { f64::from(line[0]) };
                for (&x, &weight) in line.iter().zip(kernel) {
                    output[u] += (f64::from(x) - baseline) * weight;
                }
            }
        }
        array::from_fn(|index| {
            if index == 0 {
                return 0.0;
            }
            let (v, u) = (index / FREQ, index % FREQ);
            let baseline = if v == 0 { 0.0 } else { rows[0][u] };
            let mut sum = 0.0;
            for (row, &weight) in rows.iter().zip(&self.basis[v]) {
                sum += (row[u] - baseline) * weight;
            }
            sum as f32
        })
    }

    // Row zero occupies the high byte. The cleared DC slot still votes.
    fn pack(band: &[f32; FREQ * FREQ]) -> u64 {
        let mean = (band.iter().map(|&x| f64::from(x)).sum::<f64>() / band.len() as f64) as f32;
        let mut bits = 0;
        for (idx, &coefficient) in band.iter().enumerate() {
            if coefficient > mean {
                let (v, u) = (idx / FREQ, idx % FREQ);
                bits |= 1u64 << ((FREQ - 1 - v) * FREQ + u);
            }
        }
        bits
    }

    /// Native hash including flat pictures, for interoperability checks.
    pub fn raw(&self, luma: &[u8; N * N]) -> u64 {
        Self::pack(&self.spectrum(luma))
    }

    /// Keep the matcher's low-contrast guard separate from raw hash output.
    pub fn hash(&self, luma: &[u8; N * N]) -> Option<u64> {
        let band = self.spectrum(luma);
        let energy = band.iter().map(|&x| f64::from(x).powi(2)).sum::<f64>();
        (energy >= (4 * N * N) as f64).then(|| Self::pack(&band))
    }
}

impl Default for Mean64 {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_values_are_not_matches() {
        let h = Mean64::new();
        for value in [0, 16, 128, 235, 255] {
            assert_eq!(h.raw(&[value; N * N]), 0);
            assert_eq!(h.hash(&[value; N * N]), None);
        }
    }

    #[test]
    fn mean_threshold_and_native_layout() {
        let mut band = [0.0; 64];
        band[1] = 64.0;
        band[63] = 1.0;
        band[56] = 2.0;
        assert_eq!(Mean64::pack(&band), 0x0200_0000_0000_0001);
        band[1] = -64.0;
        assert_eq!(Mean64::pack(&band), !0x0200_0000_0000_0000);
    }

    #[test]
    fn ramp_axes_are_distinct() {
        let h = Mean64::new();
        let x = array::from_fn(|i| 220 - 6 * (i % N) as u8);
        let y = array::from_fn(|i| 220 - 6 * (i / N) as u8);
        assert_eq!(h.hash(&x), Some(0xaa00_0000_0000_0000));
        assert_eq!(h.hash(&y), Some(0x0001_0001_0001_0001));
    }
}

//! Perceptual hashes of row-major, 8-bit grayscale frames.

use std::array;
use std::f64::consts::PI;

pub const SIDE: usize = 32;
const BAND: usize = 8;
const AC_COUNT: usize = BAND * BAND - 1;

pub struct Hasher {
    basis: [[f64; BAND]; SIDE],
}

impl Hasher {
    pub fn new() -> Self {
        // Orthonormal DCT-II. Reuse the same weights for both axes and all frames.
        let n = SIDE as f64;
        let basis = array::from_fn(|x| {
            array::from_fn(|u| {
                if u == 0 {
                    1.0 / n.sqrt()
                } else {
                    (2.0 / n).sqrt() * (PI * (x as f64 + 0.5) * u as f64 / n).cos()
                }
            })
        });
        Self { basis }
    }

    /// Bit (8 * v + u - 1) represents frequency (u horizontal, v vertical).
    /// DC is omitted. Values above the AC median set a bit. Bit 63 stays clear.
    /// Returns None if the retained AC signal has less than two gray levels RMS.
    pub fn hash(&self, pixels: &[u8; SIDE * SIDE]) -> Option<u64> {
        let mut spectrum = [[0.0; BAND]; BAND];
        for (row, vertical) in pixels.chunks_exact(SIDE).zip(&self.basis) {
            let mut horizontal = [0.0; BAND];
            for (&pixel, weights) in row.iter().zip(&self.basis) {
                for u in 0..BAND {
                    horizontal[u] += f64::from(pixel) * weights[u];
                }
            }
            for v in 0..BAND {
                for u in 0..BAND {
                    spectrum[v][u] += vertical[v] * horizontal[u];
                }
            }
        }

        let ac: [f64; AC_COUNT] = array::from_fn(|i| spectrum[(i + 1) / BAND][(i + 1) % BAND]);
        // Orthonormality lets us measure low-frequency contrast without an inverse DCT.
        let energy: f64 = ac.iter().map(|x| x * x).sum();
        if energy < 4.0 * (SIDE * SIDE) as f64 {
            return None;
        }

        let mut scratch = ac;
        let median = *scratch
            .select_nth_unstable_by(AC_COUNT / 2, f64::total_cmp)
            .1;
        // Treat roundoff around exact ties (especially zero) as equality.
        let mut bits = 0;
        for (i, value) in ac.iter().enumerate() {
            if *value > median + 1e-8 {
                bits |= 1u64 << i;
            }
        }
        Some(bits)
    }
}

impl Default for Hasher {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(f: impl Fn(usize, usize) -> u8) -> [u8; SIDE * SIDE] {
        array::from_fn(|i| f(i % SIDE, i / SIDE))
    }

    fn corner(w: usize, h: usize) -> [u8; SIDE * SIDE] {
        frame(|x, y| if x < w && y < h { 180 } else { 60 })
    }

    #[test]
    fn rejects_flat_and_nearly_flat_frames() {
        let hasher = Hasher::new();
        for value in [0, 127, 255] {
            assert_eq!(hasher.hash(&[value; SIDE * SIDE]), None);
        }
        let faint = frame(|x, _| if x < 16 { 126 } else { 129 });
        assert_eq!(hasher.hash(&faint), None);
    }

    #[test]
    fn rejects_detail_entirely_outside_the_retained_band() {
        // This repeating pattern has only DC and horizontal frequency 16.
        let stripes = frame(|x, _| if matches!(x % 4, 0 | 3) { 255 } else { 0 });
        assert_eq!(Hasher::new().hash(&stripes), None);
    }

    #[test]
    fn falling_ramps_set_only_the_odd_frequencies_on_their_axis() {
        let hasher = Hasher::new();
        let across = frame(|x, _| 220 - 6 * x as u8);
        let down = frame(|_, y| 220 - 6 * y as u8);
        assert_eq!(hasher.hash(&across), Some(0x55));
        assert_eq!(hasher.hash(&down), Some(0x0080_0080_0080_0080));
    }

    #[test]
    fn brightness_and_small_pixel_errors_preserve_structure() {
        let hasher = Hasher::new();
        let original = corner(13, 17);
        let reference = hasher.hash(&original).unwrap();
        assert_eq!(reference.count_ones(), 31);
        assert_eq!(hasher.hash(&original.map(|p| p + 40)), Some(reference));
        let noisy = frame(|x, y| {
            let delta = ((17 * x + 19 * y + 7 * x * y) % 5) as u8;
            original[y * SIDE + x] + delta - 2
        });
        assert!((hasher.hash(&noisy).unwrap() ^ reference).count_ones() <= 2);
    }

    #[test]
    fn moving_one_edge_changes_two_bits() {
        let hasher = Hasher::new();
        let left = hasher.hash(&corner(14, 12)).unwrap();
        let right = hasher.hash(&corner(15, 12)).unwrap();
        assert_eq!((left ^ right).count_ones(), 2);
    }
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Warn about competing occurrences in a single decoded stream. A warning
//! can withhold a proposed addition. Its absence is not evidence of identity.
use std::collections::VecDeque;

const LAG: usize = 96;
const RUN: usize = 4;
const AXIS: usize = 64;

// Grid boundaries live on the chroma lattice. Every luma sample contributes
// to exactly one cell, even for widths/heights not divisible by four.
type Cell = [u8; 3];
struct Picture {
    cells: Vec<Cell>,
    motion: bool,
}

fn cells(frame: &[u8], width: usize, height: usize, cols: usize, rows: usize) -> Vec<Cell> {
    let (w, h) = (width / 2, height / 2);
    let (luma, uv) = frame.split_at(width * height);
    let (u, v) = uv.split_at(w * h);
    let mut out = Vec::with_capacity(cols * rows);
    for j in 0..rows {
        let (top, bottom) = (j * h / rows, (j + 1) * h / rows);
        for i in 0..cols {
            let (left, right) = (i * w / cols, (i + 1) * w / cols);
            let n = ((right - left) * (bottom - top)) as u64;
            let mut sums = [0_u64; 3];
            for y in top..bottom {
                for x in left..right {
                    let k = 2 * (y * width + x);
                    sums[0] += u64::from(luma[k])
                        + u64::from(luma[k + 1])
                        + u64::from(luma[k + width])
                        + u64::from(luma[k + width + 1]);
                    sums[1] += u64::from(u[y * w + x]);
                    sums[2] += u64::from(v[y * w + x]);
                }
            }
            out.push([
                ((sums[0] + 2 * n) / (4 * n)) as u8,
                ((sums[1] + n / 2) / n) as u8,
                ((sums[2] + n / 2) / n) as u8,
            ]);
        }
    }
    out
}

// A whole-picture brightness or color ramp alone is weak repeat evidence.
fn spatial_motion(a: &[Cell], b: &[Cell]) -> bool {
    let mut low = [i32::MAX; 3];
    let mut high = [i32::MIN; 3];
    for (x, y) in a.iter().zip(b) {
        for k in 0..3 {
            let d = i32::from(x[k]) - i32::from(y[k]);
            low[k] = low[k].min(d);
            high[k] = high[k].max(d);
            if high[k] - low[k] >= 16 {
                return true;
            }
        }
    }
    false
}

// Separate appearance from motion. A cyclic pan can share motion without
// sharing the same pictures. A logo can survive both these broad checks.
fn appearance(a: &Picture, b: &Picture) -> Option<i64> {
    let mut error = 0;
    let cap = (6 * 12 * 12 * a.cells.len()) as i64;
    for (x, y) in a.cells.iter().zip(&b.cells) {
        for k in 0..3 {
            let d = i64::from(x[k].abs_diff(y[k]));
            if d > 80 {
                return None;
            }
            error += d * d * if k == 0 { 4 } else { 1 };
        }
        if error > cap {
            return None;
        }
    }
    Some(error)
}

fn coherent(
    a: &Picture,
    prev_a: &Picture,
    b: &Picture,
    prev_b: &Picture,
    endpoint_error: i64,
) -> bool {
    if !a.motion || !b.motion {
        return false;
    }
    // Each luma cell covers four times as many samples as either chroma cell.
    let mut dot = 0_i64;
    let mut energy = 0_i64;
    for i in 0..a.cells.len() {
        for k in 0..3 {
            let x = i64::from(a.cells[i][k]) - i64::from(prev_a.cells[i][k]);
            let y = i64::from(b.cells[i][k]) - i64::from(prev_b.cells[i][k]);
            let weight = if k == 0 { 4 } else { 1 };
            dot += x * y * weight;
            energy += (x * x + y * y) * weight;
        }
    }
    // Twice the signed dot product reaches at least half the combined energy.
    // A common departure from the same picture can still point at different
    // next pictures. Require both endpoints to agree relative to shared motion.
    energy > 0 && 4 * dot >= energy && endpoint_error <= 2 * dot
}

// A persistent local shift can distinguish two takes with the same motion.
// Accumulate signed differences before thresholding. Opposite errors in
// successive frames tend to cancel. Test single cells and all overlapping
// two-by-two neighborhoods. The latter allow less bias per cell, avoiding
// a veto based on one noisy chroma sample.
fn distinct(history: &VecDeque<Picture>, lag: usize, cols: usize) -> bool {
    let start = history.len() - RUN;
    let pairs: [(&[Cell], &[Cell]); RUN] = std::array::from_fn(|t| {
        (
            &history[start + t].cells[..],
            &history[start + t - lag].cells[..],
        )
    });
    let mut above = [[0_i32; 3]; AXIS];
    let mut last = [0_i32; 3];
    for i in 0..pairs[0].0.len() {
        let x = i % cols;
        let mut sum = [0_i32; 3];
        for (a, b) in &pairs {
            for k in 0..3 {
                sum[k] += i32::from(a[i][k]) - i32::from(b[i][k]);
            }
        }
        for k in 0..3 {
            let limit = if k == 0 { 32 } else { 40 };
            if sum[k].abs() > limit * RUN as i32 {
                return true;
            }
            let vertical = sum[k] + above[x][k];
            if x > 0 && i >= cols && (vertical + last[k]).abs() > 2 * limit * RUN as i32 {
                return true;
            }
            last[k] = vertical;
        }
        above[x] = sum;
    }
    false
}

/// Input is a sequence of tightly packed 8-bit planar YUV420p frames.
/// One flag per frame, including both occurrences. At most 100 cell grids
/// are retained. A warning may reach back 99 pictures. Returns None for
/// invalid geometry or a partial frame.
pub fn replay_mask(yuv: &[u8], width: usize, height: usize) -> Option<Vec<bool>> {
    if width == 0 || height == 0 || (width | height) & 1 != 0 {
        return None;
    }
    let area = width.checked_mul(height)?;
    let size = area.checked_add(area / 2)?;
    let frames = yuv.chunks_exact(size);
    if !frames.remainder().is_empty() {
        return None;
    }
    let n = frames.len();
    let mut marked = vec![false; n];
    if n < 2 * RUN {
        return Some(marked);
    }
    let (cols, rows) = (width.div_ceil(4).min(AXIS), height.div_ceil(4).min(AXIS));
    let mut history = VecDeque::<Picture>::with_capacity(LAG + RUN);
    let mut spans = [(0_usize, 0_i64); LAG + 1];
    for (i, frame) in frames.enumerate() {
        let grid = cells(frame, width, height, cols, rows);
        let motion = history
            .back()
            .is_some_and(|prev| spatial_motion(&grid, &prev.cells));
        if history.len() == LAG + RUN {
            history.pop_front();
        }
        history.push_back(Picture {
            cells: grid,
            motion,
        });
        let end = history.len() - 1;
        let a = &history[end];
        for (lag, (span, last_error)) in spans.iter_mut().enumerate().take(end + 1).skip(RUN) {
            let b = &history[end - lag];
            let Some(error) = appearance(a, b) else {
                *span = 0;
                continue;
            };
            if *span > 0
                && coherent(
                    a,
                    &history[end - 1],
                    b,
                    &history[end - lag - 1],
                    error.max(*last_error),
                )
            {
                *span += 1;
            } else {
                *span = 1;
            }
            *last_error = error;
            if *span >= RUN && !distinct(&history, lag, cols) {
                marked[i + 1 - RUN..=i].fill(true);
                marked[i + 1 - lag - RUN..=i - lag].fill(true);
            }
        }
    }
    Some(marked)
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: usize = 96;
    const H: usize = 54;
    const Y: usize = W * H;
    const F: usize = Y * 3 / 2;

    fn picture(t: usize) -> Vec<u8> {
        let mut p = vec![128; F];
        // An isolated moving square, with a flat background for identifiers.
        for y in 16..28 {
            let x = 8 * t;
            p[y * W + x..y * W + x + 12].fill(214);
        }
        p
    }

    fn repeated(lag: usize, count: usize, mut modify: impl FnMut(&mut [u8], usize)) -> Vec<bool> {
        let mut frames = vec![128; F * (lag + count)];
        for i in 0..count {
            let mut p = picture(i);
            frames[i * F..(i + 1) * F].copy_from_slice(&p);
            modify(&mut p, i);
            frames[(i + lag) * F..(i + lag + 1) * F].copy_from_slice(&p);
        }
        replay_mask(&frames, W, H).unwrap()
    }

    #[test]
    fn limits_and_window_endpoints() {
        for (lag, n) in [(RUN, RUN), (5, 5), (18, 5), (LAG, 6), (LAG, 10)] {
            let result = repeated(lag, n, |_, _| {});
            let expected: Vec<_> = (0..lag + n).map(|k| k < n || k >= lag).collect();
            assert_eq!(result, expected);
        }
        for (lag, n) in [(LAG + 1, 5), (9, RUN - 1)] {
            assert!(repeated(lag, n, |_, _| {}).iter().all(|&f| !f));
        }
    }

    #[test]
    fn persistent_regional_changes_distinguish_takes() {
        // Each change is smaller than the single-cell threshold.
        for (offset, stride, side, delta) in
            [(0, W, 8, 22), (Y, W / 2, 4, 27), (Y + Y / 4, W / 2, 4, 27)]
        {
            for value in [128 - delta, 128 + delta] {
                let warnings = repeated(10, 6, |p, _| {
                    for j in 0..side {
                        let start = offset + j * stride;
                        p[start..start + side].fill(value);
                    }
                });
                assert!(!warnings.iter().any(|&hit| hit));
            }
        }
    }

    #[test]
    fn isolated_chroma_and_alternating_noise_do_not_erase_replays() {
        let warnings = repeated(5, 5, |p, i| {
            for row in [0, W / 2] {
                p[Y + row..Y + row + 2].fill(161);
                p[Y + Y / 4 + row..Y + Y / 4 + row + 4].fill(if i & 1 == 0 { 98 } else { 158 });
            }
        });
        assert_eq!(warnings, vec![true; 10]);
    }

    #[test]
    fn common_departure_does_not_imply_shared_destination() {
        // The two traces share a common motion and a positive dot product,
        // but a large end-picture mismatch prevents extending this run.
        let before = Picture {
            cells: vec![[128; 3]; 10],
            motion: true,
        };
        let mut a = Picture {
            cells: before.cells.clone(),
            motion: true,
        };
        let mut b = Picture {
            cells: before.cells.clone(),
            motion: true,
        };
        a.cells[0][0] = 148;
        b.cells[0][0] = 148;
        b.cells[1][0] = 157;
        let mut other_before = Picture {
            cells: before.cells.clone(),
            motion: true,
        };
        other_before.cells[1][0] = 130;
        let e = appearance(&a, &b).unwrap();
        assert!(coherent(&a, &before, &b, &other_before, 0));
        assert!(!coherent(&a, &before, &b, &other_before, e));
    }

    #[test]
    fn flat_flashes_and_holds_do_not_vote() {
        let mut frames = vec![128; F * 10];
        for (i, frame) in frames.chunks_mut(F).enumerate() {
            frame[..Y].fill([20, 80, 80, 170, 40][i % 5]);
        }
        assert_eq!(replay_mask(&frames, W, H), Some(vec![false; 10]));
    }

    #[test]
    fn edges_and_rejected_inputs() {
        let mut partial = vec![0; 6 * 6 * 3 / 2];
        *partial.last_mut().unwrap() = 200;
        assert_eq!(cells(&partial, 6, 6, 2, 2).last().unwrap()[2], 50);
        assert_eq!(replay_mask(&[], W, H), Some(vec![]));
        for (w, h) in [(0, H), (W, 0), (5, H), (W, 5), (usize::MAX - 1, 2)] {
            assert_eq!(replay_mask(&[], w, h), None);
        }
        assert_eq!(replay_mask(&[0; F + 1], W, H), None);
        assert_eq!(replay_mask(&[0; 60], 2, 2), Some(vec![false; 10]));
    }
}

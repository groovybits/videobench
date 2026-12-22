// SPDX-License-Identifier: LGPL-2.1-or-later
//! Review already matched pictures for an imprint of a neighboring exposure.
//! Analyze a moving region on the chroma lattice at three spatial scales.
#[derive(Clone, Copy, Default)]
struct Evidence {
    score: [[i32; 3]; 2],
    x: usize,
    y: usize,
    noise: i64,
    local: [i64; 2],
}
#[derive(Clone, Copy)]
struct Image<'a> {
    data: &'a [u8],
    width: usize,
}
impl<'a> Image<'a> {
    fn color(self, k: usize) -> [i32; 2] {
        let cell = self.data.len() / 6;
        [
            self.data[4 * cell + k] as i32,
            self.data[5 * cell + k] as i32,
        ]
    }
    fn sample(self, k: usize) -> [i32; 3] {
        let p = (k + k / self.width * self.width) * 2;
        let y = |j: usize| self.data[j] as i32 + self.data[j + 1] as i32;
        let [u, v] = self.color(k);
        [y(p) + y(p + 2 * self.width), u * 4, v * 4]
    }
}
fn distance(a: [i32; 2], b: [i32; 2]) -> i32 {
    (a[0] - b[0]).pow(2) + (a[1] - b[1]).pow(2)
}
fn measure(frames: [&[u8]; 4], size: (usize, usize)) -> Option<Evidence> {
    let (w, h) = (size.0 / 2, size.1 / 2);
    let [past, now, next, other] = frames.map(|data| Image { data, width: w });
    let mut support = Vec::new();
    let (mut sx, mut sy, mut core, mut travel) = (0usize, 0usize, 0, 0);
    for k in 0..w * h {
        let a = past.color(k);
        let b = now.color(k);
        let c = next.color(k);
        let center = distance(a, b) >= 48 * 48 && distance(c, b) >= 48 * 48;
        let moving = distance(a, c) >= 48 * 48;
        if center || moving {
            let (x, y) = (k % w, k / w);
            if x < 2 || y < 2 || x + 2 >= w || y + 2 >= h {
                continue;
            }
            if center {
                sx += x;
                sy += y;
                core += 1;
            }
            if moving {
                travel += 1;
            }
            support.push(k);
            if support.len() > 1024 || support.len() > w * h / 16 {
                return None;
            }
        }
    }
    if core < 4 || travel < 8 {
        return None;
    }
    let x = sx / core;
    let y = sy / core;
    let range = |k: usize| (k % w).abs_diff(x) * 6 <= w && (k / w).abs_diff(y) * 5 <= h;
    if support.iter().filter(|&&k| range(k)).count() * 4 < 3 * support.len() {
        return None;
    }
    support.retain(|&k| range(k));
    let mut local = [0i64; 2];
    let mut dot = [[[0i64; 3]; 3]; 2];
    let mut energy = dot;
    for &k in &support {
        // Accumulate concentric rings once. Each sum includes every
        // sample in a 2x2, 6x6 or 10x10 luma footprint.
        let mut sum = [[0_i32; 3]; 4];
        for r in 0..=2 {
            for j in ((k - r * w)..=(k + r * w)).step_by(w) {
                for t in (j - r)..=(j + r) {
                    if j != k - r * w && j != k + r * w && t != j - r && t != j + r {
                        continue;
                    }
                    for (num, img) in [past, now, next, other].into_iter().enumerate() {
                        let cell = img.sample(t);
                        for (total, sample) in sum[num].iter_mut().zip(cell) {
                            *total += sample;
                        }
                    }
                }
            }
            if r == 0 {
                for (u, v) in sum[1][1..].iter().zip(&sum[3][1..]) {
                    local[1] += i64::from(u - v).pow(2);
                }
                let pos = (k + k / w * w) * 2;
                for off in [0, 1, 2 * w, 2 * w + 1] {
                    local[0] +=
                        (i64::from(now.data[pos + off]) - i64::from(other.data[pos + off])).pow(2);
                }
            }
            for (dir, src) in [0, 2].into_iter().enumerate() {
                for ch in 0..3 {
                    let motion = i64::from(sum[src][ch] - sum[1][ch]);
                    let residual = i64::from(sum[3][ch] - sum[1][ch]);
                    dot[dir][r][ch] += motion * residual;
                    energy[dir][r][ch] += motion * motion;
                }
            }
        }
    }
    // Cap each scale to prevent a single low-energy plane dominating.
    // At most 1024 cells and 25 samples per cell keep products in i64.
    let mut score = [[0; 3]; 2];
    for dir in 0..2 {
        for (r, side) in [1i64, 3, 5].into_iter().enumerate() {
            for ch in 0..3 {
                let e = energy[dir][r][ch];
                if e < support.len() as i64 * (4 * 4 * side * side).pow(2) {
                    return None;
                }
                score[dir][ch] += (10_000 * dot[dir][r][ch] / e).clamp(-5000, 5000) as i32;
            }
        }
    }
    let noise: i64 = now.data[..4 * w * h]
        .iter()
        .zip(other.data)
        .map(|(&a, &b)| (i64::from(a) - i64::from(b)).pow(2))
        .sum();
    local[0] /= 4 * support.len() as i64;
    local[1] /= 32 * support.len() as i64;
    Some(Evidence {
        score,
        x,
        y,
        local,
        noise: noise / (4 * w * h) as i64,
    })
}

// Scores sum three projections in basis points per channel. Compare to
// both temporal neighbors. A one-sided prediction error from an encoder
// can otherwise look like an extremely strong directional imprint.
#[derive(Clone, Copy)]
struct Vote {
    total: i32,
    color: i32,
    lead: i32,
    color_lead: i32,
}
impl Evidence {
    fn vote(self, d: usize) -> Vote {
        let sum = |k: usize| self.score[k].iter().sum::<i32>();
        let color = |k: usize| self.score[k][1] + self.score[k][2];
        Vote {
            total: sum(d),
            color: color(d),
            lead: sum(d) - sum(1 - d),
            color_lead: color(d) - color(1 - d),
        }
    }
    fn radius(self, d: usize) -> Option<usize> {
        let q = self.vote(d);
        // A strong color-only mixture can survive even with no luma change.
        if q.color >= 13 * 600
            && self.score[d][1..].iter().all(|&v| v > 8 * 300)
            && q.color_lead > 2 * 600
            && self.noise <= 180
        {
            return Some(3);
        }
        // For a faint mixture require all three planes and less noise
        // both in the active region and across the entire picture.
        (q.total >= 7 * 900
            && self.score[d][0] >= 5 * 300
            && self.score[d].iter().all(|&v| v >= 2 * 300)
            && (1..=5 * 900).contains(&q.lead)
            && q.total - q.lead >= 900
            && self.noise <= 110
            && self.local[0] <= 17 * 17
            && self.local[1] <= 16 * 16)
            .then_some(6)
    }
}

fn regular(times: [&[i64]; 2], pair: [usize; 2], radius: usize) -> bool {
    let (mut shortest, mut longest) = (i128::MAX, 0_i128);
    for (clock, i) in times.into_iter().zip(pair) {
        if i <= radius || i + radius + 1 >= clock.len() {
            return false;
        }
        for t in clock[i - radius - 1..=i + radius + 1].windows(2) {
            let step = i128::from(t[1]) - i128::from(t[0]);
            shortest = shortest.min(step);
            longest = longest.max(step);
        }
    }
    shortest >= 8_000 && longest - shortest <= 2_000
}

fn supported(rows: &[Option<Evidence>], d: usize, size: (usize, usize)) -> bool {
    let r = rows.len() / 2;
    let (mut valid, mut hits, mut lead, mut jumps) = (0, 0, 0, 0);
    let (mut before, mut after) = (false, false);
    let mut last: Option<(usize, usize)> = None;
    for (k, item) in rows.iter().enumerate() {
        let Some(e) = *item else {
            continue;
        };
        if let Some((x, y)) = last {
            if e.x.abs_diff(x) * 8 > size.0 || e.y.abs_diff(y) * 8 > size.1 {
                jumps += 1;
            }
        }
        last = Some((e.x, e.y));
        valid += 1;
        let q = e.vote(d);
        let backed = if r == 3 {
            lead += q.color_lead;
            q.color >= 10 * 600 && q.color_lead >= 2 * 600
        } else {
            lead += q.lead;
            // Compression residue in nearby pictures can add up to a
            // false consensus even when the center is clean. Cap the
            // local RMS of each vote, with more slack than the center.
            q.total >= 4 * 900 && q.lead > 0 && e.local[0] <= 20 * 20 && e.local[1] <= 18 * 18
        };
        if backed {
            hits += 1;
            before |= k < r;
            after |= k > r;
        }
    }
    if jumps > 1 || !before || !after || valid < r + 2 {
        return false;
    }
    if r == 3 {
        hits >= 5 && lead >= 7 * 4 * 600
    } else {
        hits >= 8 && (13 * 900..=13 * 4 * 900).contains(&lead)
    }
}

// Input dimensions, counts and order have already been checked.
// Cache measurements by coordinate. A neighboring lock at a different
// offset is an edit boundary, so never vote across it.
pub(super) fn evaluate(
    raw: [&[u8]; 2],
    times: [&[i64]; 2],
    size: (usize, usize),
    fixed: &[(usize, usize)],
    require_locks: bool,
) -> Vec<(usize, usize)> {
    use std::collections::BTreeMap;
    let stride = size.0 * size.1 * 3 / 2;
    let mut cache = BTreeMap::new();
    let mut evidence = |a: usize, i: usize, j: usize| {
        *cache.entry((a, i, j)).or_insert_with(|| {
            let img = |k: usize, n: usize| &raw[k][n * stride..(n + 1) * stride];
            measure(
                [img(a, i - 1), img(a, i), img(a, i + 1), img(1 - a, j)],
                size,
            )
        })
    };
    let mut withheld = Vec::new();
    'pair: for &(i, j) in fixed {
        if !regular(times, [i, j], 3) {
            continue;
        }
        for (a, p, q) in [(0, i, j), (1, j, i)] {
            let Some(center) = evidence(a, p, q) else {
                continue;
            };
            'direction: for d in 0..2 {
                let Some(r) = center.radius(d) else {
                    continue;
                };
                if !regular(times, [i, j], r) {
                    continue;
                }
                if require_locks {
                    let start = fixed.partition_point(|&(x, y)| x < i - r && y < j - r);
                    let mut neighbors = 0;
                    for &(x, y) in &fixed[start..] {
                        if x > i + r && y > j + r {
                            break;
                        }
                        if x + j != y + i {
                            continue 'direction;
                        }
                        neighbors += 1;
                    }
                    if neighbors < 3 {
                        continue;
                    }
                }
                let rows: Vec<_> = (0..=2 * r)
                    .map(|k| evidence(a, p - r + k, q - r + k))
                    .collect();
                if supported(&rows, d, size) {
                    withheld.push((i, j));
                    continue 'pair;
                }
            }
        }
    }
    withheld
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_concordant_before_and_after_motion() {
        let size = (128, 72);
        let faint = Evidence {
            score: [[1200; 3], [2400; 3]],
            ..Evidence::default()
        };
        assert_eq!(faint.radius(1), Some(6));
        assert_eq!(faint.radius(0), None);
        assert!(supported(&[Some(faint); 13], 1, size));
        let mut window = [Some(faint); 13];
        for item in &mut window[..6] {
            *item = Some(Evidence {
                local: [500, 0],
                ..faint
            });
        }
        assert!(!supported(&window, 1, size));
        for index in [1, 3] {
            window[index] = Some(faint);
        }
        assert!(supported(&window, 1, size));
        let noisy = Evidence {
            local: [500, 0],
            ..faint
        };
        assert_eq!(noisy.radius(1), None);
        let color = Evidence {
            score: [[0, 1900, 2100], [0, 5500, 4200]],
            ..faint
        };
        assert_eq!(color.radius(1), Some(3));
        let mut evidence = [Some(color); 7];
        assert!(supported(&evidence, 1, size));
        evidence[0..3].fill(None);
        assert!(!supported(&evidence, 1, size));
        let jump = Evidence { x: 50, ..color };
        assert!(!supported(
            &[
                Some(color),
                Some(jump),
                Some(color),
                Some(color),
                Some(color),
                Some(color),
                Some(color)
            ],
            1,
            size
        ));
    }

    #[test]
    fn skip_edges_irregular_timestamps_and_extreme_offsets() {
        let a: Vec<i64> = (0..19).map(|k| i64::MIN + 1 + k * 33333).collect();
        let mut b: Vec<i64> = (0..19).map(|k| i64::MAX - (19 - k) * 33333).collect();
        assert!(regular([&a, &b], [8, 9], 6));
        assert!(!regular([&a, &b], [6, 9], 6));
        b[10] += 3000;
        assert!(!regular([&a, &b], [8, 9], 6));
    }

    #[test]
    fn moving_chroma_without_luma_leak_and_a_clean_hole() {
        let (w, h) = (162, 74);
        let n = w * h * 3 / 2;
        let mut a = vec![88u8; 19 * n];
        for (i, pic) in a.chunks_exact_mut(n).enumerate() {
            for y in 15..19 {
                for x in (4 + 4 * i)..(8 + 4 * i) {
                    let k = y * w / 2 + x;
                    pic[w * h + k] = 208;
                    pic[w * h * 5 / 4 + k] = 24;
                    pic[(y * w + x) * 2] = 208;
                }
            }
        }
        let mut b = a.clone();
        for i in 0..18 {
            if i == 9 {
                continue;
            }
            for p in i * n + w * h..(i + 1) * n {
                b[p] = ((4 * u16::from(a[p]) + u16::from(a[p + n]) + 2) / 5) as u8;
            }
        }
        let t: Vec<_> = (0..19).map(|i| i * 40_000).collect();
        let locks: Vec<_> = (0..19).map(|i| (i, i)).collect();
        let check = |x: &[u8], y: &[u8], fixed: &[(usize, usize)]| {
            evaluate([x, y], [&t, &t], (w, h), fixed, true)
        };
        let actual = check(&a, &b, &locks);
        assert!(actual.contains(&(8, 8)));
        assert!(!actual.contains(&(9, 9)));
        assert_eq!(actual, check(&b, &a, &locks));
        assert!(check(&a, &a, &locks).is_empty());
        assert!(check(&a, &b, &[(8, 8)]).is_empty());
        assert!(!check(&a, &b, &[(6, 6), (7, 7), (8, 8), (9, 10)]).contains(&(8, 8)));
    }
}

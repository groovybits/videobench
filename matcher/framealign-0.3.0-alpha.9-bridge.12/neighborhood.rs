// SPDX-License-Identifier: LGPL-2.1-or-later
//! Compare a peak-motion tile, its immediate neighbors and quiet regions of
//! similar spatial texture. No access to control images or edit schedules.
#[derive(Clone, Copy, Default, Debug)]
pub(crate) struct Tile {
    // Per direction: left energy, right energy, agreement and residual projection.
    steps: [[i64; 4]; 2],
    residual: i64,
    sad: i64,
    texture: i64,
    samples: i64,
}

impl Tile {
    fn add(&mut self, src: Self) {
        self.residual += src.residual;
        self.sad += src.sad;
        self.texture += src.texture;
        self.samples += src.samples;
        for (a, b) in self.steps.iter_mut().zip(src.steps) {
            for (x, y) in a.iter_mut().zip(b) {
                *x += y;
            }
        }
    }

    fn weak(&self) -> i64 {
        self.steps
            .iter()
            .map(|[x, y, c, _]| x + y + 2 * c)
            .min()
            .unwrap()
    }

    fn strong(&self) -> i64 {
        self.steps.iter().map(|[x, y, _, _]| x + y).max().unwrap()
    }

    // Parts per thousand of one time step. Both inputs contribute to the step.
    fn phase(&self) -> i64 {
        self.steps
            .iter()
            .map(|[x, y, c, p]| {
                let power = x + y + 2 * c;
                if power == 0 {
                    1000
                } else {
                    (2000 * p.abs() + power / 2) / power
                }
            })
            .max()
            .unwrap()
    }

    fn ordered(&self) -> bool {
        self.steps
            .iter()
            .all(|[x, y, c, _]| x + y > 0 && 4 * c >= x + y)
    }

    fn vote(&self, noise: i64) -> u32 {
        if !self.ordered() {
            return 0;
        }
        let budget = noise * self.samples / 192;
        if self.weak() < 64 * budget || self.weak() < 64 * (self.residual - budget) {
            return 1;
        }
        if self.phase() > 25 {
            2
        } else if self.phase() > 12 {
            3
        } else {
            4
        }
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Evidence {
    pub peak: usize,
    pub noise: i64,
    pub center: u32,
    pub neighborhood: u32,
    pub whole: u32,
    pub phase: i64,
    pub sad: i64,
    pub surrounding: i64,
}

pub(crate) fn measure(x: [&[u8]; 3], y: [&[u8]; 3], width: usize, height: usize) -> Evidence {
    assert!(matches!((width, height), (32, 32) | (128, 72)));
    let n = width * height;
    assert!(x.iter().chain(&y).all(|f| f.len() == 3 * n));
    let w = width / 8;
    let count = n / 64;
    let mut cells = vec![Tile::default(); count];
    for (k, t) in cells.iter_mut().enumerate() {
        for c in 0..3 {
            let mut sum = 0;
            let mut square = 0;
            for s in 0..64 {
                let i = c * n + (8 * (k / w) + s / 8) * width + 8 * (k % w) + s % 8;
                let a = i64::from(x[1][i]);
                let b = i64::from(y[1][i]);
                sum += a + b;
                square += (a + b) * (a + b);
                t.residual += (a - b) * (a - b);
                t.sad += (a - b).abs();
                t.samples += 1;
                for (d, j) in [0, 2].into_iter().enumerate() {
                    let u = i64::from(x[j][i]) - a;
                    let v = i64::from(y[j][i]) - b;
                    let m = &mut t.steps[d];
                    m[0] += u * u;
                    m[1] += v * v;
                    m[2] += u * v;
                    m[3] += (u + v) * (b - a);
                }
            }
            t.texture += 64 * square - sum * sum;
        }
    }
    let peak = (0..count).max_by_key(|&k| cells[k].weak()).unwrap();
    let mut whole = Tile::default();
    let mut area = Tile::default();
    let mut quiet = Vec::new();
    for (k, t) in cells.iter().copied().enumerate() {
        whole.add(t);
        if (k / w).abs_diff(peak / w) <= 1 && (k % w).abs_diff(peak % w) <= 1 {
            area.add(t);
        } else {
            quiet.push((t.strong(), t.texture.abs_diff(cells[peak].texture), k));
        }
    }
    quiet.sort_unstable();
    quiet.truncate(quiet.len().div_ceil(2));
    quiet.sort_unstable_by_key(|&(_, d, k)| (d, k));
    let mut noise: Vec<_> = quiet
        .iter()
        .take(5)
        .map(|&(_, _, k)| cells[k].residual)
        .collect();
    noise.sort_unstable();
    let floor = noise[noise.len() / 2].max(192);
    let t = cells[peak];
    Evidence {
        peak,
        noise: floor,
        center: t.vote(floor),
        neighborhood: area.vote(floor),
        whole: whole.vote(floor),
        phase: area.phase(),
        sad: t.sad,
        surrounding: area.sad - t.sad,
    }
}

//! Check how much of a residual the previous or next exposure alone explains.
//! Both residual and motion use gray values in the original thumbnail scale.
use crate::consensus::Diagonal;
use crate::refine::Grid;

const N: usize = 256;
type Plane = [f64; N];

fn dot(a: &Plane, b: &Plane) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>() / N as f64
}

fn centered(mut values: Plane) -> Plane {
    let mean = values.iter().sum::<f64>() / N as f64;
    for v in &mut values {
        *v -= mean;
    }
    values
}

fn independent(x: &Plane, y: &Plane) -> Plane {
    let scale = dot(x, y) / dot(y, y).max(1e-6);
    std::array::from_fn(|k| x[k] - scale * y[k])
}

fn delta(a: &Grid, b: &Grid) -> Plane {
    centered(std::array::from_fn(|k| {
        (f64::from(b[k]) - f64::from(a[k])) * 0.25
    }))
}

struct Change {
    motion: Plane,
    agreement: f64,
}

fn change(a: [&Grid; 2], b: [&Grid; 2], light: &Plane) -> Change {
    let x = delta(a[0], a[1]);
    let y = delta(b[0], b[1]);
    let mean = std::array::from_fn(|k| (x[k] + y[k]) * 0.5);
    Change {
        motion: independent(&mean, light),
        agreement: 2. * dot(&x, &y) / (dot(&x, &x) + dot(&y, &y)).max(0.01),
    }
}

fn explains(
    here: &Change,
    opposite: &Change,
    residual: &Plane,
    power: f64,
    a: &[Grid],
    b: &[Grid],
) -> bool {
    if here.agreement < 0.8 {
        return false;
    }
    let (v, w) = (&here.motion, &opposite.motion);
    let vv = dot(v, v);
    let cross = dot(v, residual);
    if vv < 4. {
        return false;
    }
    // Signed least-squares coefficient for residual = fraction * motion.
    // Swapping inputs reverses the residual and leaves the template unchanged.
    let fraction = cross / vv;
    let fit = cross.abs() / (power * vv).sqrt();
    let rival = dot(w, residual).abs() / (power * dot(w, w)).max(0.001).sqrt();
    if fraction.abs() < 0.025 || fit * fit < 1. / 3. || fit <= rival + 0.04 {
        return false;
    }
    // The part common to both directions can be ordinary blur. Require
    // independent support and a stable coefficient after removing it.
    let unique = independent(v, w);
    let energy = dot(&unique, &unique);
    if energy < 4. || energy < 0.1 * vv {
        return false;
    }
    let projection = dot(&unique, residual);
    let weight = projection / energy;
    let support = projection.abs() / (energy * power).sqrt();
    if !(0.025..=0.33).contains(&weight.abs())
        || (weight - fraction).abs() > 0.4 * fraction.abs()
        || support < 0.20
    {
        return false;
    }
    // Measure this same pattern in eight surrounding residuals. Do not use
    // the tested center to estimate the local background level.
    let mut controls = [0.; 8];
    for (n, k) in [0, 1, 2, 3, 5, 6, 7, 8].into_iter().enumerate() {
        controls[n] = dot(&unique, &delta(&a[k], &b[k])).abs();
    }
    controls.sort_unstable_by(f64::total_cmp);
    let background = ((controls[3] + controls[4]) * 0.5).max(0.01);
    // Squared correlation is the share of residual energy explained by
    // one fitted coefficient. Require half, or at least one third with
    // stronger independent support and twice the local background.
    (fit * fit >= 0.5 && projection.abs() >= background)
        || (support >= 0.45 && projection.abs() >= 2. * background)
}

pub(crate) fn suspect(a: &[Grid], b: &[Grid], i: usize, j: usize, path: &Diagonal) -> bool {
    if i < 4 || j < 4 || i + 4 >= a.len() || j + 4 >= b.len() || a[i] == b[j] {
        return false;
    }
    // Each consistency test covers two positions on both sides.
    if !path.consistent(i - 2, j - 2) || !path.consistent(i + 2, j + 2) {
        return false;
    }
    let light = centered(std::array::from_fn(|k| f64::from(a[i][k] + b[j][k]) / 8.));
    let residual = independent(&delta(&a[i], &b[j]), &light);
    let power = dot(&residual, &residual);
    if power < 0.25 * 0.25 {
        return false;
    }
    let prev = change([&a[i], &a[i - 1]], [&b[j], &b[j - 1]], &light);
    let next = change([&a[i], &a[i + 1]], [&b[j], &b[j + 1]], &light);
    let (left, right) = (&a[i - 4..=i + 4], &b[j - 4..=j + 4]);
    explains(&prev, &next, &residual, power, left, right)
        || explains(&next, &prev, &residual, power, left, right)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frames() -> Vec<Grid> {
        (0..10)
            .map(|t| std::array::from_fn(|k| 100 + ((k * 97 + t * 89 + t * k * 13) % 800) as u16))
            .collect()
    }

    fn blended(a: &[Grid], other: usize) -> Vec<Grid> {
        let mut b = a.to_vec();
        b[4] = std::array::from_fn(|k| (19 * a[4][k] + a[other][k] + 10) / 20);
        b
    }

    #[test]
    fn both_directions_and_either_clip_can_contain_a_weak_blend() {
        let a = frames();
        let path = Diagonal::new(10, 10, &[(4, 4, 0)]);
        for other in [3, 5] {
            let b = blended(&a, other);
            assert!(suspect(&a, &b, 4, 4, &path));
            assert!(suspect(&b, &a, 4, 4, &path));
        }
    }

    #[test]
    fn require_a_complete_window_with_no_known_offset_change() {
        let a = frames();
        let b = blended(&a, 5);
        let path = Diagonal::new(10, 10, &[(4, 4, 0), (8, 9, 0)]);
        assert!(!suspect(&a, &b, 4, 4, &path));
        let path = Diagonal::new(10, 10, &[]);
        assert!(!suspect(&a[..8], &b, 4, 4, &path));
        assert!(!suspect(&a[1..], &b, 3, 4, &path));
    }

    #[test]
    fn no_vote_for_exposure_change_or_temporally_indistinguishable_neighbors() {
        let mut a = frames();
        let path = Diagonal::new(10, 10, &[]);
        let mut b = a.clone();
        b[4] = a[4].map(|x| x / 2 + 200);
        assert!(!suspect(&a, &b, 4, 4, &path));
        a[3] = a[5];
        assert!(!suspect(&a, &blended(&a, 3), 4, 4, &path));
    }
}

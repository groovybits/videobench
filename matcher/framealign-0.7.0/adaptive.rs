//! Research guard for a proposed repeat, never authority to score a pair.
//! Each thumbnail holds three equally weighted 32 by 32 planes, Y then Cb and Cr.
//! The caller supplies six previous frames, the proposed center and twelve future
//! frames. Only the support needed to reach the first observed break is inspected.
pub const SIZE: usize = 3 * 32 * 32;
pub type Thumb = [u8; SIZE];

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    MotionBreak,
    ShiftedHold,
    /// Confirm the offset again with at most this many future frames.
    Recheck(usize),
}

fn sad(a: &Thumb, b: &Thumb) -> usize {
    a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as usize).sum()
}

fn displaced(x: &[Thumb], y: &[Thumb], t: usize) -> bool {
    // One stream barely moves. Walking away from this boundary in either
    // direction, does undoing one hold improve three consecutive residuals?
    if 10 * sad(&x[t], &x[t + 1]) >= sad(&y[t], &y[t + 1]) {
        return false;
    }
    [false, true].into_iter().any(|forward| {
        (0..3).all(|k| {
            let (a, b) = if forward {
                (t + k + 1, t + k)
            } else {
                (t - k, t - k + 1)
            };
            sad(&x[a], &y[a]) > sad(&x[a], &y[b]) + SIZE / 32
        })
    })
}

/// A truncated window still needs a reciprocal vote. No result proves identity.
pub fn inspect(a: &[Thumb; 19], b: &[Thumb; 19]) -> Decision {
    for t in 5..18 {
        let left = sad(&a[t], &a[t + 1]);
        let right = sad(&b[t], &b[t + 1]);
        if left.abs_diff(right) > 4 * SIZE {
            return if t <= 6 {
                Decision::MotionBreak
            } else {
                Decision::Recheck(t - 6)
            };
        }
        if t <= 6 && (displaced(a, b, t) || displaced(b, a, t)) {
            return Decision::ShiftedHold;
        }
    }
    Decision::Recheck(12)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeat_boundary_and_restart() {
        let a: [Thumb; 19] = std::array::from_fn(|i| [i as u8; SIZE]);
        let mut b = a;
        b.copy_within(6..18, 7);
        for (x, y) in [(&a, &b), (&b, &a)] {
            assert_eq!(inspect(x, y), Decision::ShiftedHold);
        }
        assert_eq!(inspect(&b, &b), Decision::Recheck(12));
        let mut c = a;
        c[11].fill(98);
        assert_eq!(inspect(&c, &a), Decision::Recheck(4));
        c[6].fill(155);
        assert_eq!(inspect(&a, &c), Decision::MotionBreak);
        // A shared cut is not a discontinuity between streams.
        assert_eq!(inspect(&c, &c), Decision::Recheck(12));
    }
}

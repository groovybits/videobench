// SPDX-License-Identifier: LGPL-2.1-or-later
// Bounded, native reference runner for test.mjs. No media decoder required.
use framealign::{align_frames, Options, FRAME_BYTES};
use std::io::{self, Read};

fn main() {
    let mut input = io::stdin().lock();
    let mut get_num = || {
        let mut n = [0; 4];
        input.read_exact(&mut n).unwrap();
        u32::from_le_bytes(n)
    };
    let (na, nb) = (get_num() as usize, get_num() as usize);
    assert!((1..=300).contains(&na) && (1..=300).contains(&nb));
    let clocks: Vec<i64> = (0..na + nb).map(|_| i64::from(get_num())).collect();
    let (ta, tb) = clocks.split_at(na);
    let mut data = vec![0; (na + nb) * FRAME_BYTES];
    input.read_exact(&mut data).unwrap();
    let (a, b) = data.split_at(na * FRAME_BYTES);
    for p in align_frames(a, ta, b, tb, Options::enhanced()).unwrap() {
        println!(
            "{} {} {} {} {} {}",
            p.reference, p.candidate, p.distance, p.left_step, p.right_step, p.run
        );
    }
}

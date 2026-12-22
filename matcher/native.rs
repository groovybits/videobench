// SPDX-License-Identifier: LGPL-2.1-or-later
// Bounded, native reference runner for test.mjs. No media decoder required.
use framealign::{align_file_frames, Options, FRAME_BYTES};
use std::io::{self, Read};

#[allow(dead_code)]
#[path = "framealign-0.3.0-alpha.9-bridge.17/mean64.rs"]
mod mean64;

fn main() {
    let mut input = io::stdin().lock();
    if std::env::args().nth(1).as_deref() == Some("--activity") {
        let hash = mean64::Mean64::new();
        let mut plane = [0; 1024];
        while input.read(&mut plane[..1]).unwrap() != 0 {
            input.read_exact(&mut plane[1..]).unwrap();
            match hash.hash(&plane) {
                Some(bits) => println!("{bits}"),
                None => println!("null"),
            }
        }
        return;
    }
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
    for p in align_file_frames(
        a,
        ta,
        b,
        tb,
        Options {
            relock: false,
            ..Options::enhanced()
        },
    )
    .unwrap()
    {
        println!(
            "{} {} {} {} {} {}",
            p.reference, p.candidate, p.distance, p.left_step, p.right_step, p.run
        );
    }
}

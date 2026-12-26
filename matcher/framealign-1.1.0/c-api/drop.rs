// SPDX-License-Identifier: LGPL-2.1-or-later
use framealign::{align_frames, Options, FRAME_BYTES};

fn main() -> Result<(), String> {
    let mut seed = 23u32;
    let mut a = vec![128; FRAME_BYTES * 12];
    for frame in a.chunks_exact_mut(FRAME_BYTES) {
        for pixel in &mut frame[..1024] {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            *pixel = (seed >> 24) as u8;
        }
    }
    let mut b = a.clone();
    b.drain(5 * FRAME_BYTES..6 * FRAME_BYTES);
    let t: Vec<_> = (0..12).map(|i| i * 40000).collect();
    let rows = align_frames(&a, &t, &b, &t[..11], Options::default())?;
    assert_eq!(rows.len(), 11);
    for (i, p) in rows.iter().enumerate() {
        let a = i + usize::from(i >= 5);
        assert_eq!(
            (p.reference as usize, p.candidate as usize, p.distance),
            (a, i, 0)
        );
        println!("{} {} {}", p.reference, p.candidate, p.distance);
    }
    Ok(())
}

// SPDX-License-Identifier: LGPL-2.1-or-later
// VideoBench port. The host writes packed gray/Cb/Cr scenes and microseconds
// to two fixed-size buffers. No file, decoder or raw user pointer enters Rust.
use framealign::{align_file_frames, align_rate_frames, Options, Pair, FRAME_BYTES};
use std::cell::RefCell;

const CAP: usize = 300;
const MAX_US: u32 = 60_000_000;

struct Session {
    frames: Vec<u8>,
    clocks: Vec<u32>,
    pairs: Vec<Pair>,
}

thread_local! {
    static STORAGE: RefCell<Session> = RefCell::new(Session {
        frames: vec![0; 2 * CAP * FRAME_BYTES],
        clocks: vec![0; 2 * CAP],
        pairs: Vec::new()
    });
}

#[no_mangle]
pub extern "C" fn frame_buffer() -> *mut u8 {
    STORAGE.with(|s| s.borrow_mut().frames.as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn clock_buffer() -> *mut u32 {
    STORAGE.with(|s| s.borrow_mut().clocks.as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn pair_buffer() -> *const Pair {
    STORAGE.with(|s| s.borrow().pairs.as_ptr())
}

#[no_mangle]
pub extern "C" fn match_frames(na: usize, nb: usize) -> i32 {
    compare(na, nb, false)
}

// A separate entry point keeps the one-to-one export strict for existing callers.
#[no_mangle]
pub extern "C" fn match_rate_frames(na: usize, nb: usize) -> i32 {
    compare(na, nb, true)
}

fn compare(na: usize, nb: usize, rate_map: bool) -> i32 {
    if !(1..=CAP).contains(&na) || !(1..=CAP).contains(&nb) {
        return -1;
    }
    STORAGE.with(|s| {
        let mut s = s.borrow_mut();
        let times = &s.clocks[..na + nb];
        if times.iter().any(|&t| t > MAX_US) {
            return -1;
        }
        let clocks: Vec<i64> = times.iter().copied().map(i64::from).collect();
        let (ta, tb) = clocks.split_at(na);
        let (a, b) = s.frames[..(na + nb) * FRAME_BYTES].split_at(na * FRAME_BYTES);
        let align = if rate_map {
            align_rate_frames
        } else {
            align_file_frames
        };
        match align(
            a,
            ta,
            b,
            tb,
            Options {
                relock: false,
                ..Options::enhanced()
            },
        ) {
            Ok(pairs) => {
                s.pairs = pairs;
                s.pairs.len() as i32
            }
            Err(_) => -2,
        }
    })
}

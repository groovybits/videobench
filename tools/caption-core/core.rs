// SPDX-License-Identifier: LGPL-2.1-or-later
//! One WASM instance per elementary stream. The browser orders the caption
//! words and owns the unwrapped presentation clock. Only the current screen
//! changes cross back to JS, in transport's existing tab-separated format.
#[path = "../../transport/cea608.rs"]
mod cea608;
#[path = "../../transport/cea708.rs"]
mod cea708;
#[path = "../../transport/dtvcc.rs"]
mod dtvcc;

use std::cell::RefCell;
use std::io::Write;

type Rows = Vec<(u8, u8, u8, String)>;

#[derive(Default)]
struct Reader {
    analog: cea608::Decoder,
    digital: dtvcc::Digital,
    previous: [Rows; 4],
    fields: u8,
    out: Vec<u8>,
}

thread_local! {
    static READER: RefCell<Reader> = RefCell::default();
}

#[no_mangle]
pub extern "C" fn reset() {
    READER.with(|r| *r.borrow_mut() = Reader::default());
}

// The picture number in the native report is local to one call to picture().
// Assembly uses it for diagnostics only. No timestamp is reduced to 16 bits.
#[no_mangle]
pub extern "C" fn word(kind: u8, a: u8, b: u8) {
    READER.with(|r| {
        let r = &mut *r.borrow_mut();
        if kind < 2 {
            let before = r.analog.parity_errors();
            r.analog.push(kind, a, b);
            r.fields |= 1 << kind;
            if r.analog.parity_errors() != before {
                writeln!(r.out, "parity\t{kind}").unwrap();
            }
        } else {
            r.digital.push(0, kind, a, b, &mut r.out).unwrap();
        }
    });
}

#[no_mangle]
pub extern "C" fn picture(last: bool) -> usize {
    READER.with(|r| {
        let r = &mut *r.borrow_mut();
        r.digital.finish_picture(0, last, &mut r.out).unwrap();
        for (i, prev) in r.previous.iter_mut().enumerate() {
            if r.fields & (1 << (i / 2)) == 0 {
                continue;
            }
            let service = (i + 1) as u8;
            let rows = r.analog.rows(service);
            if *prev == rows {
                continue;
            }
            write!(r.out, "screen\t0\t{service}").unwrap();
            for (row, col, style, text) in &rows {
                write!(r.out, "\t{row}\t{col}\t{style}\t{text}").unwrap();
            }
            writeln!(r.out).unwrap();
            *prev = rows;
        }
        r.fields = 0;
        r.out.len()
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    READER.with(|r| r.borrow().out.as_ptr())
}

#[no_mangle]
pub extern "C" fn consumed() {
    READER.with(|r| r.borrow_mut().out.clear());
}

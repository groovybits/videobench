//! Offline diagnostic for consecutive, complete 32 x 32 Gray8 thumbnails.
//! Run once per continuous segment of one feed. The index is not a timestamp.
#[allow(dead_code)]
#[path = "../../matcher/framealign-0.3.0-alpha.9-bridge.12/mean64.rs"]
mod mean64;

use std::io::{self, Read, Write};

fn activity(previous: Option<u64>, current: Option<u64>) -> Option<(u32, f64)> {
    let bits = (previous? ^ current?).count_ones();
    Some((bits, 100.0 * f64::from(bits) / 64.0))
}

fn trace(mut input: impl Read, mut output: impl Write) -> io::Result<()> {
    let hasher = mean64::Mean64::new();
    let mut frame = [0; 1024];
    let mut previous = None;
    let mut index = 0u64;
    writeln!(output, "frame,changed_bits,percent,valid_hash")?;
    while input.read(&mut frame[..1])? != 0 {
        input.read_exact(&mut frame[1..])?;
        let current = hasher.hash(&frame);
        let valid = current.is_some();
        match activity(previous, current) {
            Some((bits, percent)) => writeln!(output, "{index},{bits},{percent:.4},{valid}")?,
            None => writeln!(output, "{index},,,{valid}")?,
        }
        previous = current;
        index += 1;
    }
    output.flush()
}

fn main() -> io::Result<()> {
    trace(io::stdin().lock(), io::stdout().lock())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_scale() {
        for (a, b, expected) in [(5, 5, (0, 0.0)), (2, 3, (1, 1.5625)), (0, !0, (64, 100.0))] {
            assert_eq!(activity(Some(a), Some(b)), Some(expected));
            assert_eq!(activity(Some(b), Some(a)), Some(expected));
        }
    }

    #[test]
    fn flat_frame_breaks_continuity() {
        let ramp = std::array::from_fn::<_, 1024, _>(|i| (i % 32 * 7) as u8);
        let input = [ramp, ramp, [16; 1024], ramp, ramp].concat();
        let mut out = Vec::new();
        trace(&input[..], &mut out).unwrap();
        let csv = String::from_utf8(out).unwrap();
        assert_eq!(
            csv.lines().skip(1).collect::<Vec<_>>(),
            [
                "0,,,true",
                "1,0,0.0000,true",
                "2,,,false",
                "3,,,true",
                "4,0,0.0000,true"
            ]
        );
    }

    #[test]
    fn partial_picture_fails() {
        let data = [16; 1025];
        assert_eq!(
            trace(&data[..], io::sink()).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
    }
}

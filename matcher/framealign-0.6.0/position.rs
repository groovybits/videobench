//! Trusted inputs only. A positional comparison never supplies recognition evidence.
use crate::timing::Timing;
use std::fmt::Write;
use std::io::{self, Read};

pub fn count(frames: impl Read, limit: usize) -> Result<usize, String> {
    let n = io::copy(&mut frames.take(limit as u64 + 1), &mut io::sink())
        .map_err(|e| format!("cannot count pictures: {e}"))? as usize;
    if n == 0 {
        return Err("no decoded pictures".into());
    }
    if n > limit {
        return Err("decoded frame limit exceeded".into());
    }
    Ok(n)
}

pub fn report(
    left: usize,
    right: usize,
    a: &Timing,
    b: &Timing,
    shown: usize,
    spans: bool,
) -> String {
    let n = left.min(right);
    let mut out = format!(
        r#"{{"alignment":"off","source":"index","measured":false,"assumed":true,"matched_count":0,"pairs":[],"left_count":{left},"right_count":{right},"position_count":{n},"left_tail":{},"right_tail":{},"omitted":{},"positions":["#,
        left - n,
        right - n,
        n - shown
    );
    for i in 0..shown {
        if i > 0 {
            out.push(',');
        }
        write!(out, "[{i},{i}]").unwrap();
    }
    out.push(']');
    if spans {
        out.push_str(r#","gap_spans":["#);
        if left != right {
            write!(
                out,
                r#"{{"left":[{n},{left}],"right":[{n},{right}],"reason":"tail"}}"#
            )
            .unwrap();
        }
        out.push(']');
    }
    writeln!(
        out,
        r#","left_timing":{},"right_timing":{}}}"#,
        a.json(left),
        b.json(right)
    )
    .unwrap();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn position_options_are_explicit() {
        let parse = |s: &str| crate::parse(s.split_whitespace().map(std::ffi::OsString::from));
        for s in [
            "--alignment off a b",
            "--alignment off --frames 3 --gap-spans a b",
        ] {
            assert!(matches!(parse(s), Ok(crate::Action::Run(o)) if o.positional));
        }
        for s in ["--alignment on a b", "a b", "-- a --alignment"] {
            assert!(matches!(parse(s), Ok(crate::Action::Run(o)) if !o.positional));
        }
        for s in [
            "--alignment off --sadd a b",
            "--phash median63 --alignment off a b",
            "--alignment off --max-distance 8 a b",
            "--alignment off --alignment on a b",
            "--alignment off --scenes a",
            "--alignment yes a b",
            "--alignment off --opencv-phash a b",
        ] {
            assert!(parse(s).is_err(), "{s}");
        }
    }

    #[test]
    fn position_count_is_bounded() {
        assert_eq!(count(&[0, 0, 0][..], 3).unwrap(), 3);
        assert!(count(&[0, 0, 0][..], 2).is_err());
        assert!(count(&[][..], 3).is_err());
    }

    #[test]
    fn position_limit_cannot_hide_a_tail_or_create_matches() {
        for (l, r) in [(4, 3), (3, 4), (3, 3)] {
            let out = report(l, r, &Timing::default(), &Timing::default(), 2, true);
            assert!(out.contains(r#""matched_count":0,"pairs":[]"#));
            assert!(out.contains(r#""omitted":1,"positions":[[0,0],[1,1]]"#));
            assert_eq!(out.contains(r#""reason":"tail""#), l != r);
            assert!(!out.contains("distance"));
        }
    }
}

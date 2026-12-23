// SPDX-License-Identifier: LGPL-2.1-or-later
//! Read-only runs from decoded metadata. No interpolation or pair admission.
pub(crate) struct Deck<'a> {
    pub n: usize,
    pub scan: Option<&'a [u8]>,
    pub pts: Option<&'a [i64]>,
}

fn fields(side: &str, deck: &Deck, emit: &mut impl FnMut(&str)) {
    let flags = deck.scan.filter(|s| s.len() == deck.n);
    let label = |i| match flags.map(|s| s[i]) {
        Some(b'P') => "progressive",
        Some(b'T') => "top_first",
        Some(b'B') => "bottom_first",
        _ => "unknown",
    };
    let mut start = 0;
    while start < deck.n {
        let order = label(start);
        let mut end = start + 1;
        while end < deck.n && label(end) == order {
            end += 1;
        }
        emit(&format!(
            r#"{{"kind":"field_order","side":"{side}","range":[{start},{end}],"order":"{order}"}}"#
        ));
        start = end;
    }
}

// Consider the entire run. A millisecond clock can fit more than one rate.
// In that case report measured time only, never an arbitrary nominal rate.
fn compatible_rate(pts: &[i64], tick: i128) -> String {
    const RATES: [(i128, i128); 8] = [
        (24000, 1001),
        (24, 1),
        (25, 1),
        (30000, 1001),
        (30, 1),
        (50, 1),
        (60000, 1001),
        (60, 1),
    ];
    let mut hit = None;
    if pts.len() >= 4 {
        for (num, den) in RATES {
            if pts.iter().enumerate().all(|(i, &time)| {
                let elapsed = i128::from(time) - i128::from(pts[0]);
                (elapsed * num - (i as i128) * 1_000_000 * den).abs() <= tick * num
            }) {
                if hit.is_some() {
                    return "null".into();
                }
                hit = Some((num, den));
            }
        }
    }
    hit.map_or_else(|| "null".into(), |(n, d)| format!("[{n},{d}]"))
}

fn intervals(side: &str, deck: &Deck, emit: &mut impl FnMut(&str)) {
    let Some(t) = deck
        .pts
        .filter(|p| p.len() == deck.n && p.len() >= 2 && !p.contains(&i64::MIN))
    else {
        emit(&format!(
            r#"{{"kind":"cadence_unavailable","side":"{side}"}}"#
        ));
        return;
    };
    let tick = if t
        .iter()
        .all(|p| p.rem_euclid(1000) == t[0].rem_euclid(1000))
    {
        1000
    } else {
        1
    };
    let diff = |i: usize| i128::from(t[i + 1]) - i128::from(t[i]);
    let mut start = 0;
    while start + 1 < t.len() {
        let mut end = start + 1;
        let mut low = diff(start);
        let mut high = low;
        if low > 0 {
            while end + 1 < t.len() {
                let x = diff(end);
                if x <= 0 || high.max(x) - low.min(x) > tick {
                    break;
                }
                low = low.min(x);
                high = high.max(x);
                end += 1;
            }
        }
        // Interval i spans pictures i and i+1. The right endpoint refers
        // to an observed picture, never an estimated final duration.
        let (a, b) = (t[start], t[end]);
        let rate = compatible_rate(&t[start..=end], tick);
        emit(&format!(
            r#"{{"kind":"intervals","side":"{side}","range":[{start},{end}],"from_us":{a},"to_us":{b},"min_us":{low},"max_us":{high},"compatible_fps":{rate}}}"#
        ));
        start = end;
    }
}

pub(crate) fn report(
    decks: [Deck; 2],
    pairs: impl Iterator<Item = (usize, usize)>,
    mut emit: impl FnMut(&str),
) {
    for (side, deck) in ["left", "right"].into_iter().zip(&decks) {
        fields(side, deck, &mut emit);
        intervals(side, deck, &mut emit);
    }
    let mut prev = None;
    for (i, j) in pairs {
        if let Some((a, b)) = prev {
            if i != a + 1 || j != b + 1 {
                emit(&format!(
                    r#"{{"kind":"pair_step","left":[{a},{i}],"right":[{b},{j}]}}"#
                ));
            }
        }
        prev = Some((i, j));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(t: &[i64], f: Option<&[u8]>) -> Vec<String> {
        let mut v = Vec::new();
        let d = Deck {
            n: t.len(),
            pts: Some(t),
            scan: f,
        };
        fields("left", &d, &mut |s| v.push(s.to_owned()));
        intervals("left", &d, &mut |s| v.push(s.to_owned()));
        v
    }
    #[test]
    fn field_flags_keep_positions_and_unknowns() {
        let v = run(&[1, 2, 3, 4, 5, 6, 7], Some(b"TT?BBPP"));
        assert_eq!(v.len(), 5);
        for (row, expected) in v.iter().zip([
            r#""range":[0,2],"order":"top_first""#,
            r#""range":[2,3],"order":"unknown""#,
            r#""range":[3,5],"order":"bottom_first""#,
            r#""range":[5,7],"order":"progressive""#,
        ]) {
            assert!(row.contains(expected), "{row}");
        }
        let v = run(&[0, i64::MIN, 1], Some(b"PT"));
        assert!(v[0].contains("unknown") && v[1].contains("cadence_unavailable"));
        assert_eq!(run(&[], None).len(), 1);
        assert!(run(&[17], None)[1].contains("cadence_unavailable"));
    }
    #[test]
    fn rate_change_and_clock_break_keep_interval_boundaries() {
        let v = run(
            &[
                0, 40000, 80000, 120000, 140000, 160000, 180000, 180000, -3000,
            ],
            None,
        );
        assert_eq!(v.len(), 5);
        for (row, (range, rate)) in v[1..].iter().zip([
            ("[0,3]", "[25,1]"),
            ("[3,6]", "[50,1]"),
            ("[6,7]", "null"),
            ("[7,8]", "null"),
        ]) {
            assert!(
                row.contains(range) && row.contains(&format!(r#""compatible_fps":{rate}"#)),
                "{row}"
            );
        }
        assert!(v[4].contains(r#""min_us":-183000"#));
        assert!(run(&[-i64::MAX, i64::MAX], None)[1].contains("18446744073709551614"));
    }
    #[test]
    fn fractional_rates_and_ambiguous_short_clocks() {
        for (num, den) in [
            (24000i64, 1001),
            (24, 1),
            (25, 1),
            (30000, 1001),
            (30, 1),
            (50, 1),
            (60000, 1001),
            (60, 1),
        ] {
            for q in [1, 1000] {
                let t = (0..=120)
                    .map(|k| -5_000_017 + ((k * 1_000_000 * den + num * q / 2) / (num * q)) * q)
                    .collect::<Vec<_>>();
                let v = run(&t, None);
                assert_eq!(v.len(), 2);
                assert!(
                    v[1].contains(&format!(r#""compatible_fps":[{num},{den}]"#)),
                    "{v:?}"
                );
            }
        }
        assert_eq!(compatible_rate(&[0, 33000, 67000, 100000], 1000), "null");
        assert_eq!(compatible_rate(&[0, 40000, 80000], 1), "null");
        assert_eq!(
            compatible_rate(&[0, 33000, 66000, 99000, 132000, 165000], 1000),
            "null"
        );
    }
    #[test]
    fn step_anchors_do_not_label_an_edit() {
        let mut v = vec![];
        let deck = || Deck {
            n: 12,
            pts: None,
            scan: None,
        };
        report(
            [deck(), deck()],
            [(1, 2), (2, 3), (3, 5), (6, 6), (7, 7)].into_iter(),
            |s| {
                if s.contains("pair_step") {
                    v.push(s.to_owned())
                }
            },
        );
        assert_eq!(
            v,
            [
                r#"{"kind":"pair_step","left":[2,3],"right":[3,5]}"#,
                r#"{"kind":"pair_step","left":[3,6],"right":[5,6]}"#
            ]
        );
    }
}

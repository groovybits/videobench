use crate::align::{Alignment, Reason};
use std::fmt::Write;

pub fn status(result: &Alignment) -> &'static str {
    let n = result.pairs.len();
    if n == 0 {
        "unresolved"
    } else if result
        .left
        .iter()
        .chain(&result.right)
        .all(|&v| v == Reason::Matched)
    {
        "complete"
    } else {
        "partial"
    }
}

fn gaps(out: &mut String, reasons: &[Reason]) {
    let mut separator = "";
    out.push('[');
    for (i, &r) in reasons.iter().enumerate() {
        if r != Reason::Matched {
            write!(out, r#"{separator}[{i},"{}"]"#, r.label()).unwrap();
            separator = ",";
        }
    }
    out.push(']');
}

// Use consecutive matched anchors, including the edges of both inputs. A gap
// describes missing correspondences, not proof of an edit or a lost picture.
fn gap_spans(out: &mut String, result: &Alignment) {
    out.push_str(",\n  \"gap_spans\": [");
    let (mut l, mut r) = (0, 0);
    let mut sep = "";
    for k in 0..=result.pairs.len() {
        let (end_l, end_r, _) =
            result
                .pairs
                .get(k)
                .copied()
                .unwrap_or((result.left.len(), result.right.len(), 0));
        if l < end_l || r < end_r {
            let (end_l, end_r) = (end_l.max(l), end_r.max(r));
            let position = if result.pairs.is_empty() {
                "unresolved"
            } else if k == 0 {
                "lead"
            } else if k == result.pairs.len() {
                "tail"
            } else {
                "interior"
            };
            write!(
                out,
                r#"{sep}{{"position":"{position}","left":[{l},{end_l}],"right":[{r},{end_r}]}}"#
            )
            .unwrap();
            sep = ",";
        }
        (l, r) = (end_l + 1, end_r + 1);
    }
    out.push(']');
}

// Only integers and fixed labels are emitted. Paths and file metadata stay local.
pub fn json(
    result: &Alignment,
    opts: &crate::Options,
    lc: &crate::timing::Timing,
    rc: &crate::timing::Timing,
    recovered: &[usize],
) -> String {
    let mode = if !opts.refine {
        "hash-only"
    } else if opts.global {
        "global"
    } else if opts.temporal {
        "temporal"
    } else {
        "tracking"
    };
    let mut bounds = if opts.global {
        String::new()
    } else {
        format!(r#","window":{},"search":{}"#, opts.radius, opts.search)
    };
    if opts.rate_map {
        bounds.push_str(r#","rate_map":true"#);
    }
    if opts.guard_chroma {
        bounds.push_str(r#","guard_chroma":true"#);
    }
    if opts.guard_replays {
        bounds.push_str(r#","guard_replays":true"#);
    }
    if opts.context {
        bounds.push_str(r#","context":true"#);
    }
    if opts.blend_guard {
        bounds.push_str(r#","blend_guard":true"#);
    }
    if opts.texture {
        bounds.push_str(r#","texture":true"#);
    }
    if opts.relock {
        bounds.push_str(r#","relock":true"#);
    }
    if opts.check_mixes {
        bounds.push_str(r#","check_mixes":true"#);
    }
    if opts.recover_overlays {
        bounds.push_str(r#","recover_overlays":true"#);
    }
    let method = opts.hash_label();
    if opts.opencv_phash {
        if opts.opencv_native_luma {
            for (index, side) in ["left", "right"].iter().enumerate() {
                let range = opts.ranges[index].unwrap_or("limited");
                write!(bounds, r#","phash_{side}_range":"{range}""#).unwrap();
            }
        }
        let gate = if opts.mean64 { "mean64" } else { "median63" };
        write!(bounds, r#","phash_gate":"{gate}""#).unwrap();
    }
    write!(bounds, r#","phash":"{method}""#).unwrap();
    for (index, side) in ["left", "right"].iter().enumerate() {
        if let Some(range) = opts.ranges[index] {
            write!(bounds, r#","{side}_range":"{range}""#).unwrap();
        }
        write!(
            bounds,
            r#","{side}_source":"{}","{side}_video":{}"#,
            opts.kinds[index].label(),
            opts.selections[index].video
        )
        .unwrap();
        if let Some(p) = opts.selections[index].program {
            write!(bounds, r#","{side}_program":{p}"#).unwrap();
        }
    }
    if let Some(t) = opts.duration {
        write!(bounds, r#","duration_limit":{t}"#).unwrap();
    }
    if let Some(n) = opts.frames {
        write!(bounds, r#","frame_limit":{n}"#).unwrap();
    }
    if let Some(t) = opts.timeout {
        write!(bounds, r#","timeout":{t}"#).unwrap();
    }
    // The status and gaps describe the full input. Only pair-indexed rows are limited.
    let available = result.pairs.len();
    let emitted = opts.output_count(available);
    let mut out=format!(
        concat!(
            "{{\n  \"format\": \"framealign/1\",\n  \"status\": \"{}\",\n",
            "  \"left_count\": {},\n  \"right_count\": {},\n  \"matched_count\": {},\n",
            "  \"settings\": {{\"mode\":\"{}\",\"max_distance\":{},\"margin\":{},\"refine\":{}{} }},\n",
            "  \"left_timing\": {},\n  \"right_timing\": {},\n  \"pairs\": ["
        ),status(result),result.left.len(),result.right.len(),emitted,mode,opts.distance,opts.margin,opts.refine,bounds,lc.json(result.left.len()),rc.json(result.right.len()));
    let mut sep = "";
    for &(a, b, d) in &result.pairs[..emitted] {
        write!(out, "{sep}[{a},{b},{d}]").unwrap();
        sep = ",";
    }
    write!(
        out,
        "],\n  \"resolved_left\": {:?},\n  \"left_gaps\": ",
        result.resolved_left
    )
    .unwrap();
    gaps(&mut out, &result.left);
    out.push_str(",\n  \"right_gaps\": ");
    gaps(&mut out, &result.right);
    if opts.gap_spans {
        gap_spans(&mut out, result);
    }
    if opts.max_pairs != 0 {
        write!(
            out,
            ",\n  \"pair_output\": {{\"limit\":{},\"available\":{available},\"emitted\":{emitted},\"omitted\":{}}}",
            opts.max_pairs, available - emitted
        )
        .unwrap();
    }
    if opts.temporal {
        write!(out, ",\n  \"temporal_left\": {recovered:?}").unwrap();
    }
    out.push_str("\n}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::align::align;
    #[test]
    fn rate_map_reports_covered_pictures_and_preserves_unscored_slots() {
        let mut a = align(&[Some(3), Some(31)], &[Some(3), Some(31)], 0, 1);
        a.right.insert(1, Reason::Matched);
        a.pairs = vec![(0, 0, 0), (0, 1, 0), (1, 2, 0)];
        assert_eq!(status(&a), "complete");
        a.right.insert(1, Reason::Ambiguous);
        a.pairs = vec![(0, 0, 0), (0, 2, 0), (1, 3, 0)];
        assert_eq!(status(&a), "partial");
        let mut s = String::new();
        gap_spans(&mut s, &a);
        assert!(s.contains(r#""left":[1,1],"right":[1,2]"#));
    }

    #[test]
    fn output_limit_preserves_input_gaps_and_status() {
        let a = align(&[Some(3), None, Some(31)], &[Some(3), Some(31)], 0, 1);
        for n in ["0", "1", "2", "100000"] {
            let args = ["--max-pairs".into(), n.into(), "a".into(), "b".into()];
            let crate::Action::Run(opt) = crate::parse(args).unwrap() else {
                panic!()
            };
            let s = json(&a, &opt, &Default::default(), &Default::default(), &[]);
            assert!(s.contains(r#""left_gaps": [[1,"flat"]]"#));
            assert!(s.contains(r#""right_gaps": []"#));
            assert!(s.contains(r#""status": "partial""#));
            if n == "1" {
                assert!(s.contains(r#""pairs": [[0,0,0]]"#));
                assert!(s.contains(r#""available":2,"emitted":1,"omitted":1"#));
            } else {
                assert!(s.contains(r#""pairs": [[0,0,0],[2,1,0]]"#));
                assert_eq!(s.contains("pair_output"), n != "0");
            }
        }
        for n in ["-1", "100001", "1.5"] {
            let args = ["--max-pairs".into(), n.into(), "a".into(), "b".into()];
            assert!(crate::parse(args).is_err());
        }
    }

    #[test]
    fn spans_are_half_open_and_do_not_assert_edits() {
        let a = align(&[Some(3), None, Some(31)], &[Some(3), Some(31)], 0, 1);
        let mut out = String::new();
        gap_spans(&mut out, &a);
        assert!(out.contains(r#"[{"position":"interior","left":[1,2],"right":[1,1]}]"#));
        let mut out = String::new();
        gap_spans(&mut out, &align(&[None], &[None], 0, 1));
        assert!(out.contains(r#"[{"position":"unresolved","left":[0,1],"right":[0,1]}]"#));
    }

    #[test]
    fn temporal_mode_identifies_recoveries() {
        let a = align(&[Some(3)], &[Some(3)], 0, 1);
        let args = ["--temporal".into(), "a".into(), "b".into()];
        let crate::Action::Run(opt) = crate::parse(args).unwrap() else {
            panic!()
        };
        let s = json(&a, &opt, &Default::default(), &Default::default(), &[0]);
        assert!(s.contains(r#""mode":"temporal""#));
        assert!(s.contains(r#""temporal_left": [0]"#));
    }

    #[test]
    fn reports_indices_and_reasons_without_guessing_edits() {
        let a = align(&[Some(3), None, Some(31)], &[Some(3), Some(31)], 0, 1);
        assert_eq!(status(&a), "partial");
        let crate::Action::Run(opt) = crate::parse(["a".into(), "b".into()]).unwrap() else {
            panic!()
        };
        let s = json(&a, &opt, &Default::default(), &Default::default(), &[]);
        assert!(!s.contains("temporal"));
        assert!(s.contains(r#""pairs": [[0,0,0],[2,1,0]]"#));
        assert!(s.contains(r#""left_gaps": [[1,"flat"]]"#));
        assert!(s.contains(r#""right_gaps": []"#));
        assert_eq!(status(&align(&[None], &[None], 0, 1)), "unresolved");
        assert_eq!(status(&align(&[Some(1)], &[Some(1)], 0, 1)), "complete");
    }
}

use crate::align::{Alignment, Reason};
use std::fmt::Write;

pub fn status(result: &Alignment) -> &'static str {
    let n = result.pairs.len();
    if n == 0 {
        "unresolved"
    } else if n == result.left.len() && n == result.right.len() {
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
    let method = if opts.mean64 { "mean64" } else { "median63" };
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
    let mut out=format!(
        concat!(
            "{{\n  \"format\": \"framealign/1\",\n  \"status\": \"{}\",\n",
            "  \"left_count\": {},\n  \"right_count\": {},\n  \"matched_count\": {},\n",
            "  \"settings\": {{\"mode\":\"{}\",\"max_distance\":{},\"margin\":{},\"refine\":{}{} }},\n",
            "  \"left_timing\": {},\n  \"right_timing\": {},\n  \"pairs\": ["
        ),status(result),result.left.len(),result.right.len(),result.pairs.len(),mode,opts.distance,opts.margin,opts.refine,bounds,lc.json(result.left.len()),rc.json(result.right.len()));
    let mut sep = "";
    for &(a, b, d) in &result.pairs {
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

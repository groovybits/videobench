//! Metadata observed before the analysis downscale. No frame-rate extrapolation.

use std::fmt::Write as _;
use std::io::{self, BufRead, BufReader, Read};

#[derive(Debug, Default)]
pub struct Timing {
    pub last_error: String,
    pub hls_loss: bool,
    frames: usize,
    misaligned: bool,
    microseconds: bool,
    pts: Vec<i64>,
    size: Option<(u32, u32)>,
    depth: Option<u8>,
    incompatible: bool,
    top: usize,
    bottom: usize,
    unknown_scan: bool,
    scan_flags: Vec<u8>,
}

/// Drain stderr even when the frame limit is exceeded. Bound individual lines
/// as well, since FFmpeg can print arbitrary file metadata and side data.
pub fn collect(log: impl Read, limit: usize) -> io::Result<Timing> {
    const MAX_LINE: usize = 8192;
    let mut reader = BufReader::new(log);
    let mut result = Timing::default();
    let mut line = Vec::new();
    let mut continuation = false;
    loop {
        line.clear();
        let n = reader
            .by_ref()
            .take(MAX_LINE as u64)
            .read_until(b'\n', &mut line)?;
        if n == 0 {
            break;
        }
        let skip = continuation;
        continuation = n == MAX_LINE && !line.ends_with(b"\n");
        if !skip && !continuation {
            result.record(String::from_utf8_lossy(&line).trim_end(), limit);
        }
    }
    Ok(result)
}

fn showinfo(line: &str) -> Option<&str> {
    let (tag, body) = line.strip_prefix("[Parsed_showinfo_")?.split_once(']')?;
    let (index, _) = tag.split_once(" @ ")?;
    index.parse::<u32>().ok()?;
    Some(body.trim_start())
}

fn parse_size(value: &str) -> Option<(u32, u32)> {
    let (w, h) = value.split_once('x')?;
    let size = (w.parse().ok()?, h.parse().ok()?);
    (size.0 > 0 && size.1 > 0).then_some(size)
}

// Component depth of the decoded pixel format. Unknown formats stay null.
fn bit_depth(fmt: &str) -> Option<u8> {
    let name = fmt
        .strip_suffix("le")
        .or_else(|| fmt.strip_suffix("be"))
        .unwrap_or(fmt);
    match name {
        "yuv420p" | "yuv422p" | "yuv444p" | "yuv440p" | "yuv411p" | "yuv410p" | "yuva420p"
        | "yuva422p" | "yuva444p" | "yuvj420p" | "yuvj422p" | "yuvj444p" | "yuvj440p"
        | "yuvj411p" | "nv12" | "nv21" | "nv16" | "nv24" | "nv42" | "gray" | "gbrp" | "gbrap"
        | "rgb24" | "bgr24" | "rgba" | "bgra" | "argb" | "abgr" | "rgb0" | "bgr0" | "0rgb"
        | "0bgr" | "yuyv422" | "uyvy422" => Some(8),
        "p010" | "p210" | "p410" | "x2rgb10" | "x2bgr10" => Some(10),
        "p012" | "p212" | "p412" => Some(12),
        "p016" | "p216" | "p416" | "rgb48" | "bgr48" | "rgba64" | "bgra64" => Some(16),
        _ => {
            let prefix = [
                "yuv420p", "yuv422p", "yuv444p", "yuv440p", "yuva420p", "yuva422p", "yuva444p",
                "gray", "gbrp", "gbrap",
            ];
            let bits = prefix.iter().find_map(|p| name.strip_prefix(*p))?;
            match bits.parse::<u8>().ok()? {
                d @ (9 | 10 | 12 | 14 | 16) => Some(d),
                _ => None,
            }
        }
    }
}

impl Timing {
    fn record(&mut self, line: &str, limit: usize) {
        if line.starts_with("[hls @ ")
            && (line.contains("Failed to open segment")
                || line.contains("skipping segment")
                || line.contains("failed to reload playlist"))
        {
            self.hls_loss = true;
        }
        let Some(body) = showinfo(line) else {
            if !line.is_empty() && !line.starts_with("frame=") {
                self.last_error = line.chars().filter(|c| !c.is_control()).take(384).collect();
            }
            return;
        };
        if let Some(config) = body.strip_prefix("config in time_base:") {
            self.microseconds = config.split(',').next().map(str::trim) == Some("1/1000000");
            return;
        }
        // FFmpeg can put range and primaries on a separate showinfo line.
        if body.split_ascii_whitespace().any(|s| s == "color_range:pc") {
            self.incompatible = true;
        }
        if !body.starts_with("n:") || self.misaligned {
            return;
        }
        let mut index = None;
        let mut pts = None;
        let mut size = None;
        let mut depth = None;
        let mut planar = false;
        let mut scan = "";
        let mut words = body.split_ascii_whitespace();
        while let Some(word) = words.next() {
            let Some((key, value)) = word.split_once(':') else {
                continue;
            };
            let value = if value.is_empty() {
                words.next().unwrap_or("")
            } else {
                value
            };
            match key {
                "n" => index = value.parse().ok(),
                "pts" => pts = value.parse::<i64>().ok().filter(|&p| p != i64::MIN),
                "s" => size = parse_size(value),
                "fmt" => {
                    depth = bit_depth(value);
                    planar = value == "yuv420p";
                }
                "color_range" if value == "pc" => self.incompatible = true,
                "i" => scan = value,
                _ => {}
            }
        }
        self.incompatible |= !planar;
        if index != Some(self.frames) || self.frames >= limit {
            self.misaligned = true;
            return;
        }
        if self.microseconds {
            if let Some(p) = pts {
                self.pts.push(p);
            }
        }
        if self.frames == 0 {
            self.size = size;
            self.depth = depth;
        } else {
            if self.size != size {
                self.size = None;
            }
            if self.depth != depth {
                self.depth = None;
            }
        }
        self.scan_flags.push(match scan {
            "P" => b'P',
            "T" => b'T',
            "B" => b'B',
            _ => b'?',
        });
        match scan {
            "P" => {}
            "T" => self.top += 1,
            "B" => self.bottom += 1,
            _ => self.unknown_scan = true,
        }
        self.frames += 1;
    }

    pub(crate) fn scan_flags(&self, count: usize) -> Option<&[u8]> {
        (!self.misaligned && self.scan_flags.len() == count).then_some(self.scan_flags.as_slice())
    }

    pub(crate) fn native_luma_size(&self, count: usize) -> Option<(usize, usize)> {
        self.size
            .filter(|_| !self.misaligned && self.frames == count && self.depth == Some(8))
            .map(|(w, h)| (w as usize, h as usize))
    }

    pub(crate) fn regional_size(&self) -> Option<(usize, usize)> {
        self.size
            .filter(|_| !self.incompatible && !self.misaligned)
            .map(|(w, h)| (w as usize, h as usize))
    }
    /// Aligned to picture indices even if the clock itself stopped or reversed.
    pub(crate) fn observed_pts(&self, count: usize) -> Option<&[i64]> {
        (count == self.frames && !self.misaligned && self.pts.len() == count)
            .then_some(self.pts.as_slice())
    }

    pub(crate) fn monotonic_pts(&self, count: usize) -> Option<&[i64]> {
        (count == self.frames
            && !self.misaligned
            && self.pts.len() == count
            && self.pts.windows(2).all(|w| w[1] > w[0]))
        .then_some(self.pts.as_slice())
    }
    pub fn json(&self, count: usize) -> String {
        let aligned = count != 0 && count == self.frames && !self.misaligned;
        let scan = aligned && !self.unknown_scan;
        let timed = aligned && self.pts.len() == count;
        let number = |n: Option<usize>| n.map_or_else(|| "null".into(), |x| x.to_string());
        let mut out = format!(
            concat!(
                r#"{{"cadence":"{}","interlaced_frames":{},"top_field_first_frames":{},"#,
                r#""bottom_field_first_frames":{},"width":{},"height":{},"bit_depth":{},"pts_us":"#
            ),
            if timed {
                cadence(&self.pts)
            } else {
                "unavailable"
            },
            number(scan.then_some(self.top + self.bottom)),
            number(scan.then_some(self.top)),
            number(scan.then_some(self.bottom)),
            number(self.size.filter(|_| aligned).map(|s| s.0 as usize)),
            number(self.size.filter(|_| aligned).map(|s| s.1 as usize)),
            number(self.depth.filter(|_| aligned).map(usize::from)),
        );
        if timed {
            out.push('[');
            for (i, p) in self.pts.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write!(out, "{p}").unwrap();
            }
            out.push(']');
        } else {
            out.push_str("null");
        }
        out.push('}');
        out
    }
}

fn cadence(pts: &[i64]) -> &'static str {
    if pts.windows(2).any(|pair| pair[1] <= pair[0]) {
        return "non_monotonic";
    }
    if pts.len() < 3 {
        return "unavailable";
    }
    // A millisecond time base can produce alternating 33/34 ms intervals.
    // Check accumulated drift too, so a sustained rate change remains visible.
    let intervals = (pts.len() - 1) as i128;
    let span = pts[pts.len() - 1] as i128 - pts[0] as i128;
    let (mut min, mut max) = (i128::MAX, 0);
    for (i, pair) in pts.windows(2).enumerate() {
        let dt = pair[1] as i128 - pair[0] as i128;
        min = min.min(dt);
        max = max.max(dt);
        let elapsed = pair[0] as i128 - pts[0] as i128;
        if max - min > 1000 || (elapsed * intervals - span * i as i128).abs() > 1000 * intervals {
            return "variable";
        }
    }
    "constant"
}

#[cfg(test)]
mod tests {
    use super::{cadence, collect};
    use std::fmt::Write as _;

    const TAG: &str = "[Parsed_showinfo_1 @ 0xa50801440] ";
    const CONFIG: &str = "config in time_base: 1/1000000, frame_rate: 30000/1001";

    fn frames() -> String {
        let mut log = format!("{TAG}{CONFIG}\n");
        for (n, (pts, fields)) in [(-42, "T"), (32958, "B"), (66958, "P")].iter().enumerate() {
            writeln!(
                log,
                "{TAG}n:{n:4} pts:{pts:8} pts_time:0 fmt:yuv420p10le sar:1/1 s:720x480 i:{fields}"
            )
            .unwrap();
        }
        log
    }

    #[test]
    fn flags_keep_their_indices_even_when_pts_are_incomplete() {
        let log = frames().replace("i:B", "i:?").replace("32958", "NOPTS");
        let result = collect(log.as_bytes(), 3).unwrap();
        assert_eq!(result.scan_flags(3), Some(b"T?P".as_slice()));
        assert_eq!(result.scan_flags(2), None);
        assert!(result.observed_pts(3).is_none());
        let shifted = frames().replace("n:   1", "n:   8");
        assert!(collect(shifted.as_bytes(), 3)
            .unwrap()
            .scan_flags(1)
            .is_none());
    }

    #[test]
    fn reads_raw_pts_and_scan_flags() {
        let result = collect(frames().as_bytes(), 3).unwrap();
        assert_eq!(
            result.json(3),
            concat!(
                r#"{"cadence":"constant","interlaced_frames":2,"top_field_first_frames":1,"#,
                r#""bottom_field_first_frames":1,"width":720,"height":480,"bit_depth":10,"#,
                r#""pts_us":[-42,32958,66958]}"#
            )
        );
    }

    #[test]
    fn missing_or_mismatched_records_never_shift_pts() {
        for log in [
            frames().replace("32958", "NOPTS"),
            frames().replace("n:   1", "n:   0"),
            frames().replace(CONFIG, ""),
            frames().replace("1/1000000", "1/90000"),
        ] {
            let json = collect(log.as_bytes(), 3).unwrap().json(3);
            assert!(json.contains(r#""pts_us":null"#));
            assert!(json.contains(r#""cadence":"unavailable""#));
        }
        assert!(collect(frames().as_bytes(), 3)
            .unwrap()
            .json(2)
            .contains(r#""pts_us":null"#));
    }

    #[test]
    fn inconsistent_descriptors_do_not_hide_valid_timestamps() {
        let log = frames()
            .replacen("720x480", "640x480", 1)
            .replacen("yuv420p10le", "unknown", 1)
            .replacen("i:P", "i:?", 1);
        let json = collect(log.as_bytes(), 3).unwrap().json(3);
        assert!(json.contains(r#""width":null,"height":null,"bit_depth":null"#));
        assert!(json.contains(r#""interlaced_frames":null"#));
        assert!(json.contains(r#""pts_us":[-42,32958,66958]"#));
    }

    #[test]
    fn drain_and_exclude_stderr() {
        let mut log = frames().into_bytes();
        log.extend(vec![0xff; 20000]);
        log.extend_from_slice(b"\nprivate \"message\"\n");
        let mut source = &log[..];
        let timing = collect(&mut source, 2).unwrap();
        assert!(source.is_empty());
        assert_eq!(timing.last_error, "private \"message\"");
        assert!(!timing.json(2).contains("private"));
        assert!(timing.json(2).contains(r#""pts_us":null"#));
    }

    #[test]
    fn classifies_observed_intervals() {
        assert_eq!(cadence(&[0, 33367]), "unavailable");
        assert_eq!(cadence(&[0, 33367, 66733, 100100]), "constant");
        assert_eq!(cadence(&[0, 40000, 160000, 240000]), "variable");
        assert_eq!(cadence(&[0, 40000, 40000]), "non_monotonic");
        assert_eq!(cadence(&[i64::MAX, -1]), "non_monotonic");
    }

    #[test]
    fn separate_color_range_line() {
        let mut t = super::Timing::default();
        t.record(
            "[Parsed_showinfo_1 @ 0x1] n:0 pts:0 fmt:yuv420p s:256x144 i:P",
            1,
        );
        assert_eq!(t.regional_size(), Some((256, 144)));
        t.record(
            "[Parsed_showinfo_1 @ 0x1] color_range:pc color_space:unknown",
            1,
        );
        assert!(t.regional_size().is_none());
    }
}

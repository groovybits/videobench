use std::path::Path;
use std::process::Command;
use std::str::FromStr;

/// One tightly packed, headerless raw video stream.
#[derive(Clone, Debug)]
pub struct RawSpec {
    size: String,
    format: String,
    fps: String,
    frame_bytes: u64,
}

// FFmpeg stores dimensions and the terms of a frame rate in signed ints.
fn positive_int(value: &str) -> Option<u64> {
    if !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value
        .parse::<i32>()
        .ok()
        .filter(|&n| n > 0)
        .map(|n| n as u64)
}

fn valid_rate(rate: &str) -> bool {
    if let Some((num, den)) = rate.split_once('/') {
        return positive_int(num).is_some() && positive_int(den).is_some();
    }
    let max = f64::from(i32::MAX);
    rate.bytes().all(|b| b.is_ascii_digit() || b == b'.')
        && rate
            .parse::<f64>()
            .is_ok_and(|n| (1.0 / max..=max).contains(&n))
}

impl FromStr for RawSpec {
    type Err = String;

    fn from_str(spec: &str) -> Result<Self, Self::Err> {
        let usage = "expected raw video specification WIDTHxHEIGHT:PIX_FMT:FPS";
        let (size, rest) = spec.split_once(':').ok_or(usage)?;
        let (format, fps) = rest.split_once(':').ok_or(usage)?;
        let (width, height) = size.split_once('x').ok_or(usage)?;
        let w = positive_int(width).ok_or("raw width must be a positive integer")?;
        let h = positive_int(height).ok_or("raw height must be a positive integer")?;
        if !valid_rate(fps) {
            return Err(format!(
                "invalid raw frame rate '{fps}', expected a positive number or N/D"
            ));
        }

        // Each chroma plane rounds up independently in both dimensions.
        // NV12 interleaves U and V but has the same sample count as YUV420P.
        let chroma = match format {
            "yuv420p" | "yuv420p10le" | "nv12" => w.div_ceil(2) * h.div_ceil(2),
            "yuv422p" | "yuv422p10le" => w.div_ceil(2) * h,
            "yuv444p" | "yuv444p10le" => w * h,
            "gray" | "gray10le" => 0,
            _ => return Err(format!("unsupported raw pixel format '{format}'")),
        };
        let bytes_per_sample = if format.ends_with("10le") { 2 } else { 1 };
        let samples = w * h + 2 * chroma;
        if samples > i32::MAX as u64 / bytes_per_sample {
            return Err(format!("raw frame {size} {format} is too large for FFmpeg"));
        }

        Ok(Self {
            size: format!("{w}x{h}"),
            format: format.to_owned(),
            fps: fps.to_owned(),
            frame_bytes: samples * bytes_per_sample,
        })
    }
}

impl RawSpec {
    pub fn rate(&self) -> String {
        self.fps.clone()
    }

    fn check_length(&self, bytes: u64) -> Result<(), String> {
        if bytes == 0 {
            return Err("raw video file is empty".to_owned());
        }
        if bytes % self.frame_bytes != 0 {
            return Err(format!(
                "{bytes} bytes is not a whole number of {} {} frames ({} bytes per frame)",
                self.size, self.format, self.frame_bytes
            ));
        }
        Ok(())
    }

    /// Validate this input and append its demuxer options before the caller's -i.
    pub fn apply(&self, command: &mut Command, path: &Path) -> Result<(), String> {
        let meta = path
            .metadata()
            .map_err(|e| format!("{}: {e}", path.display()))?;
        if !meta.is_file() {
            return Err(format!(
                "{}: expected a regular raw video file",
                path.display()
            ));
        }
        self.check_length(meta.len())
            .map_err(|e| format!("{}: {e}", path.display()))?;
        command.args([
            "-f",
            "rawvideo",
            "-pixel_format",
            &self.format,
            "-video_size",
            &self.size,
            "-framerate",
            &self.rate(),
        ]);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_bit_frame_length_and_rational_rate() {
        let spec: RawSpec = "1280x720:yuv420p10le:30000/1001".parse().unwrap();
        assert_eq!(spec.rate(), "30000/1001");
        assert_eq!(spec.frame_bytes, 2_764_800);
        assert!(spec.check_length(0).is_err());
        assert!(spec.check_length(2_764_799).is_err());
        assert!(spec.check_length(2_764_800 * 3).is_ok());
        assert!(spec.check_length(2_764_800 * 3 + 1).is_err());
    }

    #[test]
    fn odd_dimensions_use_whole_chroma_samples() {
        for (fmt, bytes) in [
            ("yuv420p", 27),
            ("nv12", 27),
            ("yuv420p10le", 54),
            ("yuv422p", 35),
            ("yuv422p10le", 70),
            ("yuv444p", 45),
            ("yuv444p10le", 90),
            ("gray", 15),
            ("gray10le", 30),
        ] {
            let spec: RawSpec = format!("3x5:{fmt}:23.976").parse().unwrap();
            assert_eq!(spec.frame_bytes, bytes, "{fmt}");
            assert_eq!(spec.rate(), "23.976");
        }
    }

    #[test]
    fn rejects_invalid_specs() {
        for spec in [
            "",
            "12x8:yuv420p",
            "0x8:gray:24",
            "2x-4:gray:24",
            "2147483647x2147483647:yuv444p10le:24",
            "4x4:rgb:24",
            "4x4:gray:0",
            "4x4:gray:0/1",
            "4x4:gray:24/0",
            "4x4:gray:1/2/3",
            "4x4:gray:NaN",
            "4x4:gray:-24",
            "4x4:gray:25:extra",
        ] {
            assert!(spec.parse::<RawSpec>().is_err(), "{spec}");
        }
    }

    #[test]
    fn options_are_local_to_the_input() {
        // Any nonempty file has an integer number of one-byte frames.
        let file = std::env::current_exe().unwrap();
        let spec: RawSpec = "1x1:gray:25".parse().unwrap();
        let mut command = Command::new("ffmpeg");
        assert!(spec.apply(&mut command, file.parent().unwrap()).is_err());
        assert_eq!(command.get_args().count(), 0);
        spec.apply(&mut command, &file).unwrap();
        assert!(command.get_args().eq([
            "-f",
            "rawvideo",
            "-pixel_format",
            "gray",
            "-video_size",
            "1x1",
            "-framerate",
            "25"
        ]));
    }
}

//! Audio modes take local files only. The video lane uses its ordinary decoder.
use crate::decode::ffmpeg_path;
use framealign::audio::{self, Alignment, LIMIT, RATE};
use std::ffi::OsString;
use std::path::Path;
use std::process::Command;

pub(crate) fn pcm(file: &std::ffi::OsStr) -> Result<(Vec<f32>, i64), String> {
    let path = Path::new(file).canonicalize().map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err("expected two local files".into());
    }
    let chain=format!("aresample=48000,aformat=sample_fmts=flt:channel_layouts=mono,atrim=end_sample={},ashowinfo",LIMIT+1);
    let result = Command::new(ffmpeg_path())
        .env_remove("FFREPORT")
        .args([
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-xerror",
            "-protocol_whitelist",
            "file",
            "-i",
        ])
        .arg(path)
        .args(["-map", "0:a:0", "-af", &chain, "-f", "f32le", "pipe:1"])
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() || result.stdout.len() % 4 != 0 {
        return Err("cannot decode first audio stream".into());
    }
    if result.stdout.len() / 4 > LIMIT {
        return Err("audio exceeds 12 seconds".into());
    }
    let mut start = None;
    let mut n = 0i64;
    for line in String::from_utf8_lossy(&result.stderr)
        .lines()
        .filter(|s| s.starts_with("[Parsed_ashowinfo_"))
    {
        let field = |name: &str| {
            line.split_whitespace()
                .find_map(|s| s.strip_prefix(name)?.parse::<i64>().ok())
                .ok_or("missing audio clock")
        };
        let pts = field("pts:")?;
        let origin = *start.get_or_insert(pts);
        if pts.abs_diff(origin.saturating_add(n)) > 96 {
            return Err("discontinuous audio clock".into());
        }
        n = n
            .checked_add(field("nb_samples:")?)
            .ok_or("invalid audio duration")?;
    }
    if n != (result.stdout.len() / 4) as i64 {
        return Err("unverified audio clock".into());
    }
    let t = start.ok_or("no timed audio")?;
    let samples = result
        .stdout
        .chunks_exact(4)
        .map(|s| f32::from_le_bytes(s.try_into().unwrap()))
        .collect();
    Ok((samples, (t as f64 * 1e6 / RATE as f64).round() as i64))
}

pub struct Measurement(Alignment, i64, i64);
pub fn measure(files: &[OsString]) -> Result<Measurement, String> {
    let [a, b] = files else {
        return Err("audio modes require two local files".into());
    };
    let (x, t) = pcm(a)?;
    let (y, u) = pcm(b)?;
    audio::align(&x, &y)
        .map(|m| Measurement(m, t, u))
        .ok_or_else(|| "no reliable constant audio offset".into())
}

impl Measurement {
    pub fn json(&self, map: &[(usize, usize, u32)], a: &[i64], b: &[i64]) -> String {
        let m = &self.0;
        let delay = audio::framealign_delay_us(m.lag, self.1, self.2);
        let mut lo = i64::MAX;
        let mut hi = i64::MIN;
        if !a.is_empty() && !b.is_empty() {
            for &(i, j, _) in map {
                let delta = b[j].checked_sub(a[i]).unwrap_or(i64::MIN);
                lo = lo.min(delta);
                hi = hi.max(delta);
            }
        }
        let av = audio::framealign_av_us(delay, lo, hi, map.len());
        let value = |v: i64| {
            if v == i64::MIN {
                "null".into()
            } else {
                v.to_string()
            }
        };
        format!(
            r#"{{"sample_rate":48000,"lag_samples":{},"overlap_samples":{},"start_us":[{},{}],"audio_delay_us":{},"av_delta_us":{},"correlation":{:.8},"gain_db":{:.6},"rms_difference":{:.8}}}"#,
            m.lag,
            m.overlap,
            self.1,
            self.2,
            value(delay),
            value(av),
            m.correlation,
            m.gain_db,
            m.rms_difference
        )
    }
}

pub fn prints(files: &[OsString]) -> Result<String, String> {
    use framealign::fingerprints::{anchors, extract};
    let [first, rest @ ..] = files else {
        return Err("expected one or two local files".into());
    };
    if rest.len() > 1 {
        return Err("expected one or two local files".into());
    }
    let (x, tx) = pcm(first)?;
    let a = extract(&x);
    let time = |t: i64, n: usize| t.saturating_add((n / 480) as i64 * 10000);
    if let Some(second) = rest.first() {
        let (y, ty) = pcm(second)?;
        let b = extract(&y);
        let pairs: Vec<_> = anchors(&a, &b)
            .into_iter()
            .map(|(i, j)| [time(tx, i), time(ty, j)])
            .collect();
        Ok(format!(
            r#"{{"version":1,"scored":false,"hop_us":10000,"counts":[{},{}],"anchors_us":{:?}}}"#,
            a.len(),
            b.len(),
            pairs
        ))
    } else {
        let rows: Vec<_> = a
            .into_iter()
            .map(|f| format!(r#"[{},"{:016x}"]"#, time(tx, f.sample), f.bits))
            .collect();
        Ok(format!(
            r#"{{"version":1,"hop_us":10000,"window_us":40000,"rows":[{}]}}"#,
            rows.join(",")
        ))
    }
}

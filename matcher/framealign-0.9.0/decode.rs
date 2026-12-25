#[cfg(test)]
use crate::features::read_planes;
use crate::features::{self, Prepared};
#[cfg(test)]
use crate::hash::SIDE;
#[cfg(test)]
use crate::refine::Clip;
use std::env;
use std::ffi::OsString;
#[cfg(test)]
use std::io::{self, Read};
use std::process::{Command, Stdio};

pub const MAX_FRAMES: usize = 100_000;

pub fn ffmpeg_path() -> OsString {
    env::var_os("FRAMEALIGN_FFMPEG").unwrap_or_else(|| "ffmpeg".into())
}

#[cfg(test)]
fn read_frames(input: impl Read, limit: usize, refine: bool) -> Result<Clip, String> {
    Ok(read_planes(input, limit, refine, false, false, false, false)?.0)
}

pub enum Capture {
    Pictures(Box<Prepared>),
    Count(usize),
}
type ResultClip = (Capture, crate::timing::Timing);
use crate::source::Kind;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub fn single(opts: &crate::Options) -> Result<(Prepared, crate::timing::Timing), String> {
    if opts.kinds[0] == Kind::File && opts.raw[0].is_none() {
        crate::hls::check(&opts.files[0], opts.timeout.is_some())?;
    }
    match decode(opts, 0, &AtomicBool::new(false))? {
        (Capture::Pictures(data), clock) => Ok((*data, clock)),
        _ => Err("scene overview needs pictures".into()),
    }
}

// Capture both feeds at once. A failed decoder cancels the other capture.
pub fn both(opts: &crate::Options) -> Result<(ResultClip, ResultClip), String> {
    for (i, label) in ["reference", "candidate"].iter().enumerate() {
        if opts.kinds[i] == Kind::File && opts.raw[i].is_none() {
            crate::hls::check(&opts.files[i], opts.timeout.is_some())
                .map_err(|e| format!("{label}: {e}"))?;
        }
    }
    let stop = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let run = |index| {
            let result = decode(opts, index, &stop);
            if result.is_err() {
                stop.store(true, Ordering::Release);
            }
            result
        };
        let left = scope.spawn(move || run(0));
        let right = run(1);
        let left = left.join().map_err(|_| "reference reader stopped")?;
        match (left, right) {
            (Ok(a), Ok(b)) => Ok((a, b)),
            (Err(e), _) if e != "cancelled" => Err(format!("reference: {e}")),
            (_, Err(e)) => Err(format!("candidate: {e}")),
            (Err(e), _) => Err(e),
        }
    })
}

fn decode(opts: &crate::Options, index: usize, stop: &AtomicBool) -> Result<ResultClip, String> {
    let kind = opts.kinds[index];
    let path = &opts.files[index];
    let address = kind.address(path)?;
    let refine = opts.refine && !opts.single;
    let stream = kind != Kind::File;
    let label = if stream {
        kind.label().to_string()
    } else {
        path.display().to_string()
    };
    let mut cmd = Command::new(ffmpeg_path());
    let mut chain = Vec::new();
    if let Some(seconds) = opts.duration {
        chain.push(format!("trim=duration={seconds:.6}"));
    }
    if let Some(n) = opts.frames {
        chain.push(format!("trim=end_frame={n}"));
    }
    // Declare the input range before scaling both matching thumbnails.
    if let Some(range) = opts.ranges[index] {
        chain.push(format!("setparams=range={range}"));
    }
    let color = opts.sadd || opts.scenes || opts.guard_replays || opts.guard_chroma;
    let mean64 = opts.mean64;
    let positional = opts.positional;
    let layout = if positional {
        // One raw byte per decoded picture. No thumbnail, hash or similarity test.
        "scale=1:1:flags=neighbor,format=gray"
    } else if color {
        "split=2[grayin][colorin];[grayin]scale=32:32:flags=area,format=gray[yl];[colorin]scale=32:32:flags=area,format=yuv444p,extractplanes=u+v[cb][cr];[yl][cb][cr]vstack=inputs=3"
    } else {
        "scale=32:32:flags=area,format=gray"
    };
    let regional = opts.regional;
    let native = opts.opencv_native_luma;
    let packed;
    let layout = if regional {
        packed = crate::regional_decode::layout(layout);
        &packed
    } else if native {
        // Interleave untouched source Y and the ordinary comparison tiles
        // in one pipe, with a single decoder and one timestamp stream.
        packed = format!("split=2[src][thumb];[src]extractplanes=y[pack];[thumb]{layout}[th];[pack][th]xstack=inputs=2:layout=0_0|0_h0:fill=black,format=gray");
        &packed
    } else {
        layout
    };
    chain.push(format!("settb=expr=1/1000000,showinfo=checksum=0,{layout}"));
    cmd.env_remove("FFREPORT").args([
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "info",
        "-nostats",
        "-xerror",
        "-protocol_whitelist",
        kind.protocols(),
    ]);
    if !matches!(kind, Kind::File | Kind::Stdin) {
        let micros = (opts.timeout.unwrap_or(40).min(15) * 1_000_000).to_string();
        if matches!(kind, Kind::Rtsp | Kind::RtspTls) {
            cmd.args(["-rtsp_transport", "tcp", "-timeout", &micros]);
        } else {
            cmd.args(["-rw_timeout", &micros]);
        }
        if matches!(kind, Kind::SecureWeb | Kind::RtmpTls | Kind::RtspTls) {
            cmd.args(["-tls_verify", "1"]);
        }
    }
    if let Some(spec) = opts.raw[index].as_ref() {
        spec.apply(&mut cmd, &address)?;
    }
    cmd.arg("-i").arg(address).args([
        "-map",
        &opts.selections[index].map(),
        "-an",
        "-sn",
        "-dn",
        "-vf",
        &chain.join(","),
        "-fps_mode",
        "passthrough",
        "-threads:v",
        "1",
    ]);
    if regional || native {
        // A fractional start can round two distinct PTS to one wrapped
        // packet at the nominal frame rate. Keep the microsecond clock
        // through the private Y4M pipe. showinfo remains authoritative.
        cmd.args(["-enc_time_base:v", "1:1000000"]);
    }
    if let Some(n) = opts.frames {
        cmd.args(["-frames:v", &n.to_string()]);
    }
    cmd.args([
        "-f",
        if regional || native {
            "yuv4mpegpipe"
        } else {
            "rawvideo"
        },
        "pipe:1",
    ])
    .stdin(if kind == Kind::Stdin {
        Stdio::inherit()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("cannot start FFmpeg: {e}. Set FRAMEALIGN_FFMPEG to its path"))?;
    let log = child.stderr.take().expect("piped stderr");
    let frames = child.stdout.take().expect("piped stdout");
    let reader = std::thread::spawn(move || crate::timing::collect(log, MAX_FRAMES));
    let texture = opts.texture;
    let context = opts.context;
    let config = features::Config {
        refine,
        color,
        mean64,
        texture,
        context,
        guard_chroma: opts.guard_chroma,
    };
    let trace = opts.trace_gaps || regional || opts.cadence_recovery;
    let file_recovery = opts.file_recovery;
    let limit = if trace { crate::trace::MAX } else { MAX_FRAMES };
    let override_hash = opts.hash_fn();
    #[cfg(all(feature = "opencv-phash", not(target_family = "wasm")))]
    let full = opts.ranges[index] == Some("full");
    let worker = std::thread::spawn(move || {
        if positional {
            return crate::position::count(frames, limit).map(|n| (Capture::Count(n), None));
        }
        let pictures = move || {
            if regional {
                let decoded = crate::regional_decode::unpack(frames, limit)?;
                #[cfg(all(feature = "opencv-phash", not(target_family = "wasm")))]
                if native {
                    return crate::opencv_phash::regional(decoded, limit, config, file_recovery);
                }
                let mut data = features::prepare_with_hash(
                    &decoded.small[..],
                    limit,
                    config,
                    true,
                    file_recovery,
                    override_hash,
                )?;
                data.pictures = decoded.pictures;
                Ok((data, Some((decoded.width, decoded.height))))
            } else {
                #[cfg(all(feature = "opencv-phash", not(target_family = "wasm")))]
                if native {
                    return crate::opencv_phash::decode(
                        frames,
                        limit,
                        config,
                        trace,
                        file_recovery,
                        full,
                    );
                }
                features::prepare_with_hash(
                    frames,
                    limit,
                    config,
                    trace,
                    file_recovery,
                    override_hash,
                )
                .map(|f| (f, None))
            }
        };
        pictures().map(|(data, shape)| (Capture::Pictures(Box::new(data)), shape))
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s),
            Ok(None) => (),
            Err(_) => break Err("could not monitor FFmpeg"),
        }
        if stop.load(Ordering::Acquire) {
            break Err("cancelled");
        }
        if opts
            .timeout
            .is_some_and(|t| start.elapsed() >= Duration::from_secs(t))
        {
            break Err("capture deadline exceeded");
        }
        std::thread::sleep(Duration::from_millis(8));
    };
    if status.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let hashes = worker.join().map_err(|_| "thumbnail reader failed")?;
    let timing = reader
        .join()
        .map_err(|_| "FFmpeg log reader failed")?
        .map_err(|e| e.to_string())?;
    let status = status?;
    if timing.hls_loss {
        return Err("FFmpeg reported missing HLS media. Capture is incomplete".into());
    }
    let hashes = hashes.map_err(|e| format!("{label}: {e}"))?;
    if !status.success() {
        // A log from a URL can contain access tokens, redirected URLs or credentials.
        let note = if stream {
            ""
        } else {
            timing.last_error.as_str()
        };
        return Err(format!("failed decoding {label} ({status}) {note}"));
    }
    let (hashes, shape) = hashes;
    if native
        && !matches!(&hashes, Capture::Pictures(data) if timing.native_luma_size(data.clip.hashes.len()) == shape)
    {
        return Err("--opencv-native-luma needs fixed-size 8-bit luma and one timestamp per decoded picture".into());
    }
    if regional && timing.regional_size() != shape {
        return Err("regional recovery requires fixed-size limited-range yuv420p".into());
    }
    Ok((hashes, timing))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_limit_keeps_flat_positions() {
        assert_eq!(
            read_frames(&[30; SIDE * SIDE * 2][..], 2, false)
                .unwrap()
                .hashes,
            vec![None, None]
        );
    }
    #[test]
    fn refuse_over_limit_and_short_reads() {
        let input = [15u8; SIDE * SIDE + 1];
        assert!(read_frames(&input[..], 2, true)
            .unwrap_err()
            .contains("truncated"));
        assert!(read_frames(&input[..], 1, true)
            .unwrap_err()
            .contains("limit"));
        assert!(read_frames(io::empty(), 1, true).is_err());
    }
}

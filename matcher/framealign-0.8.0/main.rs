mod align;
mod audio_cli;
mod cadence;
mod chroma;
mod clock_runs;
mod consensus;
mod context;
mod decode;
mod engine;
mod excursion;
mod exposure;
mod features;
mod hash;
mod hls;
mod holds;
mod input;
mod level_runs;
pub mod mean64;
mod mixture;
mod motion_runs;
mod neighborhood;
#[cfg(all(feature = "opencv-phash", not(target_family = "wasm")))]
mod opencv_phash;
mod overlay;
mod position;
mod rate_path;
mod rate_repeat;
mod recovery;
mod refine;
mod regional_decode;
mod repeat_runs;
mod replay;
mod report;
mod sadd;
mod scale_runs;
mod scenes;
mod timeline;
use framealign::regional;
mod seed;
mod sequence;
mod source;
mod sparse;
mod temporal;
mod texture;
mod timing;
mod trace;
mod window;

use std::env;
use std::ffi::OsString;
use std::fs::OpenOptions;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str =
    "FrameAlign - match pictures in two local files, streams or bounded live captures

Usage: framealign [OPTIONS] REFERENCE CANDIDATE
       framealign --vmaf [--alignment off] [-o quality.json] REFERENCE.mp4 CANDIDATE.mp4
       framealign --scenes [OPTIONS] INPUT
       framealign --audio-fingerprints REFERENCE [CANDIDATE]
       framealign --audio-align REFERENCE CANDIDATE
       framealign --av-align REFERENCE CANDIDATE

  --vmaf              Score matched frames via ffmpeg-phalign and libvmaf.
                      Two trusted local SDR clips, 1-64 frames per side.
                      Requires Python 3, ffprobe and VMAF models. See --vmaf --help.

  Audio modes require two local files up to 12 seconds. Measure the first audio
  streams as 48 kHz mono. AV mode runs the full video checks independently.

  -o, --output FILE   Write a new JSON report. Default is stdout.
  --alignment on|off  Match by content (on, default) or assume synchronized
                      inputs (off). Off pairs by decoded position only, labels
                      both tails, and never reports a verified match.
  --opencv-phash      Use system OpenCV on the same luma (native Cargo feature)
  --opencv-native-luma Use OpenCV on source-sized 8-bit luma (limited by default)
  --phash METHOD      DCT pHash threshold: median63 (default) or mean64
  --max-distance N    Maximum different hash bits, 0-63 (default 8)
  --margin N          Minimum hash lead over runner-up, 1-63 (default 4)
  --window N          Radius during normal tracking (default 4)
  --search N          Radius for initial lock or recovery (default 96)
  --context           Check motion before and after a pair (temporal, check-mixes)
  --blend-guard       Review persistent fractional offsets (requires --check-mixes)
  --texture           Review fine detail beyond the hash cutoff (mean64, check-mixes)
  --rate-map          Map verified repeated frames at different rates (needs --file-recovery)
  --file-recovery     Retry distant gaps on two local files with --sadd (off by default)
  --relock            Seek distant matching sequences and report timed steps
  --guard-chroma      Withhold persistent color timing conflicts (experimental)
  --guard-replays     Withhold pairs with competing runs in either input
  --cadence-recovery Verify ambiguous 4:5 repeat holes in two short local files
  --regional-recovery Try extra reciprocal picture matches on two local YUV420p files
  --regional-clock    Second guess from shared presentation times (common origin only)
  --regional-audio    Use the first audio track for the second guess (up to 12s)
  --trace-gaps        Report unscored timing hints (mean64, SADD, up to 2048 frames)
  --scenes            Report hard cuts and repeat candidates without changing pairs
  --sadd              Measure luma and chroma changes and test color ties
  --temporal          Try motion windows for ambiguous frames (experimental)
  --check-mixes       Withhold suspected temporal mixtures (experimental)
  --recover-overlays  Match unchanged regions around fixed overlays (experimental)
  --global            Compare all frame combinations with thumbnail refinement
  --hash-only         Global hash matching without thumbnails
  --left-range RANGE  Interpret reference samples as full or limited range
  --right-range RANGE Interpret candidate samples as full or limited range
  --left-raw SPEC     Uncompressed reference, e.g. 640x360:yuv420p:24
  --right-raw SPEC    Uncompressed candidate, e.g. 1920x1080:yuv420p10le:30000/1001
  --duration SECONDS  Bound both captures by media time (default 10 on URL/stdin)
  --frames N          Stop after at most N pictures per side
  --cadence-report    Report field order, observed rates and non-unit pair steps
  --timeline-events   Report observed clock, quiet-run and two-sided gaps (needs --sadd)
  --gap-spans         Show unmatched intervals and unscored likely pairs for review
  --max-pairs N       Return only the first N pairs after analysis (0 means all)
  --timeout SECONDS   Wall-clock deadline per capture (default duration + 30 on streams)
  --left-video N      Select reference video by zero-based video ordinal
  --right-video N     Select candidate video by zero-based video ordinal
  --left-program ID   Select a program number in the reference transport stream
  --right-program ID  Select a program number in the candidate transport stream
  --                  Treat remaining arguments as input names

Use a single - for standard input. Trusted URLs may use HTTP(S), RTSP(S),
RTMP(S), UDP, RTP, SRT or TCP when supported by the installed FFmpeg.
Both inputs open concurrently. Alignment runs after the bounded capture.
A partial or complete result describes the sampled interval only.
  -h, --help          Show this help
  -V, --version       Show the version

Pairs are zero-based [reference, candidate, Hamming distance].
A complete map describes coverage only. Check gaps before comparing quality.
Exit codes: 0 some pairs, 1 error, 2 no pairs. Requires FFmpeg on PATH
or FRAMEALIGN_FFMPEG set to its executable. For short clips, up to
100,000 frames per file. Global modes allow 100,000,000 comparisons.";

#[derive(Debug)]
struct Options {
    positional: bool,
    files: [PathBuf; 2],
    output: Option<PathBuf>,
    distance: u32,
    margin: u32,
    refine: bool,
    global: bool,
    relock: bool,
    file_recovery: bool,
    rate_map: bool,
    texture: bool,
    blend_guard: bool,
    context: bool,
    temporal: bool,
    sadd: bool,
    scenes: bool,
    guard_replays: bool,
    guard_chroma: bool,
    trace_gaps: bool,
    cadence_recovery: bool,
    regional: bool,
    regional_audio: bool,
    regional_clock: bool,
    single: bool,
    mean64: bool,
    opencv_phash: bool,
    opencv_native_luma: bool,
    check_mixes: bool,
    recover_overlays: bool,
    radius: usize,
    search: usize,
    ranges: [Option<&'static str>; 2],
    raw: [Option<input::RawSpec>; 2],
    kinds: [source::Kind; 2],
    selections: [source::Select; 2],
    duration: Option<f64>,
    frames: Option<usize>,
    max_pairs: usize,
    gap_spans: bool,
    cadence_report: bool,
    timeline_events: bool,
    timeout: Option<u64>,
}

impl Options {
    fn hash_label(&self) -> &'static str {
        if self.opencv_native_luma {
            "opencv64-native-luma"
        } else if self.opencv_phash {
            "opencv64"
        } else if self.mean64 {
            "mean64"
        } else {
            "median63"
        }
    }

    fn hash_fn(&self) -> Option<features::HashFn> {
        #[cfg(all(feature = "opencv-phash", not(target_family = "wasm")))]
        if self.opencv_phash {
            return Some(opencv_phash::hash);
        }
        None
    }

    fn output_count(&self, available: usize) -> usize {
        match self.max_pairs {
            0 => available,
            n => n.min(available),
        }
    }
}

enum Action {
    Run(Box<Options>),
    Help,
    Version,
}

fn number(arg: Option<OsString>, flag: &str, min: u32) -> Result<u32, String> {
    arg.and_then(|v| v.to_str().and_then(|s| s.parse::<u32>().ok()))
        .filter(|v| (min..=63).contains(v))
        .ok_or_else(|| format!("{flag} requires a whole number from {min} to 63"))
}

fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Action, String> {
    let mut selections = [source::Select::default(), source::Select::default()];
    let (mut duration, mut frames, mut timeout) = (None, None, None);
    let mut alignment = None;
    let mut recognition_option = None;
    let mut max_pairs = 0;
    let mut gap_spans = false;
    let mut cadence_report = false;
    let mut timeline_events = false;
    let mut args = args.into_iter();
    let mut files = Vec::new();
    let mut output = None;
    let mut refine = true;
    let mut global = false;
    let mut relock = false;
    let mut file_recovery = false;
    let mut rate_map = false;
    let mut texture = false;
    let mut blend_guard = false;
    let mut context = false;
    let mut temporal = false;
    let mut sadd = false;
    let mut scenes = false;
    let mut guard_replays = false;
    let mut guard_chroma = false;
    let mut trace_gaps = false;
    let mut cadence_recovery = false;
    let mut regional = false;
    let mut regional_audio = false;
    let mut regional_clock = false;
    let mut explicit_median = false;
    let mut mean64 = false;
    let mut opencv_phash = false;
    let mut opencv_native_luma = false;
    let mut check_mixes = false;
    let mut recover_overlays = false;
    let mut radius = None;
    let mut search = None;
    let mut ranges = [None, None];
    let mut raw = [None, None];
    let (mut distance, mut margin) = (8, 4);
    while let Some(arg) = args.next() {
        // Only capture, stream selection and output settings make sense when
        // recognition is disabled. Catch even explicitly supplied defaults.
        if let Some(s) = arg.to_str().filter(|s| s.starts_with('-')) {
            if !matches!(
                s,
                "-" | "--"
                    | "--alignment"
                    | "--duration"
                    | "--frames"
                    | "--max-pairs"
                    | "--gap-spans"
                    | "--timeout"
                    | "--output"
                    | "-o"
                    | "--left-raw"
                    | "--right-raw"
                    | "--left-video"
                    | "--right-video"
                    | "--left-program"
                    | "--right-program"
                    | "--left-range"
                    | "--right-range"
            ) {
                recognition_option = Some(s.to_owned());
            }
        }
        match arg.to_str() {
            Some("--alignment") => {
                if alignment.is_some() {
                    return Err("duplicate --alignment".into());
                }
                alignment = Some(match args.next().as_deref().and_then(|v| v.to_str()) {
                    Some("on") => false,
                    Some("off") => true,
                    _ => return Err("--alignment requires on or off".into()),
                });
            }
            Some("-") => files.push(PathBuf::from("-")),
            Some("--duration") => {
                duration = Some(
                    args.next()
                        .and_then(|s| s.to_str()?.parse::<f64>().ok())
                        .filter(|d| (0.001..=86400.0).contains(d))
                        .ok_or("--duration needs 0.001 to 86400 seconds")?,
                );
            }
            Some("--frames") => {
                frames = Some(
                    args.next()
                        .and_then(|s| s.to_str()?.parse::<usize>().ok())
                        .filter(|n| (1..=decode::MAX_FRAMES).contains(n))
                        .ok_or("--frames needs 1 to 100000 pictures")?,
                );
            }
            Some("--cadence-report") => cadence_report = true,
            Some("--timeline-events") => timeline_events = true,
            Some("--gap-spans") => gap_spans = true,
            Some("--max-pairs") => {
                max_pairs = args
                    .next()
                    .and_then(|s| s.to_str()?.parse::<usize>().ok())
                    .filter(|&n| n <= decode::MAX_FRAMES)
                    .ok_or("--max-pairs needs 0 to 100000 pairs")?;
            }
            Some("--timeout") => {
                timeout = Some(
                    args.next()
                        .and_then(|s| s.to_str()?.parse::<u64>().ok())
                        .filter(|n| (1..=172800).contains(n))
                        .ok_or("--timeout needs 1 to 172800 seconds")?,
                );
            }
            Some(
                flag @ ("--left-video" | "--right-video" | "--left-program" | "--right-program"),
            ) => {
                let idx = usize::from(flag.starts_with("--right"));
                let value = args
                    .next()
                    .and_then(|s| s.to_str()?.parse::<u16>().ok())
                    .ok_or_else(|| format!("{flag} needs a nonnegative integer up to 65535"))?;
                if flag.ends_with("program") {
                    selections[idx].program = Some(value)
                } else {
                    selections[idx].video = usize::from(value)
                }
            }
            Some("--help" | "-h") => return Ok(Action::Help),
            Some("--version" | "-V") => return Ok(Action::Version),
            Some("--hash-only") => refine = false,
            Some("--global") => global = true,
            Some("--rate-map") => rate_map = true,
            Some("--file-recovery") => file_recovery = true,
            Some("--relock") => relock = true,
            Some("--texture") => texture = true,
            Some("--context") => context = true,
            Some("--blend-guard") => blend_guard = true,
            Some("--check-mixes") => check_mixes = true,
            Some("--recover-overlays") => recover_overlays = true,
            Some("--sadd") => sadd = true,
            Some("--guard-chroma") => guard_chroma = true,
            Some("--cadence-recovery") => cadence_recovery = true,
            Some("--trace-gaps") => trace_gaps = true,
            Some(flag @ ("--regional-recovery" | "--regional-audio" | "--regional-clock")) => {
                if regional {
                    return Err("choose one regional recovery mode".into());
                }
                regional = true;
                regional_audio = flag == "--regional-audio";
                regional_clock = flag == "--regional-clock";
            }
            Some("--guard-replays") => guard_replays = true,
            Some("--scenes") => scenes = true,
            Some(flag @ ("--opencv-phash" | "--opencv-native-luma")) => {
                if !cfg!(all(feature = "opencv-phash", not(target_family = "wasm"))) {
                    return Err(format!(
                        "{flag} requires a native build with --features opencv-phash"
                    ));
                }
                opencv_phash = true;
                opencv_native_luma |= flag == "--opencv-native-luma";
            }
            Some("--phash") => {
                mean64 = match args.next().as_deref().and_then(|s| s.to_str()) {
                    Some("mean64") => true,
                    Some("median63") => {
                        explicit_median = true;
                        false
                    }
                    _ => return Err("--phash requires median63 or mean64".into()),
                }
            }
            Some("--temporal") => temporal = true,
            Some(flag @ ("--window" | "--search")) => {
                let value = args
                    .next()
                    .and_then(|n| n.to_str().and_then(|s| s.parse::<usize>().ok()))
                    .filter(|v| (1..=4096).contains(v))
                    .ok_or_else(|| format!("{flag} requires 1 to 4096 frames"))?;
                if flag == "--window" {
                    radius = Some(value)
                } else {
                    search = Some(value)
                }
            }
            Some(flag @ ("--left-range" | "--right-range")) => {
                let side = usize::from(flag == "--right-range");
                if ranges[side].is_some() {
                    return Err(format!("duplicate {flag}"));
                }
                ranges[side] = Some(match args.next().as_deref().and_then(|v| v.to_str()) {
                    Some("limited") => "limited",
                    Some("full") => "full",
                    _ => return Err(format!("{flag} requires full or limited")),
                });
            }
            Some(flag @ ("--left-raw" | "--right-raw")) => {
                let idx = usize::from(flag == "--right-raw");
                if raw[idx].is_some() {
                    return Err(format!("duplicate {flag}"));
                }
                raw[idx] = Some(
                    args.next()
                        .and_then(|s| s.into_string().ok())
                        .ok_or("missing raw format")?
                        .parse()?,
                );
            }
            Some("--") => {
                files.extend(args.map(PathBuf::from));
                break;
            }
            Some("--output" | "-o") => {
                if output.is_some() {
                    return Err("supply only one report path".into());
                }
                let dest = args.next().ok_or("--output requires a file name")?;
                output = Some(PathBuf::from(dest));
            }
            Some("--max-distance") => distance = number(args.next(), "--max-distance", 0)?,
            Some("--margin") => margin = number(args.next(), "--margin", 1)?,
            Some(s) if s.starts_with('-') => {
                return Err(format!("unknown option {s}. Use --help for usage"))
            }
            _ => files.push(PathBuf::from(arg)),
        }
    }
    let positional = alignment.unwrap_or(false);
    if positional {
        if let Some(flag) = recognition_option {
            return Err(format!("{flag} cannot be combined with --alignment off"));
        }
    }
    let single = scenes && files.len() == 1;
    if single {
        if gap_spans {
            return Err("--gap-spans requires two inputs".into());
        }
        if max_pairs != 0 {
            return Err("--max-pairs requires two inputs".into());
        }
        // The single-input path never opens a second decoder.
        if raw[1].is_some()
            || ranges[1].is_some()
            || selections[1].video != 0
            || selections[1].program.is_some()
        {
            return Err("right-side input options require two inputs".into());
        }
        files.push(PathBuf::new());
    }
    let files: [PathBuf; 2] = files
        .try_into()
        .map_err(|_| "expected two video inputs. Use --help for usage")?;
    let kinds = [
        source::Kind::detect(&files[0])?,
        if single {
            source::Kind::File
        } else {
            source::Kind::detect(&files[1])?
        },
    ];
    if kinds == [source::Kind::Stdin; 2] {
        return Err("only one input can read stdin".into());
    }
    for i in 0..2 {
        if kinds[i] != source::Kind::File && raw[i].is_some() {
            return Err("raw layout requires a regular file. Pipe self-describing media such as MPEG-TS or Y4M".into());
        }
    }
    if kinds.iter().any(|k| *k != source::Kind::File) {
        if duration.is_none() && frames.is_none() {
            duration = Some(10.0);
        }
        timeout.get_or_insert_with(|| duration.map_or(120, |s| s.ceil() as u64 + 30));
    }
    if regional || cadence_recovery {
        if single
            || !refine
            || global
            || explicit_median
            || distance != 8
            || margin != 4
            || radius.is_some()
            || search.is_some()
            || frames.is_some_and(|n| n > trace::MAX)
            || raw.iter().any(Option::is_some)
            || ranges.iter().any(Option::is_some)
            || kinds.iter().zip(&files).any(|(k, f)| {
                *k != source::Kind::File
                    || !f.is_file()
                    || f.extension().and_then(|s| s.to_str()).is_some_and(|s| {
                        matches!(
                            s.to_ascii_lowercase().as_str(),
                            "m3u8" | "m3u" | "mpd" | "sdp" | "ffconcat"
                        )
                    })
            })
        {
            if cadence_recovery {
                return Err("cadence recovery requires two local files, default enhanced tracking, and at most 2048 frames".into());
            }
            return Err("regional recovery requires two local files, default enhanced tracking, and at most 2048 frames".into());
        }
        mean64 = true;
        temporal = true;
        sadd = true;
        check_mixes = true;
        recover_overlays = true;
        texture = true;
        blend_guard = true;
        context = true;
        guard_replays = true;
        guard_chroma = true;
        relock |= !file_recovery;
    }
    if cadence_report && single {
        return Err("--cadence-report requires two inputs".into());
    }
    if timeline_events && (single || !sadd) {
        return Err("--timeline-events needs two inputs and --sadd".into());
    }
    if trace_gaps
        && (single || !refine || !sadd || !mean64 || frames.is_some_and(|n| n > trace::MAX))
    {
        return Err("--trace-gaps needs two inputs, --phash mean64, --sadd and at most 2048 frames per input".into());
    }
    if guard_chroma && (single || !refine) {
        return Err("--guard-chroma requires two inputs with thumbnails".into());
    }
    if guard_replays && (single || !refine) {
        return Err("--guard-replays requires two inputs with thumbnails".into());
    }
    if global && !refine {
        return Err("choose --global or --hash-only".into());
    }
    if !refine && check_mixes {
        return Err("--check-mixes needs thumbnails".into());
    }
    global |= !refine;
    if texture && (global || !mean64 || !check_mixes) {
        return Err("--texture requires tracking, --phash mean64 and --check-mixes".into());
    }
    if context && (!check_mixes || !temporal || global) {
        return Err("--context requires tracking, --temporal and --check-mixes".into());
    }
    if blend_guard && !check_mixes {
        return Err("--blend-guard requires --check-mixes".into());
    }
    if rate_map && (!file_recovery || regional || cadence_recovery) {
        return Err(
            "--rate-map requires --file-recovery without regional or cadence recovery".into(),
        );
    }
    if file_recovery {
        if global || relock || single || !sadd {
            return Err(
                "--file-recovery requires two local files and --sadd, without --relock or --global"
                    .into(),
            );
        }
        for (kind, path) in kinds.iter().zip(&files) {
            if *kind != source::Kind::File
                || !path.is_file()
                || path.extension().and_then(|s| s.to_str()).is_some_and(|s| {
                    matches!(
                        s.to_ascii_lowercase().as_str(),
                        "m3u8" | "m3u" | "mpd" | "sdp" | "ffconcat"
                    )
                })
            {
                return Err("--file-recovery is for completed regular files only".into());
            }
        }
    }
    if global && relock {
        return Err("--relock requires tracking mode".into());
    }
    if global && recover_overlays {
        return Err("--recover-overlays requires tracking mode".into());
    }
    if global && sadd {
        return Err("--sadd requires tracking mode".into());
    }
    if global && temporal {
        return Err("--temporal requires tracking mode".into());
    }
    if global && (radius.is_some() || search.is_some()) {
        return Err("window sizes require tracking mode".into());
    }
    let radius = radius.unwrap_or(4);
    let search = search.unwrap_or(96.max(radius));
    if search < radius {
        return Err("--search must cover --window".into());
    }
    Ok(Action::Run(Box::new(Options {
        positional,
        files,
        output,
        distance,
        margin,
        refine,
        global,
        relock,
        file_recovery,
        rate_map,
        texture,
        blend_guard,
        context,
        temporal,
        sadd,
        scenes,
        guard_replays,
        guard_chroma,
        trace_gaps,
        cadence_recovery,
        regional,
        regional_audio,
        regional_clock,
        single,
        mean64,
        opencv_phash,
        opencv_native_luma,
        check_mixes,
        recover_overlays,
        radius,
        search,
        raw,
        ranges,
        kinds,
        selections,
        duration,
        frames,
        max_pairs,
        gap_spans,
        cadence_report,
        timeline_events,
        timeout,
    })))
}

fn compute(opts: Options, sound: Option<audio_cli::Measurement>) -> Result<u8, String> {
    if let Some(path) = &opts.output {
        if path.symlink_metadata().is_ok() {
            return Err(format!("output already exists: {}", path.display()));
        }
    }
    if opts.single {
        let (features::Prepared { clip, colors, .. }, clock) = decode::single(&opts)?;
        let n = clip.hashes.len();
        let view = scenes::report(
            scenes::Input {
                hashes: &clip.hashes,
                colors: &colors,
            },
            None,
            [clock.monotonic_pts(n), None],
            opts.hash_label(),
        );
        let data = format!("{{\"scenes\":{view},\"left_timing\":{}}}\n", clock.json(n));
        write_report(
            &opts,
            data.as_bytes(),
            &format!("{n} pictures | scene overview"),
        )?;
        return Ok(0);
    }
    let ((left, lclock), (right, rclock)) = decode::both(&opts)?;
    if opts.positional {
        let (decode::Capture::Count(l), decode::Capture::Count(r)) = (left, right) else {
            return Err("expected position counts".into());
        };
        let n = l.min(r);
        let data = position::report(l, r, &lclock, &rclock, opts.output_count(n), opts.gap_spans);
        write_report(
            &opts,
            data.as_bytes(),
            &format!("alignment off | {n} assumed positions | 0 verified matches"),
        )?;
        return Ok(0);
    }
    let (decode::Capture::Pictures(left), decode::Capture::Pictures(right)) = (left, right) else {
        return Err("expected picture features".into());
    };
    let (left, right) = (*left, *right);
    let tuning = engine::Tuning {
        distance: opts.distance,
        margin: opts.margin,
        refine: opts.refine,
        global: opts.global,
        relock: opts.relock,
        texture: opts.texture,
        blend_guard: opts.blend_guard,
        context: opts.context,
        guard_replays: opts.guard_replays,
        temporal: opts.temporal,
        sadd: opts.sadd,
        check_mixes: opts.check_mixes,
        recover_overlays: opts.recover_overlays,
        radius: opts.radius,
        search: opts.search,
    };
    let (
        engine::Outcome {
            holds,
            map: mut a,
            mut context,
            mut detail,
            mut recovered,
            mut picked,
            overlay,
            review: mut mixtures,
        },
        recovery,
    ) = engine::compare_prepared(
        &left,
        &right,
        &tuning,
        opts.file_recovery,
        [
            lclock.monotonic_pts(left.colors.len()).unwrap_or_default(),
            rclock.monotonic_pts(right.colors.len()).unwrap_or_default(),
        ],
    )?;
    let rate_added = opts.rate_map.then(|| {
        rate_path::recover(
            [&left, &right],
            [
                lclock.monotonic_pts(left.colors.len()).unwrap_or_default(),
                rclock.monotonic_pts(right.colors.len()).unwrap_or_default(),
            ],
            &mut a,
            opts.distance,
            opts.search,
        )
    });
    let mut hints = (opts.trace_gaps || opts.regional).then(|| {
        trace::review(
            &left,
            &right,
            [&left.thumbnails, &right.thumbnails],
            &a,
            [
                lclock.monotonic_pts(left.colors.len()).unwrap_or_default(),
                rclock.monotonic_pts(right.colors.len()).unwrap_or_default(),
            ],
        )
    });
    let mut seed = None;
    let mut extra = None;
    if opts.regional {
        use framealign::regional::{recover_with_hash, Source};
        let (w, h) = lclock
            .regional_size()
            .ok_or("unsupported regional picture layout")?;
        if rclock.regional_size() != Some((w, h)) {
            return Err("regional recovery requires equal picture sizes".into());
        }
        let sound = if opts.regional_audio {
            [
                Some(audio_cli::pcm(opts.files[0].as_os_str())?),
                Some(audio_cli::pcm(opts.files[1].as_os_str())?),
            ]
        } else {
            [None, None]
        };
        let sources = [0, 1].map(|k| {
            let f = [&left, &right][k];
            Source {
                pictures: &f.pictures,
                thumbnails: &f.thumbnails,
                times: [&lclock, &rclock][k]
                    .monotonic_pts(f.clip.hashes.len())
                    .unwrap_or_default(),
                sound: sound[k].as_ref().map(|(pcm, t)| (pcm.as_slice(), *t)),
            }
        });
        let fixed: Vec<_> = a.pairs.iter().map(|&(i, j, _)| (i, j)).collect();
        let gaps: Vec<_> = hints
            .iter()
            .flatten()
            .map(|r| (r.reference as usize, r.candidate as usize))
            .collect();
        let mut review = recover_with_hash(
            sources,
            w,
            h,
            &fixed,
            &gaps,
            opts.regional_clock,
            opts.hash_fn(),
        )?;
        // Regional gates use pictures. Their reported distances must use the
        // same cached hash as the primary pass, including low-contrast tiles.
        let rescore = |pairs: &mut [(usize, usize, u32)]| {
            if opts.opencv_phash {
                for (i, j, bits) in pairs {
                    *bits = (left.clip.raw[*i] ^ right.clip.raw[*j]).count_ones();
                }
            }
        };
        rescore(&mut review.added);
        rescore(&mut review.program);
        if let Some(summary) = mixtures.as_mut() {
            summary.recheck_aperture(&mut a, &review.aperture_checked);
        }
        let mut added = a.merge_regional(&review.added);
        review.screen_splice(sources, (w, h), &fixed, &added);
        let mut ticker_added = a.merge_program(&review.program);
        added.extend_from_slice(&ticker_added);
        added.sort_unstable();
        let vetoes = review.added.len() + review.program.len() - added.len();
        if let Some(summary) = mixtures.as_mut() {
            summary.record_initial(&a, &review.initial_withheld);
        }
        a.withhold_initial(&review.initial_withheld);
        a.withhold_conflicts(&review.ticker_conflicts);
        a.withhold_conflicts(&review.time_conflicts);
        let repeat_gaps = framealign::regional::repeated_in_gaps(sources, (w, h), &a.pairs);
        a.withhold_repeated(&repeat_gaps);
        let temporal_mixes = review.screen_temporal(sources, (w, h), &fixed, &a.pairs);
        if let Some(summary) = mixtures.as_mut() {
            summary.record_initial(&a, &temporal_mixes);
        }
        a.withhold_initial(&temporal_mixes);
        if !repeat_gaps.is_empty() || !temporal_mixes.is_empty() {
            added.retain(|&[i, _]| a.left[i] == align::Reason::Matched);
            ticker_added.retain(|&[i, _]| a.left[i] == align::Reason::Matched);
        }
        let mut interior = regional::interior(sources, (w, h), &a.pairs);
        rescore(&mut interior);
        added.extend(a.merge_program(&interior));
        let mut sync = regional::synchronous(sources, (w, h), &a.pairs);
        rescore(&mut sync);
        added.extend(a.merge_program(&sync));
        added.sort_unstable();
        let withheld = !repeat_gaps.is_empty()
            || !temporal_mixes.is_empty()
            || !review.initial_withheld.is_empty()
            || !review.ticker_conflicts.is_empty()
            || !review.time_conflicts.is_empty();
        if withheld {
            for ids in [&mut context, &mut detail, &mut recovered, &mut picked] {
                ids.retain(|&i| a.left[i] == align::Reason::Matched);
            }
        }
        if opts.trace_gaps && (!added.is_empty() || withheld) {
            hints = Some(trace::review(
                &left,
                &right,
                [&left.thumbnails, &right.thumbnails],
                &a,
                sources.map(|s| s.times),
            ));
        }
        if opts.cadence_recovery
            && fixed.is_empty()
            && repeat_gaps.is_empty()
            && temporal_mixes.is_empty()
        {
            seed = seed::recover(&mut a, [&left, &right], sources, &review);
        }
        let mode = if opts.regional_clock {
            "shared_clock"
        } else if opts.regional_audio {
            "audio"
        } else {
            "picture"
        };
        extra = Some(format!(
            r#""regional": {{"mode":"{mode}","first_pass_max_distance":8,"prior_vetoes":{vetoes},"support_vetoes":{},"phase_vetoes":{},"added":{added:?},"initial_withheld":{:?},"ticker_added":{ticker_added:?},"ticker_conflicts":{:?},"time_conflicts":{:?},"repeat_gaps":{:?},"temporal_mixes":{:?},"replay_vetoes":{},"detail_vetoes":{},"audio_anchors":{}}}"#,
            review.unsupported.len(),
            review.phase_conflicts.len(),
            review
                .initial_withheld
                .iter()
                .map(|&(i, j)| [i, j])
                .collect::<Vec<_>>(),
            review
                .ticker_conflicts
                .iter()
                .map(|&(i, j)| [i, j])
                .collect::<Vec<_>>(),
            review
                .time_conflicts
                .iter()
                .map(|&(i, j)| [i, j])
                .collect::<Vec<_>>(),
            repeat_gaps.iter().map(|&(i, j)| [i, j]).collect::<Vec<_>>(),
            temporal_mixes
                .iter()
                .map(|&(i, j)| [i, j])
                .collect::<Vec<_>>(),
            review.repeats.len() + repeat_gaps.len(),
            review.conflicts.len(),
            review.anchors
        ));
    }
    let cadence_added = opts.cadence_recovery.then(|| {
        if let Some(seeded) = seed {
            hints = Some(seeded.hints);
            return seeded.added;
        }
        let clocks = [
            lclock.monotonic_pts(left.colors.len()).unwrap_or_default(),
            rclock.monotonic_pts(right.colors.len()).unwrap_or_default(),
        ];
        let screens = [&left.thumbnails[..], &right.thumbnails[..]];
        let added = rate_repeat::recover(
            &mut a,
            [&left.clip.hashes, &right.clip.hashes],
            screens,
            clocks,
        );
        if opts.trace_gaps && !added.is_empty() {
            hints = Some(trace::review(&left, &right, screens, &a, clocks));
        }
        added
    });
    let features::Prepared {
        clip: first,
        colors: lc,
        ..
    } = left;
    let features::Prepared {
        clip: second,
        colors: rc,
        ..
    } = right;
    let emitted = opts.output_count(a.pairs.len());
    let mut data = report::json(&a, &opts, &lclock, &rclock, &recovered);
    if opts.gap_spans && opts.refine && !opts.global {
        if let (Some(l), Some(r)) = (
            lclock.monotonic_pts(a.left.len()),
            rclock.monotonic_pts(a.right.len()),
        ) {
            let likely =
                window::likely_pairs([&first, &second], [l, r], &a, opts.distance, opts.radius);
            data.truncate(data.trim_end().len() - 1);
            data.push_str(&format!(",\n  \"likely_pairs_unscored\": {likely:?}\n}}\n"));
        }
    }
    if opts.cadence_report {
        fn deck(t: &timing::Timing, n: usize) -> clock_runs::Deck<'_> {
            clock_runs::Deck {
                n,
                scan: t.scan_flags(n),
                pts: t.observed_pts(n),
            }
        }
        data.truncate(data.trim_end().len() - 1);
        data.push_str(",\n  \"cadence_report\": [");
        let mut sep = "";
        clock_runs::report(
            [deck(&lclock, a.left.len()), deck(&rclock, a.right.len())],
            a.pairs.iter().map(|&(i, j, _)| (i, j)),
            |row| {
                data.push_str(sep);
                data.push_str(row);
                sep = ",";
            },
        );
        data.push_str("]\n}\n");
    }
    if opts.timeline_events {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(",\n  \"timeline_events\": [");
        let mut sep = "";
        timeline::inspect(
            [&lc, &rc],
            [lclock.observed_pts(lc.len()), rclock.observed_pts(rc.len())],
            a.pairs.iter().map(|&(i, j, _)| (i, j)),
            |event| {
                data.push_str(sep);
                data.push_str(event);
                sep = ",";
            },
        );
        data.push_str("]\n}\n");
    }
    if opts.sadd {
        sadd::append(&mut data, &lc, &rc, &a.pairs[..emitted], &picked);
        holds::append(
            &mut data,
            [&lc, &rc],
            [&lclock, &rclock],
            [&first.hashes, &second.hashes],
            &a,
            &opts,
        );
    }

    if let Some(v) = overlay {
        v.append(&mut data, &a);
    }
    if let Some(r) = mixtures {
        r.append(&mut data);
    }
    if opts.context {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(
            ",\n  \"context_recovered_left\": {context:?}\n}}\n"
        ));
    }
    if opts.texture {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(
            ",\n  \"texture_recovered_left\": {detail:?}\n}}\n"
        ));
    }
    if opts.file_recovery {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  \"file_recovery\": \"{recovery}\"\n}}\n"));
    }
    if !holds.is_empty() {
        use std::fmt::Write;
        data.truncate(data.trim_end().len() - 1);
        data.push_str(",\n  \"matching_holds\": [");
        let mut sep = "";
        for hold in holds {
            let [a, b] = hold.left;
            let [c, d] = hold.right;
            let shared = (b - a).min(d - c);
            write!(data, "{sep}{{\"left\":[{a},{b}],\"right\":[{c},{d}],\"shared\":{shared},\"extra\":[{},{}]}}", b-a-shared,d-c-shared).unwrap();
            sep = ",";
        }
        data.push_str("]\n}\n");
    }
    if opts.relock || opts.file_recovery {
        let steps = cadence::observe(
            &a.pairs,
            lclock.monotonic_pts(first.hashes.len()).unwrap_or_default(),
            rclock
                .monotonic_pts(second.hashes.len())
                .unwrap_or_default(),
        );
        cadence::append(&mut data, &steps[..emitted]);
    }
    if let Some(added) = rate_added {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  \"rate_added\": {added:?}\n}}\n"));
    }
    if let Some(added) = cadence_added {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  \"cadence_added\": {added:?}\n}}\n"));
    }
    if let Some(result) = extra {
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  {result}\n}}\n"));
    }
    if let Some(h) = hints.filter(|_| opts.trace_gaps) {
        trace::append(&mut data, &h);
    }
    if opts.scenes {
        let view = scenes::report(
            scenes::Input {
                hashes: &first.hashes,
                colors: &lc,
            },
            Some(scenes::Input {
                hashes: &second.hashes,
                colors: &rc,
            }),
            [
                lclock.monotonic_pts(first.hashes.len()),
                rclock.monotonic_pts(second.hashes.len()),
            ],
            opts.hash_label(),
        );
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  \"scenes\": {view}\n}}\n"));
    }
    if let Some(measurement) = sound {
        let audio = measurement.json(
            &a.pairs,
            lclock.monotonic_pts(first.hashes.len()).unwrap_or_default(),
            rclock
                .monotonic_pts(second.hashes.len())
                .unwrap_or_default(),
        );
        data.truncate(data.trim_end().len() - 1);
        data.push_str(&format!(",\n  \"audio\": {audio}\n}}\n"));
    }
    let output_note = if opts.max_pairs == 0 {
        String::new()
    } else {
        format!(" | {emitted} emitted | {} omitted", a.pairs.len() - emitted)
    };
    write_report(
        &opts,
        data.as_bytes(),
        &format!(
            "{} | {} pairs{output_note} | {} reference gaps | {} candidate gaps",
            report::status(&a),
            a.pairs.len(),
            a.left
                .iter()
                .filter(|&&r| r != align::Reason::Matched)
                .count(),
            a.right
                .iter()
                .filter(|&&r| r != align::Reason::Matched)
                .count()
        ),
    )?;
    Ok(if a.pairs.is_empty() { 2 } else { 0 })
}

fn write_report(opts: &Options, data: &[u8], summary: &str) -> Result<(), String> {
    if let Some(path) = &opts.output {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|e| format!("cannot create {}: {e}", path.display()))?;
        file.write_all(data)
            .and_then(|_| file.sync_all())
            .map_err(|e| format!("incomplete report {}: {e}", path.display()))?;
        eprintln!("{summary} | {}", path.display());
    } else {
        let mut out = io::stdout().lock();
        out.write_all(data)
            .and_then(|_| out.flush())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn run() -> Result<u8, String> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--vmaf") {
        let mut helper = std::process::Command::new("python3");
        helper
            .args(["-I", "-B", "-c", include_str!("vmaf_cli.py")])
            .args(&args[1..]);
        // Keep the same process ID for interrupt and cancellation handling.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            return Err(format!(
                "--vmaf requires Python 3 on PATH: {}",
                helper.exec()
            ));
        }
        #[cfg(not(unix))]
        {
            let status = helper
                .status()
                .map_err(|e| format!("--vmaf requires Python 3: {e}"))?;
            return Ok(if status.code() == Some(2) {
                2
            } else {
                u8::from(!status.success())
            });
        }
    }
    if args
        .first()
        .is_some_and(|arg| arg == "--audio-fingerprints")
    {
        println!("{}", audio_cli::prints(&args[1..])?);
        return Ok(0);
    }
    if let Some(mode @ ("--audio-align" | "--av-align")) = args.first().and_then(|v| v.to_str()) {
        let files = &args[1..];
        let sound = audio_cli::measure(files)?;
        if mode == "--audio-align" {
            println!("{}", sound.json(&[], &[], &[]));
            return Ok(0);
        }
        let flags = [
            "--phash",
            "mean64",
            "--temporal",
            "--sadd",
            "--check-mixes",
            "--recover-overlays",
            "--relock",
            "--texture",
            "--blend-guard",
            "--context",
            "--guard-replays",
            "--guard-chroma",
            "--",
        ];
        let Action::Run(opts) = parse(
            flags
                .into_iter()
                .map(OsString::from)
                .chain(files.iter().cloned()),
        )?
        else {
            unreachable!()
        };
        return compute(*opts, Some(sound));
    }
    match parse(args)? {
        Action::Run(opts) => compute(*opts, None),
        Action::Help => {
            println!("{HELP}");
            Ok(0)
        }
        Action::Version => {
            println!("framealign {}", env!("CARGO_PKG_VERSION"));
            Ok(0)
        }
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(err) => {
            eprintln!("framealign: {err}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn opts(args: &str) -> Result<Action, String> {
        parse(args.split_whitespace().map(OsString::from))
    }
    #[test]
    fn validates_flags_and_separator() {
        let Action::Run(o) = opts("--margin 3 --max-distance 0 -o x -- -test.mp4 b").unwrap()
        else {
            panic!()
        };
        assert_eq!(o.distance, 0);
        assert_eq!(o.margin, 3);
        assert_eq!(o.files[0], PathBuf::from("-test.mp4"));
        assert_eq!(o.output, Some(PathBuf::from("x")));
    }
    #[test]
    fn phash_threshold_is_explicit() {
        for (args, mean64) in [
            ("a b", false),
            ("--phash mean64 a b", true),
            ("--phash median63 a b", false),
        ] {
            let Action::Run(o) = opts(args).unwrap() else {
                panic!()
            };
            assert_eq!(o.mean64, mean64);
        }
    }
    #[test]
    fn refuse_invalid_arguments() {
        for args in [
            "",
            "foo",
            "a b c",
            "--unknown a b",
            "--phash random a b",
            "--temporal --global a b",
            "--texture a b",
            "--guard-replays --hash-only a b",
            "--guard-chroma --hash-only a b",
            "--guard-chroma --scenes a",
            "--guard-replays --scenes a",
            "--context a b",
            "--context --temporal a b",
            "--context --check-mixes a b",
            "--blend-guard a b",
            "--texture --check-mixes a b",
            "--texture --phash mean64 a b",
            "--file-recovery --sadd --relock a b",
            "--file-recovery --sadd - a",
            "--file-recovery --sadd udp://example.org:4200 a",
            "--file-recovery --global a b",
            "--file-recovery a b",
            "--relock --global a b",
            "--relock --hash-only a b",
            "--temporal --hash-only a b",
            "--check-mixes --hash-only a b",
            "--recover-overlays --global a b",
            "--margin 0 a b",
            "--margin 64 a b",
            "--max-distance 64 a b",
            "--max-distance -1 a b",
            "a b -o",
            "-o x -o y a b",
        ] {
            assert!(opts(args).is_err(), "{args}");
        }
    }
}

#[cfg(test)]
mod range_tests {
    use super::*;
    fn parsed(s: &str) -> Result<Box<Options>, String> {
        if let Action::Run(v) = parse(s.split_whitespace().map(OsString::from))? {
            Ok(v)
        } else {
            Err("expected analysis".into())
        }
    }
    #[test]
    fn opencv_is_native_and_opt_in() {
        let plain = parsed("a b").unwrap();
        assert_eq!(plain.hash_label(), "median63");
        assert!(plain.hash_fn().is_none());
        let flag = parsed("--opencv-phash --phash mean64 a b");
        if cfg!(all(feature = "opencv-phash", not(target_family = "wasm"))) {
            let o = flag.unwrap();
            assert!(o.mean64 && o.hash_fn().is_some());
            assert_eq!(o.hash_label(), "opencv64");
            assert!(!o.opencv_native_luma);
            let native = parsed("--opencv-native-luma --max-distance 20 a b").unwrap();
            assert_eq!(native.hash_label(), "opencv64-native-luma");
            assert!(native.opencv_phash && native.opencv_native_luma && native.distance == 20);
            assert_eq!((o.distance, o.margin), (plain.distance, plain.margin));
        } else {
            assert!(flag.err().unwrap().contains("--features opencv-phash"));
        }
    }

    #[test]
    fn range_is_per_input_and_optional() {
        assert_eq!(parsed("a b").unwrap().ranges, [None, None]);
        assert_eq!(
            parsed("--right-range full a b").unwrap().ranges,
            [None, Some("full")]
        );
        assert_eq!(
            parsed("--right-range limited --left-range full a b")
                .unwrap()
                .ranges,
            [Some("full"), Some("limited")]
        );
    }
    #[test]
    fn ranges_are_fixed_labels() {
        for arg in [
            "--left-range",
            "--right-range full,negate a b",
            "--left-range full --left-range limited a b",
        ] {
            assert!(parsed(arg).is_err());
        }
    }
}

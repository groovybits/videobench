//! Shared feature preparation for decoded thumbnail planes.
use crate::hash::{Hasher, SIDE};
use crate::refine::{pool, Clip};
use std::io::{self, BufReader, Read};

// The conditional compressed check uses at most 12 MiB of thumbnails per side.
pub const FILE_CHECK_LIMIT: usize = 4096;
pub const MAX_COMPARISONS: usize = 100_000_000;

pub(crate) struct Prepared {
    pub clip: Clip,
    #[allow(dead_code)]
    // Only for the optional file retry. Keep a compact check of the original
    // three planes even when the CLI does not retain trace thumbnails.
    pub signatures: Vec<u64>,
    pub thumbnails: Vec<u8>,
    pub pictures: Vec<u8>,
    pub colors: Vec<crate::sadd::Color>,
    pub track: Option<crate::chroma::Track>,
}

#[derive(Clone, Copy)]
pub(crate) struct Config {
    pub refine: bool,
    pub color: bool,
    pub mean64: bool,
    pub texture: bool,
    pub context: bool,
    pub guard_chroma: bool,
}

// Historical offline probes and test fixtures have no scoring guard.
#[allow(dead_code)]
pub(crate) fn read_planes(
    input: impl Read,
    limit: usize,
    refine: bool,
    color: bool,
    mean64: bool,
    texture: bool,
    context: bool,
) -> Result<(Clip, Vec<crate::sadd::Color>), String> {
    let result = prepare(
        input,
        limit,
        Config {
            refine,
            color,
            mean64,
            texture,
            context,
            guard_chroma: false,
        },
    )?;
    Ok((result.clip, result.colors))
}

pub(crate) fn prepare(input: impl Read, limit: usize, config: Config) -> Result<Prepared, String> {
    prepare_with_trace(input, limit, config, false)
}

pub(crate) fn prepare_with_trace(
    input: impl Read,
    limit: usize,
    config: Config,
    trace: bool,
) -> Result<Prepared, String> {
    prepare_batch(input, limit, config, trace, false)
}

pub(crate) fn prepare_batch(
    input: impl Read,
    limit: usize,
    config: Config,
    trace: bool,
    file_recovery: bool,
) -> Result<Prepared, String> {
    prepare_with_hash(input, limit, config, trace, file_recovery, None)
}

pub(crate) type HashFn = fn(&[u8; SIDE * SIDE]) -> Result<u64, String>;

pub(crate) fn prepare_with_hash(
    input: impl Read,
    limit: usize,
    config: Config,
    trace: bool,
    file_recovery: bool,
    override_hash: Option<HashFn>,
) -> Result<Prepared, String> {
    let mut thumbnails = Vec::new();
    let mut signatures = Vec::new();
    let Config {
        refine,
        color,
        mean64,
        texture,
        context,
        guard_chroma,
    } = config;
    let mut guard = guard_chroma.then(crate::chroma::Builder::new);
    let mut colors = Vec::new();
    let hasher = Hasher::new();
    let mean = mean64.then(crate::mean64::Mean64::new);
    let mut raw = Vec::new();
    let mut hashes = Vec::new();
    let mut grids = Vec::new();
    let mut traces = Vec::new();
    let mut history = [[0u8; SIDE * SIDE]; 2];
    let mut input = BufReader::new(input);
    let mut frame = [0u8; SIDE * SIDE];
    loop {
        match input.read(&mut frame[..1]) {
            Ok(0) => break,
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("cannot read FFmpeg output: {e}")),
        }
        if hashes.len() == limit {
            return Err(format!("more than {limit} pictures would exceed the short-clip limit. Trim the inputs first"));
        }
        input
            .read_exact(&mut frame[1..])
            .map_err(|e| format!("truncated thumbnail: {e}"))?;
        let baseline = match &mean {
            Some(h) => h.hash(&frame),
            None => hasher.hash(&frame),
        };
        // Hold frame eligibility fixed. Even a valid raw pHash must never
        // promote a contrast-rejected tile into a tracking anchor.
        let replacement = override_hash
            .filter(|_| baseline.is_some() || texture)
            .map(|hash| hash(&frame))
            .transpose()?;
        hashes.push(baseline.map(|x| replacement.unwrap_or(x)));
        if context {
            let n = hashes.len() - 1;
            if n >= 2 {
                traces.push(crate::sparse::Trace::new(
                    &history[n % 2],
                    &history[1 - n % 2],
                    &frame,
                ));
            }
            history[n % 2] = frame;
        }
        if texture {
            let hash = replacement
                .or(baseline)
                .unwrap_or_else(|| mean.as_ref().expect("texture requires mean64").raw(&frame));
            raw.push(hash);
        }
        if color || guard_chroma {
            let mut sample = [[0u8; 64]; 3];
            sample[0] = crate::sadd::reduce(&frame);
            let mut uv = [[0u8; SIDE * SIDE]; 2];
            for (plane, buf) in sample[1..].iter_mut().zip(&mut uv) {
                input
                    .read_exact(buf)
                    .map_err(|e| format!("truncated chroma: {e}"))?;
                *plane = crate::sadd::reduce(buf);
            }
            if file_recovery {
                use std::hash::Hasher;
                let mut check = std::collections::hash_map::DefaultHasher::new();
                check.write(&frame);
                check.write(&uv[0]);
                check.write(&uv[1]);
                signatures.push(check.finish());
            }
            if trace || (file_recovery && hashes.len() <= FILE_CHECK_LIMIT) {
                thumbnails.extend_from_slice(&frame);
                thumbnails.extend_from_slice(&uv[0]);
                thumbnails.extend_from_slice(&uv[1]);
            }
            if let Some(g) = &mut guard {
                g.push(&frame, &uv);
            }
            colors.push(sample);
        }
        if refine {
            grids.push(pool(&frame));
        }
    }
    if hashes.is_empty() {
        return Err("no video frames were decoded".into());
    }
    Ok(Prepared {
        signatures,
        thumbnails,
        pictures: vec![],
        clip: Clip {
            hashes,
            grids,
            raw,
            traces,
        },
        colors,
        track: guard.map(crate::chroma::Builder::finish),
    })
}

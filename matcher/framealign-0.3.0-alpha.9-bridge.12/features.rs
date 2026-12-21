//! Shared feature preparation for decoded thumbnail planes.
use crate::hash::{Hasher, SIDE};
use crate::refine::{pool, Clip};
use std::io::{self, BufReader, Read};

pub const MAX_COMPARISONS: usize = 100_000_000;

pub(crate) struct Prepared {
    pub clip: Clip,
    #[allow(dead_code)]
    pub thumbnails: Vec<u8>,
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
    let mut thumbnails = Vec::new();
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
        hashes.push(match &mean {
            Some(h) => h.hash(&frame),
            None => hasher.hash(&frame),
        });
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
            let hash = hashes
                .last()
                .copied()
                .flatten()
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
            if trace {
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
        thumbnails,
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

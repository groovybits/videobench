// SPDX-License-Identifier: LGPL-2.1-or-later
//! Native-only OpenCV adapter for bounded grayscale luma planes.
use crate::features::{self, Config, Prepared};
use std::io::{self, BufRead, BufReader, Read};
extern "C" {
    fn framealign_opencv_phash(
        tile: *const u8,
        width: i32,
        height: i32,
        dst: *mut u8,
    ) -> std::os::raw::c_int;
}

pub(crate) fn hash(tile: &[u8; 32 * 32]) -> Result<u64, String> {
    plane(tile, 32, 32)
}

fn plane(tile: &[u8], width: usize, height: usize) -> Result<u64, String> {
    if width == 0
        || height == 0
        || width.checked_mul(height) != Some(tile.len())
        || tile.len() > MAX_PIXELS
    {
        return Err("Invalid OpenCV luma dimensions".into());
    }
    let mut output = [0u8; 8];
    // SAFETY: exactly width × height readable and eight disjoint writable bytes are
    // borrowed for this call. The shim neither retains them nor unwinds.
    let status = unsafe {
        framealign_opencv_phash(
            tile.as_ptr(),
            width as i32,
            height as i32,
            output.as_mut_ptr(),
        )
    };
    match status {
        0 => Ok(u64::from_le_bytes(output)),
        1 => Err("Unexpected OpenCV pHash result format".into()),
        _ => Err("OpenCV pHash computation failed".into()),
    }
}

// The FFI input is bounded independently of malformed Y4M headers.
const MAX_PIXELS: usize = 8192 * 4320;
type Decoded = Result<(Prepared, Option<(usize, usize)>), String>;

fn expand_limited(pixels: &mut [u8]) {
    for p in pixels {
        let sample = u32::from((*p).clamp(16, 235) - 16);
        *p = ((sample * 255 + 109) / 219) as u8;
    }
}

// Keep the Rust contrast gate and all thumbnail features intact. The caller
// always uses one decoder, so no timestamp join or positional guess is needed.
fn apply(mut data: Prepared, raw: Vec<u64>, w: usize, h: usize) -> Decoded {
    if raw.len() != data.clip.hashes.len() {
        return Err("OpenCV luma count differs from thumbnail count".into());
    }
    for (hash, &value) in data.clip.hashes.iter_mut().zip(&raw) {
        if hash.is_some() {
            *hash = Some(value);
        }
    }
    if !data.clip.raw.is_empty() {
        data.clip.raw = raw;
    }
    Ok((data, Some((w, h))))
}

pub(crate) fn regional(
    decoded: crate::regional_decode::Decoded,
    limit: usize,
    config: Config,
    file: bool,
) -> Decoded {
    let (w, h) = (decoded.width, decoded.height);
    let pixels = w
        .checked_mul(h)
        .filter(|n| *n <= MAX_PIXELS)
        .ok_or("OpenCV luma dimensions too large")?;
    let mut data = features::prepare_batch(&decoded.small[..], limit, config, true, file)?;
    let mut raw = Vec::with_capacity(data.clip.hashes.len());
    let mut y = vec![0; pixels];
    for frame in decoded.pictures.chunks_exact(pixels * 3 / 2) {
        y.copy_from_slice(&frame[..pixels]);
        // Regional decoding already requires limited-range YUV420p.
        expand_limited(&mut y);
        raw.push(plane(&y, w, h)?);
    }
    data.pictures = decoded.pictures;
    apply(data, raw, w, h)
}

// Read each source plane once and forward only the compact tiles. At most
// one source picture is retained here per deck between calls.
struct Tiles<R> {
    input: BufReader<R>,
    width: usize,
    height: usize,
    full: bool,
    limit: usize,
    y: Vec<u8>,
    row: Vec<u8>,
    tiles: Vec<u8>,
    offset: usize,
    hashes: Vec<u64>,
}

impl<R: Read> Read for Tiles<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }
        if self.offset == self.tiles.len() {
            let mut line = String::new();
            if self.input.by_ref().take(128).read_line(&mut line)? == 0 {
                return Ok(0);
            }
            if line != "FRAME\n" || self.hashes.len() >= self.limit {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "invalid or excess OpenCV luma frame",
                ));
            }
            self.input.read_exact(&mut self.y)?;
            if !self.full {
                expand_limited(&mut self.y);
            }
            self.hashes
                .push(plane(&self.y, self.width, self.height).map_err(io::Error::other)?);
            for row in self.tiles.chunks_exact_mut(32) {
                self.input.read_exact(&mut self.row)?;
                row.copy_from_slice(&self.row[..32]);
            }
            self.offset = 0;
        }
        let n = out.len().min(self.tiles.len() - self.offset);
        out[..n].copy_from_slice(&self.tiles[self.offset..self.offset + n]);
        self.offset += n;
        Ok(n)
    }
}

pub(crate) fn decode(
    input: impl Read,
    limit: usize,
    config: Config,
    trace: bool,
    file: bool,
    full: bool,
) -> Decoded {
    let mut input = BufReader::new(input);
    let mut line = String::new();
    input
        .by_ref()
        .take(1024)
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    let dim = |key: char| {
        line.split_ascii_whitespace()
            .find_map(|s| s.strip_prefix(key)?.parse::<usize>().ok())
    };
    let rows = if config.color || config.guard_chroma {
        96
    } else {
        32
    };
    let width = dim('W')
        .filter(|x| (32..=8192).contains(x))
        .ok_or("invalid OpenCV Y4M width")?;
    let height = dim('H')
        .and_then(|n| n.checked_sub(rows))
        .filter(|y| (1..=8192).contains(y))
        .ok_or("invalid OpenCV Y4M height")?;
    if !line.starts_with("YUV4MPEG2 ")
        || !line.ends_with('\n')
        || !line.split_ascii_whitespace().any(|s| s == "Cmono")
        || width * height > MAX_PIXELS
    {
        return Err("OpenCV source hash requires a bounded 8-bit Y plane".into());
    }
    let mut frames = Tiles {
        input,
        width,
        height,
        full,
        limit,
        y: vec![0; width * height],
        row: vec![0; width],
        tiles: vec![0; 32 * rows],
        offset: 32 * rows,
        hashes: vec![],
    };
    let data = features::prepare_batch(&mut frames, limit, config, trace, file)?;
    apply(data, frames.hashes, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::{prepare_with_hash, Config};
    fn tile(seed: usize) -> [u8; 1024] {
        std::array::from_fn(|i| {
            (i * 37 + i * i / 97 + 13 * seed + (i + seed) % 23 * 73 + seed * i * 11) as u8
        })
    }

    #[test]
    fn bytes_match_opencv_class_api_in_order() {
        // Standalone OpenCV 4.14 PHash::create()->compute on these gray tiles.
        for (seed, expected) in [
            (0, 0x526d00b69d86f573),
            (1, 0x945d0ff68e5e91c8),
            (17, 0xc288fb49eef4b060),
        ] {
            assert_eq!(hash(&tile(seed)).unwrap(), expected);
            // Rust mean64 packs row zero into the most significant byte.
            let rust = crate::mean64::Mean64::new().raw(&tile(seed));
            assert_eq!(rust.swap_bytes(), expected);
        }
    }

    #[test]
    fn keep_flat_frames_out_of_tracking_and_replace_raw_texture_hashes() {
        let mut data = vec![0; 1024];
        data.extend(tile(0));
        let cfg = Config {
            refine: true,
            color: false,
            mean64: true,
            texture: true,
            context: false,
            guard_chroma: false,
        };
        let a = prepare_with_hash(&data[..], 2, cfg, false, false, None)
            .unwrap()
            .clip;
        let b = prepare_with_hash(&data[..], 2, cfg, false, false, Some(hash))
            .unwrap()
            .clip;
        assert_eq!(a.grids, b.grids);
        assert_eq!(a.hashes[0], None);
        assert_eq!(b.hashes, vec![None, Some(0x526d00b69d86f573)]);
        assert_eq!(b.raw, vec![hash(&[0; 1024]).unwrap(), 0x526d00b69d86f573]);
    }
    #[test]
    fn native_plane_keeps_the_gate_and_symmetric_range_scaling() {
        let mut gray = [0, 15, 16, 17, 125, 126, 234, 235, 255];
        expand_limited(&mut gray);
        assert_eq!(gray, [0, 0, 0, 1, 127, 128, 254, 255, 255]);
        let config = Config {
            refine: true,
            color: false,
            mean64: true,
            texture: true,
            context: false,
            guard_chroma: false,
        };
        for (seed, full, expected) in [
            (0, true, 0xe2bd8f61335e039b),
            (1, false, 0xc84407150d6fbfbf),
        ] {
            // Independent PHash::compute on the original 80x48 plane.
            let mut bytes = b"YUV4MPEG2 W80 H80 F24:1 Ip A1:1 Cmono\nFRAME\n".to_vec();
            bytes.extend((0..80 * 48).map(|i| {
                (i * 37 + i * i / 97 + 13 * seed + (i + seed) % 23 * 73 + seed * i * 11) as u8
            }));
            for row in tile(17).chunks_exact(32) {
                bytes.extend(row);
                bytes.extend([0; 48]);
            }
            let (p, dims) = decode(&bytes[..], 1, config, false, false, full).unwrap();
            assert_eq!(dims, Some((80, 48)));
            assert_eq!(p.clip.hashes, vec![Some(expected)]);
            assert_eq!(p.clip.raw, vec![expected]);
            assert_eq!(p.clip.grids, vec![crate::refine::pool(&tile(17))]);
            assert!(decode(&bytes[..bytes.len() - 1], 1, config, false, false, full).is_err());
            assert!(decode(&bytes[..], 0, config, false, false, full).is_err());
        }
        assert!(plane(&[0; 32], usize::MAX, 2).is_err());
        assert!(decode(
            &b"YUV4MPEG2 W8192 H8192 Cmono\n"[..],
            1,
            config,
            false,
            false,
            true
        )
        .is_err());
    }

    #[test]
    fn regional_native_plane_does_not_modify_decoded_pictures() {
        let config = Config {
            refine: true,
            color: true,
            mean64: true,
            texture: true,
            context: false,
            guard_chroma: false,
        };
        let mut pictures: Vec<_> = (0..80 * 48)
            .map(|i| (i * 37 + i * i / 97 + 13 + (i + 1) % 23 * 73 + i * 11) as u8)
            .collect();
        pictures.extend([128; 80 * 24]);
        let mut small = tile(0).to_vec();
        small.extend([128; 2048]);
        let decoded = crate::regional_decode::Decoded {
            width: 80,
            height: 48,
            pictures: pictures.clone(),
            small: small.clone(),
        };
        let (p, _) = regional(decoded, 1, config, false).unwrap();
        assert_eq!(p.clip.hashes, vec![Some(0xc84407150d6fbfbf)]);
        assert_eq!(p.pictures, pictures);
        assert_eq!(p.thumbnails, small);
    }
}

// SPDX-License-Identifier: LGPL-2.1-or-later
//! Use one decoder for both the baseline thumbnails and the full-resolution
//! regional check. In a gray Y4M frame, put Y above side-by-side U and V,
//! followed by three 32x32 thumbnail planes at the left edge.
use framealign::regional::PIXELS;
use std::io::{BufRead, BufReader, Read};

pub fn layout(thumbnails: &str) -> String {
    format!("split=2[src][thumb];[src]extractplanes=y+u+v[y][u][v];[u][v]hstack[uv];[y][uv]vstack[pack];[thumb]{thumbnails}[th];[pack][th]xstack=inputs=2:layout=0_0|0_h0:fill=black")
}

pub struct Decoded {
    pub width: usize,
    pub height: usize,
    pub pictures: Vec<u8>,
    pub small: Vec<u8>,
}

pub fn unpack(input: impl Read, limit: usize) -> Result<Decoded, String> {
    let mut r = BufReader::new(input);
    let mut line = String::new();
    r.by_ref()
        .take(1024)
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    let field = |name: char| {
        line.split_ascii_whitespace()
            .find_map(|s| s.strip_prefix(name)?.parse::<usize>().ok())
    };
    let width = field('W').ok_or("no regional Y4M width")?;
    let packed = field('H').ok_or("no regional Y4M height")?;
    if !line.starts_with("YUV4MPEG2 ")
        || !line.ends_with('\n')
        || !line.split_ascii_whitespace().any(|s| s == "Cmono")
        || width < 32
        || width % 2 != 0
        || packed < 144
        || (packed - 96) % 3 != 0
        || width.checked_mul(packed).map_or(true, |n| n > PIXELS * 2)
    {
        return Err("invalid regional frame layout".into());
    }
    let height = (packed - 96) / 3 * 2;
    let pixels = width * height;
    let mut frames = Decoded {
        width,
        height,
        pictures: vec![],
        small: vec![],
    };
    let mut buf = vec![0; width * packed];
    let mut count = 0;
    loop {
        line.clear();
        if r.by_ref()
            .take(128)
            .read_line(&mut line)
            .map_err(|e| e.to_string())?
            == 0
        {
            break;
        }
        count += 1;
        if count > limit || count > PIXELS / pixels {
            return Err("regional recovery budget exceeded. Trim the inputs first".into());
        }
        if line != "FRAME\n" {
            return Err("invalid regional frame boundary".into());
        }
        r.read_exact(&mut buf)
            .map_err(|e| format!("truncated regional picture: {e}"))?;
        frames.pictures.extend_from_slice(&buf[..pixels]);
        let end = pixels + pixels / 2;
        for x in [0, width / 2] {
            for row in buf[pixels..end].chunks_exact(width) {
                frames.pictures.extend_from_slice(&row[x..x + width / 2]);
            }
        }
        for row in buf[end..].chunks_exact(width) {
            frames.small.extend_from_slice(&row[..32]);
        }
    }
    Ok(frames)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconstruct_and_bound() {
        let mut data = b"YUV4MPEG2 W32 H144 F24:1 Ip A1:1 Cmono\nFRAME\n".to_vec();
        data.extend([4; 32 * 32]);
        for _ in 0..16 {
            data.extend([5; 16]);
            data.extend([6; 16]);
        }
        data.extend([9; 3072]);
        let f = unpack(&data[..], 1).unwrap();
        assert_eq!(&f.pictures[1024..1280], &[5; 256]);
        assert_eq!(&f.pictures[1280..], &[6; 256]);
        assert_eq!(f.small, vec![9; 3072]);
        assert!(unpack(&data[..], 0).is_err());
        assert!(unpack(&data[..data.len() - 1], 1).is_err());
        assert!(unpack(&b"YUV4MPEG2 W18446744073709551614 H144 Cmono\n"[..], 1).is_err());
    }
}

//! Reject ambiguous local HLS captures before FFmpeg can discard a period.
use std::fs;
use std::io::Read;
use std::path::Path;

const MAX_BYTES: u64 = 4 * 1024 * 1024;
const MAX_VARIANTS: usize = 128;

fn check_file(base: &Path, name: &str, line: usize) -> Result<(), String> {
    if name.is_empty()
        || !base
            .join(name)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0)
    {
        return Err(format!(
            "HLS line {line}: missing or empty local segment or initialization file"
        ));
    }
    Ok(())
}

fn playlist(path: &Path, root: bool, bounded: bool) -> Result<(), String> {
    let mut body = String::new();
    if !path.is_file() {
        return Err("missing or non-regular local HLS playlist".into());
    }
    let mut file = fs::File::open(path).map_err(|_| "cannot open local HLS playlist")?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("HLS requires a regular local playlist".into());
    }
    file.by_ref()
        .take(MAX_BYTES + 1)
        .read_to_string(&mut body)
        .map_err(|_| "could not read local UTF-8 HLS playlist")?;
    if body.len() as u64 > MAX_BYTES {
        return Err("local HLS playlist exceeds 4 MiB".into());
    }
    let base = path.parent().unwrap_or(Path::new("."));
    let mut variant = false;
    let mut variants = 0;
    let mut segments = 0;
    let mut ended = false;
    let mut pending_segment = false;
    for (i, line) in body.lines().enumerate() {
        let line = line.trim();
        match line {
            "#EXT-X-DISCONTINUITY" | "#EXT-X-GAP" => {
                return Err(format!("HLS line {}: {line} requires separate periods. Check or reassemble the source before aligning", i+1))
            }
            "#EXT-X-ENDLIST" => ended = true,
            s if s.starts_with("#EXTINF:") => {
                if pending_segment || ended {return Err("HLS duration without media segment".into());}
                pending_segment=true;
            }
            "" => (),
            s if s.starts_with("#EXT-X-STREAM-INF:") => {
                variants += 1;
                if !root || variant || variants > MAX_VARIANTS {
                    return Err("invalid, nested or excessive local HLS variants".into());
                }
                variant = true;
            }
            s if s.starts_with("#EXT-X-MAP:") => {
                let name = s.split_once("URI=\"").and_then(|(_,v)| v.split_once('"')).ok_or("invalid HLS initialization URI")?.0;
                check_file(base, name, i+1)?;
            }
            s if s.starts_with('#') => (),
            s if variant => {
                let child = base.join(s);
                if !child.is_file() {return Err("missing local HLS variant".into());}
                playlist(&child, false, bounded)?;
                variant = false;
            }
            s => {
                if ended {return Err("media appeared after HLS ENDLIST".into());}
                pending_segment=false;
                check_file(base, s, i+1)?;
                segments += 1;
            }
        }
    }
    if pending_segment || variant || (segments == 0) == (variants == 0) {
        return Err("incomplete or mixed local HLS playlist".into());
    }
    if segments > 0 && !ended && !bounded {
        return Err("local HLS has no ENDLIST. Set --timeout for a bounded capture or supply a finished playlist".into());
    }
    Ok(())
}

pub fn check(path: &Path, bounded: bool) -> Result<(), String> {
    if path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("m3u8") || s.eq_ignore_ascii_case("m3u"))
    {
        playlist(path, true, bounded)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn validate_media_and_variants_before_opening_a_decoder() {
        let path = std::env::temp_dir().join(format!("framealign-hls-{}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let root = Fixture(path);
        let child = root.0.join("media.m3u8");
        let master = root.0.join("master.M3U8");
        fs::write(
            &master,
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000\nmedia.m3u8\n",
        )
        .unwrap();
        fs::write(root.0.join("a.ts"), "a").unwrap();
        for tag in [
            "#EXT-X-GAP",
            "#EXT-X-DISCONTINUITY",
            "missing.ts",
            "#EXT-X-MAP:URI=\"missing.mp4\"",
        ] {
            fs::write(&child, format!("#EXTM3U\n{tag}\na.ts\n#EXT-X-ENDLIST\n")).unwrap();
            assert!(check(&master, false).is_err());
        }
        fs::write(
            &child,
            "#EXTM3U\n#EXT-X-DISCONTINUITY-SEQUENCE:4\na.ts\n#EXT-X-ENDLIST\n",
        )
        .unwrap();
        check(&master, false).unwrap();
        fs::write(&child, "#EXTM3U\na.ts\n").unwrap();
        assert!(check(&master, false).is_err());
        check(&master, true).unwrap();
    }
}

//! Scope FFmpeg input protocols to the class of source the operator selected.
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

fn valid_authority(authority: &str) -> bool {
    if authority.is_empty() || authority.contains(['@', '\\']) {
        return false;
    }
    let port = if let Some(ip) = authority.strip_prefix('[') {
        let Some((ip, tail)) = ip.split_once(']') else {
            return false;
        };
        if ip.parse::<std::net::Ipv6Addr>().is_err() {
            return false;
        }
        if tail.is_empty() {
            return true;
        }
        let Some(port) = tail.strip_prefix(':') else {
            return false;
        };
        port
    } else {
        if authority.contains(['[', ']']) {
            return false;
        }
        let Some((host, port)) = authority.split_once(':') else {
            return true;
        };
        if host.is_empty() {
            return false;
        }
        port
    };
    port.bytes().all(|b| b.is_ascii_digit()) && port.parse::<u16>().is_ok_and(|p| p != 0)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    File,
    Stdin,
    Web,
    SecureWeb,
    Rtsp,
    RtspTls,
    Rtmp,
    RtmpTls,
    Udp,
    Rtp,
    Srt,
    Tcp,
}

impl Kind {
    pub fn detect(path: &Path) -> Result<Self, String> {
        if path == Path::new("-") {
            return Ok(Self::Stdin);
        }
        let Some((scheme, rest)) = path.to_str().and_then(|s| s.split_once("://")) else {
            return Ok(Self::File);
        };
        let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
        let host = if scheme == "udp" {
            host.strip_prefix('@').unwrap_or(host)
        } else {
            host
        };
        if !valid_authority(host) || rest.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return Err("expected an input URL with a host, no inline credentials and no unescaped whitespace".into());
        }
        Ok(match scheme {
            "http" => Self::Web,
            "https" => Self::SecureWeb,
            "rtsp" => Self::Rtsp,
            "rtsps" => Self::RtspTls,
            "rtmp" => Self::Rtmp,
            "rtmps" => Self::RtmpTls,
            "udp" => Self::Udp,
            "rtp" => Self::Rtp,
            "srt" => Self::Srt,
            "tcp" => Self::Tcp,
            _ => {
                return Err(
                    "unsupported input URL scheme. Use a local file, - or a supported stream URL"
                        .into(),
                )
            }
        })
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Stdin => "stdin",
            Self::Web => "http",
            Self::SecureWeb => "https",
            Self::Rtsp => "rtsp",
            Self::RtspTls => "rtsps",
            Self::Rtmp => "rtmp",
            Self::RtmpTls => "rtmps",
            Self::Udp => "udp",
            Self::Rtp => "rtp",
            Self::Srt => "srt",
            Self::Tcp => "tcp",
        }
    }
    pub fn address(self, p: &Path) -> Result<PathBuf, String> {
        match self {
            Self::File => {
                if !p.is_file() {
                    return Err(format!(
                        "expected a regular local file, got {}",
                        p.display()
                    ));
                }
                p.canonicalize()
                    .map_err(|e| format!("{}: {e}", p.display()))
            }
            Self::Stdin => Ok(PathBuf::from(OsStr::new("pipe:0"))),
            _ => Ok(p.to_owned()),
        }
    }
    pub fn protocols(self) -> &'static str {
        match self {
            Self::File => "file,crypto",
            Self::Stdin => "pipe",
            Self::Web => "http,https,tcp,tls,crypto",
            Self::SecureWeb => "https,tls,tcp,crypto",
            Self::Rtsp => "rtsp,tcp,rtp,udp",
            Self::RtspTls => "rtsp,rtsps,tcp,tls,rtp,udp",
            Self::Rtmp => "rtmp,tcp",
            Self::RtmpTls => "rtmps,tcp,tls",
            Self::Udp => "udp",
            Self::Rtp => "rtp,udp",
            Self::Srt => "srt",
            Self::Tcp => "tcp",
        }
    }
}

#[derive(Debug, Default)]
pub struct Select {
    pub video: usize,
    pub program: Option<u16>,
}
impl Select {
    pub fn map(&self) -> String {
        match self.program {
            Some(p) => format!("0:p:{p}:V:{}", self.video),
            None => format!("0:V:{}", self.video),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(s: &str) -> Result<Kind, String> {
        Kind::detect(Path::new(s))
    }
    #[test]
    fn remote_access_stays_separate() {
        for url in [
            "http://localhost/clip.m3u8",
            "https://example.com/video.mp4?token=hidden",
            "https://[::1]:8443/playlist.m3u8",
            "http://127.0.0.1:8080/",
            "rtsp://host/live",
            "rtmp://host/live",
            "udp://@239.1.1.1:10000",
            "rtp://239.1.2.3:9876",
            "srt://localhost:3000",
            "tcp://localhost:3333",
        ] {
            let k = parse(url).unwrap();
            assert!(!k.protocols().contains("file"));
            assert!(!k.protocols().contains("pipe"));
        }
        assert_eq!(parse("C:/file.mov").unwrap(), Kind::File);
        assert_eq!(parse("-").unwrap(), Kind::Stdin);
        assert_eq!(parse("my stream.m3u8").unwrap().protocols(), "file,crypto");
        assert!(!parse("https://host/")
            .unwrap()
            .protocols()
            .split(',')
            .any(|p| p == "http"));
    }
    #[test]
    fn reject_unknown_and_credential_urls() {
        for s in [
            "ftp://host/",
            "file:///etc/test",
            "https://name:password@host/path",
            "https:///file",
            "https://:8443/media",
            "http://host:70000",
            "https://host:0/foo",
            "tcp://host:",
            "rtsp://[::1]bad",
            "udp://@",
            "udp://@@239.0.1.2:1234",
            "http://h/key\n",
        ] {
            assert!(parse(s).is_err())
        }
    }
    #[test]
    fn maps_are_typed() {
        assert_eq!(
            Select {
                program: Some(12),
                video: 1
            }
            .map(),
            "0:p:12:V:1"
        );
    }
}

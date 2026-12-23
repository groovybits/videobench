//! Recorded AVC and HEVC Annex B SEI. Consume Timeline reports in order.
//! Retain at most one 64 KiB escaped SEI NAL. No raw payloads or UUIDs are
//! exported. Only an explicitly attached caption track can decode text.
//! The PES timestamp is evidence about the container. It may cover several pictures.
use crate::{
    caption_track::CaptionTrack,
    presentation::Pes,
    timeline::{TimelineReport, Video},
};
use std::io;

const MAX_NAL: usize = 64 * 1024;
const MAX_MESSAGES: usize = 256;
fn invalid(msg: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Nal {
    Avc,
    HevcPrefix,
    HevcSuffix,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    RegisteredT35,
    Unregistered,
    Cea608,
    Cea708,
    CeaMixed,
    Hdr10Plus,
    MasteringDisplay,
    ContentLight,
    AlternativeTransfer,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Event {
    pub pes: Pes,
    /// Packet and absolute byte offset of the first NAL header byte, after the start code.
    pub packet_index: u64,
    pub byte_offset: u64,
    pub nal: Nal,
    pub payload_type: u32,
    /// Unescaped RBSP payload size, including any registration fields.
    pub payload_size: usize,
    pub kind: Kind,
}

fn registered(data: &[u8]) -> Kind {
    // ITU-T T.35 US, Samsung, provider oriented code 1, application 4.
    if data.starts_with(&[0xb5, 0, 0x3c, 0, 1, 4]) && data.len() >= 8 {
        return Kind::Hdr10Plus;
    }
    // ATSC A/53 cc_data. Only valid triplets determine the carriage classification.
    if data.len() < 11 || !data.starts_with(b"\xb5\x00\x31GA94\x03") || data[8] & 0x40 == 0 {
        return Kind::RegisteredT35;
    }
    let end = 10 + usize::from(data[8] & 31) * 3;
    if data.get(end) != Some(&0xff) {
        return Kind::RegisteredT35;
    }
    let mut flags = 0;
    for item in data[10..end].chunks_exact(3) {
        if item[0] & 0xf8 != 0xf8 {
            return Kind::RegisteredT35;
        }
        if item[0] & 4 != 0 {
            flags |= if item[0] & 2 == 0 { 1 } else { 2 };
        }
    }
    match flags {
        1 => Kind::Cea608,
        2 => Kind::Cea708,
        3 => Kind::CeaMixed,
        _ => Kind::RegisteredT35,
    }
}

fn classify(ty: u32, data: &[u8]) -> Kind {
    match (ty, data.len()) {
        (4, _) => registered(data),
        (5, 16..) => Kind::Unregistered,
        (137, 24) => Kind::MasteringDisplay,
        (144, 4) => Kind::ContentLight,
        (147, 1) => Kind::AlternativeTransfer,
        _ => Kind::Other,
    }
}

fn extended(bytes: &mut &[u8]) -> io::Result<u32> {
    // The NAL cap bounds even an all-0xff extension to less than 2^24.
    let mut value = 0;
    while let Some((&b, rest)) = bytes.split_first() {
        *bytes = rest;
        value += u32::from(b);
        if b != 255 {
            return Ok(value);
        }
    }
    Err(invalid("unfinished SEI type or size"))
}

fn unescape(data: &mut [u8]) -> io::Result<&[u8]> {
    let (mut end, mut zeros) = (0, 0);
    for i in 0..data.len() {
        let b = data[i];
        if zeros == 2 && b <= 3 {
            if b != 3 || !matches!(data.get(i + 1), Some(0..=3)) {
                return Err(invalid("invalid SEI emulation prevention"));
            }
            zeros = 0;
            continue;
        }
        data[end] = b;
        end += 1;
        zeros = if b == 0 { zeros + 1 } else { 0 };
    }
    data[..end]
        .strip_suffix(&[0x80])
        .filter(|d| !d.is_empty())
        .ok_or_else(|| invalid("missing SEI payload or trailing bits"))
}

#[derive(Default)]
struct AnnexB {
    // Zero runs can span TS packets, PES headers and intervening PIDs.
    zeros: usize,
    start: bool,
    origin: Option<(Nal, Pes, u64)>,
    data: Vec<u8>,
    captions: Option<CaptionTrack>,
}
impl AnnexB {
    fn end(&mut self, out: &mut Vec<Event>) -> io::Result<()> {
        if self.start {
            return Err(invalid("missing Annex B NAL header"));
        }
        let Some((nal, pes, offset)) = self.origin.take() else {
            return Ok(());
        };
        self.data
            .truncate(self.data.len().saturating_sub(self.zeros));
        let skip = if nal == Nal::Avc {
            0
        } else {
            if !self.data.first().is_some_and(|v| v & 7 != 0) {
                return Err(invalid("bad HEVC SEI temporal id"));
            }
            1
        };
        let mut body = unescape(&mut self.data[skip..])?;
        let initial = out.len();
        while !body.is_empty() {
            if out.len() - initial >= MAX_MESSAGES {
                return Err(invalid("too many messages in one SEI NAL"));
            }
            let ty = extended(&mut body)?;
            let size = extended(&mut body)? as usize;
            let payload = body
                .get(..size)
                .ok_or_else(|| invalid("truncated SEI payload"))?;
            let kind = classify(ty, payload);
            if matches!(kind, Kind::Cea608 | Kind::Cea708 | Kind::CeaMixed) {
                if let Some(track) = self.captions.as_mut() {
                    track.record(pes, payload)?;
                }
            }
            out.push(Event {
                pes,
                packet_index: offset / 188,
                byte_offset: offset,
                nal,
                payload_type: ty,
                payload_size: size,
                kind,
            });
            body = &body[size..];
        }
        self.data.clear();
        Ok(())
    }
    fn push(
        &mut self,
        hevc: bool,
        pes: Pes,
        offset: u64,
        bytes: &[u8],
        out: &mut Vec<Event>,
    ) -> io::Result<()> {
        for (i, &b) in bytes.iter().enumerate() {
            if b == 1 && self.zeros >= 2 {
                self.end(out)?;
                self.start = true;
            } else if self.start {
                self.start = false;
                let nal = match (hevc, b) {
                    (false, 6) => Some(Nal::Avc),
                    (true, 78 | 79) => Some(Nal::HevcPrefix),
                    (true, 80 | 81) => Some(Nal::HevcSuffix),
                    (false, x) if x & 31 == 6 => return Err(invalid("invalid AVC SEI header")),
                    (true, x) if matches!(x & 0x7e, 78 | 80) => {
                        return Err(invalid("invalid HEVC SEI header"))
                    }
                    _ => None,
                };
                self.origin = nal.map(|n| (n, pes, offset + i as u64));
            } else if self.origin.is_some() {
                if self.data.len() >= MAX_NAL {
                    return Err(invalid("SEI NAL exceeds 64 KiB"));
                }
                self.data.push(b);
            }
            self.zeros = if b == 0 {
                self.zeros.saturating_add(1)
            } else {
                0
            };
        }
        Ok(())
    }
}

// Timeline validates PTS/DTS in the prefix. Skip all optional header bytes,
// including any split across packets. A zero PES length is unbounded.
#[derive(Default)]
struct Envelope {
    header: [u8; 9],
    used: usize,
    skip: usize,
    remaining: Option<usize>,
    pes: Option<Pes>,
}

#[derive(Default)]
pub struct Reader {
    video: Option<Video>,
    envelope: Option<Envelope>,
    stream: AnnexB,
}
impl Reader {
    pub fn with_captions(track: CaptionTrack) -> Self {
        let mut reader = Self::default();
        reader.stream.captions = Some(track);
        reader
    }

    /// Call immediately after Timeline::push with the same validated packet.
    /// A discontinuity drops incomplete evidence. Discard the reader on errors.
    pub fn push(&mut self, p: &[u8; 188], report: &TimelineReport) -> io::Result<Vec<Event>> {
        let mut out = Vec::new();
        if self.video != report.video {
            // A caption screen cannot be carried across program discontinuities.
            if self.video.is_some() && self.stream.captions.is_some() {
                return Err(invalid(
                    "caption input needs one uninterrupted video selection",
                ));
            }
            let captions = self.stream.captions.take();
            *self = Self::default();
            self.video = report.video;
            self.stream.captions = captions;
        }
        let Some(v) = self.video else { return Ok(out) };
        let obs = report.transport.packet;
        if !matches!(v.stream_type, 0x1b | 0x24)
            || obs.pid != v.pid
            || p[1] & 0x80 != 0
            || p[3] & 0xc0 != 0
            || p[3] & 0x10 == 0
        {
            return Ok(out);
        }
        let mut at = if p[3] & 0x20 != 0 {
            5 + usize::from(p[4])
        } else {
            4
        };
        if at >= 188 {
            return Err(invalid("invalid video payload offset"));
        }
        if p[1] & 0x40 != 0 {
            self.check_envelope()?;
            self.envelope = Some(Envelope::default());
        }
        let Some(env) = self.envelope.as_mut() else {
            return Ok(out);
        };
        if let Some(pes) = report.pes {
            env.pes = Some(pes);
        }
        if env.used < 9 {
            let n = (9 - env.used).min(188 - at);
            env.header[env.used..env.used + n].copy_from_slice(&p[at..at + n]);
            env.used += n;
            at += n;
            if env.used < 9 {
                return Ok(out);
            }
            env.skip = usize::from(env.header[8]);
            let len = u16::from_be_bytes([env.header[4], env.header[5]]) as usize;
            if len != 0 {
                env.remaining = Some(
                    len.checked_sub(3 + env.skip)
                        .ok_or_else(|| invalid("invalid PES length"))?,
                );
            }
        }
        let skip = env.skip.min(188 - at);
        env.skip -= skip;
        at += skip;
        if at < 188 {
            let pes = env.pes.ok_or_else(|| invalid("missing PES anchor"))?;
            let mut n = 188 - at;
            if let Some(remaining) = env.remaining.as_mut() {
                n = n.min(*remaining);
                *remaining -= n;
            }
            self.stream.push(
                v.stream_type == 0x24,
                pes,
                obs.byte_offset + at as u64,
                &p[at..at + n],
                &mut out,
            )?;
        }
        Ok(out)
    }
    fn check_envelope(&self) -> io::Result<()> {
        if self
            .envelope
            .as_ref()
            .is_some_and(|e| e.used < 9 || e.skip != 0 || e.remaining.is_some_and(|n| n != 0))
        {
            return Err(invalid("truncated video PES"));
        }
        Ok(())
    }
    pub fn finish(self) -> io::Result<Vec<Event>> {
        self.finish_with_captions().map(|(events, _)| events)
    }
    pub fn finish_with_captions(mut self) -> io::Result<(Vec<Event>, Option<CaptionTrack>)> {
        self.check_envelope()?;
        let mut out = Vec::new();
        self.stream.end(&mut out)?;
        Ok((out, self.stream.captions))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pes(index: u64) -> Pes {
        Pes {
            pid: 256,
            segment: 1,
            packet_index: index,
            pts_90k: Some(90000 + index),
            dts_90k: None,
        }
    }

    fn scan(hevc: bool, data: &[u8]) -> io::Result<Vec<Event>> {
        let mut parser = AnnexB::default();
        let mut out = Vec::new();
        parser.push(hevc, pes(2), 400, data, &mut out)?;
        parser.end(&mut out)?;
        Ok(out)
    }

    #[test]
    fn hevc_suffix_crosses_pes_but_keeps_origin() {
        let mut parser = AnnexB::default();
        let mut out = Vec::new();
        parser
            .push(true, pes(2), 560, &[0, 0, 1, 80], &mut out)
            .unwrap();
        parser
            .push(true, pes(3), 590, &[1, 147, 1, 18, 0x80, 0, 0, 0], &mut out)
            .unwrap();
        parser
            .push(true, pes(3), 800, &[1, 2, 1, 255], &mut out)
            .unwrap();
        parser.end(&mut out).unwrap();
        assert_eq!(out.len(), 1);
        let e = out[0];
        assert_eq!((e.pes, e.packet_index, e.byte_offset), (pes(2), 2, 563));
        assert_eq!(
            (e.nal, e.payload_type, e.payload_size, e.kind),
            (Nal::HevcSuffix, 147, 1, Kind::AlternativeTransfer)
        );
    }

    #[test]
    fn every_split_and_escaped_bytes() {
        let bytes = [
            0, 0, 0, 1, 6, 4, 8, 0xb5, 0, 0x3c, 0, 1, 4, 1, 1, 144, 4, 0, 0, 3, 0, 42, 0x80, 0, 0,
        ];
        for n in 0..=bytes.len() {
            let mut parser = AnnexB::default();
            let mut out = Vec::new();
            parser
                .push(false, pes(3), 600, &bytes[..n], &mut out)
                .unwrap();
            parser
                .push(false, pes(3), 800, &bytes[n..], &mut out)
                .unwrap();
            parser.end(&mut out).unwrap();
            assert_eq!(out.len(), 2);
            assert_eq!(out[0].kind, Kind::Hdr10Plus);
            assert_eq!(out[1].kind, Kind::ContentLight);
            assert_eq!(out[0].byte_offset, if n > 4 { 604 } else { 804 - n as u64 });
        }
    }

    #[test]
    fn mixed_carriage_separates_valid_608_and_708_triplets() {
        let mut parser = AnnexB {
            captions: Some(CaptionTrack::new([(0, 2, 90002)]).unwrap()),
            ..AnnexB::default()
        };
        let mut out = Vec::new();
        // Valid CC1 paint-on, invalid 608, digital data and odd-parity "OK".
        let bytes = b"\x00\x00\x01\x06\x04\x17\xb5\x00\x31GA94\x03\x44\xff\xfc\x94\x29\xf8\x58\x58\xff\x01\x00\xfc\x4f\xcb\xff\x80";
        parser.push(false, pes(2), 400, bytes, &mut out).unwrap();
        parser.end(&mut out).unwrap();
        assert_eq!(out[0].kind, Kind::CeaMixed);
        let mut result = Vec::new();
        parser.captions.unwrap().write_changes(&mut result).unwrap();
        assert_eq!(
            result,
            b"dtv_packet\t0\t0\t0\nscreen\t0\t1\t14\t0\t0\tOK\ndtv_status\t0\ncaption_status\t0\t0\n"
        );
    }

    #[test]
    fn registered_identifiers_and_truncation() {
        let mut b = b"\xb5\x00\x31GA94\x03\x42\xff\xfc\x80\x80\xff\x80\x80\xff".to_vec();
        assert_eq!(classify(4, &b), Kind::CeaMixed);
        for n in 0..b.len() {
            assert_eq!(classify(4, &b[..n]), Kind::RegisteredT35);
        }
        b[10] = 0xf8;
        assert_eq!(classify(4, &b), Kind::Cea708);
        b[13] = 0xf9;
        assert_eq!(classify(4, &b), Kind::RegisteredT35);
        assert_eq!(
            classify(4, b"\xb5\x00\x3c\x00\x01\x05\x01\x02"),
            Kind::RegisteredT35
        );
        assert_eq!(classify(137, &[0; 23]), Kind::Other);
        assert_eq!(classify(5, &[0; 15]), Kind::Other);
        assert_eq!(classify(5, &[0; 16]), Kind::Unregistered);
    }

    #[test]
    fn malformed_rbsp_headers_and_bounds() {
        for bytes in [
            &[0, 0, 1][..],
            &[0, 0, 1, 6],
            &[0, 0, 1, 6, 0x80],
            &[0, 0, 1, 6, 255, 0x80],
            &[0, 0, 1, 6, 5, 255, 0x80],
            &[0, 0, 1, 6, 5, 16, 1, 0x80],
            &[0, 0, 1, 6, 5, 1, 3],
            &[0, 0, 1, 6, 7, 3, 0, 0, 3, 4, 0x80],
            &[0, 0, 1, 6, 7, 3, 0, 0, 2, 0x80],
            &[0, 0, 1, 0x86, 1, 0, 0x80],
        ] {
            assert!(scan(false, bytes).is_err());
        }
        assert!(scan(true, &[0, 0, 1, 78, 0, 4, 1, 1, 0x80]).is_err());
        assert!(scan(true, &[0, 0, 1, 78]).is_err());
        let mut many = vec![0, 0, 1, 6];
        many.extend([42, 0].repeat(MAX_MESSAGES + 1));
        many.push(0x80);
        assert!(scan(false, &many).is_err());
        let mut large = vec![0, 0, 1, 6];
        large.resize(MAX_NAL + 5, 42);
        assert!(scan(false, &large).is_err());
        large[3] = 5;
        assert!(scan(false, &large).unwrap().is_empty());
    }
}

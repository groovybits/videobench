//! DTVCC transport for opt-in captions. Supply valid type 2 and 3 words in
//! presentation order. Keep packet start separate from the first point where
//! all of its service blocks can be checked (the completion picture).
use crate::cea708::{Service, Window};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Write};

struct Packet {
    start: u16,
    sequence: u8,
    expected: usize,
    bytes: Vec<u8>,
}

// Validate the full envelope before applying even the first command. A bad
// length in a later block makes the entire packet untrustworthy.
fn blocks(mut bytes: &[u8]) -> Option<Vec<(u8, &[u8])>> {
    let mut result = Vec::new();
    while let Some((&header, rest)) = bytes.split_first() {
        if header == 0 {
            return rest.iter().all(|&b| b == 0).then_some(result);
        }
        let mut service = header >> 5;
        let size = usize::from(header & 31);
        if service == 0 || size == 0 {
            return None;
        }
        bytes = rest;
        if service == 7 {
            let (&ext, rest) = bytes.split_first()?;
            service = ext & 63;
            if service < 7 {
                return None;
            }
            bytes = rest;
        }
        result.push((service, bytes.get(..size)?));
        bytes = &bytes[size..];
    }
    Some(result)
}

// A clear is a known empty screen. An unknown screen must not turn into a
// comparison of two blank captions after damage or an unsupported operation.
struct State {
    decoder: Option<Box<Service>>,
    prior: Option<Vec<Window>>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            decoder: Some(Box::default()),
            prior: Some(Vec::new()),
        }
    }
}

impl State {
    fn apply(&mut self, block: &[u8]) -> bool {
        if self.decoder.is_none() {
            if !matches!(block.first(), Some(0x8f | 0x98..=0x9f)) {
                return false;
            }
            self.decoder = Some(Box::default());
        }
        if self.decoder.as_mut().unwrap().push(block).is_err() {
            self.decoder = None;
            return false;
        }
        true
    }
}

#[derive(Default)]
pub(crate) struct Digital {
    partial: Option<Packet>,
    sequence: Option<u8>,
    states: BTreeMap<u8, State>,
    changed: BTreeSet<u8>,
}

impl Digital {
    fn loss(&mut self, picture: u16, reason: &str, out: &mut impl Write) -> io::Result<()> {
        for (&service, state) in &mut self.states {
            if state.decoder.take().is_some() {
                self.changed.insert(service);
            }
        }
        writeln!(out, "dtv_error\t{picture}\t{reason}\t0")
    }

    pub(crate) fn push(
        &mut self,
        picture: u16,
        kind: u8,
        a: u8,
        b: u8,
        out: &mut impl Write,
    ) -> io::Result<()> {
        if kind == 3 {
            if self.partial.take().is_some() {
                self.loss(picture, "truncated", out)?;
            }
            let sequence = a >> 6;
            if self.sequence.is_some_and(|last| (last + 1) % 4 != sequence) {
                self.loss(picture, "sequence", out)?;
            }
            self.sequence = Some(sequence);
            let words = if a & 63 == 0 { 64 } else { usize::from(a & 63) };
            self.partial = Some(Packet {
                start: picture,
                sequence,
                expected: words * 2 - 1,
                bytes: vec![b],
            });
        } else if let Some(p) = &mut self.partial {
            p.bytes.extend_from_slice(&[a, b]);
        } else {
            return self.loss(picture, "orphan", out);
        }
        if self
            .partial
            .as_ref()
            .is_some_and(|p| p.bytes.len() == p.expected)
        {
            let packet = self.partial.take().unwrap();
            let Some(list) = blocks(&packet.bytes) else {
                return self.loss(picture, "block", out);
            };
            write!(
                out,
                "dtv_packet\t{}\t{picture}\t{}",
                packet.start, packet.sequence
            )?;
            for &(service, body) in &list {
                write!(out, "\t{service}\t{}", body.len())?;
            }
            writeln!(out)?;
            for (service, body) in list {
                self.changed.insert(service);
                if !self.states.entry(service).or_default().apply(body) {
                    writeln!(out, "dtv_error\t{picture}\tunsupported\t{service}")?;
                }
            }
        }
        Ok(())
    }

    pub(crate) fn finish_picture(
        &mut self,
        picture: u16,
        last: bool,
        out: &mut impl Write,
    ) -> io::Result<()> {
        if last && self.partial.take().is_some() {
            self.loss(picture, "truncated", out)?;
        }
        for service in std::mem::take(&mut self.changed) {
            let state = self.states.get_mut(&service).unwrap();
            let current = state.decoder.as_ref().map(|d| d.windows());
            if current == state.prior {
                continue;
            }
            let count = current.as_ref().map_or(-1, |ws| ws.len() as i32);
            writeln!(out, "dtv_change\t{picture}\t{service}\t{count}")?;
            for w in current.iter().flatten() {
                write!(
                    out,
                    "dtv_window\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
                    w.id,
                    w.priority,
                    u8::from(w.relative),
                    w.vertical,
                    w.horizontal,
                    w.anchor,
                    w.height,
                    w.width
                )?;
                for (row, col, style, text) in &w.runs {
                    if text.chars().any(char::is_control) {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            "invalid digital caption text",
                        ));
                    }
                    write!(out, "\t{row}\t{col}\t{style}\t{text}")?;
                }
                writeln!(out)?;
            }
            state.prior = current;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_and_extended_blocks_do_not_count_the_service_extension_as_text() {
        let input = [0x22, 65, 66, 0xe1, 0xc9, 67, 0];
        assert_eq!(
            blocks(&input).unwrap(),
            vec![(1, &input[1..3]), (9, &input[5..6])]
        );
        assert!(blocks(&[0xe1, 0xff, 65]).is_some());
        for malformed in [
            &[0, 1][..],
            &[0x20],
            &[0x01, 65],
            &[0xe1],
            &[0xe1, 6, 65],
            &[0x22, 65],
            &[0x21, 65, 0x21],
        ] {
            assert!(blocks(malformed).is_none());
        }
    }

    #[test]
    fn zero_size_means_64_words_and_sequence_wraps() {
        let mut d = Digital::default();
        let mut out = Vec::new();
        d.push(0, 3, 0xc0, 0, &mut out).unwrap();
        for _ in 0..62 {
            d.push(1, 2, 0, 0, &mut out).unwrap();
        }
        assert!(out.is_empty());
        d.push(2, 2, 0, 0, &mut out).unwrap();
        d.push(3, 3, 1, 0, &mut out).unwrap();
        assert_eq!(out, b"dtv_packet\t0\t2\t3\ndtv_packet\t3\t3\t0\n");
    }

    #[test]
    fn orphan_truncation_malformed_and_gaps_have_distinct_evidence() {
        let mut d = Digital::default();
        let mut out = Vec::new();
        for (p, t, a, b) in [
            (0, 2, 0, 0),
            (1, 3, 2, 0x22),
            (2, 3, 0x42, 0x24),
            (2, 2, 65, 66),
            (3, 3, 0xc2, 0x22),
        ] {
            d.push(p, t, a, b, &mut out).unwrap();
        }
        d.finish_picture(3, true, &mut out).unwrap();
        assert_eq!(out,b"dtv_error\t0\torphan\t0\ndtv_error\t2\ttruncated\t0\ndtv_error\t2\tblock\t0\ndtv_error\t3\tsequence\t0\ndtv_error\t3\ttruncated\t0\n");
    }
}

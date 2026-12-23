//! Explicit opt-in to caption text. Reorder the control words before interpreting
//! them. Never use a packet number or a timestamp from the opposite recording.
use crate::{cea608::Decoder, dtvcc::Digital, presentation::Pes};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{self, Write};

const MAX_PICTURES: usize = 4096;
const MAX_WORDS: usize = MAX_PICTURES * 31;

fn invalid(s: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, s)
}

/// Only resolved, unique picture anchors should be supplied. Several messages
/// can arrive on one picture. Within it preserve transport order.
pub struct CaptionTrack {
    anchors: HashMap<(u64, u64), u16>,
    by_picture: BTreeMap<u16, Vec<[u8; 3]>>,
    count: usize,
    unresolved: usize,
    digital_unresolved: usize,
}

impl CaptionTrack {
    pub fn new(input: impl IntoIterator<Item = (u16, u64, u64)>) -> io::Result<Self> {
        let mut anchors = HashMap::new();
        let mut seen = HashSet::new();
        let mut times = HashSet::new();
        let mut packets = HashSet::new();
        for (picture, packet, pts) in input {
            if usize::from(picture) >= MAX_PICTURES
                || pts >= 1u64 << 33
                || !seen.insert(picture)
                || !times.insert(pts)
                || !packets.insert(packet)
            {
                return Err(invalid("invalid or duplicate caption anchor"));
            }
            anchors.insert((packet, pts), picture);
        }
        Ok(Self {
            anchors,
            by_picture: BTreeMap::new(),
            count: 0,
            unresolved: 0,
            digital_unresolved: 0,
        })
    }

    /// Called only for an already validated A/53 caption message.
    pub(crate) fn record(&mut self, pes: Pes, data: &[u8]) -> io::Result<()> {
        let id = pes
            .pts_90k
            .and_then(|pts| self.anchors.get(&(pes.packet_index, pts)));
        let end = 10 + usize::from(data[8] & 31) * 3;
        for triplet in data[10..end].chunks_exact(3) {
            if !matches!(triplet[0], 0xfc..=0xff) {
                continue;
            }
            if self.count == MAX_WORDS {
                return Err(invalid("too many caption pairs"));
            }
            self.count += 1;
            if let Some(&i) = id {
                self.by_picture.entry(i).or_default().push([
                    triplet[0] & 3,
                    triplet[1],
                    triplet[2],
                ]);
            } else if triplet[0] & 2 != 0 {
                self.digital_unresolved += 1;
            } else {
                self.unresolved += 1;
            }
        }
        Ok(())
    }

    /// Each change replaces a service's entire visible screen. A screen with
    /// no runs is a real clear. A command that edits hidden memory emits nothing.
    pub fn write_changes(self, mut out: impl Write) -> io::Result<()> {
        let mut decoder = Decoder::default();
        let mut digital = Digital::default();
        // A single missing time could join unrelated fragments. Preserve the
        // 608 observations but withhold the digital stream in that case.
        let last = self
            .by_picture
            .iter()
            .rev()
            .find_map(|(&id, pairs)| pairs.iter().any(|word| word[0] >= 2).then_some(id));
        let mut prior: [Vec<(u8, u8, u8, String)>; 4] = Default::default();
        for (picture, words) in self.by_picture {
            for [field, a, b] in words {
                if field < 2 {
                    decoder.push(field, a, b);
                } else if self.digital_unresolved == 0 {
                    digital.push(picture, field, a, b, &mut out)?;
                }
            }
            digital.finish_picture(picture, Some(picture) == last, &mut out)?;
            for (n, last) in prior.iter_mut().enumerate() {
                let service = (n + 1) as u8;
                let rows = decoder.rows(service);
                if *last == rows {
                    continue;
                }
                write!(out, "screen\t{picture}\t{service}")?;
                for (row, col, style, text) in &rows {
                    if text.chars().any(char::is_control) {
                        return Err(invalid("invalid caption text"));
                    }
                    write!(out, "\t{row}\t{col}\t{style}\t{text}")?;
                }
                writeln!(out)?;
                *last = rows;
            }
        }
        writeln!(out, "dtv_status\t{}", self.digital_unresolved)?;
        writeln!(
            out,
            "caption_status\t{}\t{}",
            decoder.parity_errors(),
            self.unresolved
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unique_times_only() {
        assert!(CaptionTrack::new([(0, 0, 1), (1, 1, 1)]).is_err());
        assert!(CaptionTrack::new([(1, 4, 2), (2, 4, 3)]).is_err());
        assert!(CaptionTrack::new([(1, 4, 2), (1, 5, 3)]).is_err());
        assert!(CaptionTrack::new([(4096, 1, 1)]).is_err());
        assert!(CaptionTrack::new([(1, 1, 1 << 33)]).is_err());
    }
}

//! PES presentation anchors for one selected video stream per reader.
//! All times use 90 kHz ticks. Do not substitute video DTS or a program PCR.
use std::collections::HashMap;
use std::io;

pub const MODULUS: i64 = 1_i64 << 33;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pes {
    pub pid: u16,
    pub segment: u64,
    /// Packet with payload_unit_start_indicator, even for split headers.
    pub packet_index: u64,
    pub pts_90k: Option<u64>,
    /// Raw DTS only when present in the PES. A decoder may infer other values.
    pub dts_90k: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Frame {
    pub pid: u16,
    pub segment: u64,
    pub index: u64,
    /// Actual decoded presentation timestamp in the original time base,
    /// after exact conversion to 90 kHz, including negative FFprobe values.
    pub pts_90k: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    Packet(u64),
    MissingFramePts,
    NoPes,
    Ambiguous,
}

type Key = (u16, u64, u64);

/// Join a complete bounded batch in frame presentation order. Index by the raw
/// 33-bit value *within* a segment. PES order can regress at every B-picture.
/// Never break timestamp ties by proximity, arrival order or frame number.
pub fn join(pes: &[Pes], frames: &[Frame]) -> Vec<Anchor> {
    let mut slots: HashMap<Key, (Anchor, usize)> = HashMap::new();
    for p in pes {
        if let Some(t) = p.pts_90k.filter(|&t| t < MODULUS as u64) {
            slots
                .entry((p.pid, p.segment, t))
                .and_modify(|v| v.0 = Anchor::Ambiguous)
                .or_insert((Anchor::Packet(p.packet_index), 0));
        }
    }
    let key = |f: &Frame| {
        f.pts_90k
            .map(|t| (f.pid, f.segment, t.rem_euclid(MODULUS) as u64))
    };
    for f in frames {
        if let Some(slot) = key(f).and_then(|k| slots.get_mut(&k)) {
            slot.1 += 1;
        }
    }
    frames
        .iter()
        .map(|f| {
            let Some(k) = key(f) else {
                return Anchor::MissingFramePts;
            };
            match slots.get(&k) {
                Some((anchor, 1)) => *anchor,
                Some(_) => Anchor::Ambiguous,
                None => Anchor::NoPes,
            }
        })
        .collect()
}

fn invalid(detail: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, detail)
}

fn timestamp(b: &[u8], prefix: u8) -> io::Result<u64> {
    if b[0] >> 4 != prefix || b[0] & b[2] & b[4] & 1 != 1 {
        return Err(invalid("bad PES timestamp markers"));
    }
    Ok((u64::from((b[0] >> 1) & 7) << 30)
        | (u64::from(u16::from_be_bytes([b[1], b[2]]) >> 1) << 15)
        | u64::from(u16::from_be_bytes([b[3], b[4]]) >> 1))
}

/// For MPEG-2 syntax video PES stream IDs 0xe0..=0xef. Keep only the prefix
/// needed for PTS and optional DTS validation, never the elementary stream.
pub struct PesReader {
    pid: u16,
    segment: u64,
    first: u64,
    used: usize,
    header: [u8; 19],
}

impl PesReader {
    pub fn new(pid: u16) -> io::Result<Self> {
        if !(1..0x1fff).contains(&pid) {
            return Err(invalid("invalid selected video PID"));
        }
        Ok(Self {
            pid,
            segment: 0,
            first: 0,
            used: 0,
            header: [0; 19],
        })
    }
    pub fn segment(&self) -> u64 {
        self.segment
    }

    /// Use on program discontinuities, including those on a separate PCR PID.
    pub fn barrier(&mut self) -> io::Result<()> {
        self.used = 0;
        self.segment = self
            .segment
            .checked_add(1)
            .ok_or_else(|| invalid("segment overflow"))?;
        Ok(())
    }
    pub fn select(&mut self, pid: u16) -> io::Result<()> {
        if self.pid != pid {
            let mut next = Self::new(pid)?;
            self.barrier()?;
            next.segment = self.segment;
            *self = next;
        }
        Ok(())
    }

    /// Called after TS packet validation. Signal loss or a known boundary
    /// *before* this packet even if no PES header starts on the packet.
    pub fn push(
        &mut self,
        packet_index: u64,
        p: &[u8; 188],
        break_before: bool,
    ) -> io::Result<Option<Pes>> {
        let pid = u16::from_be_bytes([p[1], p[2]]) & 0x1fff;
        let afc = (p[3] >> 4) & 3;
        if p[0] != 0x47 || afc == 0 || (afc == 2 && p[4] != 183) || (afc == 3 && p[4] > 182) {
            self.barrier()?;
            return Err(invalid("invalid TS header"));
        }
        let selected = pid == self.pid;
        let damaged = p[1] & 0x80 != 0 || p[3] & 0xc0 != 0;
        let discontinuity = afc >= 2 && p[4] > 0 && p[5] & 0x80 != 0;
        if break_before || (selected && (damaged || discontinuity)) {
            self.barrier()?;
        }
        if !selected || damaged || afc == 2 {
            return Ok(None);
        }
        if p[1] & 0x40 != 0 {
            if self.used != 0 {
                self.barrier()?;
            }
            self.first = packet_index;
        } else if self.used == 0 {
            return Ok(None);
        }
        let start = if afc == 3 { 5 + usize::from(p[4]) } else { 4 };
        let take = (188 - start).min(self.header.len() - self.used);
        self.header[self.used..self.used + take].copy_from_slice(&p[start..start + take]);
        self.used += take;
        match self.parse() {
            Ok(Some(pes)) => {
                self.used = 0;
                Ok(Some(pes))
            }
            Ok(None) => Ok(None),
            Err(e) => {
                self.barrier()?;
                Err(e)
            }
        }
    }

    pub fn finish(&self) -> io::Result<()> {
        if self.used == 0 {
            Ok(())
        } else {
            Err(invalid("incomplete final PES header"))
        }
    }

    fn parse(&self) -> io::Result<Option<Pes>> {
        if self.used < 9 {
            return Ok(None);
        }
        let h = &self.header;
        if h[..3] != [0, 0, 1] || !(0xe0..=0xef).contains(&h[3]) || h[6] >> 6 != 2 {
            return Err(invalid("expected MPEG-2 video PES prefix"));
        }
        let length = u16::from_be_bytes([h[4], h[5]]);
        let flags = h[7] >> 6;
        let need = match flags {
            0 => 0,
            2 => 5,
            3 => 10,
            _ => return Err(invalid("DTS without PTS")),
        };
        if usize::from(h[8]) < need || (length != 0 && length < 3 + u16::from(h[8])) {
            return Err(invalid("inconsistent PES header length"));
        }
        if self.used < 9 + need {
            return Ok(None);
        }
        let dts_90k = if flags == 3 {
            Some(timestamp(&h[14..19], 1)?)
        } else {
            None
        };
        let pts_90k = if flags == 0 {
            None
        } else {
            Some(timestamp(&h[9..14], flags)?)
        };
        Ok(Some(Pes {
            pid: self.pid,
            segment: self.segment,
            packet_index: self.first,
            pts_90k,
            dts_90k,
        }))
    }
}

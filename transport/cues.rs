//! Recorded program-level SCTE-35 evidence. No cue implies an actual splice.
use crate::{PacketReport, Program, TS_PACKET_LEN};
use std::collections::BTreeMap;

type Checked<T> = Result<T, &'static str>;
const MASK: u64 = (1u64 << 33) - 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Out,
    In,
    ImmediateOut,
    ImmediateIn,
    Cancel,
    TimeSignal,
}

/// A program-level segmentation_descriptor. The UPID payload stays private.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    pub event_id: u32,
    pub type_id: u8,
    pub duration: Option<u64>,
    pub number: u8,
    pub expected: u8,
    pub sub: Option<(u8, u8)>,
    pub upid_type: u8,
    pub upid_length: u8,
}

/// Uninterpreted tags and bad descriptor bodies retain their original place.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Descriptor {
    Segment(Segment),
    Cancel(u32),
    Unsupported(u8),
    Components,
    Length,
    Identifier,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cue {
    pub kind: Kind,
    pub event_id: Option<u32>,
    pub raw_pts: Option<u64>,
    pub adjustment: u64,
    pub duration: Option<u64>,
    pub auto_return: Option<bool>,
    pub descriptors: Vec<Descriptor>,
}

impl Cue {
    pub fn adjusted_pts(&self) -> Option<u64> {
        self.raw_pts.map(|raw| (raw + self.adjustment) & MASK)
    }
}

fn crc32_mpeg(bytes: &[u8]) -> u32 {
    let mut crc = u32::MAX;
    for b in bytes {
        crc ^= u32::from(*b) << 24;
        for _ in 0..8 {
            crc = if crc & 0x80000000 == 0 {
                crc << 1
            } else {
                (crc << 1) ^ 0x04c11db7
            };
        }
    }
    crc
}

fn take<'a>(bytes: &mut &'a [u8], n: usize) -> Checked<&'a [u8]> {
    let part = bytes.get(..n).ok_or("length")?;
    *bytes = &bytes[n..];
    Ok(part)
}

fn clock(bytes: &mut &[u8], flags: u8) -> Checked<u64> {
    let low = take(bytes, 4)?;
    Ok((u64::from(flags & 1) << 32) | u64::from(u32::from_be_bytes(low.try_into().unwrap())))
}

fn time(bytes: &mut &[u8]) -> Checked<Option<u64>> {
    let flags = take(bytes, 1)?[0];
    if flags & 0x80 == 0 {
        Ok(None)
    } else {
        clock(bytes, flags).map(Some)
    }
}

fn segmentation(mut bytes: &[u8]) -> Checked<Descriptor> {
    if take(&mut bytes, 4)? != b"CUEI" {
        return Ok(Descriptor::Identifier);
    }
    let event_id = u32::from_be_bytes(take(&mut bytes, 4)?.try_into().unwrap());
    if take(&mut bytes, 1)?[0] & 0x80 != 0 {
        return if bytes.is_empty() {
            Ok(Descriptor::Cancel(event_id))
        } else {
            Err("length")
        };
    }
    let flags = take(&mut bytes, 1)?[0];
    if flags & 0x80 == 0 {
        return Ok(Descriptor::Components);
    }
    // Unlike a splice_insert break_duration, this field has all 40 bits.
    let duration = if flags & 0x40 != 0 {
        Some(
            take(&mut bytes, 5)?
                .iter()
                .fold(0u64, |t, b| (t << 8) | u64::from(*b)),
        )
    } else {
        None
    };
    let upid = take(&mut bytes, 2)?;
    take(&mut bytes, usize::from(upid[1]))?;
    let id = take(&mut bytes, 3)?;
    // Keep absent sub-segment fields distinct from a signalled zero.
    let sub = match bytes {
        [] => None,
        [n, count] if matches!(id[0], 0x34 | 0x36 | 0x38 | 0x3a) => Some((*n, *count)),
        _ => return Err("length"),
    };
    Ok(Descriptor::Segment(Segment {
        event_id,
        type_id: id[0],
        duration,
        number: id[1],
        expected: id[2],
        sub,
        upid_type: upid[0],
        upid_length: upid[1],
    }))
}

// The outer assembler already enforced the exact declared section length.
fn decode(section: &[u8]) -> Checked<Option<Cue>> {
    if section.len() < 20 || section[0] != 0xfc || section[1] & 0xc0 != 0 {
        return Err("header");
    }
    if crc32_mpeg(section) != 0 {
        return Err("crc");
    }
    if section[3] != 0 || section[4] & 0xfe != 0 {
        return Err("protected_or_version");
    }
    let adjustment = clock(&mut &section[5..], section[4])?;
    let n = (usize::from(section[11] & 15) << 8) | usize::from(section[12]);
    if n == 0xfff {
        return Err("unspecified_length");
    }
    let mut body = &section[14..section.len() - 4];
    let mut cmd = take(&mut body, n)?;
    let length = u16::from_be_bytes(take(&mut body, 2)?.try_into().unwrap());
    let mut descriptors = take(&mut body, usize::from(length))?;
    let mut rows = Vec::new();
    // The section limit bounds the entire loop. A bad outer length invalidates
    // the section. A bad inner field cannot consume the following descriptor.
    while !descriptors.is_empty() {
        let header = take(&mut descriptors, 2)?;
        let body = take(&mut descriptors, usize::from(header[1]))?;
        if section[13] == 0x06 {
            rows.push(if header[0] == 2 {
                segmentation(body).unwrap_or(Descriptor::Length)
            } else {
                Descriptor::Unsupported(header[0])
            });
        }
    }
    if body.iter().any(|b| *b != 0xff) {
        return Err("stuffing");
    }
    let mut cue = Cue {
        kind: Kind::TimeSignal,
        event_id: None,
        raw_pts: None,
        adjustment,
        duration: None,
        auto_return: None,
        descriptors: rows,
    };
    match section[13] {
        0x00 | 0x07 if cmd.is_empty() => return Ok(None),
        0x06 => cue.raw_pts = time(&mut cmd)?,
        0x05 => {
            cue.event_id = Some(u32::from_be_bytes(take(&mut cmd, 4)?.try_into().unwrap()));
            if take(&mut cmd, 1)?[0] & 0x80 != 0 {
                cue.kind = Kind::Cancel;
            } else {
                let flags = take(&mut cmd, 1)?[0];
                if flags & 0x40 == 0 {
                    return Err("components");
                }
                let immediate = flags & 0x10 != 0;
                cue.kind = match (flags & 0x80 != 0, immediate) {
                    (true, false) => Kind::Out,
                    (false, false) => Kind::In,
                    (true, true) => Kind::ImmediateOut,
                    (false, true) => Kind::ImmediateIn,
                };
                if !immediate {
                    cue.raw_pts = time(&mut cmd)?;
                }
                if flags & 0x20 != 0 {
                    let duration = take(&mut cmd, 1)?[0];
                    cue.duration = Some(clock(&mut cmd, duration)?);
                    cue.auto_return = Some(duration & 0x80 != 0);
                }
                take(&mut cmd, 4)?; // unique_program_id, avail_num, avails_expected
            }
        }
        _ => return Err("unsupported_command"),
    }
    if !cmd.is_empty() {
        return Err("length");
    }
    Ok(Some(cue))
}

#[derive(Debug)]
pub struct Observation {
    pub program: u16,
    pub pid: u16,
    pub first: u64,
    pub last: u64,
    pub cue: Checked<Cue>,
}

struct Section {
    program: u16,
    pid: u16,
    first: u64,
    last: u64,
    bytes: Vec<u8>,
}

impl Section {
    fn emit(&mut self, out: &mut Vec<Observation>, cue: Checked<Cue>) {
        out.push(Observation {
            program: self.program,
            pid: self.pid,
            first: self.first,
            last: self.last,
            cue,
        });
        self.bytes.clear();
    }
    fn interrupt(&mut self, out: &mut Vec<Observation>) {
        if !self.bytes.is_empty() {
            self.emit(out, Err("incomplete"));
        }
    }
    fn feed(&mut self, out: &mut Vec<Observation>, index: u64, mut data: &[u8], starts: bool) {
        while !data.is_empty() {
            if self.bytes.is_empty() {
                if !starts || data[0] == 0xff {
                    return;
                }
                self.first = index;
            }
            self.last = index;
            if self.bytes.len() < 3 {
                let header = data.len().min(3 - self.bytes.len());
                self.bytes.extend_from_slice(&data[..header]);
                data = &data[header..];
                if self.bytes.len() < 3 {
                    return;
                }
            }
            let size = 3 + ((usize::from(self.bytes[1] & 15) << 8) | usize::from(self.bytes[2]));
            if !(20..=4096).contains(&size) {
                self.emit(out, Err("length"));
                return;
            }
            let n = data.len().min(size - self.bytes.len());
            self.bytes.extend_from_slice(&data[..n]);
            data = &data[n..];
            if self.bytes.len() == size {
                match decode(&self.bytes) {
                    Ok(Some(cue)) => self.emit(out, Ok(cue)),
                    Ok(None) => self.bytes.clear(),
                    Err(reason) => self.emit(out, Err(reason)),
                }
            }
        }
    }
    fn push(
        &mut self,
        out: &mut Vec<Observation>,
        packet: &[u8; TS_PACKET_LEN],
        report: &PacketReport,
    ) {
        let p = report.packet;
        let damaged = p.transport_error_total.is_some() || packet[3] & 0xc0 != 0;
        if damaged || p.discontinuity || p.continuity_total.is_some() {
            self.interrupt(out);
        }
        if damaged || packet[3] & 0x10 == 0 {
            return;
        }
        let offset = if packet[3] & 0x20 != 0 {
            5 + usize::from(packet[4])
        } else {
            4
        };
        let index = p.packet_index;
        let Some(data) = packet.get(offset..).filter(|d| !d.is_empty()) else {
            self.interrupt(out);
            return;
        };
        if packet[1] & 0x40 == 0 {
            self.feed(out, index, data, false);
            return;
        }
        let pointer = usize::from(data[0]) + 1;
        if pointer >= data.len() {
            self.interrupt(out);
            self.first = index;
            self.last = index;
            self.emit(out, Err("pointer"));
            return;
        }
        self.feed(out, index, &data[1..pointer], false);
        self.interrupt(out);
        self.feed(out, index, &data[pointer..], true);
    }
}

/// One bounded partial section per announced (PID, program). Reset on a new
/// table snapshot so packet fragments cannot cross program changes.
#[derive(Default)]
pub struct CueReader(BTreeMap<(u16, u16), Section>);

impl CueReader {
    pub fn push(
        &mut self,
        packet: &[u8; TS_PACKET_LEN],
        report: &PacketReport,
        programs: &[Program],
    ) -> Vec<Observation> {
        let mut out = Vec::new();
        if report.tables.is_some() {
            out = self.finish();
            for p in programs {
                for &pid in &p.cue_pids {
                    if (1..0x1fff).contains(&pid) {
                        self.0.insert(
                            (pid, p.number),
                            Section {
                                program: p.number,
                                pid,
                                first: 0,
                                last: 0,
                                bytes: Vec::new(),
                            },
                        );
                    }
                }
            }
        }
        let pid = report.packet.pid;
        for (_, section) in self.0.range_mut((pid, 0)..=(pid, u16::MAX)) {
            section.push(&mut out, packet, report);
        }
        out
    }
    pub fn finish(&mut self) -> Vec<Observation> {
        let mut out = Vec::new();
        for section in self.0.values_mut() {
            section.interrupt(&mut out);
        }
        self.0.clear();
        out
    }
}

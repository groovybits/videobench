//! One pass over an aligned TS. Select a video PID through the chosen PMT,
//! retain packet evidence and expose PES anchors to a decoded-frame consumer.
use crate::{
    clock::Event,
    presentation::{join, Anchor, Frame, Pes, PesReader},
    PacketReport, Program, Transport, TS_PACKET_LEN,
};
use std::io;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Video {
    pub program: u16,
    pub pid: u16,
    pub stream_type: u8,
    /// Use this identifier on decoded frames from the corresponding segment.
    pub segment: u64,
}

#[derive(Debug)]
pub struct TimelineReport {
    pub transport: PacketReport,
    pub video: Option<Video>,
    /// Header completion can occur after the packet that began this PES.
    pub pes: Option<Pes>,
}

impl Pes {
    pub fn byte_offset(&self) -> Option<u64> {
        self.packet_index.checked_mul(TS_PACKET_LEN as u64)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocatedFrame {
    pub frame: Frame,
    pub anchor: Anchor,
    pub byte_offset: Option<u64>,
}

/// Use one complete batch from the same reader, including the reorder tail.
/// Frames must carry the originating PID and segment. No nearest-time guesses.
pub fn locate(pes: &[Pes], frames: &[Frame]) -> Vec<LocatedFrame> {
    frames
        .iter()
        .copied()
        .zip(join(pes, frames))
        .map(|(frame, anchor)| {
            let byte_offset = match anchor {
                Anchor::Packet(i) => i.checked_mul(TS_PACKET_LEN as u64),
                _ => None,
            };
            LocatedFrame {
                frame,
                anchor,
                byte_offset,
            }
        })
        .collect()
}

pub struct Timeline {
    transport: Transport,
    number: u16,
    requested_pid: Option<u16>,
    active: Option<(Program, u16, u8)>,
    reader: Option<PesReader>,
}

impl Timeline {
    /// Unknown transport continuity by default. Follow the program's single video PID.
    pub fn new(number: u16) -> io::Result<Self> {
        Self::with_transport(Transport::new()?, number, None)
    }

    /// Pass a fresh reader. A requested PID must be present as video in the PMT.
    pub fn with_transport(
        transport: Transport,
        number: u16,
        requested_pid: Option<u16>,
    ) -> io::Result<Self> {
        if number == 0
            || transport.packets_read() != 0
            || requested_pid.is_some_and(|pid| !(1..0x1fff).contains(&pid))
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected a fresh transport, nonzero program and valid video PID",
            ));
        }
        Ok(Self {
            transport,
            number,
            requested_pid,
            active: None,
            reader: None,
        })
    }

    pub fn transport(&self) -> &Transport {
        &self.transport
    }

    fn update_selection(&mut self) -> io::Result<()> {
        let program = self
            .transport
            .programs()
            .iter()
            .find(|p| p.number == self.number);
        let mut next = None;
        if let Some(p) = program {
            let mut video = p.streams.iter().copied().filter(|&(pid, kind)| {
                matches!(kind, 0x01 | 0x02 | 0x10 | 0x1b | 0x24)
                    && self.requested_pid.map_or(true, |wanted| wanted == pid)
            });
            if let Some((pid, kind)) = video.next() {
                if video.next().is_some() {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "multiple video streams, select one PID",
                    ));
                }
                next = Some((p.clone(), pid, kind));
            }
        }
        if next != self.active {
            match (&mut self.reader, &next) {
                (None, Some((_, pid, _))) => self.reader = Some(PesReader::new(*pid)?),
                (Some(r), Some((_, pid, _))) => {
                    if matches!(&self.active, Some((_,old,_)) if old==pid) {
                        r.barrier()?; // Same PID, different program snapshot.
                    }
                    r.select(*pid)?;
                }
                (Some(r), None) => r.barrier()?,
                (None, None) => {}
            }
            self.active = next;
        }
        Ok(())
    }

    /// Supply all packets exactly once, in order. Drop this reader after any error.
    pub fn push(&mut self, packet: &[u8; TS_PACKET_LEN]) -> io::Result<TimelineReport> {
        let transport = self.transport.push(packet)?;
        if transport.tables.is_some() {
            self.update_selection()?;
        }
        let mut video = None;
        let mut pes = None;
        if let (Some((p, pid, kind)), Some(r)) = (&self.active, &mut self.reader) {
            let obs = transport.packet;
            let selected = obs.pid == *pid || (p.pcr_pid != 0x1fff && obs.pid == p.pcr_pid);
            let boundary = selected
                && (obs.discontinuity
                    || obs.continuity_total.is_some()
                    || obs.transport_error_total.is_some()
                    || transport.invalid_pcr
                    || transport.clocks.iter().any(|c| {
                        c.number == p.number
                            && matches!(
                                c.reading.event,
                                Event::Backward | Event::InvalidOrder | Event::LongGap
                            )
                    }));
            pes = r.push(obs.packet_index, packet, boundary)?;
            video = Some(Video {
                program: p.number,
                pid: *pid,
                stream_type: *kind,
                segment: r.segment(),
            });
        }
        Ok(TimelineReport {
            transport,
            video,
            pes,
        })
    }
    pub fn finish(&self) -> io::Result<()> {
        if let Some(reader) = &self.reader {
            reader.finish()?;
        }
        Ok(())
    }
}

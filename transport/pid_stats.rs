//! Owned, single-reader MPEG-TS statistics. The upstream crate already provides
//! the sys dependency and TS_PACKET_LEN. No C structs cross the public API.
use crate::TS_PACKET_LEN;
use std::io::{self, ErrorKind};
use std::ptr::{self, NonNull};

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct PidTotals {
    pub packets: u64,
    pub continuity_errors: u64,
    pub pcr_samples: u64,
    pub transport_errors: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CounterContext {
    pub previous_offset: u64,
    pub previous_counter: u8,
    pub observed_counter: u8,
    /// Exact 188-byte equality with the preceding packet on this PID.
    pub identical_bytes: bool,
}

struct Previous {
    offset: u64,
    bytes: [u8; TS_PACKET_LEN],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PacketObservation {
    /// Index in the original 188-byte stream, counting all PIDs from zero.
    pub packet_index: u64,
    pub byte_offset: u64,
    pub pid: u16,
    /// Raw 27 MHz program clock before any rollover or reset handling.
    pub pcr_ticks: Option<u64>,
    /// New cumulative value on a reported continuity counter event.
    /// This alone cannot distinguish a duplicate from lost packets.
    pub continuity_total: Option<u64>,
    pub counter_context: Option<CounterContext>,
    /// New cumulative value when the transport error indicator is set.
    pub transport_error_total: Option<u64>,
    pub discontinuity: bool,
}

pub struct PidStats {
    handle: NonNull<sys::stream_statistics_s>,
    per_pid: Vec<PidTotals>,
    previous: Vec<Option<Box<Previous>>>,
    next_index: u64,
}

impl PidStats {
    pub fn new() -> io::Result<Self> {
        let per_pid = vec![PidTotals::default(); 8192];
        let previous = (0..8192).map(|_| None).collect();
        let mut handle = ptr::null_mut();
        // SAFETY: valid out parameter. Ownership transfers once on success.
        let result = unsafe { sys::pid_stats_alloc(&mut handle) };
        let handle = NonNull::new(handle)
            .filter(|_| result == 0)
            .ok_or_else(|| io::Error::other("PID statistics allocation failed"))?;
        Ok(Self {
            handle,
            per_pid,
            previous,
            next_index: 0,
        })
    }

    pub fn packets_read(&self) -> u64 {
        self.next_index
    }

    pub fn totals(&self) -> impl Iterator<Item = (u16, PidTotals)> + '_ {
        self.per_pid
            .iter()
            .copied()
            .enumerate()
            .filter(|(_, v)| v.packets != 0)
            .map(|(pid, v)| (pid as u16, v))
    }

    /// Supply complete packets in original file order, including null packets.
    /// Header errors leave the current position and counters unchanged. On an
    /// internal backend error discard the stream rather than reusing a partial map.
    pub fn push(&mut self, p: &[u8; TS_PACKET_LEN]) -> io::Result<PacketObservation> {
        let packet_index = self.next_index;
        let byte_offset = packet_index
            .checked_mul(TS_PACKET_LEN as u64)
            .ok_or_else(|| io::Error::other("packet offset overflow"))?;
        let afc = (p[3] >> 4) & 3;
        let has_flags = afc >= 2 && p[4] > 0;
        if p[0] != 0x47
            || afc == 0
            || (afc == 2 && p[4] != 183)
            || (afc == 3 && p[4] > 182)
            || (has_flags && p[4] < 7 && p[5] & 16 != 0)
        {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("invalid TS header at packet {packet_index}, byte {byte_offset}"),
            ));
        }
        // ltntstools_pid is static inline. Decode the same 13-bit field in Rust.
        let pid = u16::from_be_bytes([p[1], p[2]]) & 0x1fff;
        let row = &mut self.per_pid[pid as usize];
        let ptr = self.handle.as_ptr();
        let mut ticks = 0;
        // SAFETY: one validated 188-byte packet and a valid output pointer.
        // The C calls are synchronous. &mut self serializes all handle access.
        let (pcr_ticks, packets, cc, tei) = unsafe {
            let pcr = (sys::scr(p.as_ptr(), &mut ticks) == 0).then_some(ticks);
            sys::pid_stats_update(ptr, p.as_ptr(), 1);
            (
                pcr,
                sys::pid_stats_pid_get_packet_count(ptr, pid),
                sys::pid_stats_pid_get_cc_errors(ptr, pid),
                sys::pid_stats_pid_get_tei_errors(ptr, pid),
            )
        };
        if packets != row.packets + 1 {
            return Err(io::Error::other(format!(
                "PID {pid} count failed at byte {byte_offset}"
            )));
        }
        // Retain at most one packet for each PID. This is byte provenance, not
        // a conclusion about which program pictures are present or missing.
        let prior = &mut self.previous[pid as usize];
        let counter_context = prior
            .as_ref()
            .filter(|_| cc != row.continuity_errors)
            .map(|prev| CounterContext {
                previous_offset: prev.offset,
                previous_counter: prev.bytes[3] & 15,
                observed_counter: p[3] & 15,
                identical_bytes: prev.bytes == *p,
            });
        if let Some(last) = prior {
            last.offset = byte_offset;
            last.bytes = *p;
        } else {
            *prior = Some(Box::new(Previous {
                offset: byte_offset,
                bytes: *p,
            }));
        }
        let observation = PacketObservation {
            packet_index,
            byte_offset,
            pid,
            pcr_ticks,
            continuity_total: (cc != row.continuity_errors).then_some(cc),
            counter_context,
            transport_error_total: (tei != row.transport_errors).then_some(tei),
            discontinuity: has_flags && p[5] & 0x80 != 0,
        };
        *row = PidTotals {
            packets,
            continuity_errors: cc,
            transport_errors: tei,
            pcr_samples: row.pcr_samples + u64::from(pcr_ticks.is_some()),
        };
        self.next_index += 1;
        Ok(observation)
    }
}

impl Drop for PidStats {
    fn drop(&mut self) {
        // SAFETY: new owns the only handle and exposes only copied observations.
        unsafe { sys::pid_stats_free(self.handle.as_ptr()) };
    }
}

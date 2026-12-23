//! Owned PAT/PMT snapshots from generated libltntstools-sys bindings.
use std::{
    ffi::c_void,
    io,
    ptr::{self, NonNull},
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Program {
    pub transport_id: u16,
    pub number: u16,
    pub pmt_pid: u16,
    pub pcr_pid: u16,
    pub pat_version: u8,
    pub pmt_version: u8,
    /// Pairs of elementary PID and ISO stream_type.
    pub streams: Vec<(u16, u8)>,
    /// Type 0x86 with a CUEI registration on the program or stream.
    pub cue_pids: Vec<u16>,
}

pub(super) struct Tables {
    raw: NonNull<c_void>,
    timer: libc::time_t,
}
struct Table(NonNull<sys::pat_s>);
impl Drop for Tables {
    fn drop(&mut self) {
        unsafe { sys::streammodel_free(self.raw.as_ptr()) }
    }
}
impl Drop for Table {
    fn drop(&mut self) {
        unsafe { sys::pat_free(self.0.as_ptr()) }
    }
}
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid stream model")
}

impl Tables {
    pub(super) fn new() -> io::Result<Self> {
        let mut raw = ptr::null_mut();
        // SAFETY: fresh out pointer, no user callbacks, one owner on success.
        if unsafe { sys::streammodel_alloc(&mut raw, ptr::null_mut()) } != 0 {
            return Err(io::Error::other("model allocation failed"));
        }
        Ok(Self {
            raw: NonNull::new(raw).ok_or_else(invalid)?,
            timer: 1,
        })
    }
    pub(super) fn observe(&mut self, packet: &[u8; 188]) -> io::Result<Option<Vec<Program>>> {
        // Upstream throttles unchanged tables for 15 seconds in live mode.
        // Supply one new parser epoch per PAT start so offline recordings are
        // independent of disk speed. This private tick is never a media clock.
        if (packet[1] & 0x5f) == 0x40 && packet[2] == 0 && packet[3] & 0x10 != 0 {
            self.timer = self.timer.checked_add(16).ok_or_else(invalid)?;
        }
        let mut tick = libc::timeval {
            tv_sec: self.timer,
            tv_usec: 0,
        };
        let mut complete = 0;
        let mut scratch = *packet;
        // SAFETY: complete validated packet, live timestamp, no retained slices.
        if unsafe {
            sys::streammodel_write(
                self.raw.as_ptr(),
                scratch.as_mut_ptr(),
                1,
                &mut complete,
                &mut tick,
            )
        } != 1
        {
            return Err(invalid());
        }
        if complete == 0 {
            return Ok(None);
        }
        let mut out = ptr::null_mut();
        // SAFETY: C allocates a fresh table. Table::drop releases it on all
        // paths after success. Only copied values survive the local owner.
        if unsafe { sys::streammodel_query_model(self.raw.as_ptr(), &mut out) } != 0 {
            return Err(invalid());
        }
        let owner = Table(NonNull::new(out).ok_or_else(invalid)?);
        let pat = unsafe { owner.0.as_ref() };
        if pat.current_next_indicator == 0 {
            return Ok(None);
        }
        let mut result = Vec::new();
        for row in pat
            .programs
            .get(..pat.program_count as usize)
            .ok_or_else(invalid)?
        {
            if row.program_number == 0 {
                continue;
            }
            let pmt = &row.pmt;
            if pmt.current_next_indicator == 0 {
                return Ok(None);
            }
            if row.program_number != pmt.program_number {
                return Err(invalid());
            }
            let streams = pmt
                .streams
                .get(..pmt.stream_count as usize)
                .ok_or_else(invalid)?;
            // SAFETY: both pointers belong to this live immutable PMT snapshot.
            // The upstream classifier inspects the descriptor loops synchronously.
            let mut cue_pids = Vec::new();
            for entry in streams {
                if entry.stream_type == 0x86 && unsafe { sys::pmt_entry_is_scte35(pmt, entry) } == 1
                {
                    cue_pids.push(entry.elementary_PID as u16);
                }
            }
            cue_pids.sort_unstable();
            cue_pids.dedup();
            let mut streams: Vec<_> = streams
                .iter()
                .map(|e| (e.elementary_PID as u16, e.stream_type as u8))
                .collect();
            streams.sort_unstable();
            result.push(Program {
                transport_id: pat.transport_stream_id as u16,
                number: row.program_number as u16,
                pmt_pid: row.program_map_PID as u16,
                pcr_pid: pmt.PCR_PID as u16,
                pat_version: pat.version_number as u8,
                pmt_version: pmt.version_number as u8,
                streams,
                cue_pids,
            });
        }
        result.sort_by_key(|p| p.number);
        if result.windows(2).any(|w| w[0].number == w[1].number) {
            return Err(invalid());
        }
        Ok(Some(result))
    }
}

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
    /// Private PES elementary PIDs and their PMT signalling. Descriptor
    /// presence alone cannot establish which captions were transmitted.
    pub carriage: Vec<(u16, Signal)>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Teletext {
    pub language: String,
    pub kind: u8,
    pub magazine: u8,
    pub page: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Signal {
    Dvb(Teletext),
    Vbi(Teletext),
    Vanc,
    Smpte2038,
    AncHint,
    InvalidDvb,
    InvalidVbi,
}

impl Signal {
    pub fn fields(&self) -> (&'static str, Option<&Teletext>) {
        match self {
            Self::Dvb(page) => ("DVB", Some(page)),
            Self::Vbi(page) => ("VBI", Some(page)),
            Self::Vanc => ("VANC", None),
            Self::Smpte2038 => ("SMPTE2038", None),
            Self::AncHint => ("AncHint", None),
            Self::InvalidDvb => ("InvalidDVB", None),
            Self::InvalidVbi => ("InvalidVBI", None),
        }
    }
}

fn teletext(entry: &[u8]) -> Option<Teletext> {
    let [a, b, c, flags, bcd] = *entry else {
        return None;
    };
    let lang = [a, b, c];
    let (tens, units) = (bcd >> 4, bcd & 15);
    if !lang.iter().all(u8::is_ascii_alphabetic) || tens > 9 || units > 9 {
        return None;
    }
    Some(Teletext {
        language: std::str::from_utf8(&lang).ok()?.to_ascii_lowercase(),
        kind: flags >> 3,
        magazine: match flags & 7 {
            0 => 8,
            n => n,
        },
        page: tens * 10 + units,
    })
}

// The C teletext predicate only recognizes a single 0x56 entry. Read each
// copied descriptor while its PMT is alive to retain multi-page and VBI data.
// The C ANC predicate treats an empty 0xc4 as sufficient. Keep it distinct
// from the named registrations. None of these checks decodes OP-47 data.
fn carriage(streams: &[sys::pmt_entry_s]) -> io::Result<Vec<(u16, Signal)>> {
    let mut rows = Vec::new();
    for es in streams.iter().filter(|es| es.stream_type == 0x06) {
        if !(1..=8190).contains(&es.elementary_PID) {
            return Err(invalid());
        }
        let pid = es.elementary_PID as u16;
        let list = &es.descr_list;
        for desc in list.array.get(..list.count as usize).ok_or_else(invalid)? {
            let body = &desc.data[..usize::from(desc.len)];
            let signal = match (desc.tag, body) {
                (0x05, b"VANC") => Signal::Vanc,
                (0xc4, b"SMPTE2038") => Signal::Smpte2038,
                (0xc4, b"") => Signal::AncHint,
                (0x46 | 0x56, _) => {
                    let dvb = desc.tag == 0x56;
                    let bad = if dvb {
                        Signal::InvalidDvb
                    } else {
                        Signal::InvalidVbi
                    };
                    if body.is_empty() || body.len() % 5 != 0 {
                        rows.push((pid, bad));
                        continue;
                    }
                    for page in body.chunks_exact(5) {
                        let item = match teletext(page) {
                            Some(p) if dvb => Signal::Dvb(p),
                            Some(p) => Signal::Vbi(p),
                            None => bad.clone(),
                        };
                        rows.push((pid, item));
                    }
                    continue;
                }
                _ => continue,
            };
            rows.push((pid, signal));
        }
    }
    rows.sort_unstable();
    rows.dedup();
    Ok(rows)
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
            let carriage = carriage(streams)?;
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
                carriage,
            });
        }
        result.sort_by_key(|p| p.number);
        if result.windows(2).any(|w| w[0].number == w[1].number) {
            return Err(invalid());
        }
        Ok(Some(result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(pid: u32, descriptors: &[(u8, &[u8])]) -> sys::pmt_entry_s {
        let mut list = sys::descriptor_list_s {
            count: descriptors.len() as u32,
            array: [sys::descriptor_entry_s {
                tag: 0,
                len: 0,
                data: [0; 256],
            }; 16],
        };
        for (slot, &(tag, bytes)) in list.array.iter_mut().zip(descriptors) {
            slot.tag = tag;
            slot.len = u8::try_from(bytes.len()).unwrap();
            slot.data[..bytes.len()].copy_from_slice(bytes);
        }
        sys::pmt_entry_s {
            stream_type: 6,
            elementary_PID: pid,
            descr_list: list,
        }
    }

    #[test]
    fn pages_are_typed_and_normalized_across_descriptors() {
        let rows = carriage(&[entry(
            612,
            &[
                (0x56, b"ENG\x10\x88spa\xff\x99"),
                (0x56, b"eng\x10\x88"),
                (0x46, b"fra\x01\x00"),
            ],
        )])
        .unwrap();
        let fields: Vec<_> = rows
            .iter()
            .map(|(pid, s)| {
                let (label, page) = s.fields();
                let p = page.unwrap();
                (*pid, label, p.language.as_str(), p.kind, p.magazine, p.page)
            })
            .collect();
        assert_eq!(
            fields,
            [
                (612, "DVB", "eng", 2, 8, 88),
                (612, "DVB", "spa", 31, 7, 99),
                (612, "VBI", "fra", 0, 1, 0),
            ]
        );
    }

    #[test]
    fn invalid_lengths_language_and_bcd_preserve_other_entries() {
        let rows = carriage(&[entry(
            30,
            &[
                (0x56, b"eng\x10\x20?"),
                (0x46, b""),
                (0x56, b"en\t\x10\x99ita\x01\x01"),
                (0x46, b"eng\x11\x0a"),
            ],
        )])
        .unwrap();
        let valid = teletext(b"ita\x01\x01").unwrap();
        assert_eq!(
            rows,
            [
                (30, Signal::Dvb(valid)),
                (30, Signal::InvalidDvb),
                (30, Signal::InvalidVbi)
            ]
        );
        assert!(teletext(b"eng\x10\xa0").is_none());
        assert!(teletext(b"e\nx\x10\x30").is_none());
    }

    #[test]
    fn anc_signalling_never_implies_caption_payload() {
        let mut video = entry(32, &[(5, b"VANC"), (0x56, b"eng\x11\x14")]);
        video.stream_type = 0x1b;
        let rows = carriage(&[
            entry(40, &[(0xc4, b"SMPTE2038")]),
            video,
            entry(33, &[(5, b"VANC")]),
            entry(41, &[(0xc4, b"")]),
            entry(42, &[(0xc4, b"SMPTE"), (5, b"CUEI"), (5, b"VANC?")]),
        ])
        .unwrap();
        assert_eq!(
            rows,
            [
                (33, Signal::Vanc),
                (40, Signal::Smpte2038),
                (41, Signal::AncHint)
            ]
        );
    }

    #[test]
    fn copied_list_bounds_and_maximum_descriptor() {
        let mut es = entry(8190, &[(0x56, &b"eng\x10\x88".repeat(51))]);
        assert_eq!(carriage(&[es]).unwrap().len(), 1);
        es.descr_list.count = es.descr_list.array.len() as u32 + 1;
        assert!(carriage(&[es]).is_err());
        assert!(carriage(&[entry(8191, &[])]).is_err());
    }
}

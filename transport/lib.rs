//! Offline reader for controlled, packet-aligned MPEG-TS recordings.
#![deny(unsafe_op_in_unsafe_fn)]
pub const TS_PACKET_LEN: usize = 188;
pub mod caption_track;
pub mod cea608;
pub mod cea708;
mod dtvcc;
pub mod clock;
pub mod cues;
pub mod pid_stats;
pub mod presentation;
mod programs;
pub mod sei;
pub mod timeline;
use clock::{Pcr, ProgramClock, Reading, Span};
use pid_stats::{PacketObservation, PidStats, PidTotals};
pub use programs::Program;
use programs::Tables;
use std::{collections::BTreeMap, io};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TableEvent {
    Initial,
    Changed,
    Invalidated,
}
#[derive(Debug)]
pub struct ProgramReading {
    pub number: u16,
    pub reading: Reading,
}
#[derive(Debug)]
pub struct PacketReport {
    pub packet: PacketObservation,
    /// The snapshot, if any, took effect at this packet. Obtain it via programs().
    pub tables: Option<TableEvent>,
    pub invalid_pcr: bool,
    pub clocks: Vec<ProgramReading>,
}
pub struct Transport {
    stats: PidStats,
    tables: Tables,
    programs: Vec<Program>,
    clocks: BTreeMap<u16, ProgramClock>,
    span: Span,
}
impl Transport {
    /// Default to unknown continuity. A transport file alone cannot establish
    /// that a recorder saw every packet across a possible clock wrap.
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            stats: PidStats::new()?,
            tables: Tables::new()?,
            programs: Vec::new(),
            clocks: BTreeMap::new(),
            span: Span::Unknown,
        })
    }
    /// Use for a generated fixture or externally verified continuous capture.
    /// In-band damage and discontinuity records still break the clock segment.
    pub fn with_known_continuity() -> io::Result<Self> {
        Ok(Self {
            span: Span::Continuous,
            ..Self::new()?
        })
    }
    pub fn programs(&self) -> &[Program] {
        &self.programs
    }
    pub fn totals(&self) -> impl Iterator<Item = (u16, PidTotals)> + '_ {
        self.stats.totals()
    }
    pub fn packets_read(&self) -> u64 {
        self.stats.packets_read()
    }
    /// Push each complete 188-byte packet exactly once. Discard the reader on error.
    pub fn push(&mut self, packet: &[u8; 188]) -> io::Result<PacketReport> {
        let obs = self.stats.push(packet)?;
        let mut report = PacketReport {
            packet: obs,
            tables: None,
            invalid_pcr: false,
            clocks: Vec::new(),
        };
        let lost = obs.transport_error_total.is_some() || obs.continuity_total.is_some();
        // A gap anywhere affects the multiplex packet-distance estimator.
        if lost {
            self.clocks.clear();
        }
        let psi = obs.pid == 0 || self.programs.iter().any(|p| p.pmt_pid == obs.pid);
        if psi && (lost || obs.discontinuity) {
            self.tables = Tables::new()?;
            self.programs.clear();
            self.clocks.clear();
            report.tables = Some(TableEvent::Invalidated);
        }
        if obs.transport_error_total.is_some() {
            return Ok(report);
        }
        if let Some(next) = self.tables.observe(packet)? {
            if self.programs != next {
                report.tables = Some(if self.programs.is_empty() {
                    TableEvent::Initial
                } else {
                    TableEvent::Changed
                });
                // Never extend a rate through a table change. If only the PCR PID
                // changed, keep the previous anchor solely to signal PidChange.
                self.clocks.retain(|number, _| {
                    let old = self.programs.iter().find(|p| p.number == *number);
                    let new = next.iter().find(|p| p.number == *number);
                    matches!((old,new),(Some(a),Some(b)) if a==b ||
                        (a.transport_id==b.transport_id && a.pcr_pid!=b.pcr_pid))
                });
                self.programs = next;
            }
        }
        let sample = obs.pcr_ticks.and_then(|raw| {
            Pcr::decode(packet[6..12].try_into().unwrap()).filter(|p| p.ticks() == raw)
        });
        report.invalid_pcr = obs.pcr_ticks.is_some() && sample.is_none();
        for p in self
            .programs
            .iter()
            .filter(|p| p.pcr_pid == obs.pid && obs.pid != 0x1fff)
        {
            let clock = self.clocks.entry(p.number).or_default();
            if let Some(pcr) = sample {
                let span = if obs.discontinuity {
                    Span::Discontinuity
                } else {
                    self.span
                };
                if let Some(reading) = clock.push(obs.pid, obs.packet_index, pcr, span) {
                    report.clocks.push(ProgramReading {
                        number: p.number,
                        reading,
                    });
                }
            } else if report.invalid_pcr || obs.discontinuity {
                clock.invalidate();
            }
        }
        Ok(report)
    }
}

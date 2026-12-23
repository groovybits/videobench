//! End-of-file packet rates. Each program supplies an independent PCR
//! timebase for the *entire* multiplex, including PSI, null and other services.
use bench_transport::{
    clock::{Reading, HZ},
    PacketReport, TS_PACKET_LEN,
};
use std::{
    collections::BTreeMap,
    io::{self, Write},
};

const BITS_PER_TICK_SECOND: u128 = TS_PACKET_LEN as u128 * 8 * HZ as u128;
const UNSEEN: u16 = u16::MAX;

struct Window {
    pcr_pid: u16,
    // The clock engine can keep ticking across a change unrelated to this
    // program. Our narrower window must also start after that change.
    segment: u64,
    start: u64,
    start_ticks: u128,
    start_samples: u64,
    before: Vec<u64>,
    end: u64,
    ticks: u128,
    after: Vec<u64>,
}
impl Window {
    fn new(pid: u16, index: u64, c: Reading, counts: &[u64]) -> Self {
        Self {
            pcr_pid: pid,
            segment: c.first_packet,
            start: index,
            start_ticks: c.elapsed_ticks,
            start_samples: c.samples,
            before: counts.to_vec(),
            end: index,
            ticks: 0,
            after: Vec::new(),
        }
    }
}

/// Each packet increments one slot. Copies happen only at clock observations,
/// with at most two snapshots of the PIDs seen so far per active program.
pub(crate) struct PidRates {
    slots: Vec<u16>,
    pids: Vec<u16>,
    counts: Vec<u64>,
    windows: BTreeMap<u16, Window>,
}

impl PidRates {
    pub(crate) fn new() -> Self {
        Self {
            slots: vec![UNSEEN; 8192],
            pids: Vec::new(),
            counts: Vec::new(),
            windows: BTreeMap::new(),
        }
    }

    pub(crate) fn observe(&mut self, report: &PacketReport) {
        let p = report.packet;
        let slot = &mut self.slots[p.pid as usize];
        if *slot == UNSEEN {
            *slot = self.pids.len() as u16;
            self.pids.push(p.pid);
            self.counts.push(0);
        }
        self.counts[*slot as usize] += 1;
        // Even a disruption on another service can affect the mux denominator.
        if report.tables.is_some()
            || p.discontinuity
            || report.invalid_pcr
            || p.transport_error_total.is_some()
            || p.continuity_total.is_some()
        {
            self.windows.clear();
        }
        for event in &report.clocks {
            let c = event.reading;
            let entry = self
                .windows
                .entry(event.number)
                .or_insert_with(|| Window::new(p.pid, p.packet_index, c, &self.counts));
            if entry.segment != c.first_packet || entry.pcr_pid != p.pid {
                *entry = Window::new(p.pid, p.packet_index, c, &self.counts);
            }
            if c.mux_bps.is_some() && c.samples.saturating_sub(entry.start_samples) >= 2 {
                entry.end = p.packet_index;
                entry.ticks = c.elapsed_ticks - entry.start_ticks;
                entry.after.clone_from(&self.counts);
            }
        }
    }

    pub(crate) fn write(&self, mut out: impl Write) -> io::Result<()> {
        for (&program, w) in &self.windows {
            if w.ticks == 0 {
                continue;
            }
            // Snapshots include their own PCR packet. Subtracting the start
            // counts gives the half-open interval (first PCR, last PCR].
            let mut rows = Vec::new();
            let mut packets = 0u64;
            let mut floors = 0u128;
            for (i, &total) in w.after.iter().enumerate() {
                let count = total - w.before.get(i).copied().unwrap_or(0);
                if count == 0 {
                    continue;
                }
                let numerator = u128::from(count) * BITS_PER_TICK_SECOND;
                rows.push((
                    self.pids[i],
                    count,
                    numerator / w.ticks,
                    numerator % w.ticks,
                ));
                floors += numerator / w.ticks;
                packets += count;
            }
            if packets != w.end - w.start {
                return Err(io::Error::other("incomplete PCR window"));
            }
            // Largest-remainder rounding in whole bits/s, tied by PID. Rates
            // then sum to exactly the rounded rate for this program's window.
            let mux = (u128::from(packets) * BITS_PER_TICK_SECOND + w.ticks / 2) / w.ticks;
            rows.sort_unstable_by_key(|&(pid, _, _, rem)| (std::cmp::Reverse(rem), pid));
            for item in rows.iter_mut().take((mux - floors) as usize) {
                item.2 += 1;
            }
            rows.sort_unstable_by_key(|r| r.0);
            for (pid, count, rate, _) in rows {
                writeln!(
                    out,
                    "pid_rate\t{}\t{}\t{}\t{program}\t{pid}\t{}\t{}\t{count}\t{rate}",
                    w.end,
                    w.end * TS_PACKET_LEN as u64,
                    w.pcr_pid,
                    w.start,
                    w.ticks
                )?;
            }
        }
        Ok(())
    }
}

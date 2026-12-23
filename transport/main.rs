//! Plain, tab-separated transport events for integration checks.
mod pid_rates;
use bench_transport::Transport;
use std::{
    fs::File,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let first = args.next().ok_or("provide a TS file")?;
    let trusted = first == "--known-continuous";
    let input = if trusted {
        args.next().ok_or("provide a TS file")?
    } else {
        first
    };
    if args.next().is_some() {
        return Err("unexpected arguments".into());
    }
    let mut reader = BufReader::new(File::open(input)?);
    let mut out = BufWriter::new(io::stdout().lock());
    let mut tr = if trusted {
        Transport::with_known_continuity()?
    } else {
        Transport::new()?
    };
    let mut rates = trusted.then(pid_rates::PidRates::new);
    while !reader.fill_buf()?.is_empty() {
        let mut data = [0u8; 188];
        reader.read_exact(&mut data).map_err(|e| {
            io::Error::new(
                e.kind(),
                format!(
                    "incomplete packet {} at byte {}",
                    tr.packets_read(),
                    tr.packets_read() * 188
                ),
            )
        })?;
        let report = tr.push(&data)?;
        if let Some(rates) = &mut rates {
            rates.observe(&report);
        }
        let obs = report.packet;
        let (index, offset, pid) = (obs.packet_index, obs.byte_offset, obs.pid);
        if let Some(kind) = report.tables {
            writeln!(
                out,
                "table\t{index}\t{offset}\t{pid}\t{kind:?}\t{}",
                tr.programs().len()
            )?;
            for p in tr.programs() {
                write!(
                    out,
                    "program\t{index}\t{offset}\t{pid}\t{}\t{}\t{}\t{}\t{}\t{}",
                    p.transport_id, p.number, p.pmt_pid, p.pcr_pid, p.pat_version, p.pmt_version
                )?;
                for (es, kind) in &p.streams {
                    write!(out, "\t{es}/{kind}")?;
                }
                writeln!(out)?;
            }
        }
        for (kind, n) in [
            ("cc", obs.continuity_total),
            ("tei", obs.transport_error_total),
            ("discontinuity", obs.discontinuity.then_some(1)),
            ("invalid_pcr", report.invalid_pcr.then_some(1)),
        ] {
            if let Some(value) = n {
                writeln!(out, "{kind}\t{index}\t{offset}\t{pid}\t{value}")?;
            }
        }
        if let Some(prior) = obs.counter_context {
            writeln!(
                out,
                "previous\t{index}\t{offset}\t{pid}\t{}\t{}\t{}\t{}",
                prior.previous_offset,
                prior.previous_counter,
                prior.observed_counter,
                u8::from(prior.identical_bytes)
            )?;
        }
        if let Some(raw) = obs.pcr_ticks {
            writeln!(out, "pcr\t{index}\t{offset}\t{pid}\t{raw}")?;
            for r in report.clocks {
                let c = r.reading;
                let rate = c.mux_bps.map_or_else(|| "-".into(), |n| n.to_string());
                writeln!(
                    out,
                    "clock\t{index}\t{offset}\t{pid}\t{}\t{:?}\t{}\t{}\t{}\t{rate}",
                    r.number, c.event, c.first_packet, c.samples, c.elapsed_ticks
                )?;
            }
        }
    }
    if tr.packets_read() == 0 {
        return Err("empty transport".into());
    }
    for (pid, row) in tr.totals() {
        writeln!(
            out,
            "pid\t{pid}\t{}\t{}\t{}\t{}",
            row.packets, row.continuity_errors, row.pcr_samples, row.transport_errors
        )?;
    }
    if let Some(rates) = rates {
        rates.write(&mut out)?;
    }
    out.flush()?;
    Ok(())
}

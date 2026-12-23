//! Plain, tab-separated transport events for integration checks.
mod pid_rates;
use bench_transport::{
    cues::{CueReader, Descriptor, Observation},
    Transport,
};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
};
fn optional(n: Option<impl ToString>) -> String {
    n.map_or_else(|| "-".into(), |v| v.to_string())
}

fn write_cue(out: &mut impl Write, entry: Observation) -> io::Result<()> {
    let Observation {
        first,
        last,
        program,
        pid,
        cue,
    } = entry;
    let offset = first * 188;
    match cue {
        Err(reason) => writeln!(
            out,
            "cue_error\t{first}\t{offset}\t{pid}\t{program}\t{last}\t{reason}"
        ),
        Ok(c) => {
            writeln!(
                out,
                "cue\t{first}\t{offset}\t{pid}\t{program}\t{last}\t{:?}\t{}\t{}\t{}\t{}\t{}\t{}",
                c.kind,
                optional(c.event_id),
                optional(c.raw_pts),
                c.adjustment,
                optional(c.adjusted_pts()),
                optional(c.duration),
                optional(c.auto_return.map(u8::from))
            )?;
            for (ordinal, d) in c.descriptors.iter().enumerate() {
                let (tag, status, id) = match d {
                    Descriptor::Segment(s) => (2, "Segment", Some(s.event_id)),
                    Descriptor::Cancel(id) => (2, "Cancel", Some(*id)),
                    Descriptor::Unsupported(tag) => (*tag, "Unsupported", None),
                    Descriptor::Components => (2, "Components", None),
                    Descriptor::Length => (2, "Length", None),
                    Descriptor::Identifier => (2, "Identifier", None),
                };
                write!(
                    out,
                    "cue_descriptor\t{first}\t{offset}\t{pid}\t{program}\t{last}\t{ordinal}\t{tag}\t{status}\t{}",
                    optional(id)
                )?;
                if let Descriptor::Segment(s) = d {
                    writeln!(
                        out,
                        "\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
                        s.type_id,
                        optional(s.duration),
                        s.number,
                        s.expected,
                        optional(s.sub.map(|v| v.0)),
                        optional(s.sub.map(|v| v.1)),
                        s.upid_type,
                        s.upid_length
                    )?;
                } else {
                    writeln!(out, "\t-\t-\t-\t-\t-\t-\t-\t-")?;
                }
            }
            Ok(())
        }
    }
}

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
    let mut cues = CueReader::default();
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
        for entry in cues.push(&data, &report, tr.programs()) {
            write_cue(&mut out, entry)?;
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
                // The packet locates the snapshot. The signalled elementary
                // PID may have no actual packets in this recording.
                for (es, signal) in &p.carriage {
                    let (label, page) = signal.fields();
                    write!(
                        out,
                        "carriage\t{index}\t{offset}\t{es}\t{}\t{label}",
                        p.number
                    )?;
                    if let Some(page) = page {
                        writeln!(
                            out,
                            "\t{}\t{}\t{}\t{}",
                            page.language, page.kind, page.magazine, page.page
                        )?;
                    } else {
                        writeln!(out, "\t-\t-\t-\t-")?;
                    }
                }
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
    for entry in cues.finish() {
        write_cue(&mut out, entry)?;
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

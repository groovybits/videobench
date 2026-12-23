//! Print recorded metadata evidence for a selected program, without payloads.
use bench_transport::{sei, timeline, Transport};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let mut input = BufReader::new(File::open(args.next().ok_or("provide recording.ts")?)?);
    let number = args.next().ok_or("provide program")?.parse()?;
    let pid = args.next().map(|p| p.parse()).transpose()?;
    if args.next().is_some() {
        return Err("unexpected arguments".into());
    }
    let mut timeline = timeline::Timeline::with_transport(Transport::new()?, number, pid)?;
    let mut sei = sei::Reader::default();
    let mut packet = [0; 188];
    let mut out = BufWriter::new(io::stdout().lock());
    let mut selected = false;
    let mut emit = |rows: Vec<sei::Event>| -> io::Result<()> {
        for e in rows {
            let p = e.pes;
            let pts = p.pts_90k.map_or_else(|| "-".to_owned(), |t| t.to_string());
            writeln!(
                out,
                "sei\t{}\t{}\t{number}\t{}\t{}\t{}\t{pts}\t{:?}\t{}\t{}\t{:?}",
                e.packet_index,
                e.byte_offset,
                p.pid,
                p.segment,
                p.packet_index,
                e.nal,
                e.payload_type,
                e.payload_size,
                e.kind
            )?;
        }
        Ok(())
    };
    while !input.fill_buf()?.is_empty() {
        input.read_exact(&mut packet)?;
        let r = timeline.push(&packet)?;
        selected |= r
            .video
            .is_some_and(|v| matches!(v.stream_type, 0x1b | 0x24))
            && r.pes.is_some();
        emit(sei.push(&packet, &r)?)?;
    }
    timeline.finish()?;
    if !selected {
        return Err("no selected AVC or HEVC video PES".into());
    }
    emit(sei.finish()?)?;
    out.flush()?;
    Ok(())
}

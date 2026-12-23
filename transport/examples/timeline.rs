//! Input rows on stdin are SEGMENT PID PTS_90K, one per displayed frame.
//! A dash in the final column denotes an unavailable timestamp.
use bench_transport::{
    presentation::{Anchor, Frame},
    timeline::{locate, Timeline},
    Transport, TS_PACKET_LEN,
};
use std::{
    fs::File,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let mut input = BufReader::new(File::open(args.next().ok_or("provide recording.ts")?)?);
    let number = args.next().ok_or("provide a program number")?.parse()?;
    let pid = args.next().map(|s| s.parse()).transpose()?;
    if args.next().is_some() {
        return Err("unexpected arguments".into());
    }
    let mut tr = Timeline::with_transport(Transport::new()?, number, pid)?;
    let mut out = BufWriter::new(io::stdout().lock());
    let mut packet = [0; TS_PACKET_LEN];
    let mut pes = Vec::new();
    let mut active = None;
    while !input.fill_buf()?.is_empty() {
        input.read_exact(&mut packet)?;
        let r = tr.push(&packet)?;
        if r.video != active {
            let offset = r.transport.packet.byte_offset;
            if let Some(v) = r.video {
                writeln!(
                    out,
                    "video\t{offset}\t{}\t{}\t{}\t{}",
                    v.program, v.pid, v.stream_type, v.segment
                )?;
            } else {
                writeln!(out, "inactive\t{offset}")?;
            }
            active = r.video;
        }
        if let Some(p) = r.pes {
            let dts = p.dts_90k.map_or_else(|| "-".into(), |v| v.to_string());
            let pts = p.pts_90k.map_or_else(|| "-".into(), |v| v.to_string());
            writeln!(
                out,
                "pes\t{}\t{}\t{}\t{}\t{pts}\t{dts}",
                p.segment,
                p.pid,
                p.packet_index,
                p.byte_offset().ok_or("offset overflow")?
            )?;
            pes.push(p);
        }
    }
    tr.finish()?;
    if pes.is_empty() {
        return Err("no selected video PES found".into());
    }
    let mut frames = Vec::new();
    for (index, line) in io::stdin().lock().lines().enumerate() {
        let line = line?;
        let fields: Vec<_> = line.split_whitespace().collect();
        let [segment, pid, t] = fields.as_slice() else {
            return Err("expected SEGMENT PID PTS_90K".into());
        };
        let pts_90k = if *t == "-" { None } else { Some(t.parse()?) };
        frames.push(Frame {
            pid: pid.parse()?,
            segment: segment.parse()?,
            pts_90k,
            index: index as u64,
        });
    }
    for f in locate(&pes, &frames) {
        match f.anchor {
            Anchor::Packet(i) => writeln!(
                out,
                "frame\t{}\t{i}\t{}",
                f.frame.index,
                f.byte_offset.ok_or("offset overflow")?
            )?,
            a => writeln!(out, "unresolved\t{}\t{a:?}", f.frame.index)?,
        }
    }
    out.flush()?;
    Ok(())
}

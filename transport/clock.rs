//! One selected program clock per reader. Feed PCR observations in original
//! 188-byte packet order, counting all PIDs including null packets.
pub const HZ: u64 = 27_000_000;
pub const MODULUS: u64 = (1u64 << 33) * 300;
// A conservative local confidence bound. A longer interval starts a new
// observation segment, without classifying the recording as non-conformant.
const MAX_STEP: u64 = HZ / 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pcr(u64);

impl Pcr {
    pub fn from_fields(base: u64, extension: u16) -> Option<Self> {
        if base >= 1 << 33 || extension >= 300 {
            return None;
        }
        Some(Self(base * 300 + u64::from(extension)))
    }
    /// Use only after validating the packet, adaptation length and PCR_flag.
    /// A combined tick count alone cannot detect an illegal extension.
    pub fn decode(bytes: [u8; 6]) -> Option<Self> {
        let [a, b, c, d, e, f] = bytes;
        if e & 0x7e != 0x7e {
            return None;
        }
        let base = (u64::from(u32::from_be_bytes([a, b, c, d])) << 1) | u64::from(e >> 7);
        Self::from_fields(base, u16::from_be_bytes([e & 1, f]))
    }
    pub fn ticks(self) -> u64 {
        self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Span {
    /// Caller can vouch for the uninterrupted span since the last valid PCR.
    Continuous,
    Unknown,
    Discontinuity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    First,
    PidChange,
    Discontinuity,
    Unknown,
    InvalidOrder,
    Repeat,
    Backward,
    LongGap,
    Wrap,
    Forward,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reading {
    pub event: Event,
    pub first_packet: u64,
    pub elapsed_ticks: u128,
    pub samples: u64,
    pub mux_bps: Option<u64>,
}

#[derive(Debug, Default)]
pub struct ProgramClock {
    previous: Option<(u16, u64, Pcr, Reading)>,
}

impl ProgramClock {
    /// Forget both anchors when a PCR is malformed or a discontinuity occurs
    /// without a PCR. An invalid sample must never bridge two rate windows.
    pub fn invalidate(&mut self) {
        self.previous = None;
    }

    pub fn push(&mut self, pid: u16, index: u64, pcr: Pcr, span: Span) -> Option<Reading> {
        if pid >= 0x1fff {
            self.invalidate();
            return None;
        }
        let mut reading = Reading {
            event: Event::First,
            first_packet: index,
            elapsed_ticks: 0,
            samples: 1,
            mux_bps: None,
        };
        reading.event = match (span, self.previous) {
            (Span::Discontinuity, _) => Event::Discontinuity,
            (_, None) => Event::First,
            (_, Some((old, _, _, _))) if old != pid => Event::PidChange,
            (Span::Unknown, _) => Event::Unknown,
            (_, Some((_, prior, _, _))) if prior >= index => Event::InvalidOrder,
            (_, Some((_, _, last, _))) if last == pcr => Event::Repeat,
            (_, Some((_, _, last, previous))) => {
                let step = (pcr.ticks() + MODULUS - last.ticks()) % MODULUS;
                let lower = pcr.ticks() < last.ticks();
                if step > MAX_STEP {
                    if lower {
                        Event::Backward
                    } else {
                        Event::LongGap
                    }
                } else {
                    // A valid wrap must be both near the boundary and short.
                    reading.first_packet = previous.first_packet;
                    reading.elapsed_ticks = previous.elapsed_ticks + u128::from(step);
                    reading.samples = previous.samples.saturating_add(1);
                    // Conservative cumulative mean over at least two intervals.
                    // Rate includes every TS packet. It excludes outer framing.
                    if reading.samples >= 3 {
                        let numerator =
                            u128::from(index - reading.first_packet) * 188 * 8 * u128::from(HZ);
                        reading.mux_bps = u64::try_from(
                            (numerator + reading.elapsed_ticks / 2) / reading.elapsed_ticks,
                        )
                        .ok();
                    }
                    if lower {
                        Event::Wrap
                    } else {
                        Event::Forward
                    }
                }
            }
        };
        self.previous = Some((pid, index, pcr, reading));
        Some(reading)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(n: u64) -> Pcr {
        Pcr::from_fields(n / 300, (n % 300) as u16).unwrap()
    }
    #[test]
    fn validate_fields_and_reserved_bits() {
        assert_eq!(
            Pcr::decode([255, 255, 255, 255, 255, 43]),
            Some(p(MODULUS - 1))
        );
        assert_eq!(Pcr::decode([0, 0, 0, 0, 126, 0]), Some(p(0)));
        assert!(Pcr::decode([0, 0, 0, 0, 127, 44]).is_none()); // extension 300
        assert!(Pcr::decode([0; 6]).is_none());
        assert!(Pcr::from_fields(1 << 33, 0).is_none());
    }
    #[test]
    fn short_wrap_and_rate() {
        let mut c = ProgramClock::default();
        let step = 338_400; // 10 TS packets at 1,200,000 b/s
        c.push(480, 3, p(MODULUS - step + 9), Span::Continuous)
            .unwrap();
        let w = c.push(480, 13, p(9), Span::Continuous).unwrap();
        assert_eq!(
            (w.event, w.elapsed_ticks, w.mux_bps),
            (Event::Wrap, step as u128, None)
        );
        let r = c.push(480, 23, p(step + 9), Span::Continuous).unwrap();
        assert_eq!(
            (r.first_packet, r.elapsed_ticks, r.mux_bps),
            (3, 676_800, Some(1_200_000))
        );
    }
    #[test]
    fn segment_barriers() {
        for (pid, index, raw, span, event) in [
            (480, 30, 1, Span::Continuous, Event::Backward),
            (480, 30, 42, Span::Continuous, Event::Repeat),
            (480, 30, MAX_STEP + 43, Span::Continuous, Event::LongGap),
            (481, 30, 43, Span::Continuous, Event::PidChange),
            (480, 30, 43, Span::Unknown, Event::Unknown),
            (480, 20, 43, Span::Continuous, Event::InvalidOrder),
            (480, 30, 1, Span::Discontinuity, Event::Discontinuity),
        ] {
            let mut c = ProgramClock::default();
            c.push(480, 10, p(40), Span::Continuous);
            c.push(480, 20, p(42), Span::Continuous);
            let n = c.push(pid, index, p(raw), span).unwrap();
            assert_eq!(
                (n.event, n.elapsed_ticks, n.samples, n.mux_bps),
                (event, 0, 1, None)
            );
            let after = c
                .push(pid, index + 1, p(raw + 1), Span::Continuous)
                .unwrap();
            assert_eq!(
                (after.first_packet, after.elapsed_ticks, after.mux_bps),
                (index, 1, None)
            );
        }
    }
    #[test]
    fn near_wrap_reset_and_missing_samples() {
        let mut c = ProgramClock::default();
        c.push(33, 1, p(MODULUS - 3), Span::Continuous);
        let n = c.push(33, 2, p(0), Span::Discontinuity).unwrap();
        assert_eq!((n.event, n.elapsed_ticks), (Event::Discontinuity, 0));
        c.invalidate();
        assert_eq!(
            c.push(33, 3, p(1), Span::Continuous).unwrap().event,
            Event::First
        );
        assert!(c.push(0x1fff, 4, p(2), Span::Continuous).is_none());
        assert_eq!(
            c.push(33, 5, p(3), Span::Continuous).unwrap().event,
            Event::First
        );
    }
}

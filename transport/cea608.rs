//! CEA-608 caption screens. Supply pairs in presentation order, and start a new
//! decoder at each discontinuity. Timing and cue history belong to the caller.
//! Text services, XDS, alarm, flash and background attributes are not rendered.

const HEIGHT: usize = 15;
const WIDTH: usize = 32;
type Line = [(char, u8); WIDTH];
const BLANK: Line = [('\0', 0); WIDTH];

#[derive(Default)]
pub struct Decoder {
    screens: [Screen; 4],
    active: [usize; 2],
    previous: [Option<(u8, u8)>; 2],
    xds: bool,
    errors: u32,
}

impl Decoder {
    /// Count bytes failing odd parity. Drop the entire affected pair, including
    /// any command that could change the displayed screen or active channel.
    pub fn parity_errors(&self) -> u32 {
        self.errors
    }

    /// A validated cc_data pair of type 0 (CC1/2) or 1 (CC3/4), parity intact.
    pub fn push(&mut self, field: u8, a: u8, b: u8) {
        let f = field as usize;
        if f > 1 {
            return;
        }
        let bad = (a.count_ones() % 2 == 0) as u32 + (b.count_ones() % 2 == 0) as u32;
        if bad != 0 {
            self.errors = self.errors.saturating_add(bad);
            self.previous[f] = None;
            return;
        }

        let (a, b) = (a & 127, b & 127);
        let prior = self.previous[f].take();
        if f == 1 && (1..=15).contains(&a) {
            self.xds = a != 15;
            return;
        }
        if (0x10..=0x1f).contains(&a) {
            // Reserved pairs must not reroute the following text or end XDS.
            let code = a & 0x17;
            if !matches!((code, b),
                (0x10, 0x20..=0x2f | 0x40..=0x5f)
                | (0x11..=0x17, 0x40..=0x7f)
                | (0x11..=0x13, 0x20..=0x3f)
                | (0x14 | 0x15, 0x20..=0x2f)
                | (0x17, 0x21..=0x23 | 0x2d..=0x2f)
            ) {
                return;
            }
            if f == 1 {
                self.xds = false;
            }
            // Discard one retransmission. Four copies mean two commands.
            if prior == Some((a, b)) {
                return;
            }
            self.previous[f] = Some((a, b));
            self.active[f] = usize::from(a & 8 != 0);
            self.screens[2 * f + self.active[f]].command(code, b);
        } else if a >= 0x20 && !(f == 1 && self.xds) {
            let screen = &mut self.screens[2 * f + self.active[f]];
            screen.write(basic(a));
            if b >= 0x20 {
                screen.write(basic(b));
            }
        }
    }

    /// CC1 through CC4. Runs use zero-based row and column, foreground 0..6
    /// or white italics (7), bit 3 for underline, and the visible text.
    pub fn rows(&self, service: u8) -> Vec<(u8, u8, u8, String)> {
        let mut out = Vec::new();
        let Some(screen) = self.screens.get(service.wrapping_sub(1) as usize) else {
            return out;
        };
        for (r, line) in screen.shown.iter().enumerate() {
            let mut c = 0;
            while c < WIDTH {
                let (ch, style) = line[c];
                if ch == '\0' || ch == ' ' {
                    c += 1;
                    continue;
                }
                let start = c;
                while c < WIDTH && line[c].0 != '\0' && line[c].1 == style {
                    c += 1;
                }
                let mut text: String = line[start..c].iter().map(|cell| cell.0).collect();
                text.truncate(text.trim_end().len());
                out.push((r as u8, start as u8, style, text));
            }
        }
        out
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Pop,
    Paint,
    Roll(usize),
    Text,
}

struct Screen {
    shown: [Line; HEIGHT],
    hidden: [Line; HEIGHT],
    mode: Mode,
    row: usize,
    col: usize,
    style: u8,
}

impl Default for Screen {
    fn default() -> Self {
        Self {
            shown: [BLANK; HEIGHT],
            hidden: [BLANK; HEIGHT],
            mode: Mode::Pop,
            row: HEIGHT - 1,
            col: 0,
            style: 0,
        }
    }
}

impl Screen {
    fn line(&mut self) -> &mut Line {
        if self.mode == Mode::Pop {
            &mut self.hidden[self.row]
        } else {
            &mut self.shown[self.row]
        }
    }

    fn write(&mut self, ch: char) {
        if self.mode != Mode::Text && self.col < WIDTH {
            let col = self.col;
            self.line()[col] = (ch, self.style);
            self.col += 1;
        }
    }

    // Keep the bottom of the window anchored on a roll depth or PAC change.
    fn roll(&mut self, depth: usize, base: usize) {
        let base = base.max(depth - 1);
        if let Mode::Roll(old) = self.mode {
            if depth == old && base == self.row {
                return;
            }
            let keep = depth.min(old);
            let start = base + 1 - keep;
            self.shown
                .copy_within(self.row + 1 - keep..=self.row, start);
            self.shown[..start].fill(BLANK);
            self.shown[base + 1..].fill(BLANK);
        } else {
            self.shown.fill(BLANK);
            self.hidden.fill(BLANK);
            self.col = 0;
            self.style = 0;
        }
        self.row = base;
        self.mode = Mode::Roll(depth);
    }

    fn pac(&mut self, a: u8, b: u8) {
        // Preamble address codes select a row and either a colour or indent.
        const ROWS: [usize; 16] = [10, HEIGHT, 0, 1, 2, 3, 11, 12, 13, 14, 4, 5, 6, 7, 8, 9];
        let row = ROWS[((a & 7) * 2 + ((b >> 5) & 1)) as usize];
        if row == HEIGHT {
            return;
        }
        if let Mode::Roll(depth) = self.mode {
            self.roll(depth, row);
        } else {
            self.row = row;
        }
        self.col = if b & 16 == 0 {
            0
        } else {
            (b & 14) as usize * 2
        };
        self.style = style(b);
    }

    fn command(&mut self, a: u8, b: u8) {
        match (a, b) {
            (0x14 | 0x15, 0x20) => self.mode = Mode::Pop,
            (0x14 | 0x15, 0x25..=0x27) => {
                let base = if matches!(self.mode, Mode::Roll(_)) {
                    self.row
                } else {
                    HEIGHT - 1
                };
                self.roll((b - 0x23) as usize, base);
            }
            (0x14 | 0x15, 0x29) => self.mode = Mode::Paint,
            (0x14 | 0x15, 0x2a | 0x2b) => self.mode = Mode::Text,
            (0x14 | 0x15, 0x2c) => self.shown.fill(BLANK),
            (0x14 | 0x15, 0x2e) => self.hidden.fill(BLANK),
            (0x14 | 0x15, 0x2f) => {
                std::mem::swap(&mut self.shown, &mut self.hidden);
                self.mode = Mode::Pop;
            }
            _ if self.mode == Mode::Text => {}
            (0x14 | 0x15, 0x21) if self.col > 0 => {
                self.col -= 1;
                let col = self.col;
                self.line()[col] = BLANK[col];
            }
            (0x14 | 0x15, 0x24) => {
                let col = self.col;
                self.line()[col..].fill(BLANK[0]);
            }
            (0x14 | 0x15, 0x2d) => {
                if let Mode::Roll(depth) = self.mode {
                    let top = self.row + 1 - depth;
                    self.shown.copy_within(top + 1..=self.row, top);
                    self.shown[self.row] = BLANK;
                    self.col = 0;
                    self.style = 0;
                }
            }
            (_, 0x40..=0x7f) => self.pac(a, b),
            (0x17, 0x21..=0x23) => self.col = (self.col + (b & 3) as usize).min(WIDTH),
            (0x11, 0x20..=0x2f) => {
                self.style = style(b);
                self.write(' ');
            }
            (0x11, 0x30..=0x3f) => self.write(
                "®°½¿™¢£♪à\0èâêîôû"
                    .chars()
                    .nth((b - 0x30) as usize)
                    .unwrap(),
            ),
            (0x12 | 0x13, 0x20..=0x3f) => {
                // Extended glyphs replace their preceding basic fallback.
                const EXT: [&str; 2] = [
                    "ÁÉÓÚÜü´¡*‘-©℠·“”ÀÂÇÈÊËëÎÏïÔÙùÛ«»",
                    "ÃãÍÌìÒòÕõ{}\\^_|~ÄäÖöß¥¤¦ÅåØø┌┐└┘",
                ];
                self.col = self.col.saturating_sub(1);
                self.write(
                    EXT[(a & 1) as usize]
                        .chars()
                        .nth((b - 0x20) as usize)
                        .unwrap(),
                );
            }
            _ => {}
        }
    }
}

fn style(b: u8) -> u8 {
    ((b & 1) << 3) | if b & 16 == 0 { (b >> 1) & 7 } else { 0 }
}

fn basic(byte: u8) -> char {
    match byte {
        0x27 => '’',
        0x2a => 'á',
        0x5c => 'é',
        0x5e => 'í',
        0x5f => 'ó',
        0x60 => 'ú',
        0x7b => 'ç',
        0x7c => '÷',
        0x7d => 'Ñ',
        0x7e => 'ñ',
        0x7f => '█',
        _ => byte as char,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn odd(x: u8) -> u8 {
        if x.count_ones() % 2 == 0 {
            x | 128
        } else {
            x
        }
    }

    fn send(dec: &mut Decoder, field: u8, pairs: &[(u8, u8)]) {
        for &(a, b) in pairs {
            dec.push(field, odd(a), odd(b));
        }
    }

    #[test]
    fn pop_on_swaps_once_per_command_pair_and_preserves_printable_repeats() {
        let mut d = Decoder::default();
        let eoc = (0x14, 0x2f);
        send(
            &mut d,
            0,
            &[(0x14, 0x20), (0x11, 0x40), (b'H', b'A'), (b'H', b'A')],
        );
        assert!(d.rows(1).is_empty());
        send(&mut d, 0, &[eoc, eoc]);
        let text = vec![(0, 0, 0, "HAHA".into())];
        assert_eq!(d.rows(1), text);
        send(&mut d, 0, &[eoc, eoc]);
        assert!(d.rows(1).is_empty());
        send(&mut d, 0, &[eoc, (0x14, 0x2e)]);
        assert_eq!(d.rows(1), text);
        send(&mut d, 0, &[(0x14, 0x2c), eoc]);
        assert!(d.rows(1).is_empty());
    }

    #[test]
    fn roll_up_scrolls_moves_and_shrinks_anchored_to_base() {
        for depth in 2..=4 {
            let mut d = Decoder::default();
            send(
                &mut d,
                0,
                &[(0x14, 0x29), (b'O', b'K'), (0x14, 0x23 + depth)],
            );
            assert!(d.rows(1).is_empty());
            let cr = (0x14, 0x2d);
            for letter in b'A'..b'A' + depth {
                send(&mut d, 0, &[(letter, 0), cr, cr]);
            }
            send(&mut d, 0, &[(b'Z', 0), (0x10, 0x40)]);
            let rows = d.rows(1);
            assert_eq!(rows.len(), depth as usize);
            assert_eq!(rows[0], (11 - depth, 0, 0, "B".into()));
            assert_eq!(rows.last().unwrap(), &(10, 0, 0, "Z".into()));
            send(&mut d, 0, &[(0x14, 0x25)]);
            assert_eq!(d.rows(1), rows[rows.len() - 2..]);
        }
    }

    #[test]
    fn paint_on_position_style_and_editing() {
        let mut d = Decoder::default();
        send(
            &mut d,
            0,
            &[
                (0x14, 0x29),
                (0x11, 0x55),
                (0x17, 0x22),
                (b'A', b'B'),
                (0x11, 0x29),
                (b'C', b'D'),
                (0x14, 0x21),
            ],
        );
        assert_eq!(
            d.rows(1),
            vec![(0, 10, 8, "AB".into()), (0, 13, 12, "C".into())]
        );
        send(
            &mut d,
            0,
            &[(0x11, 0x56), (0x14, 0x24), (0x11, 0x6f), (b'E', 0)],
        );
        assert_eq!(
            d.rows(1),
            vec![(0, 10, 8, "AB".into()), (1, 0, 15, "E".into())]
        );
    }

    #[test]
    fn independent_services_ignore_text_and_field_two_xds() {
        let mut d = Decoder::default();
        for f in 0..2 {
            send(
                &mut d,
                f,
                &[
                    (0x14 + f, 0x29),
                    (b'1' + f * 2, 0),
                    (0x1c + f, 0x29),
                    (b'2' + f * 2, 0),
                ],
            );
        }
        send(&mut d, 0, &[(0x1c, 0x2a), (b'T', b'X'), (0x1c, 0x21)]);
        send(&mut d, 1, &[(1, 3), (b'X', b'D'), (15, 32)]);
        for service in 1..=4 {
            assert_eq!(d.rows(service), vec![(14, 0, 0, service.to_string())]);
        }
        assert!(d.rows(0).is_empty() && d.rows(5).is_empty());
    }

    #[test]
    fn reserved_controls_do_not_reroute_printable_text_or_expose_xds() {
        let mut d = Decoder::default();
        send(
            &mut d,
            0,
            &[(0x1c, 0x29), (0x14, 0x29), (0x18, 0x60), (b'O', b'K')],
        );
        assert_eq!(d.rows(1), vec![(14, 0, 0, "OK".into())]);
        assert!(d.rows(2).is_empty());
        send(
            &mut d,
            1,
            &[(0x15, 0x29), (1, 3), (0x16, 0x30), (b'X', b'D'), (15, 32)],
        );
        assert!(d.rows(3).is_empty());
    }

    #[test]
    fn parity_failure_never_switches_channel_or_erases() {
        let mut d = Decoder::default();
        send(&mut d, 0, &[(0x14, 0x29), (b'O', 0)]);
        d.push(0, odd(0x1c) ^ 128, odd(0x29));
        d.push(0, odd(0x14) ^ 128, odd(0x2c) ^ 128);
        send(&mut d, 0, &[(b'K', 0)]);
        assert_eq!(d.parity_errors(), 3);
        assert_eq!(d.rows(1), vec![(14, 0, 0, "OK".into())]);
    }

    #[test]
    fn special_glyphs_extended_substitutions_and_transparent_cells() {
        let mut d = Decoder::default();
        send(
            &mut d,
            0,
            &[
                (0x14, 0x29),
                (0x2a, b'A'),
                (0x12, 0x20),
                (0x11, 0x37),
                (0x11, 0x37),
                (0x11, 0x39),
                (b'o', 0),
                (0x13, 0x3b),
            ],
        );
        assert_eq!(
            d.rows(1),
            vec![(14, 0, 0, "áÁ♪".into()), (14, 4, 0, "ø".into())]
        );
    }

    #[test]
    fn right_edge_never_wraps_and_all_character_codes_are_bounded() {
        let mut d = Decoder::default();
        send(
            &mut d,
            0,
            &[(0x14, 0x29), (0x14, 0x7e), (0x17, 0x23), (b'J', b'K')],
        );
        assert_eq!(d.rows(1), vec![(14, 31, 0, "J".into())]);
        for a in 0x11..=0x13 {
            let first = if a == 0x11 { 0x30 } else { 0x20 };
            for b in first..=0x3f {
                send(&mut d, 0, &[(a, b)]);
            }
        }
        assert_eq!(d.rows(1), vec![(14, 31, 0, "┘".into())]);
    }
}

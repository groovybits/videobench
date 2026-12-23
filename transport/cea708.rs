//! CEA-708 text for one digital service, supplied in presentation order.
//! Keep the eight windows separate. Extract visible cells and their original
//! placements without assuming an aspect ratio, font or overlap policy.
//!
//! Supports left-to-right, left-justified text and explicit line breaks with
//! upward scrolling. A block that needs automatic wrapping, timed effects,
//! extended codes, non-solid ink or other layouts invalidates this service.
//! Background, border, font, size, offset and edge details are not exported.

type Line = [(char, u8); 42];
const EMPTY: Line = [('\0', 0); 42];
const WHITE: u8 = 63;

#[derive(Debug, PartialEq, Eq)]
pub struct Window {
    pub id: u8,
    pub priority: u8,
    pub relative: bool,
    pub vertical: u8,
    pub horizontal: u8,
    pub anchor: u8,
    pub height: u8,
    pub width: u8,
    /// Zero-based row and column, foreground RGB (2 bits per component)
    /// plus italic at bit 6 and underline at bit 7, then text.
    pub runs: Vec<(u8, u8, u16, String)>,
}

struct Pane {
    definition: [u8; 6],
    visible: bool,
    lines: Vec<Line>,
    width: usize,
    row: usize,
    col: usize,
    pen: u8,
}

impl Pane {
    fn clear(&mut self) {
        self.lines.fill(EMPTY);
        self.row = 0;
        self.col = 0;
    }

    fn glyph(&mut self, glyph: char) -> Result<(), &'static str> {
        if self.col >= self.width {
            return Err("caption exceeds window width");
        }
        self.lines[self.row][self.col] = (glyph, self.pen);
        self.col += 1;
        Ok(())
    }

    fn newline(&mut self) {
        self.col = 0;
        if self.row + 1 < self.lines.len() {
            self.row += 1;
        } else {
            self.lines.rotate_left(1);
            self.lines[self.row] = EMPTY;
        }
    }

    fn snapshot(&self, id: u8) -> Option<Window> {
        if !self.visible {
            return None;
        }
        let mut runs = Vec::new();
        for (row, line) in self.lines.iter().enumerate() {
            let mut col = 0;
            while col < self.width {
                let (glyph, style) = line[col];
                if matches!(glyph, '\0' | ' ') {
                    col += 1;
                    continue;
                }
                let first = col;
                let mut text = String::new();
                while col < self.width && line[col].1 == style && line[col].0 != '\0' {
                    text.push(line[col].0);
                    col += 1;
                }
                text.truncate(text.trim_end_matches(' ').len());
                runs.push((row as u8, first as u8, u16::from(style), text));
            }
        }
        if runs.is_empty() {
            return None;
        }
        let [flags, y, x, pos, _, _] = self.definition;
        Some(Window {
            id,
            priority: flags & 7,
            relative: y & 128 != 0,
            vertical: y & 127,
            horizontal: x,
            anchor: pos >> 4,
            height: self.lines.len() as u8,
            width: self.width as u8,
            runs,
        })
    }
}

#[derive(Default)]
pub struct Service {
    panes: [Option<Pane>; 8],
    current: Option<usize>,
}

fn take<const N: usize>(input: &mut &[u8]) -> Result<[u8; N], &'static str> {
    let (head, rest) = input
        .split_first_chunk::<N>()
        .ok_or("short caption command")?;
    *input = rest;
    Ok(*head)
}

impl Service {
    /// Snapshot visible, nonempty windows in window ID order.
    pub fn windows(&self) -> Vec<Window> {
        self.panes
            .iter()
            .enumerate()
            .filter_map(|(id, pane)| pane.as_ref()?.snapshot(id as u8))
            .collect()
    }

    /// Supply exactly one complete nonempty service block. Discard state on
    /// any error, including partial text earlier in the same block.
    pub fn push(&mut self, block: &[u8]) -> Result<(), &'static str> {
        let result = self.apply(block);
        if result.is_err() {
            *self = Self::default();
        }
        result
    }

    fn current(&mut self) -> Result<&mut Pane, &'static str> {
        self.current
            .and_then(|id| self.panes[id].as_mut())
            .ok_or("no current caption window")
    }

    fn define(&mut self, id: usize, definition: [u8; 6]) -> Result<(), &'static str> {
        let [flags, y, x, pos, cols, styles] = definition;
        let height = usize::from(pos & 15) + 1;
        let width = usize::from(cols) + 1;
        let vertical = y & 127;
        let invalid_position = if y & 128 != 0 {
            vertical > 99 || x > 99
        } else {
            vertical > 74 || x > 209
        };
        if flags & 192 != 0 || invalid_position || pos >> 4 > 8 || height > 15 || width > 42 {
            return Err("invalid caption window");
        }
        // Presets 3 and 6 are centered, 7 is vertical. Reject rather than
        // show a false position. A preset requesting word wrap is safe only
        // while the supplied row fits. glyph() enforces this bound.
        if !matches!(styles >> 3, 0 | 1 | 2 | 4 | 5) {
            return Err("unsupported window style");
        }
        let visible = flags & 32 != 0;
        match self.panes[id].as_mut() {
            Some(pane) => {
                if pane.definition == definition {
                    return Ok(());
                }
                if pane.row >= height || pane.col > width {
                    return Err("resize excludes pen");
                }
                pane.definition = definition;
                pane.visible = visible;
                pane.lines.resize(height, EMPTY);
                for line in &mut pane.lines {
                    line[width..].fill(('\0', 0));
                }
                pane.width = width;
            }
            None => {
                self.panes[id] = Some(Pane {
                    definition,
                    visible,
                    lines: vec![EMPTY; height],
                    width,
                    row: 0,
                    col: 0,
                    pen: WHITE,
                })
            }
        }
        self.current = Some(id);
        Ok(())
    }

    fn mask(&mut self, op: u8, mask: u8) {
        for (id, slot) in self.panes.iter_mut().enumerate() {
            if mask & (1 << id) == 0 {
                continue;
            }
            let Some(pane) = slot else { continue };
            match op {
                0x88 => pane.clear(),
                0x89 => pane.visible = true,
                0x8a => pane.visible = false,
                0x8b => pane.visible = !pane.visible,
                _ => {
                    *slot = None;
                    if self.current == Some(id) {
                        self.current = None;
                    }
                }
            }
        }
    }

    fn apply(&mut self, mut block: &[u8]) -> Result<(), &'static str> {
        if !(1..=31).contains(&block.len()) {
            return Err("invalid caption block size");
        }
        while let Some((&op, rest)) = block.split_first() {
            block = rest;
            match op {
                0x00 | 0x03 => {} // padding, end of text
                0x08 => {
                    let pane = self.current()?;
                    if pane.col > 0 {
                        pane.col -= 1;
                        pane.lines[pane.row][pane.col] = ('\0', 0);
                    }
                }
                0x0c => self.current()?.clear(),
                0x0d => self.current()?.newline(),
                0x0e => {
                    let pane = self.current()?;
                    pane.lines[pane.row] = EMPTY;
                    pane.col = 0;
                }
                0x20..=0x7e | 0xa1..=0xac | 0xae..=0xff => self.current()?.glyph(char::from(op))?,
                0x7f => self.current()?.glyph('♪')?,
                0xa0 => self.current()?.glyph(' ')?,
                0x80..=0x87 => {
                    self.current = Some(usize::from(op & 7));
                    self.current()?;
                }
                0x88..=0x8c => self.mask(op, take::<1>(&mut block)?[0]),
                0x8f => *self = Self::default(),
                0x90 => {
                    let [attrs, style] = take(&mut block)?;
                    // Tags 12–14 are reserved and 15 must never be displayed.
                    if attrs >> 4 >= 12
                        || attrs & 3 == 3
                        || attrs & 12 == 12
                        || (style >> 3) & 7 > 5
                    {
                        return Err("unsupported or hidden pen attributes");
                    }
                    let pane = self.current()?;
                    pane.pen = (pane.pen & 63) | ((style & 128) >> 1) | ((style & 64) << 1);
                }
                0x91 => {
                    let [ink, _, edge] = take(&mut block)?;
                    if ink >= 64 || edge >= 64 {
                        return Err("unsupported pen color");
                    }
                    let pane = self.current()?;
                    pane.pen = (pane.pen & 192) | ink;
                }
                0x92 => {
                    let [row, col] = take(&mut block)?;
                    let pane = self.current()?;
                    if usize::from(row) >= pane.lines.len() || usize::from(col) >= pane.width {
                        return Err("invalid pen location");
                    }
                    pane.row = usize::from(row);
                    pane.col = usize::from(col);
                }
                0x97 => {
                    let [_, _, layout, effect] = take(&mut block)?;
                    self.current()?;
                    if layout & 63 != 0x0c || effect & 3 != 0 {
                        return Err("unsupported text direction, justification or effect");
                    }
                }
                0x98..=0x9f => self.define(usize::from(op & 7), take(&mut block)?)?,
                _ => return Err("unsupported caption command or character"),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Two rows, six columns, relative bottom center.
    const SHOW: [u8; 7] = [0x98, 0x3a, 0x80 | 90, 50, 0x71, 5, 9];

    fn defined() -> Service {
        let mut service = Service::default();
        service.push(&SHOW).unwrap();
        service
    }

    #[test]
    fn preload_toggle_and_delete_preserve_the_other_window() {
        let mut service = defined();
        service.push(b"HI").unwrap();
        service
            .push(&[0x9f, 0x18, 74, 209, 0x80, 1, 0, b'A'])
            .unwrap();
        assert_eq!(
            service.windows(),
            [Window {
                id: 0,
                priority: 2,
                relative: true,
                vertical: 90,
                horizontal: 50,
                anchor: 7,
                height: 2,
                width: 6,
                runs: vec![(0, 0, 63, "HI".into())]
            }]
        );
        service.push(&[0x8b, 0x81]).unwrap();
        let top = service.windows();
        assert_eq!(top.len(), 1);
        assert_eq!(top[0].id, 7);
        assert!(!top[0].relative);
        service.push(&[0x89, 1, 0x80, b'!']).unwrap();
        let both = service.windows();
        assert_eq!(both[0].runs, [(0, 0, 63, "HI!".into())]);
        assert_eq!(both[1], top[0]);
        service.push(&[0x8a, 0x81, 0x89, 0x81]).unwrap();
        assert_eq!(service.windows(), both);
        service.push(&[0x8c, 0x80, 0x88, 1]).unwrap();
        assert!(service.windows().is_empty());
        service.push(b"OK").unwrap();
        assert_eq!(service.windows()[0].runs, [(0, 0, 63, "OK".into())]);
        service.push(&[0x8c, 1]).unwrap();
        assert!(service.push(b"X").is_err());
    }

    #[test]
    fn color_italic_and_underline_are_independent() {
        let mut service = defined();
        service
            .push(&[
                0x92, 1, 1, 0x7f, 0x90, 5, 128, 0xe9, 0x91, 0x30, 0, 0, b'R', 0x90, 5, 64, b'U',
                0x90, 5, 192, b'B',
            ])
            .unwrap();
        assert_eq!(
            service.windows()[0].runs,
            [
                (1, 1, 63, "♪".into()),
                (1, 2, 127, "é".into()),
                (1, 3, 112, "R".into()),
                (1, 4, 176, "U".into()),
                (1, 5, 240, "B".into())
            ]
        );
    }

    #[test]
    fn scrolling_and_backspace_keep_coordinates() {
        let mut service = defined();
        service.push(b"FIRST\rSECX\x08\r  END").unwrap();
        assert_eq!(
            service.windows()[0].runs,
            [(0, 0, 63, "SEC".into()), (1, 2, 63, "END".into())]
        );
        service.push(&[0x0e, 0x08, b'X', 0xa0, b'Y', 0, 3]).unwrap();
        assert_eq!(service.windows()[0].runs[1], (1, 0, 63, "X Y".into()));
        service.push(&[0x0c]).unwrap();
        assert!(service.windows().is_empty());
        service.push(&[b'X', 0x8f]).unwrap();
        assert!(service.windows().is_empty());
        assert!(service.push(&[0x80]).is_err());
    }

    #[test]
    fn repeated_and_changed_definitions_preserve_ink_and_pen() {
        let mut service = defined();
        service
            .push(&[0x97, 0, 0, 12, 0, 0x91, 3, 0, 0, b'A'])
            .unwrap();
        service.push(&SHOW).unwrap();
        let mut moved = SHOW;
        moved[3] = 99;
        service.push(&moved).unwrap();
        service.push(b"B").unwrap();
        let w = service.windows();
        assert_eq!(w[0].horizontal, 99);
        assert_eq!(w[0].runs, [(0, 0, 3, "AB".into())]);
        service.push(&[0x8a, 1]).unwrap();
        service.push(&moved).unwrap();
        assert!(service.windows().is_empty());
    }

    #[test]
    fn last_cell_and_incorrect_geometry() {
        let mut service = Service::default();
        let max = [0x98, 0x3f, 0x80 | 99, 99, 0x8e, 41, 9];
        service.push(&max).unwrap();
        service.push(&[0x92, 14, 41, b'X']).unwrap();
        assert_eq!(service.windows()[0].runs, [(14, 41, 63, "X".into())]);
        assert!(service.push(b"Y").is_err());
        for (offset, value) in [
            (1, 64),
            (2, 75),
            (2, 228),
            (3, 100),
            (4, 0x90),
            (4, 15),
            (5, 42),
            (6, 0x38),
        ] {
            let mut invalid = max;
            invalid[offset] = value;
            assert!(service.push(&invalid).is_err());
        }
    }

    #[test]
    fn unsupported_or_truncated_input_leaves_no_stale_or_private_text() {
        let errors: &[&[u8]] = &[
            &[],
            &[0; 32],
            &[0x10, 0x41],
            &[0x8d, 1],
            &[0x8e],
            &[0x18, 1, 2],
            &[0x90, 0xf5, 0, b'X'],
            &[0x91, 255, 0, 0, b'X'],
            &[0x92, 2, 0],
            &[0x92, 0, 6],
            &[0x97, 0, 0, 0x0e, 0],
            &[0x97, 0, 0, 0x0c, 1],
            &[0x82],
            &[0x93],
            &[0xad],
        ];
        for invalid in errors {
            let mut service = defined();
            service.push(b"FIRST").unwrap();
            assert!(service.push(invalid).is_err());
            assert!(service.windows().is_empty());
        }
        for (code, length) in [
            (0x8a, 1),
            (0x90, 2),
            (0x91, 3),
            (0x92, 2),
            (0x97, 4),
            (0x98, 6),
        ] {
            for n in 0..length {
                let mut block = vec![b'X', code];
                block.resize(2 + n, 0);
                let mut service = defined();
                assert!(service.push(&block).is_err());
                assert!(service.windows().is_empty());
            }
        }
    }
}

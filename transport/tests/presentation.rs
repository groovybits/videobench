use bench_transport::presentation::*;

fn header(pts: u64) -> Vec<u8> {
    vec![
        0,
        0,
        1,
        0xe0,
        0,
        0,
        0x80,
        0x80,
        5,
        0x21 | (((pts >> 30) as u8 & 7) << 1),
        (pts >> 22) as u8,
        ((pts >> 14) as u8 & 0xfe) | 1,
        (pts >> 7) as u8,
        ((pts as u8) << 1) | 1,
    ]
}
fn packet(bytes: &[u8], start: bool) -> [u8; 188] {
    let mut p = [0xff; 188];
    p[0] = 0x47;
    p[1] = if start { 0x41 } else { 1 };
    p[2] = 0;
    p[3] = 0x30;
    p[4] = (183 - bytes.len()) as u8;
    p[5] = 0;
    p[188 - bytes.len()..].copy_from_slice(bytes);
    p
}
#[test]
fn split_header_and_missing_pts() {
    let h = header((1 << 33) - 1);
    let mut r = PesReader::new(256).unwrap();
    for split in 1..14 {
        assert_eq!(r.push(1, &packet(&h[..split], true), false).unwrap(), None);
        let n = r
            .push(3, &packet(&h[split..], false), false)
            .unwrap()
            .unwrap();
        assert_eq!((n.packet_index, n.pts_90k), (1, Some((1 << 33) - 1)));
    }
    let missing = packet(&[0, 0, 1, 0xe0, 0, 0, 0x80, 0, 0], true);
    assert_eq!(r.push(5, &missing, false).unwrap().unwrap().pts_90k, None);
}
#[test]
fn no_join_across_gaps() {
    let mut r = PesReader::new(256).unwrap();
    let first = packet(&header(500), true);
    let a = r.push(1, &first, false).unwrap().unwrap();
    let mut reset = first;
    reset[5] = 128;
    let b = r.push(5, &reset, false).unwrap().unwrap();
    assert_eq!((a.segment, b.segment), (0, 1));
    let f = Frame {
        pid: 256,
        segment: 1,
        index: 0,
        pts_90k: Some(500),
    };
    assert_eq!(join(&[a], &[f]), [Anchor::NoPes]);
    assert_eq!(join(&[a, b], &[f]), [Anchor::Packet(5)]);
    assert_eq!(
        join(&[a, b], &[Frame { pts_90k: None, ..f }]),
        [Anchor::MissingFramePts]
    );
    assert_eq!(join(&[a, b], &[Frame { pid: 257, ..f }]), [Anchor::NoPes]);
    r.select(257).unwrap();
    assert_eq!(r.segment(), 2);
    assert!(r.push(7, &first, false).unwrap().is_none());
}
#[test]
fn wrap_reordering_ties() {
    let mut r = PesReader::new(256).unwrap();
    let mut pes = Vec::new();
    for (i, v) in [(1, (1 << 33) - 5), (2, 7), (3, (1 << 33) - 1), (4, 2)] {
        pes.push(
            r.push(i, &packet(&header(v), true), false)
                .unwrap()
                .unwrap(),
        );
    }
    let mut frames: Vec<_> = [-5, -1, 2, 7]
        .into_iter()
        .enumerate()
        .map(|(i, t)| Frame {
            pid: 256,
            segment: 0,
            index: i as u64,
            pts_90k: Some(t),
        })
        .collect();
    assert_eq!(join(&pes, &frames), [1, 3, 4, 2].map(Anchor::Packet));
    frames.push(Frame {
        index: 4,
        pts_90k: Some(MODULUS + 7),
        ..frames[3]
    });
    pes.push(Pes {
        packet_index: 8,
        ..pes[0]
    });
    let x = join(&pes, &frames);
    assert_eq!([x[0], x[3], x[4]], [Anchor::Ambiguous; 3]);
}
#[test]
fn reject_corruption() {
    let mut r = PesReader::new(256).unwrap();
    let h = header(64);
    assert!(r.push(0, &packet(&h[..10], true), false).unwrap().is_none());
    assert!(r.finish().is_err());
    assert!(r.push(2, &packet(&h[10..], false), true).unwrap().is_none());
    assert!(r.finish().is_ok());
    for k in [9, 11, 13] {
        let mut bad = h.clone();
        bad[k] &= 0xfe;
        assert!(r.push(3, &packet(&bad, true), false).is_err());
    }
    let mut bad = packet(&h, true);
    bad[1] |= 128;
    assert!(r.push(4, &bad, false).unwrap().is_none());
}

#[test]
fn explicit_dts_only_and_never_a_display_anchor() {
    let mut r = PesReader::new(256).unwrap();
    let mut h = header(3600);
    let only_pts = r.push(0, &packet(&h, true), false).unwrap().unwrap();
    assert_eq!(only_pts.dts_90k, None);
    h[7] = 0xc0;
    h[8] = 10;
    h[9] |= 0x10;
    h.extend_from_slice(&[0x11, 0, 1, 0, 1]); // explicit DTS zero
    for split in 14..19 {
        assert!(r
            .push(1, &packet(&h[..split], true), false)
            .unwrap()
            .is_none());
        let both = r
            .push(2, &packet(&h[split..], false), false)
            .unwrap()
            .unwrap();
        assert_eq!((both.pts_90k, both.dts_90k), (Some(3600), Some(0)));
        let frame = Frame {
            pid: 256,
            segment: 0,
            index: 0,
            pts_90k: Some(0),
        };
        assert_eq!(join(&[both], &[frame]), [Anchor::NoPes]);
    }
    h[18] &= 0xfe;
    assert!(r.push(3, &packet(&h, true), false).is_err());
    h[7] = 0x40;
    assert!(r.push(4, &packet(&h, true), false).is_err());
}

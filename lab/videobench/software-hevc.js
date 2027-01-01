// One Annex B access unit from the single-layer Kvazaar reactor.
function check(condition, message = "Malformed HEVC access unit") {
  if (!condition) throw new Error(message);
}

function parseSPS(nal, width, height) {
  const rbsp = [];
  for (let i = 2; i < nal.length; i++) {
    if (nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) continue;
    rbsp.push(nal[i]);
  }
  let bit = 0;
  function read(n) {
    check(bit + n <= rbsp.length * 8, "Truncated HEVC SPS");
    let value = 0;
    while (n--) {
      value = value * 2 + ((rbsp[bit >> 3] >> (7 - (bit & 7))) & 1);
      bit++;
    }
    return value;
  }
  function ue() {
    let zeros = 0;
    while (!read(1)) check(++zeros <= 30);
    return 2 ** zeros - 1 + read(zeros);
  }

  read(4);
  const layers = read(3) + 1;
  const nested = read(1);
  check(layers <= 2, "Too many HEVC temporal layers");
  const profileTierLevel = rbsp.slice(1, 13);
  read(96);
  if (layers===2) check(read(16)===0, "Unsupported HEVC sub-layer profile");
  ue(); // SPS id
  check(ue() === 1, "Expected HEVC 4:2:0");
  let w = ue(), h = ue();
  if (read(1)) {
    w -= 2 * (ue() + ue());
    h -= 2 * (ue() + ue());
  }
  check(w === width && h === height, "Unexpected HEVC dimensions");
  check(ue() === 0 && ue() === 0, "Expected 8-bit HEVC");
  const pocBits = ue() + 4;
  for (let i=read(1)?0:layers-1;i<layers;i++) {
    ue();
    check(ue() === 0, "HEVC frame reordering is unsupported");
    ue();
  }
  for (let i = 0; i < 6; i++) ue(); // coding and transform block limits
  if (read(1)) check(!read(1), "Custom HEVC scaling lists are unsupported");
  read(2); // AMP, SAO
  if (read(1)) {
    read(8);
    ue();
    ue();
    read(1);
  }
  const sets = ue();
  check(sets <= 64);
  let previous = 0;
  for (let i = 0; i < sets; i++) {
    if (i && read(1)) {
      read(1);
      ue();
      let count = 0;
      for (let j = 0; j <= previous; j++) if (read(1) || read(1)) count++;
      previous = count;
    } else {
      previous = ue() + ue();
      check(previous <= 16);
      for (let j = 0; j < previous; j++) {
        ue();
        read(1);
      }
    }
  }
  if (read(1)) {
    const refs = ue();
    check(refs <= 32 && pocBits <= 16);
    for (let i = 0; i < refs; i++) read(pocBits + 1);
  }
  read(2); // temporal MVP, strong intra smoothing
  check(read(1), "Missing HEVC VUI");
  if (read(1) && read(8) === 255) read(32);
  if (read(1)) read(1);
  check(read(1), "Missing HEVC video signal information");
  read(3);
  check(!read(1) && read(1) && read(24) === 0x010101,
    "Expected explicit limited-range BT.709 HEVC VUI");
  if (read(1)) {
    ue();
    ue();
  }
  read(1);
  check(!read(1), "Expected progressive HEVC");
  return { profileTierLevel, layers, nested };
}

function configuration(sets, width, height) {
  const { profileTierLevel, layers, nested } = parseSPS(sets[1], width, height);
  // HEVCDecoderConfigurationRecord with complete arrays and 4-byte lengths.
  const header = [1, ...profileTierLevel, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8,
    0, 0, (layers << 3) | (nested << 2) | 3, 3];
  const out = new Uint8Array(header.length + sets.reduce((n, s) => n + 5 + s.length, 0));
  out.set(header);
  let offset = header.length;
  sets.forEach((s, i) => {
    out.set([0x80 | (32 + i), 0, 1, s.length >> 8, s.length & 255], offset);
    out.set(s, offset + 5);
    offset += 5 + s.length;
  });
  return out;
}

export function unpackHEVC(bytes, width, height) {
  const sets = [null, null, null], frame = [];
  let start = -1, zeros = 0, size = 0, key = false, hasSlice = false;
  for (let i = 0; i <= bytes.length; i++) {
    if (bytes[i] === 0) {
      zeros++;
      continue;
    }
    if (i === bytes.length || (bytes[i] === 1 && zeros >= 2)) {
      if (start >= 0) {
        const nal = bytes.subarray(start, i - zeros);
        check(nal.length >= 3 && !(nal[0] & 128) && (nal[1] & 7));
        const type = nal[0] >> 1;
        if (type >= 32 && type <= 34) {
          const index = type - 32;
          check(!sets[index] && nal.length <= 65535);
          sets[index] = nal;
        } else {
          hasSlice ||= type < 32;
          key ||= type === 19 || type === 20;
          frame.push(nal);
          size += 4 + nal.length;
        }
      } else check(i === zeros);
      start = i + 1;
    }
    zeros = 0;
  }
  check(hasSlice, "Missing HEVC slice");
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  let offset = 0;
  for (const nal of frame) {
    view.setUint32(offset, nal.length);
    data.set(nal, offset + 4);
    offset += 4 + nal.length;
  }
  if (!sets.some(Boolean) && !key) return { data, key };
  check(sets.every(Boolean), "Missing HEVC parameter sets");
  return {
    data, key, description: configuration(sets, width, height),
    colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false },
  };
}

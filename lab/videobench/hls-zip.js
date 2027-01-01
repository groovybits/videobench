// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports.
const crcTable = new Uint32Array(256);
for (let i = 0; i < crcTable.length; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  crcTable[i] = c;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 255];
  return (c ^ 0xffffffff) >>> 0;
}

// Store the caller's playlist verbatim. Its segment URIs should use the names below.
export function packHls(playlist, segments) {
  return archive(playlist, segments);
}

export function packFmp4Hls(playlist, init, segments) {
  if (!(init instanceof Uint8Array) || !init.length || !segments?.length)
    throw new TypeError('Expected initialization and media segments.');
  return archive(playlist, segments, init);
}

function archive(playlist, segments, init) {
  if (typeof playlist !== 'string' || !Array.isArray(segments)) {
    throw new TypeError('Expected a playlist string and an array of segments.');
  }
  if (segments.length > 256) throw new RangeError('At most 256 segments are supported.');
  let mediaBytes = init?.length ?? 0;
  for (const segment of segments) {
    if (!(segment instanceof Uint8Array)) throw new TypeError('Each segment must be a Uint8Array.');
    mediaBytes += segment.byteLength;
    if (mediaBytes > 96 * 1024 * 1024) throw new RangeError('Combined media exceeds 96 MiB.');
  }

  const encoder = new TextEncoder();
  const files = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  function add(filename, bytes) {
    const name = encoder.encode(filename);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    // Zero flags, method (store), time and extra fields. Fixed DOS date 1980-01-01.
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc32(bytes), true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    files.push(local.buffer, name, bytes);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    // Version needed through extra length are shared with the local header.
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
    entry.setUint32(42, offset, true);
    directory.push(entry.buffer, name);
    directorySize += entry.byteLength + name.length;
    offset += local.byteLength + name.length + bytes.length;
    if (offset >= 0xffffffff) throw new RangeError('ZIP32 archive limit exceeded.');
  }

  add('index.m3u8', encoder.encode(playlist));
  if (init) add('init.mp4', init);
  const extension = init ? '.m4s' : '.ts';
  segments.forEach((segment, i) => add('part-' + String(i).padStart(5, '0') + extension, segment));

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, directory.length / 2, true);
  end.setUint16(10, directory.length / 2, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end.buffer], {type: 'application/zip'});
}

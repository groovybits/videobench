// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the display helper at the maximum browser preview size. This checks
// a changing synthetic image, not whether any cross-stream pair should score.
import assert from 'node:assert/strict';
import {activityHashes} from '../../lab/videobench/engine/framealign.js?v=beta2';

function run(width, height) {
  const image = {width, height, data: new Uint8ClampedArray(4 * width * height)};
  let seed = 12251;
  const tile = Uint8Array.from({length: 40 * 40}, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return 42 + ((seed >>> 24) % 130);
  });
  const {data} = image;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = 4 * (y * width + x);
      data.fill(tile[(y >> 3) * 40 + (x >> 3)], p, p + 3);
      data[p + 3] = 255;
    }
  }
  const background = data.slice();
  let last, whole = 0, either = 0, held = 0, ms = 0;
  for (let frame = 0; frame < 240; frame++) {
    const t = Math.min(frame, 200);
    const x = 12 + Math.floor((width - 30) * t / 200), y = 20 + Math.abs(t % 100 - 50);
    data.set(background);
    for (let a = 0; a < 7; a++) {
      for (let b = 0; b < 7; b++) {
        const p = ((y + a) * width + x + b) * 4;
        data.fill(a * b % 5 === 0 ? 240 : 20, p, p + 3);
      }
    }
    const start = performance.now();
    const hashes = activityHashes(image);
    ms += performance.now() - start;
    assert(hashes.every(h => typeof h === 'bigint' && h >= 0n && h < (1n << 64n)));
    if (last) {
      const changed = hashes.some((v, i) => v !== last[i]);
      if (frame <= 200) {
        whole += Number(hashes[0] !== last[0]);
        either += Number(changed);
      } else {
        held += Number(changed);
      }
    }
    last = hashes;
  }
  assert(either > whole && either <= 200);
  assert.equal(held, 0);
  console.log(width + '×' + height, {frames: 240, moving: 200, whole, either,
    held: 39, falseChanges: held, computeMs: Math.round(ms)});
}

run(320,180);
run(180,320);

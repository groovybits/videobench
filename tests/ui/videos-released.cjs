// SPDX-License-Identifier: LGPL-2.1-or-later
const assert = require('node:assert/strict');

// The tuner keeps a static preview. Reject any other video, even a hidden one,
// and reject a camera preview that still owns a stream or media source.
module.exports = async function checkVideosReleased(page) {
  const remaining = await page.locator('video').evaluateAll(nodes => nodes.map(v => ({
    id: v.id, hidden: v.hidden, paused: v.paused, stream: v.srcObject !== null,
    source: v.hasAttribute('src') || !!v.currentSrc, readyState: v.readyState,
  })));
  assert.deepEqual(remaining, [{
    id: 'camera-video', hidden: true, paused: true, stream: false, source: false, readyState: 0,
  }]);
};

// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the browser recipe contract on the B copied after native Stop.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {exportRecipe, resolveRecipe} from '../../../../lab/videobench/tape-recipe.js';

const bytes = await readFile(process.argv[2]);
const file = data => new File([data], 'HLS-B.mp4', {type: 'video/mp4'});
const original = file(bytes);
const recipe = await exportRecipe({originalFiles: true, decks: 'b', a: '0', b: '0.25', span: '1'}, {b: original});
const restored = await resolveRecipe(JSON.parse(JSON.stringify(recipe)), [file(bytes)]);
assert.equal(restored.card.b, '0.25');
assert.equal(restored.card.span, '1');
assert.deepEqual(Buffer.from(await restored.media.b.arrayBuffer()), bytes);
const damaged = Buffer.from(bytes);
damaged[Math.floor(damaged.length / 2)] ^= 1;
await assert.rejects(resolveRecipe(recipe, [file(damaged)]), /Missing or mismatched selected file for tape slot b/);
console.log('PASS post-Stop HLS B recipe resolves exact bytes and rejects same-size corruption');

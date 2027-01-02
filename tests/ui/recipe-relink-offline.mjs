// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {exportRecipe, resolveRecipe} from '../../lab/videobench/tape-recipe.js';

test('relink failures explain recovery while retaining the current decks', async () => {
    const a = new File(['original A'], 'a.mp4', {type: 'video/mp4'});
    const b = new File(['original B'], 'b.mp4', {type: 'video/mp4'});
    const recipe = await exportRecipe({originalFiles: true, decks: 'ab', a: '0', b: '0', span: ''}, {a, b});
    for (const files of [[a], [a, new File(['incorrect!'], 'b.mp4', {type: 'video/mp4'})]]) {
        await assert.rejects(resolveRecipe(recipe, files), /Missing or mismatched selected file for tape slot b/);
    }
    const script = await readFile(new URL('../../lab/videobench/bench.js', import.meta.url), 'utf8');
    assert.match(script, /Select the recipe and all original recordings again, including earlier takes\./);
    assert.match(script, /Select all original recordings again, including earlier takes\./);
    assert.match(script, /Recipe cancelled\. The current decks are unchanged\. Select the recipe and recordings again when ready\./);
    const html = await readFile(new URL('../../lab/videobench/index.html', import.meta.url), 'utf8');
    assert.match(html, /id="tape-relink-status" role="status"/);
});

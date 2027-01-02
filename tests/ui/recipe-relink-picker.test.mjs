// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {unpackTapeSet} from '../../lab/videobench/result-store.js';
import {resolveRecipe} from '../../lab/videobench/tape-recipe.js';
import {makeRelinkPickerFixture} from './recipe-relink-picker.mjs';

function fromPicker(inputs) {
    const files = inputs.map(({name, mimeType, buffer}) => new File([buffer], name, {type: mimeType}));
    const recipe = files.find(file => file.name.endsWith('.json'));
    return {recipe, recordings: files.filter(file => file !== recipe)};
}

test('relink picker restores the selected service from its original mux and rejects a wrong source', async t => {
    const {inputs, wrongSourceInputs, receipt} = await makeRelinkPickerFixture();
    const {recipe, recordings} = fromPicker(inputs);
    const manifest = JSON.parse(await recipe.text());
    const linked = await resolveRecipe(manifest, recordings);
    const [reference, member] = unpackTapeSet(linked.card, linked.media);
    assert.equal(reference.file, recordings[1]);
    assert.equal(member.file, recordings[0]);
    assert.deepEqual([member.program, member.pid], [202, 512]);
    assert.deepEqual(linked.card.transport.b, receipt);
    assert.equal(receipt.kind, 'selected-video');
    assert.deepEqual([linked.card.a, linked.card.b, linked.card.span], ['0.125', '0.25', '0.5']);
    const wrong = fromPicker(wrongSourceInputs).recordings;
    assert.deepEqual([wrong[0].name, wrong[0].size, wrong[0].type],
        [recordings[0].name, recordings[0].size, recordings[0].type]);
    await assert.rejects(resolveRecipe(manifest, wrong), /Missing or mismatched selected file for tape slot b\./);

    await t.test('invalid member program metadata is rejected before requesting recordings', async () => {
        for (const change of [
            members => Object.assign(members[0], {program: 202, pid: 512}),
            members => { delete members[1].pid; },
            members => { members[1].pid = 8191; }
        ]) {
            const invalid = structuredClone(manifest);
            change(invalid.members);
            await assert.rejects(resolveRecipe(invalid, []), /Invalid tape member program or video PID/);
        }
    });
});

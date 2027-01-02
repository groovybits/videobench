// SPDX-License-Identifier: LGPL-2.1-or-later
import {execFileSync} from 'node:child_process';
import {packTapeSet, saveProgram} from '../../lab/videobench/result-store.js';
import {exportRecipe} from '../../lab/videobench/tape-recipe.js';
import {selectTransportVideo} from '../../lab/videobench/transport-picture.js';

// Both arrays go directly to locator('#tape-relink').setInputFiles().
export async function makeRelinkPickerFixture() {
    const generate = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args, 'pipe:1']);
    const aBytes = generate(['-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=24:duration=1',
        '-c:v', 'libx264', '-threads:v', '1', '-movflags', '+frag_keyframe+empty_moov', '-f', 'mp4']);
    const muxBytes = generate(['-f', 'lavfi', '-i', 'color=size=160x96:rate=24:duration=1',
        '-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=24:duration=1',
        '-map', '0:v', '-map', '1:v', '-c:v', 'libx264', '-threads:v', '1',
        '-streamid', '0:256', '-streamid', '1:512',
        '-program', 'program_num=101:st=0', '-program', 'program_num=202:st=1', '-f', 'mpegts']);
    const padding = Buffer.alloc(188, 255);
    padding.set([0x47, 0x1f, 0xff, 0x10]);
    const sourceBytes = Buffer.concat([muxBytes, padding]);
    const wrongBytes = Buffer.from(sourceBytes);
    wrongBytes[wrongBytes.length - 1] ^= 1;

    const a = new File([aBytes], 'reference.mp4', {type: 'video/mp4'});
    const original = new File([sourceBytes], 'recording.ts', {type: 'video/mp2t'});
    const program = 202, pid = 512;
    const preview = await selectTransportVideo(original, program, pid);
    const selection = {file: original, program, pid};
    const receipt = await saveProgram({file: original, video: preview, selection, options: [selection]}, preview);
    const media = {a, b: preview};
    const card = {originalFiles: true, decks: 'ab', a: '0.125', b: '0.25', span: '0.5',
        transport: {b: receipt}};
    packTapeSet(card, media, [{file: a, id: 1, role: 'source', parent: null},
        {...selection, id: 2, role: 'source', parent: null}]);
    const manifest = await exportRecipe(card, media);
    const source = manifest.transport.b.source;
    // Bind B and its source member to one fingerprint so the picker needs only the mux.
    manifest.files = [manifest.files[manifest.slots.a], manifest.files[manifest.slots[source]]];
    manifest.slots = {a: 0, b: 1, [source]: 1};

    const recipe = {name: 'recipe.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest))};
    const reference = {name: a.name, mimeType: a.type, buffer: aBytes};
    const recording = {name: original.name, mimeType: original.type, buffer: sourceBytes};
    return {inputs: [recording, recipe, reference],
        wrongSourceInputs: [{...recording, buffer: wrongBytes}, recipe, reference], receipt};
}

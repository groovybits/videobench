const el = id => document.getElementById(id);
const dialog = el('tape-window');
const relink = el('tape-relink');
const send = step => webkit.messageHandlers.recipeSmoke.postMessage(step);

async function wait(check, label) {
    for (let i = 0; i < 160; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(label + ': ' + el('tape-relink-status').textContent + ' / ' + el('status').textContent);
}

function checkCues() {
    if (el('name-a').textContent !== 'A.mp4' || el('name-b').textContent !== 'B.mp4' ||
        el('start-a').valueAsNumber !== 0.125 || el('start-b').valueAsNumber !== 0.5 ||
        el('span-seconds').valueAsNumber !== 1.125) throw Error('Wrong deck names or analysis range');
}

async function checkPicture(file, cue, width, height) {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    try {
        video.muted = true;
        video.preload = 'auto';
        video.src = url;
        await wait(() => video.readyState >= 1 || video.error, file.name + ' metadata');
        if (video.error || video.videoWidth !== width || video.videoHeight !== height)
            throw Error(file.name + ' has the wrong playable identity');
        video.currentTime = cue;
        await wait(() => video.error || (!video.seeking && video.readyState >= 2), file.name + ' decoded cue');
        if (video.error || Math.abs(video.currentTime - cue) > 0.001)
            throw Error(file.name + ' did not decode at its cue');
    } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
    }
}

for (const id of ['auto-preview', 'auto-vmaf', 'auto-audio', 'auto-ai']) el(id).checked = false;
let originals;
relink.addEventListener('change', () => { originals = Array.from(relink.files); },
    {capture: true, once: true});
el('show-tapes').click();
send('import');
await wait(() => originals && !dialog.open, 'successful recipe import');
checkCues();
await Promise.all([
    checkPicture(originals.find(file => file.name === 'A.mp4'), 0.125, 180, 320),
    checkPicture(originals.find(file => file.name === 'B.mp4'), 0.5, 144, 256),
]);

el('show-tapes').click();
send('reject');
await wait(() => el('tape-relink-status').textContent.includes(
    'Missing or mismatched selected file for tape slot b.'), 'changed B rejection');
if (!dialog.open) throw Error('Rejected recipe closed the TapeDeck');
checkCues();

await wait(() => !el('mac-save-recipe').disabled, 'ready to export active pair');
el('mac-save-recipe').click();
await wait(() => el('tape-message').textContent.includes('Save requested'), 'Mac recipe download');

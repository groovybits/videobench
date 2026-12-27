// SPDX-License-Identifier: LGPL-2.1-or-later
// Only measured counters and simulated replies. No server or model required.
import assert from 'node:assert/strict';
import {reportFacts} from '../../lab/videobench/gsi-browser.js';
import {previewRequest,appleAnswer} from '../../lab/videobench/report-model.js';

const facts=(a,b)=>reportFacts({mux:{a,b}});
const clean={packets:137,programs:2,pids:7,errors:[0,0]};
const partial={...clean,tail:1};
const fault={...clean,errors:[0,1]};
const issue=facts(clean,{...fault,errors:[0,3],tail:37});
const prompt=(mode,text)=>previewRequest(mode,'qwen2.5:0.5b','',text,'plain','').split(/Measured evidence:?/)[1].split('Options')[0].trim();
for (const mode of ['local','ollama']) {
    const error=prompt(mode,facts(clean,fault));
    const end=prompt(mode,facts(partial));
    const normal=prompt(mode,facts(clean));
    const both=prompt(mode,issue);
    const unavailable=prompt(mode,facts({packets:137}));
    console.log(mode,'mux:',error,'end:',end);
    assert.match(error,/Deck B.*counted a mux error/);
    assert.doesNotMatch(error,/partial packet/);
    assert.match(end,/Deck A.*partial packet/);
    assert.match(end,/recording (?:boundary|end)/i);
    assert.match(both,/Deck B.*counted mux errors.*partial packet/);
    assert.match(both,/affected PIDs/);
    assert.doesNotMatch(both,/Check the recording end/);
    assert.match(normal,/program map/i);
    assert.doesNotMatch(normal,/partial packet|counted mux errors/);
    assert.doesNotMatch(unavailable,/no mux errors/i);
    for(const text of [error,end,normal,both,unavailable]) assert.doesNotMatch(text,/\d/);
}
const hint='Inspect the affected PIDs for continuity problems.';
let body;
globalThis.webkit={messageHandlers:{videoBenchNotes:{async postMessage(data){
    body=data;
    return hint;
}}}};
assert.equal(await appleAnswer('',issue),issue.split('\n')[0]+' '+hint);
assert.equal(body.op,'answerReport');
assert.equal(body.evidence,prompt('local',issue));
await appleAnswer('How many packets?',issue);
assert.equal(body.evidence,issue);
await appleAnswer('',issue,undefined,'plain','Explain this scan.');
assert.equal(body.evidence,issue);
assert.equal(body.instructions,'Explain this scan.');
console.log('PASS deck, singular and plural counts, combined findings, unmeasured counters, preview, original data for questions and custom guidance.');

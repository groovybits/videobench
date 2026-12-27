// SPDX-License-Identifier: LGPL-2.1-or-later
// Display-only file metadata and precomputed report counters.
import assert from 'node:assert/strict';
import {measuredAnswer,reportFacts} from '../../lab/videobench/gsi-browser.js';
const result={metadata:[{duration:10,bytes:5000000},{duration:10,bytes:1875000}],
    sequences:[[{}],[{}]],pairs:[{}],gaps:[]};
const quality={count:1,referenceCount:1,candidateCount:1,means:{neg:92.4,v1:93.1,legacy:90}};
const ask=data=>measuredAnswer('Summarize the compression efficiency',data);
const response=ask({result,quality});
assert.match(response,/A averages 4000 kb\/s and B 1500 kb\/s/);
assert.match(response,/62\.5% lower.*audio and container overhead/);
assert.match(response,/92\.40.*Prediction.*may.*only the video bitrate/);
assert.doesNotMatch(reportFacts({result,quality}),/Prediction/);
assert.match(ask({result}),/Run VMAF/);
for (const r of [{...result,proxy:true},{...result,partial:[true,false]},{...result,metadata:[]}])
    assert.doesNotMatch(ask({result:r}),/Prediction|kb\/s|62\.5%/);
console.log('PASS whole-file rate comparison, observed score, labeled prediction, measured model facts and missing rates');

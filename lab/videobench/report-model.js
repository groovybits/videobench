// SPDX-License-Identifier: LGPL-2.1-or-later
// The local worker receives only a short question and selected numeric
// observations. Private pairing defaults to ranking categories. Written answers need a separate grant.
const local = () => location.protocol==='http:' && ['127.0.0.1','localhost'].includes(location.hostname);
const endpoint='http://127.0.0.1:11434/api/';
const names={
    noPairs:'No matching pictures found', gap:'Unpaired preview pictures',
    aligned:'Preview pictures aligned', audio:'Two soundtracks available for a drift check',
    muxError:'Transport errors detected', muxClear:'No transport errors detected',
    tail:'Incomplete final packet', qualityGap:'Quality score omits unmatched pictures',
    quality:'Quality score available'
};
const styles={
    plain:'',
    scientific:' Separate the observation from a testable hypothesis and name one way to check it. Use precise engineering terms.',
    literary:' Write as a short, vivid narrative for a curious reader. Avoid invented scenes or dialogue.',
    playful:' Write like a friendly lab partner. One light analogy is welcome. Keep the facts precise.',
    broadcast:' Write an operator handoff. Lead with the signal condition, then the next check.'
};
const styleHint=style=>Object.hasOwn(styles,style)?styles[style]:'';
function localName(name) {
    return typeof name==='string' && /^[a-z0-9][a-z0-9._:/-]{0,159}$/i.test(name) &&
        !/cloud|\.\.|\/\/|:.*:/i.test(name);
}
function weights(info) {
    return ['gguf','safetensors'].includes(info?.details?.format?.toLowerCase()) &&
        !info.remote_host && !info.remote_model;
}
async function api(path,body) {
    const response=await fetch(endpoint+path,{
        cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
    });
    if (!response.headers.get('content-type')?.startsWith('application/json')) throw Error();
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let text='', size=0;
    for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>524288) throw Error();
        text+=decoder.decode(value,{stream:true});
    }
    const data=JSON.parse(text+decoder.decode());
    if (!response.ok) {
        // Ollama errors can include device details and absolute paths.
        // Map them here, without returning the raw text to the UI.
        if (/insufficient memory|out of memory|requires more (?:system )?memory|failed to allocate|unable to allocate/i.test(data?.error))
            throw Error('memory');
        // Only this explicit size response warrants a larger allocation.
        const overflow=path==='chat' && response.status===400 && typeof data.error==='string' &&
            /^request \(([1-9]\d{0,7}) tokens?\) exceeds the available context size \(([1-9]\d{0,7}) tokens?\)(?:, try increasing it)?\.?$/i.exec(data.error);
        if (overflow && Number(overflow[1])>Number(overflow[2])) throw Object.assign(Error('context'),{required:Number(overflow[1])});
        throw Error(response.status===404?'missing':'service');
    }
    return data;
}
async function available() {
    const {models}=await api('tags');
    return [...new Set(models.filter(m=>weights(m) && m.size>0 && localName(m.name)).map(m=>m.name))].sort();
}
const privateText=/(?:\bhttps?:|\bblob:|\bdata:[^ ]|\bfile:\/|\/Users\/|\/home\/|[a-z]:\\|\.(?:mov|mp4|mkv|mxf|webm|ts|m2?ts|avi|wav|mp3)\b|[\x00-\x09\x0b-\x1f\x7f])/i;
function validInput(question,evidence) {
    return typeof question==='string' && question.length<=160 && !privateText.test(question) &&
        typeof evidence==='string' && evidence.length<=3200 && !!evidence.trim() && !privateText.test(evidence);
}
// A language model can explain the readings but cannot add a new value.
// Normalize thousands separators, trailing decimal zeroes and percent spaces.
// This is a numeric guard only. Keep the interpretation labeled as a suggestion.
function figures(text) {
    return (text.match(/[−+-]?\d+(?:,\d{3})*(?:\.\d+)?(?:\s?%)?/g) || []).map(x=>
        Number(x.replace(/[, %]/g,'').replace('−','-'))+(x.endsWith('%')?'%':''));
}
export const validGuidance=value=>typeof value==='string' && value.length<=1000 && !privateText.test(value);
function guidance(instructions) {
    return instructions.trim()?'\nOperator instructions:\n'+instructions.trim():'';
}
const windows=[1024,2048,4096,8192,16384];
function windowFor(tokens) {
    const size=windows.find(value=>value>=tokens);
    if (!size) throw Error('context');
    return size;
}
// Estimate the entire composed conversation, including guidance, template
// overhead and the requested reply. This is not a model-specific tokenizer.
function promptBudget(messages) {
    const utf8=new TextEncoder();
    return messages.reduce((total,{content})=>{
        const ascii=content.replace(/[^\x00-\x7f]/g,'').length;
        return total+8+Math.ceil(ascii/3)+utf8.encode(content).length-ascii;
    },80);
}
function inferenceOptions(settings={},messages) {
    const limits={temperature:[0,1.5],top_p:[0.01,1],num_predict:[64,1024],num_ctx:[1024,16384],seed:[0,2147483647]};
    const options={temperature:0,num_predict:200};
    for(const [key,value] of Object.entries(settings)){
        if (!Object.hasOwn(limits,key) || !Number.isFinite(value) ||
            value<limits[key][0] || value>limits[key][1] ||
            (!['temperature','top_p'].includes(key) && !Number.isInteger(value))) throw Error('settings');
        options[key]=value;
    }
    options.num_ctx??=windowFor(promptBudget(messages)+options.num_predict);
    return options;
}
async function explain({model,question,evidence,style='plain',instructions='',settings,manual=false}) {
    if (!validGuidance(instructions)) return null;
    if (!localName(model) || !validInput(question,evidence)) return null;
    const info=await api('show',{model});
    if (!weights(info) || !Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) return null;
    const {messages,grounded,transport,lead}=ollamaPrompt({model,question,evidence,style,instructions},info.details.parameter_size);
    const options=inferenceOptions(settings,messages);
    const request={
        model,stream:false,keep_alive:'2m',options,
        ...(info.capabilities.includes('thinking')?{think:false}:{}),
        messages,
        format:{type:'object',properties:{answer:{type:'string'}},required:['answer'],additionalProperties:false}
    };
    let reply;
    for (let attempt=0;attempt<2;attempt++) {
        try { reply=await api('chat',request);break; }
        catch(error) {
            if (attempt || error.message!=='context' || settings?.num_ctx!==undefined || !error.required) throw error;
            // The server counted the actual input. Keep every message and
            // the reply budget. Resize once, only to a larger window.
            options.num_ctx=windowFor(Math.max(options.num_ctx+1,error.required+options.num_predict));
            const current=await api('show',{model});
            if (!weights(current) || !Array.isArray(current.capabilities) || !current.capabilities.includes('completion')) return null;
        }
    }
    if (reply.done!==true || reply.done_reason==='length' || reply.message?.tool_calls ||
        typeof reply.message?.content!=='string') return null;
    const response=JSON.parse(reply.message.content);
    if (typeof response?.answer!=='string' || Object.keys(response).length!==1) return null;
    const answer=checkedAnswer(response.answer,focusedEvidence(question,evidence,instructions),question);
    if (!answer || !(grounded || transport)) return answer;
    if (figures(answer).length || /\b(?:higher|lower|larger|smaller) than\b/i.test(answer)) return null;
    return manual || question.trim()?lead+' '+answer:answer;
}
const interpretationLimits='Preview sampling cannot prove or rule out frame loss. Do not predict playback. '+
    'A/V drift measures change in B sound timing relative to picture since the first usable window. Absolute sync, speed and quality are unknown from drift. '+
    'A file bitrate saving measures data use, not compression efficiency or quality. Discuss VMAF only if asked or scored. It measures quality on corresponding pictures even when pixels differ. ';
// Keep unrelated numbers out of a focused timing question. A combined
// question or custom instructions still gets the complete measured report.
function focusedEvidence(question,evidence,instructions) {
    if (instructions || !/\b(?:sync|drift|timing)\b/i.test(question) ||
        /\b(?:efficiency|compress\w*|bit\s?rate|size|quality|VMAF|frames?|pairs?|gaps?|transport|packets?|programs?|PIDs?)\b/i.test(question)) return evidence;
    return evidence.split('\n',1)[0].match(/Relative A\/V drift estimate\..*?(?= Unpaired pictures| MPEG-TS |$)/)?.[0] || evidence;
}
// Compact writers see a qualitative description of each measured deck.
// Keep the exact counts in the report and use the same priority as Inspect.
function transportBrief(lead) {
    const facts=['The transport scan includes packet counts.'];
    let mux=false, partial=false;
    for (const [,side,fields] of lead.matchAll(/\bMPEG-TS ([AB]) · \d+ packets?\b([^.\n]*)/g)) {
        const notes=[];
        if (/\b[1-9]\d* mux errors?\b/.test(fields)) {
            notes.push(/\b1 mux error\b/.test(fields)?'the scan counted a mux error':'the scan counted mux errors');
            mux=true;
        } else if (/\b0 mux errors\b/.test(fields)) notes.push('the scan counted no mux errors');
        if (/\b[1-9]\d* trailing bytes?\b/.test(fields)) {
            notes.push('the recording ends with a partial packet');
            partial=true;
        }
        if (/\b(?:[2-9]|\d\d+) programs\b/.test(fields)) notes.push('the stream contains multiple programs');
        if (notes.length) facts.push('Deck '+side+' · '+notes.join(', ')+'.');
    }
    facts.push(mux?'Inspect the affected PIDs in the peak error section.':
        partial?'Check the recording end for an incomplete packet.':
        'Check the program map table (PMT) for the expected video and audio PIDs.');
    facts.push('These counts alone cannot establish network loss.');
    return facts.join(' ');
}
function ollamaPrompt({model,question,evidence,style,instructions},size=''){
    const compression=/\b(?:compression|efficiency|bit\s?rate|file size|smaller|savings?)\b/i.test(question) &&
        !/\b(?:audio|sound|drift|sync|settings?|encoder|change|adjust|tune|recommend)\b/i.test(question);
    // A very small model can copy all numbers correctly but swap A and B.
    // For compression questions and automatic comparisons, quote the app's
    // own lead and ask for a qualitative check beside it.
    const lead=evidence.split('\n',1)[0];
    const small=/^qwen2\.5:0\.5b(?:-|$)/i.test(model) || /^\d{1,3}(?:\.\d+)?M$/i.test(size);
    const transport=small && (lead.startsWith('MPEG-TS ') || (lead.includes('MPEG-TS ') && /\b(?:transport|program|PID|PMT|packet|MPEG|PCR|mux)\b/i.test(question+' '+instructions)));
    const grounded=small && !instructions && lead.includes('average file bitrate') && (compression || !question.trim());
    const prompt=transport?
        'Suggest one practical check in the MPEG-TS analyzer for a broadcast engineer. Answer in one short sentence. '+
        'Do not quote numbers or name decks. Do not invent faults, diagnoses or results.':
        grounded?
        'Suggest one practical visual test for an engineer comparing a compressed video with its source. '+
        'Explain what to inspect and why, in one short sentence. Start with an action verb. '+
        'Do not restate the report, name the decks, cite numbers, predict quality or claim you saw the video.':
        'Explain this video report in plain English. Answer the question in two or three short sentences. '+
        'Quote the supplied measurements exactly. Do not invent numbers, causes, playback observations or test results. '+
        interpretationLimits+
        'If evidence is missing say what is unknown. End with a useful check. No commands, markup or links.';
    const facts=transport?
        transportBrief(lead)+' No PCR interval or network arrival readings were supplied.':grounded?[
        lead.includes('lower than')?'The encode has a lower file bitrate.':
            lead.includes('higher than')?'The encode has a higher file bitrate.':'The file bitrates are similar.',
        lead.includes('VMAF NEG')?'A VMAF score is available for matched pictures.':'There is no VMAF score yet.',
        lead.includes('Unpaired pictures')?'Some pictures have no match.':'',
        'How should I inspect fast motion and fine textures for compression artifacts? Mention visible details only.'
    ].join(' '):focusedEvidence(question,evidence,instructions);
    const messages=[{role:'system',content:prompt+styleHint(style)+guidance(instructions)},
        {role:'user',content:'Question: '+(question.trim() || 'Summarize the results.')+'\nMeasured evidence:\n'+facts}];
    return {messages,grounded,transport,lead};
}
// For a one-tap summary, keep the exact first line of the report in the UI.
// Ask the built-in writer to interpret it without regenerating its numbers.
function localPrompt(question,evidence,instructions) {
    const lead=evidence.split('\n',1)[0];
    if (question.trim() || instructions.trim() || !lead || lead.length>850)
        return {question,evidence:focusedEvidence(question,evidence,instructions)};
    const context=[];
    if (lead.includes('average file bitrate')) {
        const direction=lead.includes('lower than')?'lower than':lead.includes('higher than')?'higher than':'about the same as';
        context.push('The whole-file rate for B is '+direction+' A, including audio and container overhead.');
    }
    if (lead.includes('Preview matched')) context.push(lead.includes('Preview matched 0 pairs')?
        'The preview had no verified matches.':'The preview has aligned pictures.');
    if (lead.includes('Unpaired pictures')) context.push('Some pictures have no verified partner. The cause is unknown.');
    if (lead.includes('VMAF NEG averaged')) context.push('The quality measurement compares corresponding pictures, including pictures changed by compression.');
    else if (lead.includes('No VMAF score')) context.push('No quality score is available. Focus on the preview or timing.');
    if (lead.includes('Relative A/V drift estimate.')) context.push('The audio and picture comparison measures relative timing changes between the recordings.');
    if (lead.includes('MPEG-TS ')) context.push(transportBrief(lead));
    if (!context.length) return {question,evidence};
    return {lead,evidence:context.join(' '),
        question:'Suggest one specific check and explain why. Use no numbers. Do not predict playback, assume a fault or claim you viewed the recordings.'};
}
function localReply(text,request) {
    const verified=checkedAnswer(text,request.evidence,request.question);
    if (!request.lead || !verified) return verified;
    return request.lead+' '+verified;
}
export function previewRequest(mode,model,question,evidence,style,instructions,settings) {
    if (mode==='ollama') {
        const {messages}=ollamaPrompt({model,question,evidence,style,instructions});
        return messages.map(m=>m.role+'\n'+m.content).join('\n\n')+'\n\nOptions\n'+JSON.stringify(inferenceOptions(settings,messages))+
            '\nSmall models may receive a simplified check when no custom instructions are set.';
    }
    if (mode==='local') ({question,evidence}=localPrompt(question,evidence,instructions));
    return 'Operator instructions\n'+(instructions || 'Default report summary')+
        '\nStyle · '+style+'\nQuestion\n'+(question || 'Summarize the results.')+'\nMeasured evidence\n'+evidence;
}
// Keep independent measurements together even when one is missing or a
// writer is unavailable. The report owns the figures and their direction.
export function jointReading(question,facts) {
    if (!/\b(?:compress\w*|efficien\w*|bit[- ]?rates?|file sizes?|savings?|smaller)\b/i.test(question) ||
        !/\b(?:drift|sync|synchroni[sz]ation|lip[- ]?sync|(?:audio|sound|a\/v) (?:timing|offset|delay))\b/i.test(question)) return null;
    const lead=facts.split('\n',1)[0];
    const rate=lead.includes('average file bitrate');
    const timing=lead.includes('Relative A/V drift estimate.');
    const change=lead.match(/Largest relative change ([+−-])([\d.]+) ms/);
    const interpretation=[];
    if (rate) interpretation.push('Bitrate measures data use. Judge detail on matched pictures.');
    if (timing) {
        if (Number(change?.[2])>0) interpretation.push('At that point B’s sound moved '+(change[1]==='+'?'later':'earlier')+
            ' relative to its picture compared with the first usable window.');
        interpretation.push('Relative drift cannot establish absolute lip sync or show that compression caused a change.');
    }
    const missing=missingReading(question,facts,true);
    return {
        lead:[lead,...interpretation,missing].filter(Boolean).join(' '), missing,
        check:'Compare the first and last usable windows in A/V sync. Inspect fast motion for lost detail.',
        instructions:'Suggest a specific check to distinguish timing changes from picture detail loss. '+
            'Start with an action verb. Use one short sentence without numbers. Do not assume a fault.',
        context:'The report already shows the file rate and relative sound timing. '+
            (change && Number(change[2])>0?'Relative sound timing varied across the usable windows. ':
             'The operator can compare usable sound windows. ')+
            (lead.includes('VMAF NEG')?'Picture quality was scored on matched pairs.':'The preview can be inspected for detail loss.')
    };
}
// Preview and send the same measured context. Leave the original question
// and any custom operator prompt intact.
export function reportRequest(question,evidence,instructions) {
    const joint=!instructions && jointReading(question,evidence);
    if (!joint || joint.missing) return {evidence,instructions};
    return {evidence:joint.context,instructions:joint.instructions};
}
// The normal writer checks run first. Only use a short practical suggestion
// alongside this answer unless the operator provided custom instructions.
export function jointReply(reading,written,custom=false) {
    const use=!!written && !reading.missing && (custom ||
        /^(?:Compare|Inspect|Listen|Check|Watch|Review|Play|Look|Examine) [^.!?\n\d]{12,190}[.!]?$/i.test(written) &&
        /\b(?:motion|texture|edges?|detail|pictures?|sound|timing|windows?|speech|sync|voice|audio|frames?)\b/i.test(written));
    const advice=use?written:reading.missing?'':reading.check;
    return {answer:[reading.lead,advice].filter(Boolean).join(' '),generated:use};
}
// Route questions about missing measurements before any local or paired
// writer sees the report. A preview count cannot establish transport or sync.
export function missingReading(question,facts,needRateAndTiming=false) {
    const missing=[];
    const transport=/\b(?:programs?|pids?|packets?|mpts|spts|mux|transport stream|mpeg[- ]ts)\b/i;
    if (transport.test(question)) {
        if (!/MPEG-TS [AB] ·/.test(facts))
            missing.push('No transport scan is available. Open MPEG-TS and scan the recording for packets, programs and PIDs.');
        else if ((/\bprograms?\b/i.test(question) && !/\b\d+ programs?\b/i.test(facts)) ||
                 (/\bpids?\b/i.test(question) && !/\b\d+ PIDs?\b/i.test(facts)))
            missing.push('The scan has no count for the requested programs or PIDs. Check the program map in MPEG-TS.');
    }
    if ((needRateAndTiming || /\b(?:drift|sync|synchronization|lip[- ]?sync|audio (?:offset|delay))\b/i.test(question)) &&
        !facts.includes('Relative A/V drift estimate.'))
        missing.push(facts.includes('Audio measured on A and B.')?
            'A/V drift is unknown. Both soundtracks were measured. Check A/V sync for usable windows with distinct shared sound and stable picture timing.':
            'A/V drift is unknown. Measure audio on both decks and check A/V sync for a relative timing estimate.');
    if ((needRateAndTiming || /\b(?:bitrate savings|compression efficiency|how efficient (?:is|was) (?:the )?compression|how much (?:smaller|bitrate)|file size savings)\b/i.test(question)) &&
        !facts.includes('average file bitrate'))
        missing.push('Bitrate savings are unknown. Compare two complete local files of similar duration with matching pictures.');
    return missing.join(' ');
}
const relativeTiming=/relative (?:(?:sound )?timing|a\/v drift)/i;
// A model can repeat the right numbers while changing what they measure.
// Check each statement separately so advice can still discuss uncertainty.
function misreadsReport(text,evidence,question) {
    // Small writers sometimes echo their instructions instead of answering.
    if (text.includes('Discuss VMAF only if asked or scored.')) return true;
    const preview=/preview|unpaired|callback|unmatched|no verified partner/i.test(evidence);
    const timing=relativeTiming.test(evidence);
    const transportOnly=/MPEG-TS [AB] ·|transport scan/i.test(evidence) &&
        !/Full-file VMAF|quality measurement compares/i.test(evidence) &&
        !/\b(?:VMAF|quality|compression)\b/i.test(question);
    const change=evidence.match(/\bchange ([+−-]?\d+(?:\.\d+)?)\s*ms\b/i);
    const caveat=/\b(?:cannot|can't|do(?:es)? not|doesn't|don't) (?:necessarily )?(?:prove|establish|mean|confirm|indicate|imply|guarantee|tell|determine|rule out|show)\b|\bnot possible to (?:tell|determine|verify)\b/i;
    const advice=/\b(?:check|inspect|test|look|listen|watch|verify|see) (?:for|whether|if)\b/i;
    const lost=/\b(?:frames?|pictures?)\s+(?:(?:are|were|have been|was|is)\s+)?(?:missing|lost|dropped|skipped|improperly recorded)\b|\b(?:missing|drop|dropped|lost|skipped) (?:frames?|pictures?)\b|\b(?:no|zero|confirmed) frame loss\b|\b(?:encoder?|file|recording) (?:missed|dropped|lost|skipped) \d+ frames?\b/i;
    const smooth=/\b(?:smoothly|smooth playback|stutter[- ]free|without (?:interruptions|stutters?))\b/i;
    for (const line of text.split(/[!?\n;]|\.(?!\d)|,\s+(?:but|and)\s+/i)) {
        // Coverage is a count. The last observed offset is not the change.
        if (/\bVMAF scores? (?:is|are|was|were) \d+\s*\/\s*\d+/i.test(line)) return true;
        const delta=line.match(/\bchange(?:d)? (?:of |by |is |was )?([+−-]?\d+(?:\.\d+)?)\s*(?:ms|milliseconds?)\b/i);
        if (change && delta && figures(change[1])[0]!==figures(delta[1])[0]) return true;
        if (transportOnly && /\b(?:check|inspect|compare|run|look at) (?:the )?VMAF\b/i.test(line)) return true;
        if (caveat.test(line) || advice.test(line)) continue;
        // Preserve the direction of the measured comparison. Swapping the
        // denominator changes both the meaning and magnitude of a percentage.
        if (/\bB[’']s average file bitrate is/i.test(evidence) &&
            /\bA[’']s (?:average )?(?:file )?bitrate (?:is|was) [\d.]+%\s*(?:higher|lower)\b/i.test(line)) return true;
        if (timing && /\bB moved from .+? relative to A\b/i.test(evidence) &&
            /\bA moved from .+? relative to B\b/i.test(line)) return true;
        if (timing && /\b(?:playback |video |audio )?speed\b/i.test(line) &&
            /\b(?:changed|increased|decreased|milliseconds?|ms)\b/i.test(line)) return true;
        if (/\bcompression efficiency is measured by (?:the )?(?:file )?bitrate\b/i.test(line)) return true;
        if (transportOnly && !timing && /\b(?:check|inspect|measure) (?:the )?(?:relative )?A\/V drift\b/i.test(line)) return true;
        if (/\bcompression efficiency\b.{0,25}\d[\d.]*\s*%/i.test(line)) return true;
        if (timing && /\bdrift\b/i.test(line) && /\b(?:bitrate|quality)\b/i.test(line) &&
            !/\b(?:not|independent|separate|unrelated)\b/i.test(line) &&
            /\b(?:indicat\w*|impl\w*|compar\w*|determines?|show\w*|predict\w*)\b/i.test(line)) return true;
        if (timing && /\b(?:are|is|were|was) (?:perfectly )?(?:synchronized|in sync)\b/i.test(line)) return true;
        if (smooth.test(line) && /\b(?:expect|guarantee[sd]?|will|should|plays?|can)\b/i.test(line)) return true;
        if (preview && (lost.test(line) || /\bVMAF\b.*\bmeasure(?:s|ment)? (?:of )?frame loss\b/i.test(line))) return true;
        if (timing && /\b(?:video|audio|picture|soundtrack|sound)\b/i.test(line) &&
            (/\b(?:ahead of|behind|delayed by|faster than|slower than|leads|lags|out of sync)\b/i.test(line) ||
             /\baudio quality\b.{0,40}\b(?:lower|higher|better|worse)\b/i.test(line))) return true;
    }
    return false;
}
function checkedAnswer(answer,evidence,question) {
    if (typeof answer!=='string' || typeof evidence!=='string') return null;
    const text=answer.trim();
    if (!text || text.length>1200 || /[<>]/.test(text) || privateText.test(text)) return null;
    // A saved packet scan alone cannot establish loss or complete delivery.
    // The same measured token may otherwise pass both number and unit checks.
    if (/\b(?:packets?|transport|mux|MPEG-TS|TEI|continuity)\b/i.test(evidence)) {
        const plain=text.normalize('NFKC').replace(/[\p{Cf}*_]/gu,'').replace(/[\s‐‑–—-]+/g,' ');
        for (const clause of plain.split(/[.!?;]/)) {
            if (!/\b(?:packets?|packetloss|network|datagrams?)\b/i.test(clause)) continue;
            if (/\b(?:packetloss|loss(?:es)?|lost|missing|missed|drop(?:s|ped|ping)?|discarded|delivered|arrived|intact)\b/i.test(clause))
                return null;
        }
    }
    // Guard common misreadings even if the model copied every digit.
    // A writer can mistake a verified pairing for a pixel identity check.
    // Keep legitimate identity controls and negated statements intact.
    const identityOnly=/\bonly (?:pixel[- ]?)?identical (?:pictures?|frames?|images?|videos?)[^.!?]{0,90}\bVMAF\b/i;
    const requiresIdentity=/\bVMAF (?:requires?|needs?|only (?:scores?|compares?|works (?:on|with))) (?:pixel[- ]?)?identical (?:pictures?|frames?|images?|videos?)\b/i;
    if (identityOnly.test(text) || requiresIdentity.test(text)) return null;
    if (/\b(?:frame ?rate|fps)\b.{0,50}\b(?:ms|milliseconds?)\b|\b(?:ms|milliseconds?)\b.{0,50}\b(?:fps|frame ?rate)\b/i.test(text) ||
        (relativeTiming.test(evidence) && /\b(?:frame ?rate|fps)\b/i.test(text))) return null;
    if (/\b(?:bitrate|file size)\b/i.test(evidence) &&
        /\d+(?:\.\d+)?\s*%\s*(?:more|less)\s+efficient\b/i.test(text)) return null;
    if (misreadsReport(text,evidence,question)) return null;
    if (/MPEG-TS [AB] ·/.test(evidence) && /VMAF.{0,60}packet loss|packet loss.{0,60}VMAF/i.test(text))return null;
    const supplied=new Set(figures(evidence));
    // A tiny model may relabel a packet count as a program count. Check
    // number + unit together before displaying a transport interpretation.
    {
        const counts=s=>[...s.matchAll(/\b(\d[\d,]*)[ \t]+(program|PID|packet|mux error|trailing byte)s?\b/gi)]
            .map(m=>m[1].replaceAll(',','')+' '+m[2].toLowerCase());
        const recorded=new Set(counts(evidence));
        if (counts(text).some(n=>!recorded.has(n))) return null;
    }
    return figures(text).every(n=>supplied.has(n)) ? text : null;
}


// Registry names only. A preset or manually entered tag can never select
// another API endpoint, local path, custom protocol or cloud execution.
export function downloadTag(name){
    return typeof name==='string' && name.length<=160 &&
        !/(^|[.:/_-])(cloud|remote|localhost)([.:/_-]|$)/i.test(name) &&
        !/[^a-zA-Z0-9_.:/-]/.test(name) &&
        /^((hf\.co\/)?[a-z0-9]+([_-][a-z0-9]+)*\/)?[a-z0-9]+([._-][a-z0-9]+)*:[a-z0-9]+([._-][a-z0-9]+)*$/i.test(name);
}
async function installModel(model){
    if(!local() || !downloadTag(model))return null;
    // Reuse installed weights. A normal install never updates an existing tag.
    if(!(await available()).includes(model)){
        const response=await fetch(endpoint+'pull',{
            method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:true})
        });
        if(!response.ok || !response.body)return null;
        const reader=response.body.getReader(), decoder=new TextDecoder();
        let rest='',success=false,bytes=0;
        function observe(line){
            if(!line.trim())return;
            const item=JSON.parse(line);
            if(item.error)throw Error();
            success=item.status==='success';
            const {total,completed=0}=item;
            if(Number.isSafeInteger(total) && total>0 && Number.isSafeInteger(completed) && completed>=0)
                self.postMessage({progress:Math.min(100,Math.floor(completed*100/total)),total});
        }
        for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            bytes+=value.byteLength;
            if(bytes>32*1024*1024)throw Error();
            const lines=(rest+decoder.decode(value,{stream:true})).split('\n');
            rest=lines.pop();
            if(rest.length>16384)throw Error();
            for(const line of lines)observe(line);
        }
        observe(rest+decoder.decode());
        if(!success)return null;
    }
    const details=await api('show',{model});
    if(!weights(details) || !details.capabilities?.includes('completion'))return {unsupported:true};
    // Re-list so that the selector reflects the exact name used by Ollama.
    const models=await available();
    return models.includes(model)?{models}:null;
}

// The worker checks its own origin as well. A hosted player cannot discover
// installed models, even if a link to its settings was shared.
if (typeof DedicatedWorkerGlobalScope!=='undefined' && self instanceof DedicatedWorkerGlobalScope && local()) {
    self.onmessage=async ({data})=>{
        try {self.postMessage(data.action==='list'?await available():data.action==='install'?await installModel(data.model):data.action==='answer'?await explain(data):null);}
        catch (e) {
            const code=['memory','service','missing','context'].includes(e?.message)?e.message:'connection';
            self.postMessage(data.action==='answer'?{issue:code}:null);
        }
    };
}

// The hosted player can pair only after the operator supplies the exact
// private HTTPS helper and its one-use code. No discovery, persistence,
// credentials, redirects, media or connections to the raw Ollama port.
const labsPlayer=()=>location.origin==='https://ensomnia.net' &&
    /^\/lab\/videobench\/(?:index\.html)?$/.test(location.pathname);
// import.meta.url keeps the published module's -p and ten lowercase digest digits.
const labsPairWorker=()=>location.origin==='https://ensomnia.net' &&
    /^\/lab\/videobench\/report-model(?:-p[0-9a-f]{10})?\.js$/.test(location.pathname);
export function privateComputer(input) {
    const parts=/^https:\/\/((?:[0-9]{1,3}\.){3}[0-9]{1,3})(?::([1-9]\d{0,4}))?(?:\/|\/videobench\/(?:#gsi)?)?$/.exec(input);
    if(!parts) return null;
    const ip=parts[1].split('.').map(Number), [a,b]=ip, port=Number(parts[2]||443);
    if(ip.some(x=>x>255) || ip.join('.')!==parts[1] || port===11434 || port>65535 ||
        !(a===10 || a===172 && b>=16 && b<=31 || a===192 && b===168 || parts[1]==='127.0.0.1')) return null;
    return 'https://'+parts[1]+(port===443?'':':'+port);
}

// The same worker module as local Ollama, with a separate, narrow protocol
// for the opt-in private helper. One action per worker, only JSON responses.
if(typeof DedicatedWorkerGlobalScope!=='undefined' && self instanceof DedicatedWorkerGlobalScope && labsPairWorker()){
    self.onmessage=async ({data:{host,path,data,key}})=>{
        try {
            if(!host || privateComputer(host)!==host || !['pair','rank','answer','unpair'].includes(path) ||
                (path==='pair' ? (key || !/^\d{8}$/.test(data.code)) : !/^[A-Za-z0-9_-]{43}$/.test(key))) throw Error();
            const headers={'Content-Type':'application/json'};
            if(key)headers.Authorization='Bearer '+key;
            const body=JSON.stringify(data);
            if(body.length>16384) throw Error();
            const r=await fetch(host+'/videobench/_'+path+'/',{method:'POST',mode:'cors',cache:'no-store',
                credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers,body});
            if(!r.ok)return self.postMessage({failure:r.status});
            if(!r.headers.get('content-type')?.startsWith('application/json') ||
               !/^[1-9]\d{0,4}$/.test(r.headers.get('content-length')) || +r.headers.get('content-length')>16384)
                throw Error();
            self.postMessage(await r.json());
        } catch {self.postMessage(null);}
    };
}
function requestComputer(host,path,data,key,signal) {
    return new Promise(resolve=>{
        let worker;
        function finish(value) {
            signal.removeEventListener('abort',stop);
            worker?.terminate();
            resolve(value);
        }
        const stop=()=>finish(null);
        if(signal.aborted)return stop();
        try {
            worker=new Worker(import.meta.url,{type:'module'});
            signal.addEventListener('abort',stop,{once:true});
            worker.onerror=worker.onmessageerror=stop;
            worker.onmessage=event=>finish(event.data);
            worker.postMessage({host,path,data,key});
        } catch {stop();}
    });
}
// Existing status regions announce the specific action and outcome. The tab
// reflects all active model requests, including work started from Report.
export function mountModelActivity(tab) {
    const icon=document.createElement('span');
    icon.className='ai-brain';
    icon.setAttribute('aria-hidden','true');
    icon.textContent='🧠';
    tab.replaceChildren(tab.textContent.replace('🧠',''),icon);
    const active=new Set();
    return async (signal,work)=>{
        if(signal.aborted)return null;
        const finish=()=>{
            active.delete(finish);
            if(!active.size)tab.removeAttribute('aria-busy');
        };
        active.add(finish);
        tab.setAttribute('aria-busy','true');
        signal.addEventListener('abort',finish,{once:true});
        try {return await work();}
        finally {
            signal.removeEventListener('abort',finish);
            finish();
        }
    };
}

export function mountPairedService($,noteKey) {
    const hosted=labsPlayer();
    if (!hosted && (location.protocol!=='https:' || location.pathname.split('/')[1]!=='videobench' ||
        !document.querySelector('meta[name="videobench-pairing"][content="same-origin"]'))) return null;
    const address=$('paired-address');
    $('paired-host').hidden=!hosted;
    let host=null;
    const mode=$('gi-model'), option=mode.querySelector('[value="paired"]');
    const writer=mode.querySelector('[value="paired-text"]');
    const enter=$('paired-code'), connect=$('paired-connect'), leave=$('paired-disconnect');
    const status=$('paired-status'), notice=$('paired-disclosure');
    const jump=$('paired-jump'), allow=$('paired-write');
    let token=null, ranking=null, expiry, offered=false;
    jump.hidden=!hosted;
    jump.onclick=()=>{
        const target=token ? (offered ? allow : leave) : address;
        target.focus();
        $('paired-setup').scrollIntoView({block:'nearest'});
    };
    $('paired-setup').hidden=false;
    mode.addEventListener('change',()=>{notice.hidden=mode.value!=='paired';});
    const cancel=()=>{
        ranking?.abort();
        ranking=null;
    };
    function reset(message) {
        cancel();
        clearTimeout(expiry);
        token=null;
        offered=false;
        allow.hidden=true;
        jump.textContent='Pair a Mac or PC';
        address.disabled=false;
        enter.value='';
        connect.hidden=$('paired-label').hidden=false;
        leave.hidden=option.disabled=option.hidden=notice.hidden=true;
        option.textContent='Private Ollama';
        status.textContent=message;
        const selected=['paired','paired-text'].includes(mode.value);
        writer.disabled=writer.hidden=true;
        writer.textContent='Private computer · Explain';
        option.remove();
        writer.remove();
        if(selected){
            mode.value='standard';
            mode.dispatchEvent(new Event('change'));
        }
    }
    async function post(path,data,key,controller=new AbortController()) {
        const timer=setTimeout(()=>controller.abort(),path==='answer'?45000:path==='rank'?30000:9000);
        try {
            if(hosted)return await requestComputer(host,path,data,key,controller.signal);
            const headers={'Content-Type':'application/json'};
            if (key) headers.Authorization='Bearer '+key;
            const r=await fetch('/videobench/_'+path+'/',{
                method:'POST',headers,body:JSON.stringify(data),cache:'no-store',
                credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'origin',signal:controller.signal
            });
            if (!r.ok) return {failure:r.status};
            if(!r.headers.get('content-type')?.startsWith('application/json'))return null;
            return await r.json();
        } catch {return null;}
        finally {clearTimeout(timer);}
    }
    function selectWriter() {
        offered=false;
        allow.hidden=true;
        writer.hidden=writer.disabled=false;
        mode.add(writer);
        mode.value='paired-text';
        mode.dispatchEvent(new Event('change'));
        status.textContent='Paired for up to 30 minutes in this tab. '+writer.textContent+'. Choose Done, then Summarize or Send in LLM AI.';
    }
    allow.onclick=event=>{
        if(!event.isTrusted || !offered || !token || !$('options-view').open || !$('model-setup').open)return;
        selectWriter();
    };
    connect.onclick=async event=>{
        if(!event.isTrusted || connect.disabled || token || !$('options-view').open || !$('model-setup').open)return;
        if(hosted) {
            host=privateComputer(address.value.trim());
            if(!host) {
                status.textContent='Enter the private HTTPS address printed by VideoBench. Do not use the Ollama port or a public URL.';
                address.focus();
                return;
            }
            address.value=host;
        }
        const code=enter.value;
        if (!/^\d{8}$/.test(code)) {
            status.textContent='Enter all eight digits from your computer.';
            enter.focus();
            return;
        }
        enter.value='';
        address.disabled=enter.disabled=connect.disabled=true;
        status.textContent='Checking the one-time code…';
        const reply=await post('pair',{code});
        enter.disabled=connect.disabled=false;
        if(typeof reply?.token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(reply.token) || !localName(reply.model)){
            address.disabled=false;
            status.textContent=reply?.failure===401?'Code not accepted. Check the eight digits and try again.':
                reply?.failure===503?'Model unavailable. Check Ollama on the paired computer.':
                hosted?'Could not connect. Check the private address, trusted certificate, local network permission and --allow-labs. You can also open the private player directly.':
                'Could not pair. Restart the private server for a fresh code.';
            return;
        }
        token=reply.token;
        option.textContent='Private Ollama · '+reply.model;
        option.hidden=option.disabled=leave.hidden=false;
        connect.hidden=$('paired-label').hidden=true;
        jump.textContent='Manage paired computer';
        mode.add(option);
        // The hosted helper grants a capability. The person using this tab chooses whether to use it.
        offered=reply.answers===true;
        if(offered)writer.textContent='Write with '+reply.model+' · paired';
        if(!hosted && offered)selectWriter();
        else {
            allow.hidden=!offered;
            mode.value='paired';
            mode.dispatchEvent(new Event('change'));
            status.textContent='Paired for up to 30 minutes in this tab. Find notes only with '+reply.model+'. '+
                (offered?'Select “Use written answers” to enable Send and Summarize.':
                    'For written replies, restart the helper with --allow-answers and pair again.');
        }
        expiry=setTimeout(()=>reset('Session ended. Restart the private server for a new code.'),1800000);
    };
    leave.onclick=async event=>{
        if (!event.isTrusted || !token)return;
        const key=token;
        reset('Disconnecting…');
        connect.disabled=true;
        const reply=await post('unpair',{},key);
        connect.disabled=false;
        status.textContent=reply && !reply.failure?'Disconnected. Restart the private server for a new code.':
            'Disconnected here. Stop the private server to end the session there.';
    };
    return {cancel,async answer(question,evidence,event,signal,style='plain',instructions='',onIssue){
        if(!token || writer.disabled || mode.value!=='paired-text' || !event?.isTrusted || ranking ||
            !(event.type==='click'||(event.type==='keydown' && event.key==='Enter')) ||
            signal?.aborted || !validInput(question,evidence) || !validGuidance(instructions) || !Object.hasOwn(styles,style))return null;
        const controller=ranking=new AbortController();
        const stop=()=>controller.abort();
        signal?.addEventListener('abort',stop,{once:true});
        const reply=await post('answer',{question,evidence,style,...(instructions?{instructions}:{})},token,controller);
        signal?.removeEventListener('abort',stop);
        if(ranking!==controller)return null;
        ranking=null;
        if(signal?.aborted || mode.value!=='paired-text')return null;
        if(reply?.failure===401 || reply?.failure===410) {
            reset('Pairing expired. Restart the private server for a new code.');
            return null;
        }
        // Pairing confirms consent and connectivity, never model readiness.
        // Keep failures on this request. Never echo server text or send again.
        if(!reply || reply.failure) {
            const reason=controller.signal.aborted?'The paired computer took too long to answer.':
                reply?.failure===503?'The paired computer could not produce an answer. Check the selected model in Ollama.':
                reply?.failure===429?'The paired computer is busy. Try again shortly.':
                reply?.failure===400?'The paired computer declined the request. Try a shorter question.':
                'No answer arrived. Check the private helper and the connection to your paired computer.';
            onIssue?.(reason+' Showing measurements.');
            return null;
        }
        return checkedAnswer(reply.answer,evidence,question);
    },async rank(items,event) {
        if(!token || !event?.isTrusted || mode.value!=='paired' || ranking)return null;
        const keys=items.map(noteKey);
        if(keys.length<2 || keys.length>7 || !keys.every(k=>Object.hasOwn(names,k)))return null;
        const controller=ranking=new AbortController();
        const reply=await post('rank',{keys},token,controller);
        if(ranking!==controller)return null;
        ranking=null;
        if(controller.signal.aborted)return null;
        if(reply?.failure===401 || reply?.failure===410)reset('Pairing expired. Restart the private server for a new code.');
        const i=reply?.index;
        return Number.isInteger(i) && i>=0 && i<keys.length?i:null;
    }};
}

export function mountLocalService($,mac=false,choice=null) {
    if (!local()) return null;
    const find=$('ollama-find'), picker=$('ollama-model'), status=$('ollama-status'), mode=$('gi-model');
    const option=mode.querySelector('[value="ollama"]');
    const test=$('ollama-test'), idleTest=$('gi-idle-test'), idle=$('gi-idle-source');
    const issues={
        context:'The question and report need more room. Choose Auto or a larger context window, or narrow the report.',
        memory:'Ollama ran out of memory loading this model. Choose a smaller installed model or free memory and retry.',
        service:'Ollama could not run this request. Try a smaller model or restart Ollama.',
        worker:'The local worker could not run. Reload the player and test again.',
        connection:'Could not reach the local model. Check that Ollama is running and use Find models.',
        missing:'This model is unavailable. Use Find models and choose an installed model.',
        timeout:'No answer within 90 seconds. Try a smaller installed model.'
    };
    $('ollama-setup').hidden=false;
    let cancel=null, issue='', testing=null;
    // A tag in /api/tags proves installation only. Keep the last outcome for
    // each tag in this page, never the question, answer or server error.
    const outcomes=new Map();
    // Remember depends on a past success, independently of the latest reply.
    function canRemember(name) {
        const result=outcomes.get(name);
        return result?.passed || result?.label==='Answered';
    }
    let pending=null;
    function label(name) {
        return name+' · '+(outcomes.get(name)?.label || 'Installed · Untested');
    }
    function selection() {
        return label(picker.value)+'. '+(outcomes.get(picker.value)?.note ||
            'Test with sample data to check that it can answer on this computer.');
    }
    function list(names) {
        for (const name of outcomes.keys()) if (!names.includes(name)) outcomes.delete(name);
        picker.replaceChildren(new Option('Choose a model…',''));
        for (const name of names) picker.add(new Option(label(name),name));
    }
    function request(data,ms,signal,progress) {
        pending=null;
        cancel?.();
        return new Promise(resolve=>{
            let worker;
            const finish=value=>{
                if (cancel!==stop) return;
                cancel=null;
                signal?.removeEventListener('abort',stop);
                worker?.terminate();
                clearTimeout(timer);
                resolve(value);
            };
            const stop=()=>finish(undefined); // Cancellation has no test result.
            const failed=()=>finish({issue:'worker'});
            const timer=setTimeout(()=>finish(data.action==='answer'?{issue:'timeout'}:null),ms);
            cancel=stop;
            if (signal?.aborted) return stop();
            signal?.addEventListener('abort',stop,{once:true});
            try {
                worker=new Worker(import.meta.url,{type:'module',credentials:'omit'});
                worker.onmessage=event=>{
                    if(cancel!==stop)return;
                    if(progress && Number.isInteger(event.data?.progress))progress(event.data);
                    else finish(event.data);
                };
                worker.onerror=event=>{event.preventDefault();failed();};
                worker.onmessageerror=failed;
                worker.postMessage(data);
            } catch {failed();}
        });
    }
    function select() {
        pending=null;
        cancel?.();
        issue='';
        testing?.abort();
        option.hidden=option.disabled=!picker.value;
        if (picker.value) {
            option.textContent='Ollama · '+picker.value;
            if (!option.isConnected) mode.add(option);
            mode.value='ollama';
            status.textContent=selection();
        } else {
            if (mode.value==='ollama') mode.value='standard';
            option.remove();
            status.textContent='Ollama off. Measured notes are ready.';
        }
        mode.dispatchEvent(new Event('change'));
    }
    mode.addEventListener('change',()=>{
        pending=null;
        testing?.abort();
        test.hidden=idleTest.hidden=mode.value!=='ollama' || !picker.value;
        idle.textContent=test.hidden?'':selection();
        if (mode.value==='ollama' || !picker.value) return;
        cancel?.();
        picker.value='';
        option.hidden=option.disabled=true;
        option.remove();
        status.textContent='Ollama off. Choose a model to use it again.';
    });
    picker.onchange=select;
    const choices=$('ollama-choice'), custom=$('ollama-tag'), download=$('ollama-download');
    const stopPull=$('ollama-stop'), meter=$('ollama-progress'), update=$('ollama-update');
    let installing=null;
    function choose(){
        const other=choices.value==='custom';
        $('ollama-tag-label').hidden=!other;
        const name=other?custom.value.trim():choices.value;
        const installed=picker.options && Array.from(picker.options).some(o=>o.value && o.value===name);
        download.textContent=installed?'Use installed model':'Download and use';
        update.textContent=other?'Use a trusted library tag. Check its size before downloading.':'';
    }
    choices.onchange=custom.oninput=choose;
    stopPull.onclick=()=>installing?.abort();
    $('options-view').addEventListener('close',()=>{
        installing?.abort();
        testing?.abort();
    });
    download.onclick=async event=>{
        if(!event.isTrusted || installing || find.disabled || !$('options-view').open || !$('model-setup').open)return;
        const model=choices.value==='custom'?custom.value.trim():choices.value;
        if(!downloadTag(model)){
            update.textContent='Enter a local model:tag, publisher/model:tag or hf.co/author/model:tag. No URLs or cloud models.';
            return;
        }
        const controller=installing=new AbortController();
        const wasDisabled=picker.disabled;
        picker.disabled=download.disabled=find.disabled=choices.disabled=custom.disabled=true;
        meter.hidden=stopPull.hidden=false;
        meter.removeAttribute('value');
        update.textContent='Checking '+model+' in Ollama… Keep this window open.';
        const result=await request({action:'install',model},1800000,controller.signal,({progress,total})=>{
            meter.value=progress;
            update.textContent=model+' · '+progress+'% of this '+Math.ceil(total/1e6)+' MB layer';
        });
        installing=null;
        picker.disabled=wasDisabled;
        download.disabled=find.disabled=choices.disabled=custom.disabled=false;
        meter.hidden=stopPull.hidden=true;
        if(controller.signal.aborted || !$('options-view').open){
            update.textContent='Stopped waiting. Ollama may retain partial files. Use Find models to check.';
        }else if(result?.issue==='worker'){
            update.textContent=issues.worker;
        }else if(result?.unsupported){
            update.textContent='This model cannot write local text answers. Choose a text generation model.';
        }else if(!result?.models?.includes(model)){
            update.textContent='Could not load this model. Check the local Ollama service, tag, network and free space. Your existing choice is unchanged.';
        }else{
            list(result.models);
            picker.disabled=false;
            picker.value=model;
            select();
            choose();
            update.textContent=model+' is installed. See the selected model above for its last result.';
        }
    };
    find.onclick=async event=>{
        if (!event.isTrusted || find.disabled || !$('options-view').open || !$('model-setup').open) return;
        const previous=picker.value;
        picker.disabled=find.disabled=true;
        find.textContent='Finding models…';
        status.textContent='Checking Ollama on this computer…';
        const models=await request({action:'list'},4000);
        find.disabled=false;
        find.textContent='Check models again';
        if (Array.isArray(models)) {
            list(models);
            if (previous && models.includes(previous)) picker.value=previous;
            else if (previous) select();
        }
        picker.disabled=picker.options.length<2;
        if (models?.issue==='worker') {
            status.textContent=issues.worker;
        } else if (!Array.isArray(models)) {
            status.textContent='Could not reach Ollama. Start it on this computer and try again. Measured notes still work.';
        } else if (!models.length) {
            status.textContent='No local GGUF models found. Install a text model in Ollama, then check again.';
        } else {
            choose();
            status.textContent='Found '+models.length+(models.length===1?' installed model.':' installed models.')+
                (picker.value?' Selected '+selection():' Choose one and test it with sample data.');
        }
        if ($('options-view').open) status.scrollIntoView({block:'nearest'});
    };
    const service={
        cancel:()=>{pending=null;cancel?.();},
        cancelTest:()=>testing?.abort(),
        issue:()=>issue,
        async answer(question,evidence,event,signal,style='plain',instructions='',settings) {
            issue='';
            const manual=event?.isTrusted && (event.type==='click' || (event.type==='keydown' && event.key==='Enter'));
            const automatic=event===null && question==='' && $('gi-auto-write')?.checked;
            const model=picker.value;
            if ((!manual && !automatic) || !model || mode.value!=='ollama' || !validInput(question,evidence) || !validGuidance(instructions)) return null;
            const task=request({action:'answer',model,question,evidence,style,instructions,settings,manual},90000,signal);
            const current=pending={model,signal,automatic};
            const reply=await task;
            if (pending!==current || reply===undefined || signal?.aborted || mode.value!=='ollama' || model!==picker.value ||
                (automatic && !$('gi-auto-write')?.checked)) return null;
            const usable=typeof reply==='string' && reply.trim();
            if (!usable) issue=Object.hasOwn(issues,reply?.issue) ? issues[reply.issue] :
                'The reply could not be verified against the measurements. Try a more focused prompt.';
            current.issue=issue;
            return usable ? reply : null;
        },
        // The player can withhold a worker reply after checking the selected
        // reading. Only the current display decision can finish this request.
        displayed(signal,used) {
            if (!pending || pending.signal!==signal || pending.issue===undefined) return;
            const {model,automatic,issue:failure}=pending;
            pending=null;
            if (signal?.aborted || mode.value!=='ollama' || model!==picker.value ||
                (automatic && !$('gi-auto-write')?.checked)) return;
            const passed=canRemember(model);
            outcomes.set(model,failure ? {label:'No usable answer',note:failure,passed} :
                used ? {label:'Answered',note:'The last reply passed the checks.'} :
                {label:'Withheld',note:'The last reply failed the report checks. Only measurements were shown.',passed});
            const selected=picker.selectedOptions?.[0];
            if (selected) selected.textContent=label(model);
            status.textContent=idle.textContent=selection();
        }
    };
    const sample={question:'What should I check in this transport stream?',
        evidence:'MPEG-TS A · 137 packets, 0 mux errors, 3 programs, 14 PIDs. 37 trailing bytes.'};
    if (choice) {
        // Stage candidates separately. Only a successful, explicitly requested
        // sample may replace the current writer. Never submit a loaded report.
        const panel=$('model-setup'), dialog=$('options-view'), box=document.createElement('section');
        function control(tag,id,text='') {
            const el=document.createElement(tag);
            el.id='mac-ai-'+id;
            el.textContent=text;
            if (tag==='button') { el.type='button'; el.className='console-key'; }
            box.append(el);
            return el;
        }
        const bootstrap=mac && globalThis.webkit?.messageHandlers?.videoBenchCapture;
        const setup=control('button','install','Set up AI on this Mac');
        const disclosure=control('p','install-info','Use Ollama and Qwen3 4B Instruct. If both are missing, setup needs about 2.74 GB of downloads. You’ll see the size and choose whether to continue.');
        const stopSetup=control('button','install-stop','Cancel setup');
        setup.hidden=disclosure.hidden=stopSetup.hidden=true;
        setup.setAttribute('aria-describedby',disclosure.id);
        const start=control('button','setup',mac?'Set up AI on this Mac':'Set up AI on this computer');
        const note=control('p','note');
        note.setAttribute('role','status');
        const candidate=control('select','candidate'), run=control('button','test','Test and use');
        candidate.setAttribute('aria-label','Installed Ollama model to test');
        run.setAttribute('aria-describedby',note.id);
        const remember=control('button','remember',mac?'Remember model on this Mac':'Remember model in this browser');
        const saved=control('p','saved'), forget=control('button','forget','Forget saved choice');
        saved.setAttribute('role','status');
        remember.setAttribute('aria-describedby',saved.id);
        $('candle-mac').before(box);
        let names=[], checking=null, preferred='', saving=false, revision=0;
        if (bootstrap) {
            const send=op=>bootstrap.postMessage({op});
            Promise.resolve().then(()=>send('ollamaSetupAvailable')).then(ok=>{
                if (ok!==true) return;
                setup.hidden=disclosure.hidden=false;
                start.textContent='Check other installed models';
                if (!checking && !installing && !testing && mode.value!=='ollama') reset();
            }).catch(()=>{});
            stopSetup.onclick=e=>{ if (e.isTrusted && !stopSetup.hidden) installing?.abort(); };
            panel.addEventListener('toggle',()=>{ if (!panel.open && !stopSetup.hidden) installing?.abort(); });
            mode.addEventListener('change',()=>{ if (!stopSetup.hidden) installing?.abort(); });
            setup.onclick=async e=>{
                if (!e.isTrusted || setup.hidden || !dialog.open || !panel.open ||
                    testing || saving || installing || cancel || find.disabled) return;
                reset();
                const initial=mode.value;
                const token=installing=new AbortController();
                const controls=[setup,start,find,picker,download,test,idleTest,remember,forget];
                const original=controls.map(x=>x.disabled);
                for (const control of controls) control.disabled=true;
                stopSetup.hidden=false;
                note.textContent='Checking Ollama on this Mac…';
                const current=()=>installing===token && !token.signal.aborted && mode.value===initial && dialog.open && panel.open;
                token.signal.addEventListener('abort',()=>{
                    send('ollamaSetupCancel').catch(()=>{});
                },{once:true});
                let pending=false;
                const timer=setInterval(async()=>{
                    if (!current() || pending) return;
                    pending=true;
                    try {
                        const r=await send('ollamaSetupProgress');
                        if (!current() || !r?.stage || typeof r.stage!=='string') return;
                        const size=r.total>0 && Number.isSafeInteger(r.total) && Number.isSafeInteger(r.done) && r.done>=0 && r.done<=r.total;
                        note.textContent=r.stage+(size?' · '+Math.floor(100*r.done/r.total)+'%':'');
                    } catch { /* A progress event cannot complete setup. */ }
                    finally { pending=false; }
                },500);
                let result, valid;
                try { result=await send('ollamaSetup'); }
                catch { /* Keep the previous writer selected. */ }
                finally {
                    clearInterval(timer);
                    valid=current();
                    installing=null;
                    controls.forEach((x,i)=>x.disabled=original[i]);
                    stopSetup.hidden=true;
                }
                if (!valid) {
                    if (mode.value===initial && panel.open && dialog.open) note.textContent='Setup canceled. Your current writer is unchanged.';
                    return;
                }
                if (result?.model!=='qwen3:4b-instruct') {
                    note.textContent=typeof result?.issue==='string' && result.issue?result.issue:'Setup did not finish. Try again or use Measurements.';
                    return;
                }
                const model=result.model;
                outcomes.set(model,{label:'Answered',note:'Confirmed the test tape measurements.'});
                list([...new Set([...picker.options].map(o=>o.value).filter(localName).concat(model))]);
                picker.disabled=false;
                picker.value=model;
                select();
                choose();
                note.textContent='Ready · Ollama · '+model+'. Choose Done, then ask about your report.';
            };
        }
        function showChoice() {
            const active=mode.value==='ollama' && picker.value;
            const tested=active && canRemember(active);
            remember.hidden=!tested || active===preferred;
            forget.hidden=!preferred;
            saved.textContent=(preferred?'Saved choice · '+preferred+'. ':'')+
                (tested && active!==preferred?'Remember saves just the model name. No question or report is saved. ':
                    preferred?(setup.hidden || preferred==='qwen3:4b-instruct'
                        ? 'Choose Set up AI to check it again. '
                        : 'Choose Check other installed models to retest your saved choice. '):'');
        }
        async function preference(tag) {
            const version=++revision;
            const write=tag!==undefined;
            if (write) saving=remember.disabled=forget.disabled=true;
            try {
                const value=await choice(tag);
                if (version!==revision) return;
                if (typeof value!=='string' || (value && !localName(value)) || (write && value!==tag))
                    throw Error('preference');
                preferred=value;
                showChoice();
            } catch {
                if (version===revision && !write) {
                    preferred='';
                    showChoice();
                }
                if (version===revision && write) saved.textContent='Could not '+(tag?'save':'remove')+
                    ' this choice. The current writer is unchanged.';
            } finally {
                if (write) saving=remember.disabled=forget.disabled=false;
            }
        }
        remember.onclick=forget.onclick=event=>{
            if (!event.isTrusted || saving || checking || !dialog.open || !panel.open) return;
            if (event.currentTarget===forget && preferred) return preference('');
            if (event.currentTarget===remember && mode.value==='ollama' &&
                canRemember(picker.value) && localName(picker.value)) preference(picker.value);
        };
        function reset() {
            checking?.abort();
            names=[];
            candidate.hidden=run.hidden=true;
            showChoice();
            note.textContent=mode.value==='ollama' ? 'Active writer · Ollama · '+picker.value :
                setup.hidden?'Check installed Ollama models on this computer. No downloads.':
                'Setup reuses existing files. It asks before downloading anything.';
        }
        reset();
        mode.addEventListener('change',()=>{
            reset();
            $('model-result').hidden=mode.value==='ollama';
        });
        $('model-check').addEventListener('click',()=>{
            // A deliberate device check may still show Apple availability.
            $('model-result').hidden=false;
        });
        dialog.addEventListener('close',reset);
        panel.addEventListener('toggle',()=>{
            if (!panel.open) reset();
            else if (!saving) preference();
        });
        candidate.onchange=()=>{
            run.hidden=!candidate.value;
            note.textContent=candidate.value?'Test '+candidate.value+' with a sample report only. A usable answer switches this session to Ollama.':
                'Choose an installed model to test. Your active writer stays selected.';
        };
        start.onclick=run.onclick=async event=>{
            const discover=event.currentTarget===start;
            const model=candidate.value;
            if (!event.isTrusted || !panel.open || !dialog.open || testing || saving || installing || cancel ||
                (!discover && (!model || !names.includes(model)))) return;
            if (discover) reset();
            const controller=checking=testing=new AbortController();
            const initialWriter=mode.value, initialTag=picker.value;
            start.disabled=run.disabled=candidate.disabled=true;
            note.textContent=discover?'Checking Ollama on this computer…':'Testing '+model+' with the sample report…';
            if (discover) await preference();
            if (controller.signal.aborted) {
                checking=testing=null;
                start.disabled=run.disabled=candidate.disabled=false;
                return;
            }
            const result=await request(discover?{action:'list'}:{action:'answer',model,...sample,manual:true},
                discover?4000:90000,controller.signal);
            checking=testing=null;
            start.disabled=run.disabled=candidate.disabled=false;
            if (controller.signal.aborted || !panel.open || !dialog.open || mode.value!==initialWriter ||
                picker.value!==initialTag || (!discover && candidate.value!==model)) return;
            if (result===undefined) { reset(); return; }
            if (discover && Array.isArray(result) && result.length) {
                names=result;
                candidate.replaceChildren(new Option('Choose a model…',''));
                for (const name of names) candidate.add(new Option(name,name));
                const found=names.includes(preferred);
                candidate.hidden=names.length===1 && (!preferred || found);
                candidate.value=found?preferred:candidate.hidden?names[0]:'';
                candidate.onchange();
                if (preferred && !found) note.textContent='Saved model not found. Choose an installed model to test. Your active writer stays selected.';
            } else if (!discover && typeof result==='string' && result.trim()) {
                outcomes.set(model,{label:'Answered',note:'The sample test passed on this computer.'});
                list(names);
                picker.disabled=false;
                picker.value=model;
                select();
                choose();
                note.textContent='Ready · Ollama · '+model+'. Choose Done, then ask about your report.';
            } else {
                const reason=Object.hasOwn(issues,result?.issue)?issues[result.issue]:
                    discover?(Array.isArray(result)?'No installed local models found.':issues.connection):
                    'No usable sample answer. Try a different text model.';
                note.textContent=(discover?'':model+' · ')+reason+' Your active writer is unchanged.';
            }
        };
    }
    test.onclick=idleTest.onclick=async event=>{
        if(!event.isTrusted || testing || installing || find.disabled || !picker.value || mode.value!=='ollama') return;
        const fromSetup=event.currentTarget===test;
        if(fromSetup?!$('options-view').open || !$('model-setup').open:!$('gi-review').hidden)return;
        const model=picker.value;
        if(cancel){
            (fromSetup?status:idle).textContent='Ollama is busy. Finish or cancel the current request first.';
            return;
        }
        test.disabled=idleTest.disabled=true;
        const controller=testing=new AbortController();
        const text=message=>{idle.textContent=status.textContent=model+' · '+message;};
        text('Testing with a sample report. No video or personal data is used.');
        const reply=await service.answer(sample.question,sample.evidence,event,controller.signal);
        testing=null;
        test.disabled=idleTest.disabled=false;
        if(picker.value!==model || mode.value!=='ollama')return;
        service.displayed(controller.signal,!!reply);
        text(controller.signal.aborted?'Test canceled.':reply?'Test passed. The model answered a sample report on this computer.':
            issue || 'No usable reply. Try a different text model. Measured notes are available.');
    };
    return service;
}

// Only the selected scan's typed measurement can authorize a split count.
// Matching digits from an aggregate, a PID or the opposite deck are insufficient.
function browserPacketQuote(line,scan) {
    const [,side,cc,tei,packets]=scan;
    const prefix=line.match(/^(?:Tape )?([AB]) (?:has|contains|shows|recorded) /i);
    const suffix=line.match(/ (?:in|on|for) Tape ([AB])$/i);
    if (prefix && suffix || (prefix || suffix)?.[1]?.toUpperCase()!==side) return false;
    const body=prefix?line.slice(prefix[0].length):line.slice(0,-suffix[0].length).replace(/^There (?:are|is) /i,'');
    const total=body.match(/(?:,? and |, | in | across | out of )(\d+) packets?(?: scanned)?$/i);
    if (total && total[1]!==packets) return false;
    const parts=(total?body.slice(0,total.index):body).split(/,? and |, /i);
    // Verify the label on each count independently, in either order.
    const expected=new Map();
    if (cc!==undefined) expected.set('cc',cc);
    if (tei!==undefined) expected.set('tei',tei);
    for (const part of parts) {
        const entry=part.match(/^(\d+) ((?:CC|continuity(?: counter)?) errors?|TEI flags?|transport error indicators?)$/i);
        if (!entry) return false;
        const key=/^(?:CC|continuity) /i.test(entry[2])?'cc':'tei';
        if (expected.get(key)!==entry[1]) return false;
        expected.delete(key);
    }
    return expected.size===0;
}

// Use the browser's already installed text model. Installation is a separate
// user action in Model settings. Never hand off a failed prompt to a server.
// A repeated digit is not proof of a measurement. Permit only simple,
// bound quotations here. Other numeric questions keep the measured answer.
function browserReply(reply,request) {
    if (!reply.trim().match(/[a-z]/i) || reply.length>1200 || privateText.test(reply)) return null;
    const {evidence}=request;
    const scan=evidence.match(/^Tape ([AB]) · (?:(\d+) continuity errors? · )?(?:(\d+) transport error indicators? · )?(\d+) packets? scanned\.$/);
    if (scan) {
        const other=scan[1]==='A'?'B':'A';
        if (new RegExp('\\b(?:tape|deck|ts) '+other+'\\b','i').test(request.question+' '+reply) ||
            /\b(?:loss|lost|dropped|missing|caused|proves?)\b/i.test(reply)) return null;
    }
    const lines=reply.trim().split('\n');
    // Drop only consecutive step numbers preceding actual instructions.
    const list=lines.length>=2 && lines.every((line,i)=>
        line.trim().match(/^(\d+)[.)] +(?:inspect|check|review|play|listen|watch|compare|verify|look|open) /i)?.[1]===String(i+1));
    const text=list?lines.map(line=>'• '+line.trim().replace(/^\d+[.)] +/,'')).join('\n'):reply;
    const rate=evidence.match(/B[’']s average file bitrate is ([\d.]+)% (higher|lower) than A/i);
    const score=evidence.match(/Full-file VMAF NEG averaged ([−-]?[\d.]+) on (\d+) pairs?/i);
    for (const part of text.split(/[!?\n;]|\.(?!\d)/)) {
        const line=part.trim();
        if (!line) continue;
        if (scan && /\d/.test(line)) {
            if (!browserPacketQuote(line,scan)) return null;
            continue;
        }
        if (!/\b(?:video|audio|detail|pixels?|texture|motion|gaps?|playback|pictures?|frames?|pairs?|quality|VMAF|compression|bitrate|packets?|programs?|PIDs?|continuity|PCR|transport|timing|sound(?:tracks?)?|sync|drift|trailing bytes?|mux errors?|edges?)\b/i.test(line) &&
            !/^B moved from .+ relative to A$/i.test(line)) return null;
        if (!/\d/.test(line)) {
            const advice=/^(?:[•*-] +)?(?:inspect|check|review|play|listen|watch|compare|verify|look|open|use|examine) /i;
            const caveat=/^(?:we cannot tell|this does not guarantee|unpaired pictures do not prove|VMAF (?:does not require|compares aligned pictures))\b/i;
            if (!(advice.test(line) || caveat.test(line)) || /\b(?:higher|lower|larger|smaller|more|less) than\b/i.test(line)) return null;
            continue;
        }
        const comparison=line.match(/^B[’']s (?:average )?(?:file )?bitrate (?:is|was) ([\d.]+)% (higher|lower)(?: than A[’']s)?$/i);
        if (rate && comparison && Number(rate[1])===Number(comparison[1]) && rate[2]===comparison[2]) continue;
        const mean=line.match(/^VMAF NEG averaged ([−-]?[\d.]+) on (\d+) (?:matched )?pairs?$/i);
        if (score && mean && Number(score[1])===Number(mean[1]) && score[2]===mean[2]) continue;
        // checkedAnswer also checks every quoted count and unit together.
        if (/^(?:(?:the scan counted|inspect the) )?\d[\d,]* (?:packets?|programs?|PIDs?|mux errors?|trailing bytes?)$/i.test(line) &&
            (evidence.match(/MPEG-TS [AB] ·/g)||[]).length===1) continue;
        if (relativeTiming.test(evidence) && (/^B moved from .+ relative to A$/i.test(line) && evidence.includes(line) ||
            /^The (?:relative timing|measured drift) changed by [−+-]?\d+(?:\.\d+)? ms$/i.test(line) &&
            figures(line)[0]===figures(evidence.match(/\bchange [−+-]?\d+(?:\.\d+)? ms\b/i)?.[0]||'')[0])) continue;
        return null;
    }
    return localReply(text,request);
}

// Per-request feedback only. Never expose the prompt, model output or raw errors.
export async function browserAnswer(question,evidence,signal,style='plain',instructions='',onIssue) {
    const miss=message=>{onIssue?.(message);return null;};
    if (signal?.aborted) return miss('Review canceled.');
    if (!validGuidance(instructions) || !validInput(question,evidence)) {
        return miss([question,evidence,instructions].some(x=>typeof x==='string' && privateText.test(x))?
            'Kept private. Remove file references or links before asking the model.':
            'Check the readings, shorten the question or simplify the instructions.');
    }
    const engine=globalThis.LanguageModel;
    if (!engine?.availability || !engine.create) return miss('This browser has no local writer. Use Measurements.');
    let issue='Could not check the browser model. Recheck in Models.';
    const controller=new AbortController(), stop=()=>controller.abort();
    signal?.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(()=>{issue='The browser model timed out after 30 seconds. Try again.';stop();},30000);
    const canceled=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}));
    async function write() {
        const {signal}=controller;
        let session;
        function dispose() {
            try {session?.destroy?.();} catch {}
            session=null;
        }
        try {
            const {modelOptions}=await import('./experiment.js?v=studio0613');
            const options=modelOptions();
            if (signal.aborted) return null;
            const state=await engine.availability(options);
            if (signal.aborted) return null;
            if (state!=='available') {
                issue=state==='downloadable'?'Download the browser model in Models to enable writing.':
                    state==='downloading'?'The browser model is downloading. Try again when ready.':
                    'Browser model unavailable here. Recheck in Models.';
                return null;
            }
            issue='The browser could not start the model. Recheck in Models.';
            session=await engine.create({...options,signal,initialPrompts:[{role:'system',content:
                'Suggest one practical check in plain English, starting with an action such as Inspect or Compare. '+
                'The measured values are already visible. Avoid repeating them. '+
                'Use only the supplied measurements. Quote numbers exactly. State what is unknown. '+
                interpretationLimits+
                'Suggest a useful check. No markup, links or commands.'+styleHint(style)+guidance(instructions)}]});
            if (signal.aborted) return null;
            signal.addEventListener('abort',dispose,{once:true});
            const request=localPrompt(question,evidence,instructions);
            issue='Writing failed. Try a shorter question.';
            const reply=await session.prompt('Measured evidence:\n'+request.evidence+'\nQuestion: '+
                (request.question.trim() || 'Summarize the results.'),{signal});
            if (signal.aborted) return null;
            if (typeof reply!=='string' || !reply.trim()) {
                issue='The browser returned no text. Ask about one measurement.';
                return null;
            }
            issue=/\d/.test(reply)?'A number or unit could not be verified. Check the measured values.':
                'The suggestion could not be verified against these measurements.';
            return browserReply(reply,request);
        } catch {return null;}
        finally {
            signal.removeEventListener('abort',dispose);
            dispose();
        }
    }
    // Some implementations ignore cancellation during setup or inference.
    // Return immediately, then dispose any late session without displaying it.
    try {
        const answer=await Promise.race([write(),canceled]);
        return signal?.aborted?miss('Review canceled.'):answer??miss(issue);
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort',stop);
    }
}


export async function appleAnswer(question,evidence,signal,style='plain',instructions='') {
    if (!validGuidance(instructions))return null;
    if (signal?.aborted || !validInput(question,evidence)) return null;
    const {nativeModelRequest}=await import('./experiment.js?v=studio0613');
    const request=localPrompt(question,evidence,instructions);
    const text=await nativeModelRequest({op:'answerReport',question:request.question,evidence:request.evidence,...(instructions?{instructions}:{}),...(styleHint(style)?{style}:{})},signal);
    return signal?.aborted?null:localReply(text,request);
}

// No provider keys in web content. Only the local operator server or the
// native message handler can exchange this one reviewed request.
export function reviewConnection() {
    const native=globalThis.webkit?.messageHandlers?.externalReview;
    if(native?.postMessage) return payload=>native.postMessage(payload?{action:'review',payload}:{action:'status'});
    if(!local() || !document.querySelector('meta[name="videobench-queue"][content="home"]'))return null;
    return async (payload,signal)=>{
        const response=await fetch(payload?'/_ai/review':'/_ai/status',{
            method:payload?'POST':'GET',signal,mode:'same-origin',redirect:'error',
            credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
            headers:{'X-VideoBench':'1','Content-Type':'application/json'},
            ...(payload?{body:JSON.stringify(payload)}:{})
        });
        if(!response.headers.get('content-type')?.startsWith('application/json')) throw Error();
        return response.json();
    };
}

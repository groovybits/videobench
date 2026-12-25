// SPDX-License-Identifier: LGPL-2.1-or-later
// DVB PES payloads (ETSI EN 300 472 §4) carrying System B teletext
// (EN 300 706 §§8–9, 12, 15). Read Level 1 body text, excluding the rolling
// header, mosaics, links and enhancement packets. One reader per PID.
const maxPages=64, maxCues=16384, maxCells=2*1024*1024, maxRuns=65536;

// DVB sends each System B byte least significant bit first. Index both
// lookups by the on-wire byte. Hamming 8/4 corrects one error and detects two.
const hamming=new Int8Array(256).fill(-1);
const parity=new Int16Array(256).fill(-1);
const words=[0x15,0x02,0x49,0x5e,0x64,0x73,0x38,0x2f,0xd0,0xc7,0x8c,0x9b,0xa1,0xb6,0xfd,0xea];
for (let byte=0;byte<256;byte++) {
    let reversed=0, odd=0;
    for (let bit=0;bit<8;bit++) {
        const value=(byte>>bit)&1;
        reversed=(reversed<<1)|value;
        odd^=value;
    }
    if (odd) parity[byte]=reversed&127;
    const index=words.indexOf(reversed);
    if (index<0) continue;
    hamming[byte]=index;
    for (let bit=0;bit<8;bit++) hamming[byte^(1<<bit)]=index|16;
}

// Tables 32 and 36, default Latin region. C12 is the high selection bit.
const nationalCodes=[0x23,0x24,0x40,0x5b,0x5c,0x5d,0x5e,0x5f,0x60,0x7b,0x7c,0x7d,0x7e];
const alphabets=[
    '£$@←½→↑#─¼‖¾÷', '#$§ÄÖÜ^_°äöüß', '#¤ÉÄÖÅÜ_éäöåü', '£$é°ç→↑#ùàòèì',
    'éïàëêùî#èâôûç', 'ç$¡áéíóú¿üñèà', '#ůčťžýířéáěúš', '�'.repeat(nationalCodes.length)
].map(subset=>{
    const table=Array.from({length:128},(_,i)=>String.fromCharCode(i));
    nationalCodes.forEach((code,i)=>table[code]=subset[i]);
    table[127]='■';
    return table;
});

function readRow(state,row,data,start) {
    let box=!state.boxed, conceal=false, mosaic=false, tall=false;
    let color=7, background=0, size=0, flash=false, alternate=false;
    const runs=[];
    let line='', run, damaged=false;
    for (let i=0;i<40;i++) {
        const ch=parity[data[start+i]];
        let glyph=' ';
        if (ch===-1) damaged=true;
        if (ch>=0 && ch<32) {
            if (ch<8 || (ch>=16 && ch<24)) {
                color=ch&7;
                mosaic=ch>=16;
                conceal=false;
            } else if (ch===8 || ch===9) flash=ch===8;
            else if (ch===10 || ch===11) box=!state.boxed || ch===11;
            else if (ch>=12 && ch<=15) size=ch-12;
            else if (ch===24) conceal=true;
            else if (ch===27) alternate=!alternate;
            else if (ch===28 || ch===29) background=ch===28?0:color;
        } else if (box && !conceal) {
            if (ch<0) glyph='�';
            else if (mosaic && (ch&32)) {
                if (ch!==32) state.issues.add('Mosaic graphics omitted');
            } else if (alternate && ch!==32) {
                state.issues.add('Alternate alphabet unsupported');
                glyph='�';
            } else glyph=state.alphabet[ch];
        }
        if (glyph!==' ') {
            if (size&1) tall=true;
            // Each run starts at an absolute column. Foreground and
            // background are RGB flags (red=1, green=2, blue=4). Bits 6–8
            // represent double height, double width and flash respectively.
            const style=color|(background<<3)|(size<<6)|(flash?256:0);
            if (run?.style!==style) {
                run={row,col:i,text:'',style};
                runs.push(run);
            }
            run.text=run.text.padEnd(i-run.col)+glyph;
        }
        line+=glyph;
    }
    if (damaged) state.issues.add('Odd parity error in teletext row');
    return {text:line.trim(),runs,tall,damaged};
}

function snapshot(state,pts) {
    const rows=[], lines=[];
    let damaged=false;
    if (!state.inhibit) for (let i=1;i<=24;i++) {
        const line=state.lines[i];
        if (!line) continue;
        if (line.text) {
            lines.push(line.text);
            rows.push(...line.runs);
        }
        damaged||=line.damaged;
        if (line.tall) i++;
    }
    const cue={pts,text:lines.join('\n'),rows};
    if (state.loss) cue.issue=state.loss;
    else if (damaged) cue.issue='Odd parity error in teletext row';
    return cue;
}

function sameDisplay(a,b) {
    return a && a.issue===b.issue && a.rows.length===b.rows.length &&
        a.rows.every((r,i)=>r.row===b.rows[i].row && r.col===b.rows[i].col &&
            r.text===b.rows[i].text && r.style===b.rows[i].style);
}

export function createTeletextReader(pid,descriptors=[]) {
    const pages=new Map(), receiving=new Map(), pending=new Set(), warnings=new Set();
    let time, serial=false, cues=0, cells=0, runs=0, truncated=false, untimed=false;
    function pageState(page,descriptor) {
        if (pages.has(page)) return pages.get(page);
        if (pages.size>=maxPages) {
            warnings.add('Teletext page limit reached');
            return;
        }
        const lang=descriptor?.language;
        const language=typeof lang==='string' && /^[a-z]{3}$/i.test(lang)?lang.toLowerCase():'und';
        const role=descriptor?.type===5?' · Hearing impaired':descriptor?.type===2?' · Subtitles':'';
        const track={id:'TTX-'+pid+'-'+page,kind:'teletext',page,language,pid,
            label:'Teletext · PID '+pid+' · '+language+' · Page '+page+role,cues:[]};
        const state={track,issues:new Set(),lines:[],header:false};
        pages.set(page,state);
        return state;
    }
    for (const d of descriptors) {
        if (Number.isInteger(d?.page) && d.page>=100 && d.page<=899) pageState(d.page,d);
    }

    // A page can span PES packets, or share one with several other pages.
    // Publish one immutable screen per page and PTS, including explicit erases.
    function flush() {
        for (const state of pending) {
            const list=state.track.cues;
            const cue=snapshot(state,time);
            state.loss=null;
            if (sameDisplay(list.at(-1),cue)) continue;
            if (cues>=maxCues || cells+cue.text.length>maxCells || runs+cue.rows.length>maxRuns) {
                truncated=true;
                const issue='Teletext display limit reached';
                warnings.add(issue);
                for (const {track} of pages.values()) {
                    if (track.cues.at(-1)?.text) track.cues.push({pts:time,text:'',rows:[],issue});
                }
                break;
            }
            cues++;
            cells+=cue.text.length;
            runs+=cue.rows.length;
            list.push(cue);
        }
        pending.clear();
    }

    // An unidentifiable header could redirect any later row. Forget the
    // affected addresses and clear the old screen until a fresh header.
    function lose(issue,magazine) {
        warnings.add(issue);
        if (magazine) receiving.delete(magazine);
        else receiving.clear();
        for (const state of pages.values()) {
            if (magazine && Math.floor(state.track.page/100)!==magazine) continue;
            if (!state.lines.length) continue;
            state.lines=[];
            state.loss=issue;
            pending.add(state);
        }
    }
    function advance(pts) {
        if (truncated) return false;
        const issue='Missing or out-of-order teletext timestamp';
        if (!Number.isSafeInteger(pts) || pts<time) {
            warnings.add(issue);
            untimed=true;
            return false;
        }
        // Preserve the last known good PTS. Mark loss on the first subsequent
        // valid clock instead of backdating a clear or inventing a timestamp.
        if (pts!==time) flush();
        time=pts;
        if (untimed) lose(issue);
        untimed=false;
        return !truncated;
    }
    function reset(pts) {
        if (advance(pts)) lose('Teletext data loss');
    }

    function packet(data,start) {
        const lo=hamming[data[start]], hi=hamming[data[start+1]];
        if (lo<0 || hi<0) return lose('Uncorrectable Hamming error in teletext address');
        const magazine=(lo&7)||8, row=((hi&15)<<1)|((lo>>3)&1);
        let corrected=!!((lo|hi)&16);
        start+=2;
        if (row===0) {
            const h=[];
            for (let i=0;i<8;i++) {
                const n=hamming[data[start+i]];
                if (n<0) return lose('Uncorrectable Hamming error in page header',serial?null:magazine);
                corrected||=!!(n&16);
                h.push(n&15);
            }
            // C11 governs page reception, not the lifetime of a displayed
            // page. Another page in the carousel does not erase this one.
            if (serial || (h[7]&1)) receiving.clear();
            serial=!!(h[7]&1);
            receiving.delete(magazine);
            if (h[0]>9 || h[1]>9) return; // non-decimal data page or filler
            const state=pageState(magazine*100+h[1]*10+h[0]);
            if (!state) return;
            const subpage=h[2]|((h[3]&7)<<4)|(h[4]<<7)|((h[5]&3)<<11);
            const option=((h[7]&2)<<1)|((h[7]&4)>>1)|(h[7]>>3);
            const boxed=!!(h[5]&12), inhibit=!!(h[6]&8);
            if (option===7) state.issues.add('Unsupported national character subset');
            if (corrected) state.issues.add('Corrected single-bit Hamming error');
            const erase=!!(h[3]&8);
            const previous=state.lines.length || state.inhibit;
            if (erase || state.subpage!==subpage || state.boxed!==boxed ||
                state.alphabet!==alphabets[option]) state.lines=[];
            Object.assign(state,{header:true,subpage,boxed,inhibit,alphabet:alphabets[option]});
            receiving.set(magazine,state);
            if (erase || inhibit || previous) {
                state.loss=null;
                pending.add(state);
            }
        } else {
            const state=receiving.get(magazine);
            if (!state) return;
            if (row>24) {
                if (row===26 || row===28 || row===29) state.issues.add('Level 1 text only, enhancements omitted');
                return;
            }
            if (corrected) state.issues.add('Corrected single-bit Hamming error');
            state.lines[row]=readRow(state,row,data,start);
            state.loss=null;
            pending.add(state);
        }
    }

    function push(pts,data) {
        if (!advance(pts)) return;
        if (!data || data.length<2 || data.length>65535 || data[0]<0x10 || data[0]>0x1f) {
            return lose('Invalid teletext PES payload');
        }
        for (let i=1;i<data.length;) {
            const id=data[i++], size=data[i++];
            if (i>data.length || i+size>data.length) return lose('Truncated teletext data unit');
            if (id===2 || id===3) {
                if (size!==44 || data[i+1]!==0xe4) lose('Invalid teletext unit length or framing code');
                else packet(data,i+2);
            }
            i+=size; // Includes stuffing and unrelated VBI units.
        }
    }

    function finish() {
        flush();
        return Array.from(pages.values(),({track,issues,header})=>{
            const notes=[...issues,...warnings];
            if (!header) notes.push('Advertised page has no decoded header');
            else if (!track.cues.length) notes.push('Page header only, no display rows or erase');
            return {...track,issues:notes};
        });
    }
    function close() {
        truncated=true;
        pages.clear();
        receiving.clear();
        pending.clear();
    }
    return {push,reset,finish,close};
}

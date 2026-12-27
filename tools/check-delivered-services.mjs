// SPDX-License-Identifier: LGPL-2.1-or-later
// Local CLI only. Keep recordings, file names and decoded wording out of reports.
import {closeSync,constants,fstatSync,openSync,readFileSync,readSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {createPacketMeter} from '../lab/videobench/transport-picture.js';
import {createTextScan} from '../lab/videobench/text-packets.js';

const usage=`node tools/check-delivered-services.mjs SOURCE.ts DELIVERED.ts
node tools/check-delivered-services.mjs SOURCE.ts --segments FIRST.ts NEXT.ts ...

Use matching, untrimmed local recordings, including HLS returned to TS, or
supply the continuous TS segments of one rendition in playback order.
Each side must have one stable program, one MPEG-2, AVC or HEVC video,
188-byte packets, at most four teletext PIDs and up to 256 MiB.
No playlists, URLs or clock resets. Use Node 24 from the repository root.

Compares decoded CEA-608, CEA-708 and Level 1 teletext screens by service
or page, ignoring PID changes. Starts include visible updates. Timing is
delivered minus source, relative to each first video PTS. Deltas use event
order only when the entire decoded sequence matches, including clears.
A pass also requires equal final video PTS on these relative clocks.
This checks neither picture alignment nor client playback.
Exit 0 for exact readable services, 1 for differences or incomplete evidence,
2 for invalid input. No recording names or caption text in the report.`;

// The browser decoder still verifies the bundled WebAssembly digest.
const core=new URL('../lab/videobench/caption-core.wasm',import.meta.url);
globalThis.fetch=async url=>{
    const local=new URL(url);
    local.search='';
    if (local.href!==core.href) throw Error('Unexpected decoder resource');
    return new Response(readFileSync(core));
};

class InputError extends Error {}
async function read(files) {
    let size=0;
    const chunks=[];
    for (const file of files) {
        const fd=openSync(file,constants.O_RDONLY | constants.O_NONBLOCK);
        try {
            const info=fstatSync(fd);
            size+=info.size;
            if (!info.isFile() || !info.size || info.size%188 || size>256*1024*1024)
                throw new InputError('Expected complete local 188-byte TS packets, at most 256 MiB per side.');
            const chunk=Buffer.alloc(info.size);
            let offset=0;
            while (offset<chunk.length) {
                const n=readSync(fd,chunk,offset,chunk.length-offset,null);
                if (!n) throw new InputError('Incomplete recording. Wait for the file to finish writing.');
                offset+=n;
            }
            if (fstatSync(fd).size!==info.size) throw new InputError('Wait for the file to finish writing.');
            chunks.push(chunk);
        } finally {
            closeSync(fd);
        }
    }
    const programs=new Map(), meter=createPacketMeter(size,programs);
    for (const chunk of chunks) meter.push(chunk);
    const overview=meter.finish();
    const [program]=programs.values();
    if (programs.size!==1 || overview.programs.length!==1 || overview.programs[0]!==program.service ||
        program.changed || program.carriers.videos.length!==1)
        throw new InputError('Expected one stable program with one video stream.');
    const {videos,teletext}=program.carriers;
    if (![2,27,36].includes(videos[0].type) || teletext.length>4)
        throw new InputError('Expected MPEG-2, AVC or HEVC video and at most four teletext PIDs.');
    const scan=await createTextScan({...videos[0],teletext});
    for (const chunk of chunks) scan.push(chunk);
    const {tracks,warnings,end}=scan.finish();
    const services=new Map();
    for (const t of tracks) {
        const key=t.kind==='teletext'?String(t.page):t.id;
        if (services.has(key)) throw new InputError('Ambiguous service or teletext page across PIDs.');
        if (t.kind==='teletext')
            t.descriptor=teletext.find(p=>p.pid===t.pid)?.pages.find(p=>p.page===t.page);
        services.set(key,t);
    }
    return {services,summary:{lastVideoPts:end,readerWarnings:warnings.length,
        invalidPackets:overview.invalid,crcErrors:overview.crc}};
}

function counts(track) {
    const result={starts:0,clears:0,unavailable:0,issues:track?.issues.length??0};
    for (const cue of track?.cues??[]) result[cue.issue?'unavailable':cue.text?'starts':'clears']++;
    return result;
}

const ms=ticks=>Number((ticks/90).toFixed(3));
function range(deltas) {
    return deltas.length?{min:ms(Math.min(...deltas)),max:ms(Math.max(...deltas))}:null;
}

function difference(x,y) {
    if (!x || !y) return 'event count';
    if (x.issue!==y.issue) return 'decoder issue';
    if (!!x.text!==!!y.text) return 'display or clear';
    if (x.text!==y.text) return 'wording';
    if (!isDeepStrictEqual(x.rows,y.rows)) return 'layout or style';
}

function compare(a,b) {
    const source=counts(a), delivered=counts(b);
    const row={source,delivered};
    if (!a) return {...row,status:'unexpected'};
    if (!source.starts) return {...row,status:'unverified'};
    if (!delivered.starts) return {...row,status:'missing'};
    if (!isDeepStrictEqual(a.descriptor,b.descriptor))
        return {...row,status:'altered',change:'teletext descriptor'};

    // Never pair by nearest time or infer a clear from an interruption.
    const starts=[], clears=[];
    for (let i=0;i<Math.max(a.cues.length,b.cues.length);i++) {
        const x=a.cues[i], y=b.cues[i], change=difference(x,y);
        if (change) return {...row,status:'altered',change,firstChangedEvent:i+1,
            sourcePts:x?.pts??null,deliveredPts:y?.pts??null};
        (x.text?starts:clears).push(y.pts-x.pts);
    }
    if (source.unavailable || source.issues || delivered.issues) return {...row,status:'unverified'};
    const early=starts.some(d=>d<0) || clears.some(d=>d<0);
    const late=starts.some(d=>d>0) || clears.some(d=>d>0);
    const status=early&&late?'mixed':early?'early':late?'late':'exact';
    return {...row,status,startDeltaMs:range(starts),clearDeltaMs:range(clears)};
}

async function check(source,files) {
    const a=await read([source]), b=await read(files);
    const ids=new Set([...a.services.keys(),...b.services.keys()]);
    const services={};
    for (const id of ids) services[id]=compare(a.services.get(id),b.services.get(id));
    const clean=s=>!s.readerWarnings && !s.invalidPackets && !s.crcErrors;
    const pass=ids.size>0 && clean(a.summary) && clean(b.summary) &&
        a.summary.lastVideoPts===b.summary.lastVideoPts &&
        Object.values(services).every(s=>s.status==='exact');
    const coverage={
        input:files.length>1?'continuous-segments':'single-file',
        deliveredFiles:files.length,
        sourceServices:a.services.size,
        deliveredServices:b.services.size,
        checked:['decoded screens','clears','relative timing'],
        unchecked:['playlist','other renditions','player rendering']
    };
    console.log(JSON.stringify({pass,clockHz:90000,coverage,source:a.summary,delivered:b.summary,services},null,2));
    process.exitCode=pass?0:1;
}

const [source,target,...rest]=process.argv.slice(2);
if (source==='--help') console.log(usage);
else if (!target || (target==='--segments'?rest.length<2:rest.length!==0)) {
    console.error(usage);
    process.exitCode=2;
} else {
    try {
        await check(source,target==='--segments'?rest:[target]);
    } catch (error) {
        console.error(error instanceof InputError?error.message:'Unable to read a continuous local TS with a usable picture clock.');
        process.exitCode=2;
    }
}

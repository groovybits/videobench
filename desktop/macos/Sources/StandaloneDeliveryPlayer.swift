// SPDX-License-Identifier: LGPL-2.1-or-later
#if os(macOS) && VB_LIBAV_CHECK
import Foundation

enum StandaloneDeliveryPlayer {
    // Adapt only the private Mac preview. Verify each anchor before serving
    // the module so an incompatible player fails closed.
    static func adapt(_ source: Data) throws -> Data {
        var player = String(decoding: source, as: UTF8.self)
        func replace(_ anchor: String, with addition: String, occurrences: Int = 1) throws {
            let parts = player.components(separatedBy: anchor)
            guard parts.count == occurrences + 1 else { throw DeliveryEncode.Failure.settings }
            player = parts.joined(separator: addition)
        }
        try replace("active.fps==='source' || active.pixel", with: """
            (active.fps==='source' && !(capabilities?.av1ReviewSourceRateVersion===1 &&
                (standard || savedRoute))) || active.pixel
            """)
        try replace("'AV1 review for B · Disable screen tools", with: """
            active.fps==='source'?'AV1 review for B checks the complete video track for a supported constant frame rate before encoding.':
                'AV1 review for B · Disable screen tools
            """)
        try replace("in either orientation, fixed fps, progressive", with: """
            in either orientation, '+(capabilities?.av1ReviewSourceRateVersion===1?'a supported frame rate':'fixed fps')+', progressive
            """)
        try replace("fileReview?'Save a verified AV1 MP4 up to 256 MiB.", with: """
            fileReview?(active.fps==='source'?'Checks the complete video track for a supported constant frame rate. ':'')+'Save a verified AV1 MP4 up to 256 MiB.
            """)
        try replace("async function verifyMacAV1(file,plan,signal) {", with: """
            function av1ReviewSettings(plan,reply) {
                if (plan.fps!=='source') return plan;
                if (!['24000/1001','24','25','30000/1001','30','50','60000/1001','60'].includes(reply.av1SourceRate))
                    throw Error('The verified source frame rate is unavailable.');
                return {...plan,fps:reply.av1SourceRate};
            }
            async function verifyMacAV1(file,plan,signal) {
            """)
        // Share selection and take checks without coupling playback to file export.
        try replace("!localFiles.b.name.endsWith(' (AV1 playback).mp4');",
                    with: "!localFiles.b.name.endsWith(' (AV1 playback).mp4') && !localFiles.b.name.endsWith(' (4-2-2 playback).mp4');")
        try replace("function originalFileHold(plan) {", with: "function originalFileHold(plan,movieReview=false) {")
        try replace("if (capabilities?.originalFileBVersion!==1)",
                    with: "if (!movieReview && capabilities?.originalFileBVersion!==1)")
        try replace("fileRoute?(fileHold || 'Save B to a folder", with: """
            originalMovieReviewB(active)?'Replace B after checking MP4 playback. Save to file loads statistics without requiring playback.':
                        fileRoute?(fileHold || 'Save B to a folder
            """)
        try replace("function originalHLSB(plan) {", with: """
            function originalMovieReviewB(plan) {
                return capabilities?.movieReviewFromBVersion===1 && plan?.container==='mp4' &&
                    ['h264','hevc'].includes(plan.codec) && originalMovieB() &&
                    !originalFileHold(plan,true) && !deliveryToBReason(plan);
            }
            function originalAV1B(plan,review) {
                return review && capabilities?.av1ReviewFromBVersion===1 && capabilities.av1Review===true &&
                    plan?.codec==='av1' && plan.container==='mp4' && !originalFileHold(plan) && !deliveryToBReason(plan);
            }
            function originalHLSB(plan) {
            """)
        try replace("const fileReason=fileRoute && (fileHold || audioBlock", with: """
            const fileReason=fileRoute && (fileHold ||
                (fileReview && variants.length && 'Open the original B movie by itself to save a new AV1 file.') || audioBlock
            """)
        try replace("toB.disabled=!!reason || toB.hidden || (!!fileRoute && render.disabled);", with: """
            const playableAV1B=originalAV1B(active,fileReview);
            const playableMovieB=originalMovieReviewB(active);
            if (playableAV1B || playableMovieB) {
                toB.hidden=false;
                reason=audioBlock || issue || (check?.stop && check.text) || '';
            }
            toB.disabled=!!reason || toB.hidden || (!!fileRoute && render.disabled);
            """)
        try replace("const recordLabel=quick?.privateHevcHLS?", with: """
            const recordLabel=playableMovieB?'Replace B':(playableAV1B || (standard && fileReview && capabilities?.av1ReviewFromBVersion===1))?
                'Encode AV1 + review on B':quick?.privateHevcHLS?
            """)
        try replace("why.textContent=reason || (fileRoute?folderHelp:!desktop?quick.message:fileReview?", with: """
            why.textContent=reason || (fileRoute && !playableAV1B?folderHelp:!desktop?quick.message:fileReview?
            """)
        try replace("!state.standard && !mpegFromB && !hlsFromB && !(directTS && originalTransportB())", with: """
            !state.standard && !mpegFromB && !hlsFromB && !movieFromB && !av1FromB && !(directTS && originalTransportB())
            """)
        try replace("const mpegFromB=!state.standard", with: """
            const movieFromB=!state.standard && !file && !directTS && originalMovieReviewB(active);
            const av1FromB=!state.standard && !file && !directTS && originalAV1B(active,av1Review.checked && !av1Option.hidden);
            const mpegFromB=!state.standard
            """)
        try replace("(!mpegFromB || originalFileB(active,false))", with: """
            (!movieFromB || originalMovieReviewB(active)) &&
                        (!av1FromB || originalAV1B(active,av1Review.checked && !av1Option.hidden)) &&
                        (!mpegFromB || originalFileB(active,false))
            """)
        try replace("folderB,originalFileB,originalTransportB,originalHLSB,",
                    with: "folderB,originalFileB,originalTransportB,originalHLSB,originalMovieReviewB,originalAV1B,")
        try replace("const reviewFromB=hlsFromB || (directTS && input==='b' && deliveryEditor.originalTransportB());", with: """
            const av1FromB=input==='b' && dest==='b' && target==='b' && !file && !directTS &&
                deliveryEditor.originalAV1B(settings,reviewAV1) && unchangedPlan();
            const movieFromB=input==='b' && dest==='b' && target==='b' && !file && !directTS && !reviewAV1 &&
                deliveryEditor.originalMovieReviewB(settings) && unchangedPlan();
            const reviewFromB=movieFromB || av1FromB || hlsFromB || (directTS && input==='b' && deliveryEditor.originalTransportB());
            """)
        try replace("directTS || hlsFromB || savedFromB) || unchangedPlan()",
                    with: "directTS || movieFromB || hlsFromB || savedFromB) || unchangedPlan()")
        try replace("if (reviewFromB) checkRoom();", with: """
            if (reviewFromB) checkRoom();
                        if (movieFromB && !confirm('Replace B with the encoded MP4 after checking playback? The original stays in the take list.'))
                            throw Error('Encoding cancelled. B is unchanged.');
            """)
        try replace("original:av1 && original,checkedReview:reviewAV1",
                    with: "original:reviewAV1?original:av1 && original,checkedReview:reviewAV1")
        try replace("const appendReview=(reviewAV1 || hlsFromB || recallTS) && target==='b';",
                    with: "const appendReview=(reviewAV1 || hlsFromB || recallTS || (desktop && !file)) && target==='b';")
        try replace("if (savedFromB) rememberOriginalTake(master,info.token);",
                    with: "if (savedFromB || reply.recallPriorMovie===true) rememberOriginalTake(savedFromB?master:localFiles.b,info.token);")
        try replace("if (reviewAV1 && !savedAV1Review(reply,settings))\n                        throw Error('Could not verify the AV1 review file. B is unchanged.');", with: """
            if (reviewAV1) {
                        settings=av1ReviewSettings(settings,reply);
                        if (!savedAV1Review(reply,settings))
                            throw Error('Could not verify the AV1 review file. B is unchanged.');
                    }
            """)
        try replace("window.groovyDeckPicker=input.dataset.savedReview ?", with: """
            window.groovyDeckPicker=input.dataset.deliveryHandoff ? 'delivery-handoff-'+input.dataset.deliveryHandoff :
                input.dataset.savedReview ?
            """)
        try replace("function nativeDeliveryMovies(f,settings) {", with: handoff + """

            async function nativeDeliveryMovies(f,settings,signal) {
            """)
        try replace("    let remaining=48*1024*1024;\n    function read(movie) {\n",
                    with: "    async function read(movie,part) {\n")
        try replace("movie.size>remaining ||\n            movie.mime", with: "movie.mime")
        try replace("""
            !movie.name.endsWith('.'+container) ||
                        typeof movie.base64!=='string' || movie.base64.length!==4*Math.ceil(movie.size/3))
            """, with: """
            !movie.name.endsWith('.'+container))
            """)
        try replace("""
                    remaining-=movie.size;
                    const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(movie.base64):unpack(movie.base64);
                    if (bytes.length!==movie.size) throw Error('Incomplete output. B is unchanged.');
                    return new File([bytes],movie.name,{type:movie.mime,lastModified:movie.modified});
            """, with: """
                    return openDeliveryFile(f.handoff,part,movie,signal);
            """)
        try replace("const movie=read(f), suffix=", with: "const movie=await read(f,'movie'), suffix=")
        try replace("return {movie,original:read(f.original)};",
                    with: "return {movie,original:await read(f.original,'original')};", occurrences: 2)
        try replace("({movie,original}=nativeDeliveryMovies(f,settings));",
                    with: """
                    ({movie,original}=await nativeDeliveryMovies(f,settings,control.signal));
                    if (kind==='hls' && receipt && !directTS) nativeHLSReviews.add(movie);
                    """)
        try replace("try { await verifyMacAV1(original || movie,settings,control.signal); }",
                    with: """
                    try {
                        settings=av1ReviewSettings(settings,f);
                        if (original?.size>256*1024**2 || movie.size>256*1024**2) {
                            if (!original || f.verifiedLargeAV1!==true || !movie.name.endsWith(' (AV1 playback).mp4'))
                                throw Error('The verified AV1 review is unavailable.');
                            await openDeliveryPicture(movie,control.signal,null,15000,'B',true);
                        } else {
                            await verifyMacAV1(original || movie,settings,control.signal);
                        }
                    }
                    """)
        try replace("async function openDeliveryPicture(file,signal,track,timeout,destination) {",
                    with: """
                    const nativeHLSReviews=new WeakSet();
                    async function openDeliveryPicture(file,signal,track,timeout,destination,timed=false) {
                        const probe=nativeHLSReviews.delete(file);
                    """)
        try replace("$('encoder-view').append(video);", with: """
            (probe?document.body:$('encoder-view')).append(video);
            """)
        try replace("video.load();\n        });\n    } finally {\n        clearTimeout(timer);",
                    with: """
                    video.load();
                            // WebKit may defer paused preload under load. Drive only the
                            // muted disposable element. If autoplay is denied, retain the
                            // normal media events and timeout. Playback alone proves nothing.
                            if (probe) video.play().then(ready,()=>{});
                        });
                        if (timed) {
                            clearTimeout(timer);
                            check(signal);
                            await verifyDeliveryMotion(video,signal);
                        }
                    } finally {
                        clearTimeout(timer);
                    """)
        try replace("function appleFileDecoder() {", with: timedPlayback + "\nfunction appleFileDecoder() {")
        try replace("MP4 review unavailable. B needs a playable copy up to 48 MiB. B is unchanged.",
                    with: "MP4 review unavailable. '+(kind==='hls'?'Check free space for the joined segments, review MP4, verification and a 128 MiB reserve. ':'')+'B is unchanged.")
        try replace("segments plays and fits within 48 MiB.",
                    with: "segments plays. Allow space for the joined segments, review MP4, verification and a 128 MiB reserve. VMAF accepts files up to 256 MiB.")
        try replace("Direct to B · 48 MiB including any H.264 preview. Playback required. VMAF uses the AV1 original.",
                    with: "Direct review · Allow space for the original, snapshot, H.264 review and 128 MiB reserve. Play B uses a verified review. Save keeps the AV1 original. VMAF accepts originals up to 256 MiB.")
        try replace("AV1 MP4 · 48 MiB total including any H.264 playback copy. Save and VMAF use the AV1 original. B changes once playback is verified.",
                    with: "AV1 MP4 · Large direct reviews support up to 30 minutes and 54,000 pictures. Save keeps the original. VMAF and saved-file review accept up to 256 MiB.")
        try replace("B shows an 8-bit H.264 review. Both files together must fit in 48 MiB.",
                    with: "B shows an 8-bit H.264 review after both files are opened from disk.")
        try replace("Playing an H.264 copy. Save, TapeDeck and VMAF use the AV1 original (",
                    with: "Playing an H.264 review. Save keeps the AV1 original (")
        try replace("(original.size/1048576).toFixed(2)+' MiB).';",
                    with: "(original.size/1048576).toFixed(2)+' MiB).'+(original.size>256*1024**2?' Above the VMAF limit.':' VMAF uses the original.');")
        try replace("Choose a private folder for output.ts. B uses a playable MP4 stream copy up to 48 MiB from that TS (up to 64 MiB). Keep the TS for transport checks.",
                    with: "B uses a verified MP4 stream copy of one complete program. Allow free space for the copy, packet timelines and a 128 MiB reserve. Save the original TS for transport checks. VMAF accepts files up to 256 MiB.")
        try replace("Save output.ts up to 256 MiB. Open the H.264 review transcode for playback. VMAF uses the saved MPEG-2 TS.",
                    with: "Save output.ts and open its H.264 review for playback. VMAF uses the saved MPEG-2 TS when the original is within the scoring limit.")
        try replace("startsWith('The delivery and any playback copy for B exceed 48 MiB total.')",
                    with: "startsWith('A delivery file exceeds the 256 MiB review limit.')")
        try replace("The delivery and any playback copy for B exceed 48 MiB total. B is unchanged. ",
                    with: "A delivery file exceeds the 256 MiB review limit. B is unchanged. ")
        try replace("For larger AV1 reviews, choose “",
                    with: "To save the AV1 file and open its statistics, choose “")
        try replace("” to load file statistics in B. Playback depends on the decoder.",
                    with: "”. Playback depends on the decoder.")
        let validation = """
            const r=info.review, limit=256*1024**2;
                return info.name==='output.ts' && info.videoCodec==='mpeg2video' && info.scoreOriginal===true &&
                    Number.isSafeInteger(info.size) && info.size>0 && info.size<=limit &&
            """
        try replace(validation, with: """
            const r=info.review;
                return info.name==='output.ts' && info.videoCodec==='mpeg2video' &&
                    Number.isSafeInteger(info.size) && info.size>0 &&
            """)
        try replace("Number.isSafeInteger(r.size) && r.size>0 && r.size<limit;",
                    with: "Number.isSafeInteger(r.size) && r.size>0;")
        let pick = "async function pickMPEG2Review(actions,info,signal) {"
        try replace(pick, with: pick + """

            if (desktop) return openDeliveryFile(info.token,'review',info.review,signal);
            """)
        try replace("const review=direct && singleTS && savedMPEG2Review(info);",
                    with: "const review=singleTS && savedMPEG2Review(info);")
        try replace("""
            const reopen=row('button','Open H.264 review'), input=row('input','');
                        reopen.type='button';
                        input.type='file';
                        input.hidden=true;
                        input.dataset.savedReview=info.token;
                        reopen.onclick=()=>{if (current() && !task) {input.value='';input.click();}};
                        input.onchange=async()=>{
            """, with: """
            const reopen=row('button','Open H.264 review');
                        reopen.type='button';
                        reopen.onclick=async()=>{
            """)
        try replace("                    reopen.disabled=false;\n                    input.value='';",
                    with: "                    reopen.disabled=false;")
        try replace("const copy=await prepareMPEG2Review(input.files[0],info,check.signal);",
                    with: """
                    const file=await openDeliveryFile(info.token,'review',info.review,check.signal);
                    const copy=await prepareMPEG2Review(file,info,check.signal);
                    """)
        try replace("if (direct && singleTS) row('span','Program '",
                    with: "if (singleTS) row('span','Program '")
        try replace("info.name==='output.ts'?'Stats only · Open the saved file in MPEG-TS to inspect its program.':",
                    with: "savedMPEG2Review(info)?'Saved TS on disk. Playback uses the H.264 review.':\n        info.name==='output.ts'?'Stats only · Open the saved file in MPEG-TS to inspect its program.':")
        try replace("appendMacReview(movie,recallTS?'TS · MP4 review':hlsFromB?'HLS · MP4 review':'AV1 · MP4')",
                    with: "appendMacReview(movie,directTS || settings.container==='ts'?'TS · MP4 review':settings.container==='hls'?'HLS · MP4 review':review422?'10-bit 4:2:2 · H.264 review':original?'AV1 · H.264 review':settings.codec==='av1'?'AV1 · MP4':settings.container.toUpperCase())")
        try replace("Open the review to check playback before replacing B.",
                    with: "Checking review playback before replacing B.")
        return Data(player.utf8)
    }

    private static let timedPlayback = #"""
        async function verifyDeliveryMotion(video,signal) {
            if (typeof video.requestVideoFrameCallback!=='function')
                throw Error('This Mac cannot verify timed review playback.');
            let frame,timer,abort;
            try {
                await new Promise((resolve,reject)=>{
                    const fail=()=>reject(Error('Could not verify timed review playback.'));
                    let first;
                    const presented=(_,meta)=>{
                        if (first!==undefined && meta.mediaTime>first && video.currentTime>0) return resolve();
                        first=meta.mediaTime;
                        frame=video.requestVideoFrameCallback(presented);
                    };
                    abort=()=>reject(signal.reason);
                    signal.addEventListener('abort',abort,{once:true});
                    timer=setTimeout(fail,5000);
                    video.onerror=video.onended=fail;
                    frame=video.requestVideoFrameCallback(presented);
                    video.play().catch(fail);
                });
                check(signal);
            } finally {
                clearTimeout(timer);
                signal.removeEventListener('abort',abort);
                video.cancelVideoFrameCallback(frame);
                video.onended=null;
            }
        }
        """#

    private static let handoff = #"""
        async function openDeliveryFile(token,part,receipt,signal) {
            signal.throwIfAborted();
            if (typeof token!=='string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token))
                throw Error('The delivery grant is unavailable.');
            const input=document.createElement('input'), id=crypto.randomUUID().toUpperCase();
            input.type='file';
            input.id='native-delivery-handoff';
            input.dataset.deliveryHandoff=id;
            input.hidden=true;
            document.body.append(input);
            let timer, abort;
            const unavailable=()=>Error('The local delivery changed or is unavailable.');
            try {
                return await new Promise((resolve,reject)=>{
                    abort=()=>reject(signal.reason);
                    signal.addEventListener('abort',abort,{once:true});
                    timer=setTimeout(()=>reject(unavailable()),5000);
                    input.oncancel=()=>reject(unavailable());
                    input.onchange=()=>{
                        const file=input.files[0];
                        if (file instanceof File && matchesSavedFile(file,receipt)) resolve(file);
                        else reject(unavailable());
                    };
                    desktop.postMessage({op:'openDeliveryHandoff',token,part,id}).then(
                        ok=>{if (ok!==true) reject(unavailable());},reject);
                });
            } finally {
                clearTimeout(timer);
                signal.removeEventListener('abort',abort);
                input.remove();
            }
        }
        """#
}
#endif

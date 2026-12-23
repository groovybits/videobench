// Optional extension compiled into the shared browser player by build.py.
// Files enter IndexedDB only on Save. The gallery never receives local data.
function mountTapes() {
    const dialog = $('tape-window'), list = $('local-tapes'), info = $('tape-message');
    const title = $('tape-title'), save = $('save-tape'), open = $('show-tapes');
    const catalog = window.testTapes?.items || [];
    let busy = false, generation = 0;
    const message = text => { info.textContent = text; };
    const el = (tag,text) => {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    };
    function action(label, fn) {
        const button = el('button',label);
        button.type = 'button';
        button.onclick = fn;
        return button;
    }
    function newWindow(hash) {
        const link = el('a','New window ↗');
        link.href = 'bench.html#'+hash;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
    }
    // Keep metadata and media separate. Browsing should never load a whole library.
    async function transaction(mode, operation) {
        const db = await new Promise((resolve,reject)=>{
            const req = indexedDB.open('groovy-video-tapes',1);
            req.onupgradeneeded = () => {
                for (const name of ['cards','media']) req.result.createObjectStore(name);
            };
            req.onerror = () => reject(req.error);
            req.onsuccess = () => resolve(req.result);
        });
        try {
            return await new Promise((resolve,reject)=>{
                const tx = db.transaction(['cards','media'],mode);
                tx.onabort = () => reject(tx.error);
                let req;
                try { req = operation(tx.objectStore('cards'),tx.objectStore('media')); }
                catch (e) { tx.abort(); reject(e); return; }
                tx.oncomplete = () => resolve(req?.result);
            });
        } finally { db.close(); }
    }
    // Playback can use a MIME-adjusted Blob. Only archive the original
    // selected Files, including the active B variant and its actual name.
    const canSave = () => sides.some(k=>files[k]) &&
        sides.every(k=>!fromURL[k] && (!files[k] || localFiles[k] instanceof File));
    function controls() {
        save.disabled = busy || !canSave();
        open.disabled = !!task;
        for (const button of dialog.querySelectorAll('button:not(#save-tape)')) button.disabled = busy;
    }
    async function work(fn) {
        if (busy || task) return;
        busy = true;
        controls();
        try { await fn(); }
        catch (e) {
            message(e?.name === 'QuotaExceededError' ? 'Browser storage is full. Remove a saved tape or free space and retry.' :
                'Could not complete the operation. Check browser storage or the test clip connection.');
        } finally { busy = false; controls(); }
    }
    // Derive notices from the report, including older saves which only
    // have the original flags. A gap in the source clock is not evidence
    // that the browser missed a picture.
    function reportNotes(report) {
        if (!report) return [];
        const sidesWith = flags => ['A','B'].filter((_,i)=>flags?.[i]).join(' and ');
        const partial = sidesWith(report.partial), excerpt = sidesWith(report.truncated);
        const capture = Array.isArray(report.capture) ? report.capture : [];
        const {warning,counts} = captureNotes(capture,report.skipped ?? [],report.identical);
        return [
            partial && 'Partial preview · Capture stopped early on '+partial+'.',
            warning, counts,
            report.seek && 'Seek preview · Timing is approximate.',
            capture.some(m=>m?.overview) && 'Overview · Time sampling covers the selected range.',
            excerpt && 'Selected excerpt on '+excerpt+'.'
        ].filter(Boolean);
    }
    async function restore(media,card) {
        // A legacy comparison always needs two inputs. New cards also record single-deck saves.
        const expected = card.decks ?? (card.report ? sides.join('') : null);
        const available = sides.filter(k=>media?.[k] != null).join('');
        const restored = {...media}, recovered = [];
        // Older cards can contain a nameless MIME-adjusted slice with all
        // the original bytes. Check its header before touching either deck.
        if (!card.originalFiles && expected === available && available) {
            for (const k of sides) {
                const blob = restored[k];
                if (!(blob instanceof Blob) || blob instanceof File || !blob.size) continue;
                const side = k.toUpperCase();
                const type = await readHeader(blob,side,new AbortController().signal).catch(()=>null);
                if (!type || type !== blob.type) continue;
                const ext = type === 'video/webm' ? 'webm' : type === 'video/quicktime' ? 'mov' : 'mp4';
                restored[k] = new File([blob],'Recovered '+side+'.'+ext,{type});
                recovered.push(side);
            }
        }
        if (task || !available || (expected !== null && expected !== available) ||
            !sides.every(k=>restored[k] == null || (restored[k] instanceof File && restored[k].size))) {
            message('This tape is unavailable. Refresh the shelf and try again.');
            return;
        }
        if ((files.a || files.b || result) && !confirm('Replace the current decks and report? Saved tapes will stay in your archive.')) return;
        clear();
        for (const k of sides) if (restored[k]) {
            select(k,[restored[k]]);
            $('start-'+k).value = card[k];
        }
        $('span').value = card.span;
        sync();
        dialog.close();
        const notes = reportNotes(card.report);
        if (recovered.length) notes.unshift('Original filename unavailable on '+recovered.join(' and ')+'.');
        status('Loaded '+card.title+'. '+(notes.length ? 'Saved preview · '+notes.join(' ')+' ' : '')+
            'Play or run a fresh analysis. Saved measurements stay on the shelf.');
    }
    function exportReport(card) {
        const link = el('a','');
        const data = {...card.report,notes:reportNotes(card.report)};
        link.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        link.download = 'tape-measurements.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),2000);
    }
    function localCard(card) {
        const row = el('article','');
        row.append(el('strong',card.title), el('small',card.summary));
        if (card.report) row.append(el('small',card.report.pairs.length+' pairs · '+card.report.samples.join(' / ')+' samples · saved preview'));
        const notes = reportNotes(card.report);
        if (notes.length) {
            const detail = el('small',notes.join(' '));
            if (card.report.partial?.some(Boolean) || card.report.skipped?.some(Boolean)) detail.className='capture-warning';
            row.append(detail);
        }
        const bar = el('div','');
        bar.append(action('Load',()=>work(async()=>{
            const media = await transaction('readonly',(_,blobs)=>blobs.get(card.id));
            await restore(media,card);
        })),newWindow('saved-'+card.id));
        if (card.report) bar.append(action('Report ↓',()=>exportReport(card)));
        bar.append(action('Delete',()=>work(async()=>{
            if (!confirm('Delete “'+card.title+'” and its saved media and report from this browser?')) return;
            await transaction('readwrite',(cards,blobs)=>{ cards.delete(card.id); blobs.delete(card.id); });
            await refresh();
            message('Deleted from this browser.');
        })));
        row.append(bar);
        return row;
    }
    async function refresh() {
        const stamp = ++generation;
        try {
            const rows = await transaction('readonly',cards=>cards.getAll());
            if (stamp!==generation) return;
            rows.sort((a,b)=>b.created-a.created);
            list.replaceChildren(...rows.map(localCard));
            if (!rows.length) list.append(el('p','Your saved tapes will appear here.'));
            const key = location.hash.slice(1);
            for(const [i,row] of rows.entries()) if (key==='saved-'+row.id) {
                list.children[i].classList.add('selected');
                list.children[i].querySelector('button').focus();
            }
        } catch {
            list.replaceChildren(el('p','Local storage is unavailable. You can still use public tapes.'));
            save.disabled = true;
        }
    }
    save.onclick = ()=>work(async()=>{
        if (!canSave()) return;
        const label = title.value.trim();
        if (!label) { message('Give this tape a name.'); title.focus(); return; }
        if (![...sides.map(k=>$('start-'+k)),$('span')].every(n=>n.checkValidity())) {
            message('Check the start points and analysis length on the decks first.'); return;
        }
        const created = Date.now(), id = crypto.randomUUID();
        const media = {a:localFiles.a,b:localFiles.b};
        const report = result && {
            format:'groovy-preview/1', samples:result.sequences.map(s=>s.length),
            columns:['A','B','A_us','B_us','distance','preview_rgb_mse'],
            pairs:result.pairs.map(p=>[p.reference,p.candidate,result.sequences[0][p.reference].timeUs,
                result.sequences[1][p.candidate].timeUs,p.distance,p.mse]),
            skipped:result.skipped, partial:result.partial, truncated:result.truncated, seek:result.seek,
            // Preserve unpaired clocks too. Include only capture diagnostics,
            // never labels, URLs, file paths, images or audio in the export.
            sampleTimesUs:result.sequences.map(seq=>seq.map(s=>s.timeUs)),
            identical:result.identical,
            capture:result.metadata?.map(m=>m && ({
                retained:m.retained,presented:m.presented,dropped:m.dropped,callbackMisses:m.callbackMisses,
                clockCorrections:m.clockCorrections,clockRestart:m.clockRestart,countMismatch:m.countMismatch,
                uncertainTail:m.uncertainTail,overview:m.overview,seek:m.seek
            }))
        };
        const summary = sides.filter(k=>media[k]).map(k=>k.toUpperCase()+' · '+media[k].name+' @ '+$('start-'+k).value+'s').join('   /   ');
        const card = {title:label,created,id,summary,originalFiles:true,decks:sides.filter(k=>media[k]).join(''),a:$('start-a').value,b:$('start-b').value,span:$('span').value,report};
        await transaction('readwrite',(cards,blobs)=>{cards.add(card,id);blobs.add(media,id);});
        title.value = '';
        await refresh();
        message(['Saved “'+label+'” in this browser.',...reportNotes(report)].join(' '));
    });
    for (const item of catalog) {
        if (!['alpine','current','orbit'].includes(item.id)) continue;
        const row = el('article',''), bar = el('div','');
        const image = el('img','');
        image.src = item.poster_url; image.alt = '';
        const m = item.alignment;
        row.append(image,el('strong',item.title),el('small','8 s · A 360p / B 180p'),
            el('small','Pairs of 192 · CLI '+m.rustPairs.length+' · FFmpeg '+m.matched));
        bar.append(action('Load both',()=>work(async()=>{
            message('Opening '+item.title+'…');
            const controller = new AbortController();
            try {
                const inputs = await Promise.all([360,180].map(async h=>{
                    const address = 'https://ensomnia.net/hls-video-gallery/media/'+item.id+'/deck-'+h+'.mp4';
                    const data = await loadFeed(address,{signal:controller.signal});
                    return new File([data.file],item.title+' '+h+'p.mp4',{type:'video/mp4'});
                }));
                message('');
                await restore({a:inputs[0],b:inputs[1]},{title:item.title,a:'0',b:'0',span:''});
            } finally { controller.abort(); }
        })),newWindow('tape-'+item.id));
        const link = el('a','Stream & stats ↗');
        link.href = './?video='+item.id;
        link.target = '_blank';
        link.rel = 'noopener';
        bar.append(link);
        row.append(bar);
        if (location.hash==='#tape-'+item.id) row.classList.add('selected');
        $('public-tapes').append(row);
    }
    function showShelf() {
        if (task || dialog.open) return;
        player.stop();
        message(canSave() ? 'Save copies of the active decks, start points and current preview report.' :
            'Choose a local clip on either deck or load a public tape to save a copy.');
        dialog.showModal();
        controls();
        refresh();
        dialog.querySelector('.selected button')?.focus();
    }
    $('close-tapes').onclick = ()=>dialog.close();
    dialog.oncancel = e=>{if (busy) e.preventDefault();};
    open.onclick = showShelf;
    new MutationObserver(controls).observe($('demo'),{attributes:true,attributeFilter:['disabled']});
    if (/^#(shelf|tape-(alpine|current|orbit)|saved-[a-f0-9-]{36})$/.test(location.hash)) showShelf();
}
mountTapes();

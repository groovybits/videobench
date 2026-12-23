// Personal observations stay in this tab unless saved or exported. Keep them out of the matcher,
// the measured scores and the pair CSV. One explicit vote makes one record.
const limit = 128;
const types = new Map([
    ['overall','Overall'], ['detail','Detail'], ['motion','Motion'],
    ['banding','Banding'], ['audio','Audio'], ['sync','A/V sync'],
]);
const grades = ['Bad','Poor','Fair','Good','Excellent'];
const integer = n => Number.isSafeInteger(n) && n >= 0;
const flag = v => Number(!!v);

function add(parent, tag, cls, label) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    parent.append(el);
    return el;
}

function button(parent, label, click) {
    const el = add(parent,'button','',label);
    el.type = 'button';
    el.addEventListener('click',click);
    return el;
}

// Take the displayed position at the moment of the vote. A solo slider has
// different semantics, so leave the location blank without a verified pair.
function position({pairs,sequences}, number = document.getElementById('timeline')?.valueAsNumber) {
    const pair = integer(number) && pairs[number - 1];
    const a = pair && sequences[0][pair.reference]?.timeUs;
    const b = pair && sequences[1][pair.candidate]?.timeUs;
    return integer(a) && integer(b)
        ? {pair_number:number,a_time_us:a,b_time_us:b}
        : {pair_number:'',a_time_us:'',b_time_us:''};
}

export function mountRatings(host, saveRows) {
    let current = null, run = 0, serial = 0;
    let runs = new WeakMap();
    const entries = [];
    const panel = add(host,'details','ratings');
    const summary = add(panel,'summary');
    const target = add(panel,'p','ratings-target');
    const label = add(panel,'label','ratings-field','Rate B against A ');
    const select = add(label,'select');
    for (const [value,name] of types) add(select,'option','',name).value = value;
    const scale = add(panel,'div','ratings-scale');
    scale.setAttribute('role','group');
    scale.setAttribute('aria-label','Your quality rating, 1 to 5');
    const choices = grades.map((name,i) => {
        const key = button(scale,'',() => record(i+1));
        key.setAttribute('aria-label',(i+1)+' '+name);
        add(key,'strong','',String(i+1));
        add(key,'span','',name);
        return key;
    });
    const note = add(panel,'p','ratings-note');
    note.setAttribute('role','status');
    const review = add(panel,'details');
    add(review,'summary','','Review session');
    const history = add(review,'ol','ratings-history');
    const actions = add(panel,'div','ratings-actions');
    const undo = button(actions,'Undo last',() => {
        if (!entries.length) return;
        const last = entries.pop();
        refresh('Removed rating #'+last.rating_id+'.');
    });
    const save = button(actions,'Save ratings CSV',() => {
        if (!entries.length) return;
        // Only validated numbers, empty cells and fixed labels enter the CSV.
        const rows = entries.map(row => Object.values(row).join(','));
        saveRows([Object.keys(entries[0]).join(','),...rows],'videobench-ratings.csv');
    });
    const erase = button(actions,'Clear ratings',() => {
        entries.length = 0;
        refresh('Session ratings cleared.');
    });

    function refresh(message) {
        const n = entries.length;
        host.hidden = !current && !n;
        target.hidden = label.hidden = scale.hidden = !current;
        summary.textContent = 'Your ratings · '+n;
        note.textContent = n === limit ? '128 ratings saved. Export before clearing or undo the last rating.' : message;
        for (const choice of choices) choice.disabled = !current || n === limit;
        undo.disabled = save.disabled = erase.disabled = !n;
        review.hidden = !n;
        history.replaceChildren();
        for (const row of entries) {
            const at = row.pair_number ? ' · pair '+row.pair_number : '';
            add(history,'li','','#'+row.rating_id+' · A'+row.reference_id+' / B'+row.encode_id+
                ' · run '+row.run_id+at+' · '+types.get(row.test_type)+' '+row.score_1_to_5+'/5');
        }
    }

    function record(score) {
        if (!current || entries.length === limit || !types.has(select.value)) return;
        const row = {rating_id:++serial,...current.selection,...position(current),
            test_type:select.value,score_1_to_5:score,label:grades[score-1]};
        entries.push(row);
        refresh('Saved #'+serial+' · '+types.get(row.test_type)+' '+score+'/5'+
            (row.pair_number ? ' · pair '+row.pair_number : '')+'.');
    }

    function hide() {
        current = null;
        target.textContent = '';
        review.open = panel.open = false;
        refresh('Saved in this tab. Export before clearing or closing it.');
    }

    function snapshot() {
        if (!current) return [];
        return entries.filter(row => row.run_id === current.selection.run_id)
            .map(row => ({type:row.test_type, score:row.score_1_to_5, pair:row.pair_number}));
    }

    function show(result, context, votes = []) {
        hide();
        const {reference,encode,slot,count,span} = context;
        const {starts,sequences,pairs,metadata,skipped,truncated,partial} = result;
        const length = span === null ? '' : Math.round(span*1e6);
        if (![reference,encode,slot,count,starts.a,starts.b].every(integer) ||
            !slot || slot > count || (span !== null && (!Number.isFinite(span) || !integer(length) || !length)) ||
            !sequences[0]?.length || !sequences[1]?.length || metadata?.some(m => m?.remote)) return;
        // The same pairs reappear when switching encodes. Keep the run number
        // and any subsequent edits to its votes, without replaying a saved vote.
        const prior = runs.get(pairs);
        const returning = prior?.reference === reference && prior.encode === encode;
        const id = returning ? prior.id : ++run;
        runs.set(pairs,{id,reference,encode});
        current = {sequences,pairs,selection:{
            run_id:id,reference_id:reference,encode_id:encode,encode_slot:slot,encode_count:count,
            variant:typeof context.variant === 'string' && /^VB0[1-6]$/.test(context.variant) ? context.variant : '',
            a_start_us:starts.a,b_start_us:starts.b,requested_span_us:length,
            a_capture_warning:flag(skipped[0]),b_capture_warning:flag(skipped[1]),
            a_truncated:flag(truncated[0]),b_truncated:flag(truncated[1]),
            a_partial:flag(partial[0]),b_partial:flag(partial[1]),
            seek_preview:flag(result.seek),identical_files:flag(result.identical),
            a_overview:flag(metadata?.[0]?.overview),b_overview:flag(metadata?.[1]?.overview),
        }};
        // Reconstruct CSV fields from this comparison. Never copy exported
        // labels, clocks, source IDs or free text into the ratings ledger.
        if (!returning && Array.isArray(votes)) for (const vote of votes.slice(0,limit)) {
            if (entries.length === limit) break;
            if (!types.has(vote?.type) || !integer(vote.score) || vote.score<1 || vote.score>grades.length ||
                !integer(vote.pair) || !vote.pair || vote.pair>pairs.length) continue;
            entries.push({rating_id:++serial,...current.selection,...position(current,vote.pair),
                test_type:vote.type,score_1_to_5:vote.score,label:grades[vote.score-1]});
        }
        target.textContent = 'Encode '+slot+' of '+count+' · A'+reference+' / B'+encode+' · run '+id;
        refresh('Each tap saves a personal rating. Export before clearing or closing this tab.');
    }

    function clear() {
        entries.length = 0;
        runs = new WeakMap();
        run = serial = 0;
        select.value = 'overall';
        hide();
    }
    clear();
    return {show,hide,clear,snapshot};
}

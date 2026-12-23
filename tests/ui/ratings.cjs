// No browser, media, network or external package required. Exercise the actual
// module's inputs, disclosure state and manual CSV boundary with a tiny DOM.
const assert = require('node:assert/strict');
class Element {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.hidden = false;
        this.disabled = false;
        this.value = '';
        this.textContent = '';
    }
    append(el) { this.children.push(el); }
    replaceChildren() { this.children = []; }
    setAttribute(key, value) { this[key] = value; }
    addEventListener(key, fn) { this[key] = fn; }
    all() { return [this,...this.children.flatMap(el => el.all())]; }
}

async function run() {
    const {mountRatings} = await import('../../lab/videobench/ratings.js');
    const host = new Element('div');
    const slider = {valueAsNumber:1};
    global.document = {createElement:tag=>new Element(tag),getElementById:id=>id==='timeline'?slider:null};
    let exports = 0;
    let records;
    const panel = mountRatings(host,(rows,name)=>{
        exports++;
        assert.equal(name,'videobench-ratings.csv');
        assert(!rows.join('\n').includes('secret'));
        const keys = rows[0].split(',');
        assert.equal(keys.length,new Set(keys).size);
        records = rows.slice(1).map(row=>{
            const values = row.split(',');
            assert.equal(values.length,keys.length);
            return Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
        });
    });
    const find = cls => host.all().find(el=>el.className===cls);
    const action = text => find('ratings-actions').children.find(el=>el.textContent===text);
    const grade = n => find('ratings-scale').children[n-1];
    const type = host.all().find(el=>el.tag==='select');
    const save = action('Save ratings CSV');
    const undo = action('Undo last');
    const input = {slot:1,count:3,reference:7,encode:8,span:4,variant:'VB01'};
    const result = {
        starts:{a:500000,b:1501000},metadata:[{name:'secret'},{overview:true}],
        sequences:[[{timeUs:500500},{timeUs:600600}],[{timeUs:1501500},{timeUs:1601600}]],
        pairs:[{reference:0,candidate:0},{reference:1,candidate:1}],
        skipped:[false,true],truncated:[true,true],partial:[false,false],seek:false,
    };
    const before = JSON.stringify(result);
    assert(host.hidden);
    panel.show(result,input);
    assert(!host.hidden && !find('ratings').open);
    assert(save.disabled && undo.disabled);
    assert.deepEqual(type.children.map(el=>el.value),['overall','detail','motion','banding','audio','sync']);
    grade(5).click();
    slider.valueAsNumber=2;
    type.value='motion';
    grade(3).click();
    grade(3).click();
    assert.equal(exports,0);
    assert.equal(find('ratings-history').children.length,3);
    assert.equal(JSON.stringify(result),before);
    // Ejecting or switching clips releases the comparison but preserves export.
    panel.hide();
    assert(!host.hidden && !save.disabled && grade(4).disabled);
    grade(4).click();
    save.click();
    assert.equal(exports,1);
    assert.equal(records.length,3);

    // Same slot, freshly selected source. No timestamps from a prior run.
    panel.show({...result,pairs:[]},{...input,encode:9,span:null,variant:'VB02-secret.mp4'});
    type.value='sync';
    grade(2).click();
    save.click();
    assert.equal(records.length,4);
    const [first,second,repeat,last] = records;
    assert.deepEqual([first.test_type,first.score_1_to_5,first.label],['overall','5','Excellent']);
    assert.deepEqual([first.a_time_us,first.b_time_us,first.pair_number],['500500','1501500','1']);
    assert.deepEqual([second.a_time_us,second.b_time_us,second.pair_number],['600600','1601600','2']);
    assert.deepEqual([second.test_type,second.b_capture_warning,second.b_overview],['motion','1','1']);
    assert.equal(first.requested_span_us,'4000000');
    assert.equal(first.variant,'VB01');
    assert.equal(last.variant,'');
    assert.deepEqual({...repeat,rating_id:second.rating_id},second);
    assert.notEqual(repeat.rating_id,second.rating_id);
    assert.equal(first.reference_id,last.reference_id);
    assert.notEqual(first.encode_id,last.encode_id);
    assert.notEqual(first.run_id,last.run_id);
    assert.deepEqual([last.requested_span_us,last.pair_number,last.a_time_us,last.b_time_us],['','','','']);
    undo.click();
    save.click();
    assert.equal(records.length,3);

    panel.show(result,{...input,reference:'=secret'});
    assert(grade(4).disabled);
    panel.show({...result,metadata:[{remote:true},{}]},input);
    assert(grade(4).disabled);
    panel.show(result,{...input,slot:2,encode:10});
    assert(!host.hidden);
    type.value='=secret';
    grade(4).click();
    type.value='audio';
    for(let i=0;i<128;i++) grade(4).click();
    assert(grade(4).disabled);
    save.click();
    assert.equal(records.length,128);
    assert.equal(records[3].test_type,'audio');
    assert.equal(records[3].encode_slot,'2');
    assert.equal(new Set(records.map(r=>r.rating_id)).size,128);
    undo.click();
    assert(!grade(4).disabled);
    action('Clear ratings').click();
    assert(!host.hidden && save.disabled && undo.disabled);
    assert.equal(find('ratings-history').children.length,0);
    grade(4).click();
    panel.clear();
    assert(host.hidden && save.disabled && undo.disabled);
    panel.show(result,input);
    assert.equal(find('ratings-history').children.length,0);
    assert.equal(type.value,'overall');
    assert.equal(exports,4);
    // Only the six complete preset IDs enter CSV, never a filename or arbitrary label.
    for (const variant of ['VB01','VB02','VB03','VB04','VB05','VB06','VB00','VB07','vb01','VB01.mp4','VB01\n','+secret',null,['VB01']]) {
        panel.show(result,{...input,variant});
        grade(1).click();
    }
    save.click();
    assert.deepEqual(records.map(row=>row.variant),
        ['VB01','VB02','VB03','VB04','VB05','VB06','','','','','','','','']);
    panel.hide();
    action('Clear ratings').click();
    assert(host.hidden && save.disabled);
    console.log('PASS explicit ratings, stable selections, current clocks, no stale votes, CSV, undo, cap and clear.');
}
run().catch(error=>{console.error(error);process.exitCode=1});

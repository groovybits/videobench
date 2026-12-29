// WebKit's native menu can contribute its longest option to an implicit grid track.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, fixture, click, done, text}) => {
  const sizes = [[844,390],[1193,1050],[840,900],[959,900],[960,900],[1024,760],[1179,800],[1180,900],[1280,720],[1286,690],[1440,800],[1559,900],[1560,900],[390,844],[320,650]];
  const prefix = 'Generated-Broadcast-Master-20261223T120000-MotionReference-'.repeat(3);
  const master = fixture('master.mov');
  execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-i',fixture('sound-a.mp4'),'-c','copy',master]);
  const file = (name,buffer,mimeType='video/mp4')=>({name,buffer,mimeType});
  await click('clear');
  // Hold the loaded state across resizes. Otherwise Stop can replace Analyze both
  // mid-measurement when the automatic preview starts on a slower browser.
  await click('options-open');
  await p.locator('#auto-preview').uncheck();
  await click('options-close');
  await p.locator('#a').setInputFiles(file(prefix+'.mov',readFileSync(master),'video/quicktime'));
  const data = readFileSync(fixture('sound-b.mp4'));
  await p.locator('#b').setInputFiles([1,2,3,4].map(i=>file(prefix+'-encode-'+i+'.mp4',data)));
  assert.equal(await p.locator('#variant option').count(),4);

  async function inspect(state) {
    for (const [width,height] of sizes) {
      await p.setViewportSize({width,height});
      const issues = await p.evaluate(async () => {
        window.scrollTo(0,0);
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const errors = [];
        const el = q=>document.querySelector(q);
        const box = q=>el(q).getBoundingClientRect();
        const within = (q,parent) => {
          const r=box(q), b=box(parent);
          if (!r.width || !r.height || r.left < b.left-1 || r.right > b.right+1 ||
              r.top < b.top-1 || r.bottom > b.bottom+1)
            errors.push(q+' outside '+parent);
        };
        if (document.documentElement.scrollWidth>innerWidth+1) errors.push('page overflow');
        within('#limits','.rack>.bar');
        within('#saved-results','#limits');
        within('#limits a','#limits');
        within('#variant','#variant-switch');
        const checked=!el('#repeat-compare').hidden;
        if (checked) {
          if (box('#compare').width || box('#watch').width || !box('#play').width) errors.push('Expected Play after comparison');
        }
        const unclipped = q => {
          const r=box(q), e=el(q);
          if (!r.width || !r.height || r.left < -1 || r.right>innerWidth+1 ||
              e.scrollWidth>e.clientWidth+1 || e.scrollHeight>e.clientHeight+1)
            errors.push(q+' missing or clipped');
        };
        for (const side of ['a','b']) {
          const deck='.deck-'+side, keys=[deck+' .deck-encode','#play-'+side,'#inspect-'+side];
          for (const q of ['#pick-'+side,'#format-'+side,'#eject-'+side,...keys]) within(q,deck);
          for (const key of keys) unclipped(key);
          const [encode,play,inspect]=keys.map(box);
          if (encode.right>play.left+1 || play.right>inspect.left+1 ||
              Math.abs(encode.top-play.top)>1 || Math.abs(inspect.top-play.top)>1)
            errors.push('Deck '+side+' should show ENC, Play and Inspect in one row');
        }
        within('#variant-switch','.deck-b');
        const controls='.review .controller';
        if (!checked) within(controls,'.review');
        else if (box(controls).width) errors.push('Unexpected controller after comparison');
        within('#screen','.review');
        if (!checked && box(controls).top < box('#screen').bottom-1) errors.push('Deck controls cover the picture');
        const scrub=box('#timeline');
        if (scrub.width && (scrub.top<box('#screen').bottom-1 || scrub.bottom>box(box('#play').width?'#play':'#watch').top+1))
          errors.push('Scrubber should sit between the picture and controller');
        within('#options-open','#screen');
        within('#clear','.review');
        unclipped('#clear');
        const delta=box('#mode-delta'), eject=box('#clear');
        const last=box(box('#next').width?'#next':'#speed');
        if (!delta.width || delta.top<eject.bottom-1 || Math.abs(delta.right-eject.right)>1 ||
            !last.width || last.right>eject.left+1 || Math.abs(last.top-eject.top)>1)
          errors.push('Eject both decks should end the playback row above Delta');
        const keys=[];
        if (!checked) keys.unshift('#compare');
        if (box('#watch').width) keys.unshift('#watch');
        for (const [i,key] of keys.entries()) {
          within(key,controls);
          unclipped(key);
          if (i && (box(keys[i-1]).right>box(key).left+1 || Math.abs(box(key).top-box(keys[0]).top)>1))
            errors.push(key+' overlaps or wraps in the controller');
        }
        const folded = box('#deck-setup').width && el('#deck-setup').getAttribute('aria-expanded')==='false';
        if (folded) {
          within('#deck-setup','.rack>.bar');
          if (box('#analysis-range').width) errors.push('folded setup still occupies space');
        } else {
          for (const side of ['a','b']) within('#start-'+side,'.deck-'+side);
          within('#full','#analysis-range');
          unclipped('#analysis-range');
        }
        const a=box('.deck-a'), b=box('.deck-b'), monitor=box('.review');
        if (innerWidth>=960) {
          if (a.bottom>b.top+1 || Math.abs(a.left-b.left)>1 || Math.max(a.right,b.right)>monitor.left+1 ||
              monitor.top>=a.bottom || monitor.bottom<=b.top)
            errors.push('A should stack above B to the left of the monitor');
        } else if (a.right>b.left+1 || Math.abs(a.top-b.top)>1 || Math.max(a.bottom,b.bottom)>monitor.top+1)
          errors.push('Two tape decks should fit above the picture');
        const tabs=box('.selector'), report=box('#bay-report');
        if (!tabs.width || !report.width || report.top<tabs.bottom-1) errors.push('Report should follow its tabs');
        if (innerWidth<1180) {
          if (tabs.top<Math.max(a.bottom,b.bottom,monitor.bottom,box('#analysis-range').bottom)-1)
            errors.push('Analysis should start below the decks and monitor');
        } else {
          unclipped('.selector');
          if (tabs.top < -1 || tabs.bottom>innerHeight+1 || Math.min(tabs.left,report.left)<monitor.right-1 ||
              report.right>innerWidth+1 || report.top>=Math.min(innerHeight,monitor.bottom))
            errors.push('Analysis should be visible to the right of the monitor');
        }
        for (const q of ['#variant','#compare','#clear','#saved-results','#eject-b','#full',
                         '#encoder-open','#encoder-open-b','#inspect-a','#inspect-b','#watch','#play-a','#play-b']) {
          const r=box(q);
          if (!r.width || r.top<0 || r.bottom>innerHeight) continue;
          const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          if (!el(q).contains(hit)) errors.push(q+' covered by '+hit?.tagName);
        }
        return errors;
      });
      assert.deepEqual(issues,[],state+' '+width+'×'+height+' '+issues.join(', '));
    }
  }

  await inspect('loaded');
  await p.setViewportSize({width:1193,height:1050});
  await click('compare');
  await done();
  const select = p.locator('#variant');
  assert.match(await select.locator('option').first().textContent(),/✓$/,await text('status'));
  await inspect('checked');
  await select.selectOption('3');
  await done();
  assert.match(await text('variant-count'),/4 \/ 4/);
  await select.selectOption('0');
  await done();
  assert(await p.locator('#results').isVisible(),await text('status'));
  console.log('PASS long MOV and four B encodes, checked result and reselect at',sizes.length,'viewport sizes.');
});

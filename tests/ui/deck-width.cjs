// WebKit's native menu can contribute its longest option to an implicit grid track.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const run = require('./browser.cjs');

run(async ({p, fixture, click, done, text}) => {
  const sizes = [[844,390],[1193,1050],[840,900],[1180,900],[1280,720],[1440,800],[390,844],[320,650]];
  const prefix = 'Generated-Broadcast-Master-20261223T120000-MotionReference-'.repeat(3);
  const master = fixture('master.mov');
  execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-i',fixture('sound-a.mp4'),'-c','copy',master]);
  const file = (name,buffer,mimeType='video/mp4')=>({name,buffer,mimeType});
  await click('clear');
  // Hold the loaded state across resizes. Otherwise Stop can replace Analyze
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
        within('.rack','.inputs');
        within('#limits','.rack>.bar');
        within('#saved-results','#limits');
        within('#limits a','#limits');
        within('#variant','#variant-switch');
        const checked=!el('#repeat-compare').hidden;
        if (checked) {
          if (box('#compare').width || !box('#watch').width) errors.push('Expected Play after comparison');
        }
        for (const q of ['#pick-a','#pick-b','#format-a','#format-b','#eject-a','#eject-b','#variant-switch',checked?'#watch':'#compare','#deck-more summary'])
          within(q,'.rack');
        const record=box('#encoder-open'), play=box('#watch');
        for (const key of ['#encoder-open','#watch','#options-open','#deck-more summary']) {
          within(key,'.rack');
          const r=box(key);
          if (Math.abs(r.y-play.y)>1 || el(key).scrollWidth>el(key).clientWidth+1)
            errors.push(key+' not aligned or clipped');
        }
        if (Math.abs(record.width-record.height)>1 || record.width<40 || record.right>play.left ||
            play.left-record.right>6 || record.top<Math.max(box('.deck-a').bottom,box('.deck-b').bottom)-1)
          errors.push('Record and Play should sit together below both decks');
        const folded = box('#deck-setup').width && el('#deck-setup').getAttribute('aria-expanded')==='false';
        if (folded) {
          within('#deck-setup','.rack>.bar');
          if (box('#analysis-range').width) errors.push('folded setup still occupies space');
        } else {
          for (const q of ['#start-a','#start-b','#analysis-range','#full','#watch','#inspect-a','#inspect-b'])
            within(q,'.rack');
        }
        const rack=box('.rack'), monitor=box('.review'), analysis=box('.selector');
        if (rack.right>monitor.left+1 && rack.bottom>monitor.top+1) errors.push('deck under monitor');
        if (innerWidth>=1180 && monitor.right>analysis.left+1) errors.push('analysis under monitor');
        for (const q of ['#variant','#compare','#deck-more summary','#saved-results','#eject-b','#full']) {
          const r=box(q);
          if (!r.width || r.bottom>innerHeight) continue;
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
  console.log('PASS long MOV and four B encodes, checked result and reselect at eight viewport sizes.');
});

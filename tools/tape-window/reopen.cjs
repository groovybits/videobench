// Save actual local File objects even if playback needed a different MIME hint.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const withShelf = require('./check.cjs');

function clip(id, height, name, mimeType) {
  const file = path.join(process.argv[2], 'media', id, 'deck-'+height+'.mp4');
  return {name, mimeType, buffer:fs.readFileSync(file)};
}
function describe(file) {
  return [file.name, file.mimeType, file.buffer.length, createHash('sha256').update(file.buffer).digest('hex')];
}
async function savedFiles(page) {
  return page.evaluate(async()=>{
    const media = await new Promise((resolve,reject)=>{
      const open = indexedDB.open('groovy-video-tapes');
      open.onerror = ()=>reject(open.error);
      open.onsuccess = ()=>{
        const db = open.result, tx = db.transaction('media');
        const rows = tx.objectStore('media').getAll();
        tx.oncomplete = ()=>resolve(rows.result);
        tx.onabort = ()=>reject(tx.error);
        db.close();
      };
    });
    return Promise.all(media.map(row=>Promise.all([row.a,row.b].map(async file=>{
      const hash = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      return [file.name,file.type,file.size,Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')];
    }))));
  });
}
withShelf(async({p,base,requests})=>{
  const master = clip('current',360,'master.mov','video/quicktime');
  const inactive = clip('orbit',180,'other.mp4','video/mp4');
  const encode = clip('current',180,'copy.mp4','application/octet-stream');
  const target = [[describe(master),describe(encode)]];
  await p.goto(base+'bench.html');
  await p.setInputFiles('#a',master);
  await p.setInputFiles('#b',[inactive,encode]);
  await p.selectOption('#variant','1');
  await p.fill('#start-a','0.5');
  await p.fill('#start-b','0.75');
  await p.fill('#span','1.25');
  await p.click('#compare');
  await p.waitForSelector('#download:enabled',{timeout:30000});
  await p.click('#show-tapes');
  await p.fill('#tape-title','Second encode');
  await p.click('#save-tape');
  await p.waitForSelector('#local-tapes article');
  const summary = await p.innerText('#local-tapes article');
  console.log('Saved',summary.replaceAll('\n',' '));
  assert.deepEqual(await savedFiles(p),target);
  assert.match(summary,/master\.mov.*copy\.mp4/);
  assert.doesNotMatch(summary,/undefined|other\.mp4/);
  await p.reload();
  await p.setInputFiles('#b',inactive);
  await p.click('#show-tapes');
  await p.getByRole('button',{name:'Load',exact:true}).click();
  await p.waitForSelector('#tape-window',{state:'hidden'});
  assert.equal(await p.textContent('#name-a'),master.name);
  assert.equal(await p.textContent('#name-b'),encode.name);
  assert.equal(await p.inputValue('#start-a'),'0.5');
  assert.equal(await p.inputValue('#start-b'),'0.75');
  assert.equal(await p.inputValue('#span'),'1.25');
  assert(await p.isHidden('#results'));
  await p.click('#compare');
  await p.waitForSelector('#download:enabled',{timeout:30000});
  await p.setInputFiles('#b',inactive);
  assert(await p.isHidden('#results'));
  assert.deepEqual(await savedFiles(p),target);
  // Recreate pre-fix saves in this isolated profile. One has two complete
  // MIME-corrected slices. A second has an unreadable B header. A modern
  // card should never need this fallback, even with valid video bytes.
  await p.evaluate(()=>new Promise((resolve,reject)=>{
    const open = indexedDB.open('groovy-video-tapes');
    open.onerror = ()=>reject(open.error);
    open.onsuccess = ()=>{
      const db = open.result, tx = db.transaction(['cards','media'],'readwrite');
      const cards = tx.objectStore('cards'), blobs = tx.objectStore('media');
      const first = cards.getAll();
      first.onsuccess = ()=>{
        const original = first.result[0], get = blobs.get(original.id);
        get.onsuccess = ()=>{
          const slice = file=>file.slice(0,file.size,'video/mp4');
          for (const title of ['Legacy','Bad header','Missing originals']) {
            const card = {...original,title,id:crypto.randomUUID()};
            if (title !== 'Missing originals') delete card.originalFiles;
            const a = slice(get.result.a);
            const b = title === 'Bad header' ?
              new Blob(['invalid'],{type:'video/mp4'}) : slice(get.result.b);
            cards.add(card,card.id);
            blobs.add({a,b},card.id);
          }
        };
      };
      tx.oncomplete = ()=>resolve();
      tx.onabort = ()=>reject(tx.error);
      db.close();
    };
  }));
  const load = name=>p.locator('#local-tapes article').filter({has:p.getByText(name,{exact:true})})
    .getByRole('button',{name:'Load',exact:true}).click();
  for (const title of ['Bad header','Missing originals']) {
    await p.click('#show-tapes');
    await load(title);
    await p.waitForFunction(()=>document.querySelector('#tape-message').textContent.includes('unavailable'));
    assert.equal(await p.textContent('#name-a'),master.name);
    assert.equal(await p.textContent('#name-b'),inactive.name);
    await p.click('#close-tapes');
  }
  await p.click('#show-tapes');
  await load('Legacy');
  await p.waitForSelector('#tape-window',{state:'hidden'});
  assert.equal(await p.textContent('#name-a'),'Recovered A.mp4');
  assert.equal(await p.textContent('#name-b'),'Recovered B.mp4');
  assert.match(await p.innerText('#status'),/Original filename unavailable on A and B/);
  await p.click('#watch');
  await p.waitForFunction(()=>document.querySelector('#timeline').value>0);
  assert(!requests.some(s=>s.endsWith('.mp4')));
  console.log('PASS original bytes and names, active encode, cues, reload, fresh compare, replacement, legacy playback and two rejected saves.');
}).catch(error=>{console.error(error);process.exitCode=1});

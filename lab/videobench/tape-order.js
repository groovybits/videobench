// Built-in pairs only. Source recipes and the exact two files must agree.
// Intentional edits, frame-rate changes and unproven maps keep content matching.
// Pan holds each third picture for three ticks. Score the original ticks once.
const receipts = new Map([
    ['audiosides', ['cd3674a7952f0b27701dfb01a181752a13b40ef61d448cc3b3428f1eb16941b8', 'beea219802c468bdcf0a6d0d6bb369e3ac32320f884d798e27db62e5957bb998']],
    ['avocets', ['d24cf8acd347c65aaec2ef60da823dd97be0963cdc221097bb3cf9d3097a82b7', 'de34e4794d26b77289c3bc03c2761b667c53d435d4f7c83c7ee49c3a24c6cb01']],
    ['beacon', ['3e434a71a2634255688d9acee69511c8581ba9572e26e8c464bd9a7aeeb540fa', 'c61863fca0c3a8aeaa037fd37ebfdbc7b2dc8022c83ccdf58dbe704dc04395c6']],
    ['chroma', ['f3d061489ad9e58fb58a1c0969161f9d8c78b34d483b5d6ec605af1b9f4d71b0', '4b14d2c3af1f2a11756b115a94ac3fe2f6b9b00aa6579cd137d63086c226b782']],
    ['crawl', ['f5489044fe0cbc72a4692876f79ecbb18120c542aa6478c523bb75dfcaf1eea8', 'a425a443048c8c65e638c75087d26371581fc799b3ec93347fffdfbddedb3354']],
    ['cutburst', ['58d460efadcbad68b5f3dbf28e00a33868d445cae557531713a4f68a330d2179', '9ef0d5a4c4f66e256f40f89da1253888c7f298271ace44831f2cf46de60176a7']],
    ['dipblack', ['915d3a62769f71660a10750dc5deb8bfc2b50feb7af0a510a8c832599418cf3f', 'd0e9f7e5de946f67eab4988ccc94ab598b851d28c9a6f66d504ce872b2eeaa48']],
    ['dissolve', ['760c81e82ded1d23dfd61161b7888e44734e8aa8bbd49cea2837ca55c5b796e6', '0861f56ff99e4dcaf58cbdfeee76c6659493341e0037a3082a65060a7025594d']],
    ['dropout', ['4e3a2ff1e17c6e32973616430892f42961329ea08774bcfd1066722c1ae57b82', '34bafa0a8fa583205751eebf55ab8d0e9cde3f2182c4d9fbc039ac8b546bbfff']],
    ['finegrid', ['666ae54828fe5b16a65ab0b3d15910002780eeb7e36d0c259c9e3edba92a4f6c', '050a2c4b0d998d3e69a38aa21b628811c8522ddf6c69640092a6b58f4d0c9baa']],
    ['hardcuts', ['1a544f73ed63b4fd4f77d26d015eae193a276464c25c2d2df77e206753b08e50', '57d0bc6a3cec424b564fa577bcbea53ee9ed72196ae5624a3b45b7dd1cccaded']],
    ['highlights', ['b531969349d1852c0b915f1f36d604768b92afedf6efb6a1631bfdfa1f79d313', 'fb617497a66c2e62187e9e8278140dbc74abf90a8c4457637a95e4a43316c8a2']],
    ['lanterns', ['524c87e493febde014e4fd05cebeef4b501965649c9c36221fef8a7175101431', 'ccaf62b41761a621558e310b4f1f04c4e7ab3fffb282aa6976e2dbb1583ee59e']],
    ['letterbox', ['912155ec7e92efa45d22d0091318b5f1c8dcbe507a75b2f8e32ce174828f5527', 'db89d82a24b0f91b0e58c6403fb48c975ccaad79684c26c0fbaccbaf6503fdd7']],
    ['levelstep', ['a0f8b369713573a7ebc0760190aa14a32a0ca667ecc4a31a5736e05a8be04576', '5d34d4fd2c4e116b73ac4b8e089a095cfdb3af7a59668ef211899a1f2143e382']],
    ['lineart', ['2b3bd046e4ca4b2381aa9cb76cacfec64a2bf32c71a938a3bd3e8a0fd62ebc28', '56ff2893c195e57a4ae81c0d80ccdba22849fa50921baf53a15505010087f313']],
    ['nightdrive', ['d57251a4e1b8cdc6f6dcb561b79500f9f8ebb2461d02ad95c2c1346c27c4f04b', 'c383e0de18df27596418c76d1bc6e6dd4e1f712fa414a09c27a61ba80c8c697f']],
    ['pan', ['b8b7b6ab8a5a47bb2a91e2cb1cd4295624a02ac691fb2e06d46c1eb206e58d23', 'be5432aea8ed886843e9802c44450fe97c14f171c08e57bb7d2e3c4d8f6db2bc']],
    ['pillar', ['1a4a9218b73efc9bed555f5f957eabfa0f04ee105bd57031aa483f762eb0dbba', 'e9bd38fc2f917c3628a3788fffdc28d8c74bead0986493bfb6efaa255c19c3cc']],
    ['pulse', ['0d363d891b2aa7edc8935b0e03f238a324f6d75994ca9e62b001aa4f6d631511', '0e242c02362a7dcf1b91c8333a591d490b6a8ba4193c6dd824441be26b051bc8']],
    ['river', ['b2fb843b013486e1dbb2e64d951969e51198133a144cba846dbae3ec93cf9f7f', '2924af729be201438d9c8ce17a3660313eebb6807417dc1ecf1dd8df8879df72']],
    ['shadows', ['042716513fdf228db547a9b6ac1592b3f371e68ff7d8b6f22414790dffc02e69', '5d3632cfc205c0082c142f743e36c203894553d23254a35df13fc3c1e0406873']],
    ['spotlight', ['ddb960d01470f80d73ac7eee03830637910cb8dcc8eb1f1d1a5bd40324ed632c', 'edf1485797993ababd4e172bf3286c7769e3378bfc1c00f3336499c36f70b5dd']],
]);
export function tapePlan(hashes, clocks) {
    if (!Array.isArray(hashes) || hashes.length!==2 || !Array.isArray(clocks) || clocks.length!==2) return null;
    const name=[...receipts].find(([,pins])=>pins[0]===hashes[0] && pins[1]===hashes[1])?.[0];
    if (!name) return null;
    for (const times of clocks) {
        if (!Array.isArray(times) || times.length!==120) return null;
        for (let i=0;i<120;i++)
            if (!Number.isSafeInteger(times[i]) || Math.abs(times[i]-Math.round(i*1e6/30))>1) return null;
    }
    const step=name==='pan'?3:1;
    return {name,pairs:Array.from({length:120/step},(_,i)=>[i*step,i*step])};
}
export function validTapePlan(name,hashes,times,pairs) {
    const plan=tapePlan(hashes,times);
    return !!plan && plan.name===name && Array.isArray(pairs) && plan.pairs.length===pairs.length &&
        plan.pairs.every(([a,b],i)=>Array.isArray(pairs[i]) && pairs[i].length===2 &&
            pairs[i][0]===a && pairs[i][1]===b);
}
const checked=new WeakMap();
async function hash(file) {
    if (!checked.has(file)) checked.set(file,file.arrayBuffer().then(data=>crypto.subtle.digest('SHA-256',data))
        .then(data=>Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('')));
    return checked.get(file);
}
export async function tapePreview(kind,files,sequences) {
    if (!receipts.has(kind) || !globalThis.crypto?.subtle || files.some(f=>!(f instanceof File))) return null;
    const clocks=sequences.map(rows=>rows.map(r=>r.interrupted?null:r.timeUs));
    const plan=tapePlan(await Promise.all(files.map(hash)),clocks);
    return plan?.name===kind ? plan.pairs.map(([reference,candidate])=>({reference,candidate})) : null;
}

// SPDX-License-Identifier: LGPL-2.1-or-later
// Local TinyBERT question/passage cross-encoder. No I/O or generated text.
const limit = 96;
const cls = 101, sep = 102, unknown = 100;

function readModel(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length !== 5964368) throw new Error('Incomplete LLM AI 🧠 model.');
    const header = new DataView(bytes.buffer, bytes.byteOffset, 16);
    const length = header.getUint32(4, true);
    if (header.getUint32(0) !== 0x47534931 || length !== 5732844 ||
        header.getUint32(8, true) !== bytes.length - length - 16)
        throw new Error('Incompatible LLM AI 🧠 model.');
    // Detect accidental corruption even in a context without Web Crypto.
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; ++i) {
        let x = i;
        for (let j = 0; j < 8; ++j) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
        table[i] = x;
    }
    let crc = -1;
    for (let i = 16; i < bytes.length; ++i) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    if ((~crc >>> 0) !== header.getUint32(12, true)) throw new Error('Corrupt LLM AI 🧠 data.');
    const words = new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(16 + length)).trimEnd().split('\n');
    const vocab = new Map();
    words.forEach((word, i) => vocab.set(word, i));
    if (vocab.size !== 30522 || words[cls] !== '[CLS]' || words[sep] !== '[SEP]' || words[unknown] !== '[UNK]')
        throw new Error('Invalid LLM AI 🧠 vocabulary.');
    return {weights: bytes.subarray(16, 16 + length), vocab};
}

// Uncased English BERT basic tokenization, then greedy longest-match WordPiece.
// Literal [SEP] or [CLS] in user text is punctuation, never a control token.
function pieces(text, vocab) {
    if (typeof text !== 'string') throw new TypeError('LLM AI 🧠 expects text.');
    const clean = text.slice(0, 4096).replace(/\s/gu, ' ').replace(/[\p{C}\uFFFD]/gu, '')
        .toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
        .replace(/([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\p{P}\p{Script=Han}])/gu, ' $1 ');
    const ids = [];
    for (const word of clean.split(/ +/)) {
        if (!word) continue;
        const characters = Array.from(word);
        const parts = [];
        let start = 0;
        while (start < characters.length && characters.length <= 100) {
            let end = characters.length;
            for (; end > start; --end) {
                const piece = (start ? '##' : '') + characters.slice(start, end).join('');
                const id = vocab.get(piece);
                if (id !== undefined) {
                    parts.push(id);
                    break;
                }
            }
            if (end === start) break;
            start = end;
        }
        if (start === characters.length) ids.push(...parts);
        else ids.push(unknown);
        if (ids.length >= limit - 3) break;
    }
    return ids;
}

function projection(e, stage) {
    const memory = e.memory.buffer;
    const [src, w, b, dst, inputs, outputs] = new Uint32Array(memory, e.describe(stage), 6);
    // Keep identities stable so a device can reuse immutable weight buffers.
    const weights = new Float32Array(memory, w, inputs * outputs);
    const bias = new Float32Array(memory, b, outputs);
    return async (accelerator, rows) => {
        const x = new Float32Array(memory, src, inputs * rows);
        const y = await accelerator(x, weights, bias);
        if (!(y instanceof Float32Array) || y.length !== rows * outputs || !y.every(Number.isFinite))
            throw new Error('Invalid LLM AI 🧠 accelerator result.');
        new Float32Array(memory, dst, y.length).set(y);
    };
}

export async function createRanker(modelArrayBuffer, wasmArrayBuffer, accelerator = null) {
    if (accelerator !== null && typeof accelerator !== 'function') throw new TypeError('Invalid LLM AI 🧠 accelerator.');
    const {weights, vocab} = readModel(modelArrayBuffer);
    const {instance} = await WebAssembly.instantiate(wasmArrayBuffer);
    const e = instance.exports;
    if (e.weightBytes() !== weights.length) throw new Error('LLM AI 🧠 weight layout mismatch.');
    new Uint8Array(e.memory.buffer, e.weights(), weights.length).set(weights);
    const tokens = new Uint32Array(e.memory.buffer, e.ids(), limit);
    const projections = accelerator ? Array.from({length: 8}, (_, i) => projection(e, i)) : null;

    async function rank(question, passages) {
        const query = pieces(question, vocab);
        const scores = [];
        for (const passage of passages) {
            const document = pieces(passage, vocab);
            let q = query.length, d = document.length;
            // Longest-first pair truncation, reserving all three special tokens.
            while (q + d > limit - 3) {
                if (q > d) --q;
                else --d;
            }
            const rows = q + d + 3;
            tokens.set([cls, ...query.slice(0, q), sep, ...document.slice(0, d), sep]);
            e.begin(rows, q + 2);
            for (let i = 0; i < 8; ++i) {
                if (accelerator) await projections[i](accelerator, rows);
                else e.dense(i);
                e.activate(i);
            }
            const score = e.logit();
            if (!Number.isFinite(score)) throw new Error('Invalid LLM AI 🧠 score.');
            scores.push(score);
        }
        return scores;
    }

    // A single instance reuses its scratch space even across asynchronous GPU calls.
    let pending = Promise.resolve();
    return async (question, passages) => {
        if (!Array.isArray(passages) || passages.length < 1 || passages.length > 7)
            throw new RangeError('LLM AI 🧠 expects one to seven passages.');
        const copy = [...passages];
        const result = pending.then(() => rank(question, copy));
        pending = result.then(() => {}, () => {});
        return result;
    };
}

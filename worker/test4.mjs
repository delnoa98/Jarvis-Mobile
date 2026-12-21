import w from './src/index.js';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(':memory:');
const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a),
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid) } }; },
  first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }) });
const LINK = { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((x) => x.run())) };
const kv = () => { const m = new Map(); return { m, get: async (k, t) => m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null, put: async (k, v) => m.set(k, v) }; };
const KIT = kv(); KIT.m.set('quotes', JSON.stringify([{ id: 1, name: 'Maria Garza', status: 'pending', notes: 'Wants grey' }, { id: 2, name: 'Bob', status: 'sold', soldPrice: 4000, statusDate: '2000-01-01' }]));
const env = { APP_KEY: 'k', GEMINI_API_KEY: 'g', MEMORY: kv(), KIT, LINK };
let next;
globalThis.fetch = async (url, init) => { url = String(url);
  if (url.includes('generativelanguage')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(next) }] } }] }));
  return new Response('{}', { status: 500 }); };
const call = async (path, body) => (await w.fetch(new Request('https://x' + path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer k' }, body: body && JSON.stringify(body) }), env)).json();
next = { heard: 'x', reply: '', remember: '', forget: '', action: 'note', name: 'Garza', body: 'Liked the flake sample. Call back Friday.' };
console.log('note', (await call('/talk', { text: 'notes' })).reply, JSON.parse(KIT.m.get('quotes'))[0].notes.replace(/\n/g, ' / '));
next = { heard: 'Cuánto cuesta', reply: 'How much does it cost?' };
console.log('translate', JSON.stringify(await call('/talk', { text: 'Cuánto cuesta', translate: true })));
await call('/pc/event', { kind: 'motion', text: '🎥 Motion: Front, 9:00 PM', image: 'AAAA' });
await call('/pc/event', { kind: 'laundry', text: 'The dryer is done.' });
console.log('cams', JSON.stringify(await call('/cams')));
console.log('pc run', JSON.stringify(await call('/pc/run', { command: 'lock the pc' })));
console.log('kit', JSON.stringify(await call('/kit')));

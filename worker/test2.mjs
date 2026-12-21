import w from './src/index.js';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(':memory:');
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  run: async () => { const r = db.prepare(sql).run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid) } }; },
  first: async () => db.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...args) }),
});
const LINK = { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((x) => x.run())) };
const kv = () => { const m = new Map(); return { m, get: async (k, t) => m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null, put: async (k, v) => m.set(k, v) }; };
const KIT = kv(); KIT.m.set('quotes', JSON.stringify([{ id: 1, name: 'Maria Garza', phone: '210-555-0101', price: 8400, status: 'pending', fu: '2026-01-01' }]));
const env = { APP_KEY: 'k', GEMINI_API_KEY: 'g', ELEVENLABS_API_KEY: 'e', MEMORY: kv(), KIT, LINK };
let next = null; let calls = 0;
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.includes('open-meteo')) return new Response('{}', { status: 500 });
  if (url.includes('generativelanguage')) {
    calls++;
    const body = JSON.parse(init.body);
    if (body.tools) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'The Spurs won 112 to 104, sir. [1]' }] } }] }));
    if (url.includes('3.5-flash-lite') && next.busy) return new Response('{"error":"busy"}', { status: 503 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(next.a) }] } }] }));
  }
  return new Response(new Uint8Array([1, 2]), { status: 200 });
};
const call = async (path, body, method) => (await w.fetch(new Request('https://x' + path, { method: method || (body ? 'POST' : 'GET'), headers: { authorization: 'Bearer k' }, body: body && JSON.stringify(body) }), env)).json();
const base = { heard: 'x', reply: '', remember: '', forget: '' };
next = { busy: true, a: { ...base, heard: 'did the spurs win', action: 'search', query: 'spurs score' } };
console.log('search:', (await call('/talk', { text: 'did the spurs win' })).reply, 'calls', calls);
next = { a: { ...base, heard: 'I sold the Garza job for 8200', action: 'sold', name: 'Garza', amount: 8200 } };
console.log('sold:', (await call('/talk', { text: 'sold' })).reply);
next = { a: { ...base, heard: 'text maria', action: 'text', name: 'Maria', body: 'Hi Maria, this is Noah with Deluxe Garages.' } };
console.log('text:', JSON.stringify((await call('/talk', { text: 'text maria' })).action));
next = { a: { ...base, heard: 'lights off', action: 'pc', command: 'turn off the lights' } };
console.log('pc offline:', (await call('/talk', { text: 'lights off' })).reply);
// PC comes online: long poll in parallel with a phone command
const pcLoop = (async () => { const r = await call('/pc/next?wait=5'); for (const j of r.jobs) await call('/pc/done', { id: j.id, reply: 'Lights off, sir.' }); return r.jobs.length; })();
await new Promise((r) => setTimeout(r, 100));
const phone = call('/talk', { text: 'lights off' });
console.log('pc jobs taken:', await pcLoop, 'reply:', (await phone).reply);
await call('/pc/event', { kind: 'motion', text: 'Motion: Front door, 9:15 PM' });
console.log('events first:', JSON.stringify(await call('/events?since=0')));
console.log('events since 0->1:', JSON.stringify((await call('/events?since=0')).latest), JSON.stringify((await call('/events?since=0')).events));
console.log('health', JSON.stringify(await (await w.fetch(new Request('https://x/health'), env)).json()));

import w from './src/index.js';
const st = { updated: new Date().toISOString(), mode: 'paper', power: 'running', paused_reason: '', account: { equity: 2500, day_change: 12.5, day_change_pct: 0.5 },
  positions: [{ symbol: "ABCUSD", pl_pct: 1, pl_usd: 1 }, { symbol: "XYZ", pl_pct: 2, pl_usd: 2 }], results: [{ closed: 10, wins: 6, realized: 5 }] };
const TRADING = { prepare: () => ({ first: async () => ({ v: JSON.stringify(st), updated: 1 }) }) };
const kv = () => ({ get: async () => null, put: async () => {} });
const env = { APP_KEY: 'k', GEMINI_API_KEY: 'g', MEMORY: kv(), TRADING };
globalThis.fetch = async (url) => String(url).includes('generativelanguage')
  ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ heard: 'hows the bot', reply: '', remember: '', forget: '', action: 'trading' }) }] } }] }))
  : new Response('{}', { status: 500 });
const r = await (await w.fetch(new Request('https://x/talk', { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify({ text: 'hows the bot' }) }), env)).json();
console.log(r.reply);

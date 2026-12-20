import w from './src/index.js';
const kv = new Map();
const env = { APP_KEY: 'k', GEMINI_API_KEY: 'g', ELEVENLABS_API_KEY: 'e',
  MEMORY: { get: async (k, t) => kv.has(k) ? JSON.parse(kv.get(k)) : null, put: async (k, v) => kv.set(k, v) } };
let calls = [];
globalThis.fetch = async (url, init) => {
  calls.push(String(url));
  if (String(url).includes('generativelanguage')) {
    const body = JSON.parse(init.body);
    const said = body.contents.at(-1).parts.at(-1).text;
    const ans = said.includes('remember') ? { heard: said, reply: 'Noted, sir.', remember: "The user's truck is a Ford.", forget: '' }
      : said.includes('forget') ? { heard: said, reply: 'Forgotten, sir.', remember: '', forget: 'truck' }
      : { heard: said, reply: 'Good evening, sir.', remember: '', forget: '' };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(ans) }] } }] }));
  }
  return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
};
const req = (path, body, key = 'k') => new Request('https://x' + path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
console.log((await w.fetch(req('/talk', { text: 'hello' }, 'bad'), env)).status, 'unauth');
console.log(await (await w.fetch(req('/talk', { text: 'hello' }), env)).json());
console.log(await (await w.fetch(req('/talk', { text: 'remember my truck' }), env)).json());
console.log(await (await w.fetch(req('/memory'), env)).json());
console.log(await (await w.fetch(req('/talk', { text: 'forget my truck' }), env)).json());
console.log(await (await w.fetch(req('/memory'), env)).json(), calls.length);

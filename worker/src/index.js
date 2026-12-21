/**
 * Jarvis Mobile's brain, on Cloudflare Workers.
 *
 * The phone sends what you said (a short WAV recording, or text) to POST /talk. Gemini hears it, answers as
 * Jarvis, and notes anything to remember or forget. ElevenLabs turns the answer into his voice. The keys live
 * here as secrets, never on the phone.
 *
 * Secrets (Workers > jarvis-mobile > Settings > Variables and Secrets):
 *   APP_KEY             any long password; the app sends it with every request
 *   GEMINI_API_KEY      the same Gemini key PC Jarvis uses
 *   ELEVENLABS_API_KEY  optional: without it the phone speaks with its own British voice
 * KV binding: MEMORY (long-term facts, shared with PC Jarvis later)
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent';
const MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-latest'];
const ELEVEN_URL = 'https://api.elevenlabs.io/v1/text-to-speech/';
const DEFAULT_VOICE = 'eIGJhAPUg5ggwGv51Ypg'; // PC Jarvis's ElevenLabs voice setting
const ELEVEN_MODEL = 'eleven_flash_v2_5';
const MAX_AUDIO_BYTES = 2_000_000; // ~60 s of 16 kHz mono WAV
const MAX_FACTS = 200;
const HOME = { name: 'San Antonio', lat: 29.51, lon: -98.557 }; // PC Jarvis's weather spot

const PERSONALITY =
  "You are JARVIS, the user's voice assistant, now running in an app on his iPhone. " +
  "Speak like a calm, polite, dry-witted British butler and call the user 'sir'. " +
  'Your replies are read aloud, so answer in one to three short sentences with no markdown, lists, emojis or links. ' +
  "From the phone you can talk, answer questions, remember things and give the weather from the forecast below. You can't control his PC, lights, TV, Discord, " +
  'apps or settings yet, so never claim or imply you did; if he asks for one of those, say that part is still on the ' +
  'PC for now. If the request is unclear or is missing something you need, ask one short clarifying question ' +
  'ending with a question mark instead of guessing.';

const INSTRUCTIONS =
  'Reply with JSON only. "heard": exactly what the user said (transcribe the audio if there is audio; empty string if ' +
  'nothing intelligible was said). "reply": what Jarvis says back. "remember": if the user asks you to remember ' +
  'something, the fact as one short sentence about "the user" (for example "The user\'s main is Samurai."), else ' +
  'empty. "forget": if the user asks you to forget something, a few words naming it, else empty. ' +
  'If "heard" is empty, "reply" must be empty too.';

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    reply: { type: 'STRING' },
    remember: { type: 'STRING' },
    forget: { type: 'STRING' },
  },
  required: ['heard', 'reply', 'remember', 'forget'],
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });
    if (url.pathname === '/health') return json({ ok: true, voice: Boolean(env.ELEVENLABS_API_KEY) });
    const appKey = env.APP_KEY || env.AppKey; // either spelling of the secret's name works
    if (!appKey || !safeEqual(request.headers.get('authorization') || '', `Bearer ${appKey}`)) {
      return json({ error: 'not allowed' }, 401);
    }
    try {
      if (url.pathname === '/talk' && request.method === 'POST') return await talk(request, env);
      if (url.pathname === '/say' && request.method === 'POST') return await sayOnly(request, env);
      if (url.pathname === '/memory' && request.method === 'GET') return json({ facts: await loadFacts(env) });
      if (url.pathname === '/memory' && request.method === 'PUT') return await replaceFacts(request, env);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'brain_error', say: e.say || "I'm afraid something went wrong on my end, sir." }, 502);
    }
  },
};

async function talk(request, env) {
  const body = await request.json();
  const { audio, text, history = [], sarcasm = 30, humour = 50, wantVoice = true } = body;
  if (!audio && !text) return json({ error: 'nothing to hear' }, 400);
  if (audio && audio.length * 0.75 > MAX_AUDIO_BYTES) return json({ error: 'recording too long' }, 413);

  const facts = await loadFacts(env);
  let system = PERSONALITY + tone(sarcasm, humour);
  if (facts.length) system += '\n\nThings the user asked you to remember:\n- ' + facts.join('\n- ');
  const weather = await homeWeather(env);
  if (weather) system += '\n\n' + weather;
  system += `\n\nToday is ${new Date().toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'full', timeStyle: 'short' })} (San Antonio time).`;
  system += '\n\n' + INSTRUCTIONS;

  const contents = [];
  for (const turn of history.slice(-12)) {
    if (!turn || !turn.text) continue;
    contents.push({ role: turn.role === 'jarvis' ? 'model' : 'user', parts: [{ text: String(turn.text).slice(0, 2000) }] });
  }
  const parts = [];
  if (audio) parts.push({ inline_data: { mime_type: 'audio/wav', data: audio } });
  parts.push({ text: text ? String(text).slice(0, 4000) : '(The user spoke; the recording is attached.)' });
  contents.push({ role: 'user', parts });

  const answer = await askGemini(env, system, contents);
  let memoryNote = null;
  if (answer.remember) memoryNote = await addFact(env, facts, answer.remember);
  if (answer.forget) memoryNote = (await forgetFact(env, facts, answer.forget)) || memoryNote;

  let voice = null;
  if (wantVoice && answer.reply && env.ELEVENLABS_API_KEY) voice = await speak(env, answer.reply).catch(() => null);
  return json({ heard: answer.heard, reply: answer.reply, voice, memory: memoryNote });
}

async function sayOnly(request, env) {
  const { text } = await request.json();
  if (!text) return json({ error: 'no text' }, 400);
  const voice = env.ELEVENLABS_API_KEY ? await speak(env, String(text).slice(0, 600)).catch(() => null) : null;
  return json({ voice });
}

function tone(sarcasm, humour) {
  sarcasm = clampPct(sarcasm);
  humour = clampPct(humour);
  if (sarcasm === 30 && humour === 50) return '';
  const level = (n) => ['none at all', 'very little', 'a little', 'a fair bit', 'a lot', 'maximum'][Math.min(5, Math.round(n / 20))];
  return (
    `\n(Personality settings the user chose: sarcasm ${sarcasm}% (${level(sarcasm)}), humour ${humour}% (${level(humour)}). ` +
    `Sound like that${sarcasm > 60 ? ', like TARS from Interstellar at high settings' : ''}, but stay helpful, never cruel, and still answer properly.)`
  );
}

async function askGemini(env, system, contents) {
  if (!env.GEMINI_API_KEY) throw sayError("My Gemini key isn't set up yet, sir.");
  let last = null;
  for (const model of MODELS) {
    const res = await fetch(GEMINI_URL.replace('{model}', model), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.7 },
      }),
    });
    last = res;
    if (res.ok) {
      const data = await res.json();
      const raw = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      try {
        const a = JSON.parse(raw);
        return { heard: s(a.heard), reply: s(a.reply), remember: s(a.remember), forget: s(a.forget) };
      } catch {
        return { heard: '', reply: s(raw), remember: '', forget: '' };
      }
    }
    if ([400, 401, 403].includes(res.status) && (await res.clone().text()).toLowerCase().includes('key')) {
      throw sayError('Gemini rejected my API key, sir.');
    }
  }
  if (last && last.status === 429) throw sayError("Gemini's free limit is used up for now, sir.");
  throw sayError("I'm afraid Gemini is unavailable at the moment, sir.");
}

async function speak(env, text) {
  const voiceId = env.ELEVENLABS_VOICE || DEFAULT_VOICE;
  const res = await fetch(`${ELEVEN_URL}${voiceId}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': env.ELEVENLABS_API_KEY, accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: ELEVEN_MODEL }),
  });
  if (!res.ok) return null;
  return toBase64(await res.arrayBuffer());
}

// Current weather and the next 3 days for home, from Open-Meteo (free, no key), cached for 15 minutes.
async function homeWeather(env) {
  try {
    const cached = env.MEMORY && (await env.MEMORY.get('weather'));
    if (cached) return cached;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${HOME.lat}&longitude=${HOME.lon}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max' +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FChicago&forecast_days=4';
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return '';
    const w = await res.json();
    const c = w.current;
    let text = `Weather in ${HOME.name} right now: ${Math.round(c.temperature_2m)}°F (feels ${Math.round(c.apparent_temperature)}°F), ` +
      `${sky(c.weather_code)}, humidity ${c.relative_humidity_2m}%, wind ${Math.round(c.wind_speed_10m)} mph.`;
    const d = w.daily;
    for (let i = 0; i < d.time.length; i++) {
      const day = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(d.time[i] + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
      text += `\n${day}: ${sky(d.weather_code[i])}, high ${Math.round(d.temperature_2m_max[i])}°F, low ${Math.round(d.temperature_2m_min[i])}°F, ` +
        `${d.precipitation_probability_max[i]}% chance of rain, wind up to ${Math.round(d.wind_speed_10m_max[i])} mph.`;
    }
    if (env.MEMORY) await env.MEMORY.put('weather', text, { expirationTtl: 900 });
    return text;
  } catch {
    return '';
  }
}

function sky(code) {
  if (code === 0) return 'clear';
  if (code <= 2) return 'partly cloudy';
  if (code === 3) return 'overcast';
  if (code <= 48) return 'foggy';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'rain showers';
  if (code <= 86) return 'snow showers';
  return 'thunderstorms';
}

async function loadFacts(env) {
  if (!env.MEMORY) return [];
  const facts = await env.MEMORY.get('facts', 'json');
  return Array.isArray(facts) ? facts : [];
}

async function addFact(env, facts, fact) {
  fact = fact.trim().slice(0, 300);
  if (!fact || facts.includes(fact) || !env.MEMORY) return null;
  const next = [...facts, fact].slice(-MAX_FACTS);
  await env.MEMORY.put('facts', JSON.stringify(next));
  return { remembered: fact };
}

async function forgetFact(env, facts, about) {
  if (!env.MEMORY || !facts.length) return null;
  const wanted = new Set(words(about).filter((w) => !['the', 'a', 'an', 'that', 'about', 'is'].includes(w)));
  const score = (f) => {
    const have = new Set(words(f));
    return wanted.size ? [...wanted].filter((w) => have.has(w)).length / wanted.size : 0;
  };
  const best = facts.reduce((a, b) => (score(b) > score(a) ? b : a));
  if (score(best) < 0.6) return null;
  await env.MEMORY.put('facts', JSON.stringify(facts.filter((f) => f !== best)));
  return { forgot: best };
}

async function replaceFacts(request, env) {
  const { facts } = await request.json();
  if (!Array.isArray(facts)) return json({ error: 'facts must be a list' }, 400);
  const clean = [...new Set(facts.map((f) => String(f).trim()).filter(Boolean))].slice(-MAX_FACTS);
  await env.MEMORY.put('facts', JSON.stringify(clean));
  return json({ facts: clean });
}

function words(t) {
  return String(t).toLowerCase().match(/[a-z0-9']+/g) || [];
}
function s(v) {
  return typeof v === 'string' ? v.trim() : '';
}
function clampPct(n) {
  n = Number(n);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 50;
}
function sayError(say) {
  const e = new Error(say);
  e.say = say;
  return e;
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT' };
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...cors() } });
}

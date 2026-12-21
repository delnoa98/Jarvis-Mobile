/**
 * Jarvis Mobile's brain, on Cloudflare Workers.
 *
 * The phone sends what you said (a short WAV recording, or text) to POST /talk. Gemini hears it, answers as Jarvis
 * and decides whether something needs doing: a web search, a command for PC Jarvis (lights, Fire TV, "gaming time"),
 * logging a sold job in the TSR kit, or drafting a follow-up text. ElevenLabs turns the answer into his voice.
 *
 * PC Jarvis connects out to this Worker (phone_link.py): it picks up commands from /pc/next, answers on /pc/done,
 * sends Blink motion and other alerts to /pc/event, and keeps memories in sync through /memory. Nothing on the PC
 * is opened to the internet.
 *
 * Secrets: APP_KEY (or AppKey), GEMINI_API_KEY, ELEVENLABS_API_KEY (optional).
 * Bindings: MEMORY (KV: facts, weather cache), KIT (KV: the TSR kit's quotes), LINK (D1: PC commands and events),
 * TRADING (D1: the trading bot dashboard's database, read only here).
 */

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent';
// Tried in order; each busy (503) or over-limit (429) model passes the turn to the next.
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
const ELEVEN_URL = 'https://api.elevenlabs.io/v1/text-to-speech/';
const DEFAULT_VOICE = 'eIGJhAPUg5ggwGv51Ypg'; // PC Jarvis's ElevenLabs voice setting
const ELEVEN_MODEL = 'eleven_flash_v2_5';
const MAX_AUDIO_BYTES = 2_000_000; // ~60 s of 16 kHz mono WAV
const MAX_FACTS = 200;
const MAX_IMAGE_BYTES = 1_500_000;
const MAX_LIST_ITEMS = 100;
const HOME = { name: 'San Antonio', lat: 29.51, lon: -98.557 }; // PC Jarvis's weather spot
const TZ = 'America/Chicago';
const PC_WAIT_MS = 14000; // how long the phone waits for PC Jarvis to carry out a command
const PC_ONLINE_MS = 60000; // PC counts as online if it checked in this recently

const PERSONALITY =
  "You are JARVIS, the user's voice assistant, running in an app on his iPhone. The user is Noah, an outside sales " +
  'rep for TSR Concrete Coatings in San Antonio (polyaspartic floor coatings with flake, and RevaFlex rubber coatings). ' +
  "Speak like a calm, polite, dry-witted British butler and call the user 'sir'. " +
  'Your replies are read aloud, so answer in one to three short sentences with no markdown, lists, emojis or links. ' +
  'You know the weather, his calendar and his TSR pipeline from the notes below. Never claim you did something you ' +
  "didn't; actions only happen through the action field. If the request is unclear or is missing something you need, " +
  'ask one short clarifying question ending with a question mark instead of guessing.';

const INSTRUCTIONS = `Reply with JSON only.
"heard": exactly what the user said (transcribe the audio if there is audio; empty if nothing intelligible was said).
"reply": what Jarvis says back. If "heard" is empty, "reply" must be empty too.
"remember": if the user asks you to remember something, the fact as one short sentence about "the user", else empty.
"forget": if the user asks you to forget something, a few words naming it, else empty.
"action": one of
  "none" - just answer.
  "search" - the answer needs current information from the web (news, scores, prices, opening hours, facts that change). Put the search in "query"; "reply" can be empty.
  "pc" - something PC Jarvis does at home: lights (Hue/Govee), Fire TV or LG TV, PC routines like "gaming time" or "goodnight", PC status, Blink cameras ("any motion today?"). Put the command in "command", phrased the way the user would say it to Jarvis; "reply" can be empty.
  "sold" - the user sold a job. "name": the customer's name, "amount": the sold price in dollars (0 if not said).
  "reminder" - remind him about something later. "body": what to remind him (short, like "Call Mike back"), "when": the local date and time as YYYY-MM-DDTHH:MM (work it out from the current time; "in 20 minutes" counts). "reply" confirms the time in words.
  "event" - put something on his calendar. "body": the title, "when": start as YYYY-MM-DDTHH:MM, "minutes": length (60 if not said), "place": address or place if said.
  "directions" - he wants directions to, or how long it takes to get to, a place or his next appointment. "place": the full address or place name (take it from his calendar for appointments). "reply" can be empty.
  "list" - add to or remove from a list (grocery, to-do, ideas, notes...). "list": the list's name in lowercase, one or two words ("grocery", "to-do", "notes", "ideas"); "add": items to add separated by " | "; "remove": items to remove separated by " | ". To read a list out, use "none" and read it from his lists below.
  "trading" - anything about his trading bot (how it's doing, account value, today's gain or loss, positions, recent trades, whether it's running). "reply" can be empty.
  "note" - notes about a customer or appointment (he just left an appointment, or says "add a note to the Garza quote"). "name": the customer's name, "body": the notes cleaned up into short clear sentences. "reply" can be empty.
  "text" - the user wants to text a customer or person. "name": who, "body": the full message, written as Noah in first person, short and friendly; follow-up texts to homeowners start with "Hi <first name>, this is Noah with Deluxe Garages." Never send it yourself; "reply" says it's ready for him to check.
If he says he just got home, use "pc" with "command": "turn on the lights" and put a short welcome-home recap (anything due today, follow-ups, tomorrow's first appointment) in "reply".
For "pc", "reply" holds only anything extra to say after the command's result (usually empty).
Business ideas for Kai's AI Labs (his AI and website business) go on the "ideas" list with "list".
If he asks for a weekly recap, cover last pay week's sales, what's pending, follow-ups due and the week ahead on his calendar.
If he sends a photo, answer about the photo: describe it, read text in it, or answer his question about it.
If the user says good morning or asks for a briefing, give a short briefing: today's weather, today's calendar, follow-ups due, how the pay week is going, and his health numbers if you have them.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    reply: { type: 'STRING' },
    remember: { type: 'STRING' },
    forget: { type: 'STRING' },
    action: { type: 'STRING', enum: ['none', 'search', 'pc', 'sold', 'text', 'reminder', 'event', 'directions', 'list', 'note', 'trading'] },
    when: { type: 'STRING' },
    minutes: { type: 'NUMBER' },
    place: { type: 'STRING' },
    list: { type: 'STRING' },
    add: { type: 'STRING' },
    remove: { type: 'STRING' },
    query: { type: 'STRING' },
    command: { type: 'STRING' },
    name: { type: 'STRING' },
    amount: { type: 'NUMBER' },
    body: { type: 'STRING' },
  },
  required: ['heard', 'reply', 'remember', 'forget', 'action'],
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });
    if (url.pathname === '/health') return json({ ok: true, voice: Boolean(env.ELEVENLABS_API_KEY), pc: await pcOnline(env) });
    if (url.pathname === '/glance') return await glance(env); // public: weather and PC status only, for the widget
    const appKey = env.APP_KEY || env.AppKey; // either spelling of the secret's name works
    if (!appKey || !safeEqual(request.headers.get('authorization') || '', `Bearer ${appKey}`)) {
      return json({ error: 'not allowed' }, 401);
    }
    try {
      const p = url.pathname;
      if (p === '/talk' && request.method === 'POST') return await talk(request, env);
      if (p === '/say' && request.method === 'POST') return await sayOnly(request, env);
      if (p === '/memory' && request.method === 'GET') return json({ facts: await loadFacts(env) });
      if (p === '/memory' && request.method === 'PUT') return await replaceFacts(request, env);
      if (p === '/events' && request.method === 'GET') return await phoneEvents(env, Number(url.searchParams.get('since') || 0));
      if (p === '/kit' && request.method === 'GET') return json(await kitNumbers(env));
      if (p === '/lists' && request.method === 'GET') return json({ lists: await loadLists(env) });
      if (p === '/lists' && request.method === 'POST') {
        const { list, add, remove } = await request.json();
        if (!list) return json({ error: 'which list?' }, 400);
        await changeList(env, await loadLists(env), String(list).toLowerCase(), add, remove);
        return json({ lists: await loadLists(env) });
      }
      if (p === '/cams' && request.method === 'GET') return await cams(env);
      if (p === '/pc/run' && request.method === 'POST') {
        const { command } = await request.json();
        if (!command) return json({ error: 'no command' }, 400);
        const reply = /trading|\bbot\b/i.test(command) ? await tradingReport(env) // read straight from the bot's dashboard
          : await pcCommand(env, String(command).slice(0, 300), await pcOnline(env));
        const voice = env.ELEVENLABS_API_KEY ? await speak(env, reply).catch(() => null) : null;
        return json({ reply, voice });
      }
      if (p === '/pc/next' && request.method === 'GET') return await pcNext(env, url, request);
      if (p === '/pc/done' && request.method === 'POST') return await pcDone(request, env);
      if (p === '/pc/event' && request.method === 'POST') return await pcEvent(request, env);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error('brain_error', e.message, e.detail || '');
      return json({ error: 'brain_error', say: e.say || "I'm afraid something went wrong on my end, sir.", detail: e.detail || String(e.message || e) }, 502);
    }
  },
};

// ---------------------------------------------------------------- talking

async function talk(request, env) {
  const body = await request.json();
  const { audio, text, image, history = [], sarcasm = 30, humour = 50, wantVoice = true, calendar = [], drive = false,
    health = null, location = null, translate = false } = body;
  if (!audio && !text && !image) return json({ error: 'nothing to hear' }, 400);
  if (audio && audio.length * 0.75 > MAX_AUDIO_BYTES) return json({ error: 'recording too long' }, 413);
  if (image && image.length * 0.75 > MAX_IMAGE_BYTES) return json({ error: 'photo too big' }, 413);

  if (translate) return await interpret(env, audio, text, wantVoice);
  const [facts, weather, kit, pc, lists] = await Promise.all([loadFacts(env), homeWeather(env), kitSummary(env), pcOnline(env), loadLists(env)]);
  let system = PERSONALITY + tone(sarcasm, humour);
  if (facts.length) system += '\n\nThings the user asked you to remember:\n- ' + facts.join('\n- ');
  if (weather) system += '\n\n' + weather;
  if (Array.isArray(calendar) && calendar.length) {
    system += '\n\nHis calendar (the next 7 days):\n- ' + calendar.slice(0, 40).map((c) => String(c).slice(0, 160)).join('\n- ');
  } else {
    system += '\n\nHis calendar: nothing in the next 7 days (or calendar access is off).';
  }
  const listNames = Object.keys(lists);
  if (listNames.length) {
    system += '\n\nHis lists:\n' + listNames.map((n) => `- ${n}: ${lists[n].length ? lists[n].join(', ') : '(empty)'}`).join('\n');
  }
  if (health && typeof health === 'object') {
    const h = [];
    if (Number(health.steps) >= 0 && health.steps !== undefined) h.push(`${Math.round(health.steps).toLocaleString('en-US')} steps`);
    if (Number(health.sleep) > 0) h.push(`${Number(health.sleep).toFixed(1)} hours of sleep last night`);
    if (Number(health.workout) > 0) h.push(`${Math.round(health.workout)} workout minutes`);
    if (h.length) system += `\n\nHis health today (from Apple Health): ${h.join(', ')}.`;
  }
  if (drive) system += '\n\nHe is DRIVING: answer in one short sentence and avoid follow-up questions unless you truly need one.';
  if (kit) system += '\n\n' + kit;
  system += `\n\nPC Jarvis at home is ${pc ? 'online' : 'OFFLINE right now (home and PC commands will not work)'}.`;
  system += `\n\nIt is ${nowText()} (San Antonio time).`;
  system += '\n\n' + INSTRUCTIONS;

  const contents = [];
  for (const turn of history.slice(-12)) {
    if (!turn || !turn.text) continue;
    contents.push({ role: turn.role === 'jarvis' ? 'model' : 'user', parts: [{ text: String(turn.text).slice(0, 2000) }] });
  }
  const parts = [];
  if (audio) parts.push({ inline_data: { mime_type: 'audio/wav', data: audio } });
  if (image) parts.push({ inline_data: { mime_type: 'image/jpeg', data: image } });
  parts.push({ text: text ? String(text).slice(0, 4000) : audio ? '(The user spoke; the recording is attached.)' : '(The user sent a photo. Tell him what you see.)' });
  contents.push({ role: 'user', parts });

  const a = await askGemini(env, system, contents);
  let memoryNote = null;
  if (a.remember) memoryNote = await addFact(env, facts, a.remember);
  if (a.forget) memoryNote = (await forgetFact(env, facts, a.forget)) || memoryNote;

  let reply = a.reply;
  let action = null;
  if (a.heard) {
    if (a.action === 'search' && a.query) {
      reply = (await webAnswer(env, system.split('\n\nReply with JSON only.')[0], a.heard, a.query)) || reply ||
        "I couldn't find that just now, sir.";
    } else if (a.action === 'pc' && a.command) {
      const done = await pcCommand(env, a.command, pc);
      reply = a.reply ? `${done} ${a.reply}` : done;
    } else if (a.action === 'reminder' && a.when && a.body) {
      action = { type: 'reminder', body: a.body.slice(0, 200), when: a.when };
      if (!reply) reply = "I'll remind you, sir.";
    } else if (a.action === 'event' && a.when && a.body) {
      action = { type: 'event', title: a.body.slice(0, 200), when: a.when, minutes: Math.max(5, Math.min(720, a.minutes || 60)), place: a.place };
      if (!reply) reply = "It's on your calendar, sir.";
    } else if (a.action === 'directions' && a.place) {
      const trip = await tripTo(a.place, location);
      action = { type: 'directions', place: a.place, lat: trip?.lat, lon: trip?.lon };
      const eta = trip?.minutes ? `It's about ${spokenMinutes(trip.minutes)} by road before traffic, sir. ` : '';
      reply = `${eta}${reply || 'Opening directions in Maps for live traffic.'}`.trim();
    } else if (a.action === 'list' && a.list) {
      const note = await changeList(env, lists, a.list, a.add, a.remove);
      if (!reply) reply = note;
    } else if (a.action === 'trading') {
      reply = await tradingReport(env);
    } else if (a.action === 'note' && a.body) {
      reply = await addQuoteNote(env, a.name, a.body);
    } else if (a.action === 'sold') {
      reply = await logSold(env, a.name, a.amount);
    } else if (a.action === 'text' && a.body) {
      const who = await findCustomer(env, a.name);
      action = { type: 'text', name: who?.name || a.name || '', phone: who?.phone || '', body: a.body };
      if (!reply) reply = 'Your text is ready to check, sir.';
    }
  }

  let voice = null;
  if (wantVoice && reply && env.ELEVENLABS_API_KEY) voice = await speak(env, reply).catch(() => null);
  return json({ heard: a.heard || (image && !audio && !text ? '(photo)' : ''), reply, voice, memory: memoryNote, action });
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

async function gemini(env, body) {
  if (!env.GEMINI_API_KEY) throw sayError("My Gemini key isn't set up yet, sir.");
  const failures = [];
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(GEMINI_URL.replace('{model}', model), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(body),
      });
      if (res.ok) return await res.json();
      const text = (await res.text()).slice(0, 300);
      failures.push(`${model}: ${res.status} ${text.replace(/\s+/g, ' ')}`);
      if ([400, 401, 403].includes(res.status) && /api.?key/i.test(text)) {
        throw sayError('Gemini rejected my API key, sir.', failures.join(' | '));
      }
      if (res.status !== 503 || attempt) break; // a busy model gets one quick retry
      await sleep(600);
    }
  }
  console.error('gemini failed', failures.join(' | '));
  if (failures.every((f) => / 429 /.test(f))) throw sayError("Gemini's free limit is used up for now, sir.", failures.join(' | '));
  throw sayError("I'm afraid Gemini is unavailable at the moment, sir.", failures.join(' | '));
}

async function askGemini(env, system, contents) {
  const data = await gemini(env, {
    system_instruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.7 },
  });
  const raw = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  try {
    const a = JSON.parse(raw);
    return { heard: s(a.heard), reply: s(a.reply), remember: s(a.remember), forget: s(a.forget), action: s(a.action) || 'none',
      query: s(a.query), command: s(a.command), name: s(a.name), amount: Number(a.amount) || 0, body: s(a.body),
      when: s(a.when), minutes: Number(a.minutes) || 0, place: s(a.place), list: s(a.list).toLowerCase(), add: s(a.add), remove: s(a.remove) };
  } catch {
    return { heard: '', reply: s(raw), remember: '', forget: '', action: 'none' };
  }
}

// A second, plain-text call with Google Search turned on (search can't be combined with the JSON answer above).
async function webAnswer(env, system, heard, query) {
  try {
    const data = await gemini(env, {
      system_instruction: { parts: [{ text: system + '\n\nAnswer from the search results, in one to three short spoken sentences, no links.' }] },
      contents: [{ role: 'user', parts: [{ text: `${heard}\n\n(Search for: ${query})` }] }],
      tools: [{ google_search: {} }],
    });
    return s((data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')).replace(/\[\d+\]/g, '').trim();
  } catch (e) {
    console.error('search failed', e.detail || e.message);
    return '';
  }
}

async function speak(env, text) {
  const voiceId = env.ELEVENLABS_VOICE || DEFAULT_VOICE;
  const res = await fetch(`${ELEVEN_URL}${voiceId}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': env.ELEVENLABS_API_KEY, accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: ELEVEN_MODEL }),
  });
  if (!res.ok) {
    console.error('elevenlabs', res.status, (await res.text()).slice(0, 200));
    return null;
  }
  return toBase64(await res.arrayBuffer());
}

// ---------------------------------------------------------------- weather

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

// ---------------------------------------------------------------- TSR kit (tsr-kit.delnoa98.workers.dev's quotes)

async function quotes(env) {
  if (!env.KIT) return [];
  const list = await env.KIT.get('quotes', 'json');
  return Array.isArray(list) ? list : [];
}

function todayISO() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ });
}

// Pay weeks run Sunday to Saturday.
function payWeekStart() {
  const today = new Date(todayISO() + 'T12:00:00Z');
  today.setUTCDate(today.getUTCDate() - today.getUTCDay());
  return today.toISOString().slice(0, 10);
}

function soldAmount(q) {
  return Number(q.soldPrice) || Number(q.price) || 0;
}

async function kitSummary(env) {
  try {
    const list = await quotes(env);
    if (!list.length) return '';
    const start = payWeekStart();
    const sold = list.filter((q) => q.status === 'sold' && (q.statusDate || '') >= start);
    const total = sold.reduce((n, q) => n + soldAmount(q), 0);
    const today = todayISO();
    const due = list.filter((q) => q.status !== 'sold' && q.fu && String(q.fu).slice(0, 10) <= today);
    const pending = list.filter((q) => q.status === 'pending').length;
    let t = `TSR pay week (since ${start}): ${sold.length} sold job${sold.length === 1 ? '' : 's'}, $${Math.round(total).toLocaleString('en-US')} total.`;
    t += ` ${pending} pending quote${pending === 1 ? '' : 's'}.`;
    if (due.length) t += ` Follow-ups due: ${due.slice(0, 8).map((q) => q.name || 'unnamed').join(', ')}.`;
    return t;
  } catch {
    return '';
  }
}

function nameScore(a, b) {
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  return [...wa].filter((w) => wb.has(w) || [...wb].some((x) => x.startsWith(w) || w.startsWith(x))).length / wa.size;
}

async function findCustomer(env, name) {
  if (!name) return null;
  const list = await quotes(env);
  let best = null;
  let bestScore = 0;
  for (const q of list) {
    const sc = nameScore(name, q.name || '');
    if (sc > bestScore) [best, bestScore] = [q, sc];
  }
  return bestScore >= 0.5 ? best : null;
}

async function logSold(env, name, amount) {
  if (!env.KIT) return "I can't reach your TSR kit from here yet, sir.";
  if (!name) return 'Which customer was it, sir?';
  const list = await quotes(env);
  const match = await findCustomer(env, name);
  const today = todayISO();
  let q;
  if (match) {
    q = { ...match, status: 'sold', statusDate: today };
    if (amount > 0) q.soldPrice = amount;
  } else {
    if (!(amount > 0)) return `I don't have a quote for ${name}, sir. What did it sell for?`;
    q = { id: Date.now(), date: new Date().toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }),
      name, phone: '', addr: '', notes: 'Logged by Jarvis', pick: '', price: amount, soldPrice: amount, status: 'sold', statusDate: today };
  }
  const next = [q, ...list.filter((x) => x.id !== q.id)].slice(0, 2000);
  await env.KIT.put('quotes', JSON.stringify(next));
  const start = payWeekStart();
  const week = next.filter((x) => x.status === 'sold' && (x.statusDate || '') >= start);
  const total = week.reduce((n, x) => n + soldAmount(x), 0);
  return `Logged ${q.name} as sold${soldAmount(q) ? ` for $${Math.round(soldAmount(q)).toLocaleString('en-US')}` : ''}, sir. ` +
    `That's ${week.length} this pay week, $${Math.round(total).toLocaleString('en-US')} in total.`;
}

// ---------------------------------------------------------------- PC Jarvis link (D1)

async function linkReady(env) {
  if (!env.LINK) return false;
  await env.LINK.batch([
    env.LINK.prepare('CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT, status TEXT, reply TEXT, created INTEGER)'),
    env.LINK.prepare('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, text TEXT, created INTEGER)'),
    env.LINK.prepare('CREATE TABLE IF NOT EXISTS seen (name TEXT PRIMARY KEY, at INTEGER)'),
  ]);
  return true;
}

async function pcOnline(env) {
  try {
    if (!(await linkReady(env))) return false;
    const row = await env.LINK.prepare("SELECT at FROM seen WHERE name = 'pc'").first();
    return Boolean(row && Date.now() - row.at < PC_ONLINE_MS);
  } catch {
    return false;
  }
}

async function pcCommand(env, command, online) {
  if (!online) return "PC Jarvis isn't answering, sir. The gaming PC may be off or asleep.";
  const { meta } = await env.LINK.prepare("INSERT INTO jobs (text, status, created) VALUES (?, 'new', ?)").bind(command, Date.now()).run();
  const id = meta.last_row_id;
  const until = Date.now() + PC_WAIT_MS;
  while (Date.now() < until) {
    await sleep(500);
    const row = await env.LINK.prepare('SELECT status, reply FROM jobs WHERE id = ?').bind(id).first();
    if (row && row.status === 'done') return s(row.reply) || 'Done, sir.';
  }
  await env.LINK.prepare("UPDATE jobs SET status = 'expired' WHERE id = ? AND status != 'done'").bind(id).run();
  return 'PC Jarvis is taking too long, sir. He may still be on it.';
}

// PC Jarvis asks for work, waiting up to ~20 s for some to arrive (long poll).
async function pcNext(env, url, request) {
  await linkReady(env);
  const wait = Math.min(25, Math.max(0, Number(url.searchParams.get('wait') || 20))) * 1000;
  const os = request.headers.get('x-jarvis-os'); // the Agentic OS dashboard's link (a header: it holds the hub key, so it stays out of logs)
  if (os && /^https?:\/\//.test(os) && env.MEMORY && (await env.MEMORY.get('pc:os')) !== os) await env.MEMORY.put('pc:os', os.slice(0, 500));
  const osLan = request.headers.get('x-jarvis-os-lan'); // the same page on the home Wi-Fi, for when Tailscale is off
  if (osLan && /^http:\/\//.test(osLan) && env.MEMORY && (await env.MEMORY.get('pc:os-lan')) !== osLan) await env.MEMORY.put('pc:os-lan', osLan.slice(0, 500));
  const until = Date.now() + wait;
  for (;;) {
    await env.LINK.prepare("INSERT INTO seen (name, at) VALUES ('pc', ?) ON CONFLICT(name) DO UPDATE SET at = excluded.at").bind(Date.now()).run();
    const jobs = (await env.LINK.prepare(
      "UPDATE jobs SET status = 'taken' WHERE status = 'new' AND created > ? RETURNING id, text").bind(Date.now() - PC_WAIT_MS).all()).results;
    if (jobs.length || Date.now() >= until) return json({ jobs });
    await sleep(700);
  }
}

async function pcDone(request, env) {
  await linkReady(env);
  const { id, reply } = await request.json();
  await env.LINK.prepare("UPDATE jobs SET status = 'done', reply = ? WHERE id = ?").bind(String(reply || '').slice(0, 1000), Number(id)).run();
  await env.LINK.prepare('DELETE FROM jobs WHERE created < ?').bind(Date.now() - 86400000).run();
  return json({ ok: true });
}

async function pcEvent(request, env) {
  await linkReady(env);
  const { kind, text, image } = await request.json();
  const { meta } = await env.LINK.prepare('INSERT INTO events (kind, text, created) VALUES (?, ?, ?)').bind(String(kind || 'alert').slice(0, 30), String(text || '').slice(0, 300), Date.now()).run();
  // A camera snapshot (small JPEG) for the app's camera tiles, kept 3 days.
  if (image && env.MEMORY && typeof image === 'string' && image.length < 400_000) {
    await env.MEMORY.put(`img:${meta.last_row_id}`, image, { expirationTtl: 3 * 86400 });
  }
  await env.LINK.prepare('DELETE FROM events WHERE created < ?').bind(Date.now() - 3 * 86400000).run();
  return json({ ok: true });
}

async function phoneEvents(env, since) {
  if (!(await linkReady(env))) return json({ events: [], pc: false });
  const events = (await env.LINK.prepare('SELECT id, kind, text, created FROM events WHERE id > ? ORDER BY id LIMIT 20').bind(since || 0).all()).results;
  const latest = await env.LINK.prepare('SELECT MAX(id) AS id FROM events').first();
  const [os, osLan] = env.MEMORY ? await Promise.all([env.MEMORY.get('pc:os'), env.MEMORY.get('pc:os-lan')]) : [null, null];
  return json({ events: since ? events : [], latest: latest?.id || 0, pc: await pcOnline(env), os, osLan });
}

// ---------------------------------------------------------------- widget, HUD and notifications

async function glance(env) {
  let w = null;
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${HOME.lat}&longitude=${HOME.lon}` +
      '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit' +
      '&timezone=America%2FChicago&forecast_days=1', { signal: AbortSignal.timeout(3000), cf: { cacheTtl: 600 } });
    if (res.ok) {
      const d = await res.json();
      w = { temp: Math.round(d.current.temperature_2m), sky: sky(d.current.weather_code),
        high: Math.round(d.daily.temperature_2m_max[0]), low: Math.round(d.daily.temperature_2m_min[0]) };
    }
  } catch {}
  return new Response(JSON.stringify({ weather: w, pc: await pcOnline(env) }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300', ...cors() },
  });
}

async function kitNumbers(env) {
  const list = await quotes(env);
  const start = payWeekStart();
  const sold = list.filter((q) => q.status === 'sold' && (q.statusDate || '') >= start);
  const today = todayISO();
  const due = list.filter((q) => q.status !== 'sold' && q.fu && String(q.fu).slice(0, 10) <= today);
  const prevStart = new Date(start + 'T12:00:00Z');
  prevStart.setUTCDate(prevStart.getUTCDate() - 7);
  const ps = prevStart.toISOString().slice(0, 10);
  const last = list.filter((q) => q.status === 'sold' && (q.statusDate || '') >= ps && (q.statusDate || '') < start);
  return {
    weekStart: start,
    lastWeek: { sold: last.length, total: Math.round(last.reduce((n, q) => n + soldAmount(q), 0)) },
    sold: sold.length,
    total: Math.round(sold.reduce((n, q) => n + soldAmount(q), 0)),
    pending: list.filter((q) => q.status === 'pending').length,
    due: due.slice(0, 20).map((q) => q.name || 'unnamed'),
  };
}

async function cams(env) {
  if (!(await linkReady(env))) return json({ shots: [] });
  const rows = (await env.LINK.prepare("SELECT id, text, created FROM events WHERE kind = 'motion' ORDER BY id DESC LIMIT 12").all()).results;
  const shots = await Promise.all(rows.map(async (r) => ({ ...r, image: env.MEMORY ? await env.MEMORY.get(`img:${r.id}`) : null })));
  return json({ shots });
}

// ---------------------------------------------------------------- the trading bot (read from its dashboard's D1)

async function tradingReport(env) {
  if (!env.TRADING) return "I can't see the trading bot from here yet, sir.";
  const row = await env.TRADING.prepare("SELECT v, updated FROM kv WHERE k = 'state'").first();
  if (!row) return "The trading bot hasn't reported in yet, sir.";
  let st;
  try {
    st = JSON.parse(row.v);
  } catch {
    return "I couldn't read the trading bot's report, sir.";
  }
  const usd = (n) => `$${Math.abs(Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const age = (Date.now() - new Date(st.updated || 0).getTime()) / 60000;
  const a = st.account || {};
  const day = Number(a.day_change) || 0;
  const pos = Array.isArray(st.positions) ? st.positions : [];
  const open = pos.reduce((n, p) => n + (Number(p.pl_usd) || 0), 0);
  const best = [...pos].sort((x, y) => (y.pl_pct || 0) - (x.pl_pct || 0))[0];
  const closed = (Array.isArray(st.results) ? st.results : []).reduce((t, r) => ({ n: t.n + (r.closed || 0), w: t.w + (r.wins || 0), pl: t.pl + (Number(r.realized) || 0) }), { n: 0, w: 0, pl: 0 });
  let t = `The bot is ${st.power === 'running' ? 'running' : st.power || 'stopped'}${st.paused_reason ? ` but paused (${st.paused_reason})` : ''} in ${st.mode || 'paper'} mode`;
  if (age > 15) t += `, though it last checked in ${Math.round(age)} minutes ago`;
  t += `. The account is at ${usd(a.equity)}, ${day >= 0 ? 'up' : 'down'} ${usd(day)} today (${Math.abs(Number(a.day_change_pct) || 0).toFixed(2)}%).`;
  if (pos.length) t += ` ${pos.length} positions open, ${open >= 0 ? 'up' : 'down'} ${usd(open)} together${best ? `; best is ${String(best.symbol).replace(/USD$/, '')} at ${best.pl_pct >= 0 ? '+' : ''}${best.pl_pct}%` : ''}.`;
  if (closed.n) t += ` Closed trades: ${closed.w} of ${closed.n} won, ${closed.pl >= 0 ? 'up' : 'down'} ${usd(closed.pl)}.`;
  return t;
}

// ---------------------------------------------------------------- notes on TSR quotes

async function addQuoteNote(env, name, body) {
  if (!env.KIT) return "I can't reach your TSR kit from here yet, sir.";
  if (!name) return 'Which customer are those notes for, sir?';
  const match = await findCustomer(env, name);
  if (!match) return `I couldn't find a quote for ${name}, sir. Who was it?`;
  const list = await quotes(env);
  const stamp = new Date().toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' });
  const notes = [match.notes, `${stamp}: ${body.slice(0, 1000)}`].filter(Boolean).join('\n');
  const next = list.map((q) => (q.id === match.id ? { ...q, notes } : q));
  await env.KIT.put('quotes', JSON.stringify(next));
  return `Saved your notes to ${match.name}'s quote, sir.`;
}

// ---------------------------------------------------------------- Spanish interpreter

async function interpret(env, audio, text, wantVoice) {
  const system = 'You are a live interpreter between Noah (English) and a homeowner who speaks Spanish. ' +
    'If what was said is in English, translate it into natural, polite Latin American Spanish. If it is in Spanish, translate it into English. ' +
    'Keep the meaning, tone and numbers exactly; do not add or answer anything yourself. Reply with JSON only: ' +
    '"heard": exactly what was said in its own language (empty if nothing intelligible), "reply": only the translation.';
  const parts = [];
  if (audio) parts.push({ inline_data: { mime_type: 'audio/wav', data: audio } });
  parts.push({ text: text ? String(text).slice(0, 2000) : '(Translate the recording.)' });
  const data = await gemini(env, {
    system_instruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2,
      responseSchema: { type: 'OBJECT', properties: { heard: { type: 'STRING' }, reply: { type: 'STRING' } }, required: ['heard', 'reply'] } },
  });
  let out = { heard: '', reply: '' };
  try {
    const j = JSON.parse((data.candidates?.[0]?.content?.parts || []).map((x) => x.text || '').join(''));
    out = { heard: s(j.heard), reply: s(j.reply) };
  } catch {}
  const voice = wantVoice && out.reply && env.ELEVENLABS_API_KEY ? await speak(env, out.reply).catch(() => null) : null;
  return json({ ...out, voice, memory: null, action: null, translated: true });
}

// ---------------------------------------------------------------- lists and notes (KV)

async function loadLists(env) {
  if (!env.MEMORY) return {};
  const l = await env.MEMORY.get('lists', 'json');
  return l && typeof l === 'object' && !Array.isArray(l) ? l : {};
}

async function changeList(env, lists, name, add, remove) {
  if (!env.MEMORY) return "I can't keep lists right now, sir.";
  name = name.replace(/\s+list$/, '').trim().slice(0, 30) || 'to-do';
  const items = Array.isArray(lists[name]) ? [...lists[name]] : [];
  const split = (t) => String(t || '').split('|').map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, 200));
  const added = split(add).filter((x) => !items.some((i) => i.toLowerCase() === x.toLowerCase()));
  items.push(...added);
  const gone = [];
  for (const r of split(remove)) {
    const i = items.findIndex((x) => x.toLowerCase().includes(r.toLowerCase()) || r.toLowerCase().includes(x.toLowerCase()));
    if (i >= 0) gone.push(...items.splice(i, 1));
  }
  const next = { ...lists, [name]: items.slice(-MAX_LIST_ITEMS) };
  if (!next[name].length && gone.length && !added.length) delete next[name];
  await env.MEMORY.put('lists', JSON.stringify(next));
  if (added.length && !gone.length) return `Added ${added.join(', ')} to your ${name} list, sir.`;
  if (gone.length && !added.length) return `Took ${gone.join(', ')} off your ${name} list, sir.`;
  if (added.length || gone.length) return `Your ${name} list is updated, sir.`;
  return `That's already on your ${name} list, sir.`;
}

// ---------------------------------------------------------------- directions (free: OpenStreetMap search + OSRM)

async function tripTo(place, from) {
  try {
    const q = encodeURIComponent(/san antonio|tx|texas|\d{5}/i.test(place) ? place : `${place}, San Antonio, TX`);
    const g = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${q}`, {
      headers: { 'user-agent': 'JarvisMobile/1.0 (personal assistant; github.com/delnoa98)' }, signal: AbortSignal.timeout(4000),
    });
    const hit = g.ok ? (await g.json())[0] : null;
    if (!hit) return null;
    const lat = Number(hit.lat);
    const lon = Number(hit.lon);
    if (!from || !Number.isFinite(Number(from.lat)) || !Number.isFinite(Number(from.lon))) return { lat, lon };
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${Number(from.lon)},${Number(from.lat)};${lon},${lat}?overview=false`,
      { signal: AbortSignal.timeout(4000) });
    const route = r.ok ? (await r.json()).routes?.[0] : null;
    return { lat, lon, minutes: route ? Math.max(1, Math.round(route.duration / 60)) : 0 };
  } catch {
    return null;
  }
}

function spokenMinutes(m) {
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h} hour${h === 1 ? '' : 's'}${r ? ` ${r} minutes` : ''}`;
}

// ---------------------------------------------------------------- memory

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

// ---------------------------------------------------------------- helpers

function nowText() {
  return new Date().toLocaleString('en-US', { timeZone: TZ, dateStyle: 'full', timeStyle: 'short' });
}
function words(t) {
  return String(t).toLowerCase().match(/[a-z0-9']+/g) || [];
}
function s(v) {
  return typeof v === 'string' ? v.trim() : '';
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function clampPct(n) {
  n = Number(n);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 50;
}
function sayError(say, detail) {
  const e = new Error(say);
  e.say = say;
  e.detail = detail;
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

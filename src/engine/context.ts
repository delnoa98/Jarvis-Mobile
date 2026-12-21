/** What Jarvis can see on the phone itself: the week's calendar, Health numbers, and saved memories for offline mode. */
import * as Calendar from 'expo-calendar/legacy';
import { File, Paths } from 'expo-file-system';

let calendarAllowed: boolean | null = null;

export async function askCalendarPermission() {
  try {
    const r = await Calendar.requestCalendarPermissionsAsync();
    calendarAllowed = r.granted;
  } catch {
    calendarAllowed = false;
  }
}

type Ev = { id: string; title: string; start: number; end: number; location: string; allDay: boolean };

async function upcoming(days: number): Promise<Ev[]> {
  if (calendarAllowed === null) await askCalendarPermission();
  if (!calendarAllowed) return [];
  const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  const events = await Calendar.getEventsAsync(cals.map((c) => c.id), start, end);
  return events
    .map((e) => ({ id: `${e.id}@${new Date(e.startDate).toISOString().slice(0, 10)}`, title: e.title || '(no title)',
      start: +new Date(e.startDate), end: +new Date(e.endDate), location: e.location || '', allDay: Boolean(e.allDay) }))
    .sort((a, b) => a.start - b.start);
}

const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function dayName(d: Date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((+new Date(d.getFullYear(), d.getMonth(), d.getDate()) - +today) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

function line(e: Ev) {
  const s = new Date(e.start);
  const when = e.allDay ? 'all day' : `${time(s)}–${time(new Date(e.end))}`;
  return `${dayName(s)} ${when}: ${e.title}${e.location ? ` (${e.location})` : ''}`;
}

/** Lines like "Today 2:00 PM–3:00 PM: Garza estimate (123 Main St)" for the next 7 days. Empty without calendar access. */
export async function calendarLines(): Promise<string[]> {
  try {
    return (await upcoming(7)).filter((e) => e.end > Date.now() - 3600000).slice(0, 40).map(line);
  } catch {
    return [];
  }
}

/** The next appointment that hasn't started yet, for the HUD and drive mode. */
export async function nextAppointment(): Promise<{ title: string; when: string; location: string } | null> {
  try {
    const e = (await upcoming(7)).find((x) => !x.allDay && x.start > Date.now() - 10 * 60000);
    return e ? { title: e.title, when: `${dayName(new Date(e.start))} ${time(new Date(e.start))}`, location: e.location } : null;
  } catch {
    return null;
  }
}

// ---- cancelled or moved appointments (BuilderPrime syncs to Google Calendar, which syncs to the phone)

const SEEN = new File(Paths.document, 'jarvis-calendar-seen.json');

/**
 * Compares the next 7 days with the last check. Returns alerts for appointments that vanished, were marked cancelled
 * or moved. Only looks at future appointments, so finished ones dropping off the window aren't "cancelled".
 */
export async function calendarChanges(): Promise<string[]> {
  let now: Ev[];
  try {
    now = await upcoming(7);
  } catch {
    return [];
  }
  if (!calendarAllowed) return [];
  let before: Ev[] = [];
  try {
    if (SEEN.exists) before = JSON.parse(await SEEN.text());
  } catch {}
  try {
    SEEN.write(JSON.stringify(now));
  } catch {}
  if (!before.length) return []; // first look: nothing to compare with
  const horizon = Date.now() + 6.5 * 86400000; // ignore the far edge, where events slide into the window
  const alerts: string[] = [];
  const cancelledWord = /\b(cancel+ed|canceled|cancel+ation)\b/i;
  for (const old of before) {
    if (old.start < Date.now() || old.start > horizon || old.allDay) continue;
    const match = now.find((e) => e.id === old.id) || now.find((e) => e.title === old.title && Math.abs(e.start - old.start) < 36e5 * 12);
    const label = `${old.title} (${dayName(new Date(old.start))} ${time(new Date(old.start))})`;
    if (!match) alerts.push(`Cancelled: ${label} is off your calendar.`);
    else if (cancelledWord.test(match.title) && !cancelledWord.test(old.title)) alerts.push(`Cancelled: ${label}.`);
    else if (match.start !== old.start) alerts.push(`Moved: ${old.title} is now ${dayName(new Date(match.start))} ${time(new Date(match.start))}.`);
  }
  return alerts.slice(0, 5);
}

// ---- Apple Health numbers, sent in by a Shortcut (jarvis://health?steps=…&sleep=…&workout=…)

export type Health = { steps?: number; sleep?: number; workout?: number; at: number };
const HEALTH = new File(Paths.document, 'jarvis-health.json');

export function saveHealth(h: Omit<Health, 'at'>) {
  try {
    HEALTH.write(JSON.stringify({ ...h, at: Date.now() }));
  } catch {}
}

/** Today's numbers, or null if the Shortcut hasn't sent any today. */
export async function todaysHealth(): Promise<Health | null> {
  try {
    if (!HEALTH.exists) return null;
    const h: Health = JSON.parse(await HEALTH.text());
    return new Date(h.at).toDateString() === new Date().toDateString() ? h : null;
  } catch {
    return null;
  }
}

// ---- memories kept on the phone, so offline mode still knows them

const FACTS = new File(Paths.document, 'jarvis-facts.json');

export function saveFactsLocally(facts: string[]) {
  try {
    FACTS.write(JSON.stringify(facts));
  } catch {}
}

export async function localFacts(): Promise<string[]> {
  try {
    if (!FACTS.exists) return [];
    const list = JSON.parse(await FACTS.text());
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

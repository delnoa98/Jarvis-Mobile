/** What Jarvis can see on the phone itself: today's and tomorrow's calendar, and saved memories for offline mode. */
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

/** Lines like "Today 2:00 PM–3:00 PM: Garza estimate (123 Main St)". Empty when there's no calendar access. */
export async function calendarLines(): Promise<string[]> {
  if (calendarAllowed === null) await askCalendarPermission();
  if (!calendarAllowed) return [];
  try {
    const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 2);
    const events = await Calendar.getEventsAsync(cals.map((c) => c.id), start, end);
    const today = start.toDateString();
    const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return events
      .sort((a, b) => +new Date(a.startDate) - +new Date(b.startDate))
      .slice(0, 25)
      .map((e) => {
        const s = new Date(e.startDate);
        const day = s.toDateString() === today ? 'Today' : 'Tomorrow';
        const when = e.allDay ? 'all day' : `${time(s)}–${time(new Date(e.endDate))}`;
        return `${day} ${when}: ${e.title}${e.location ? ` (${e.location})` : ''}`;
      });
  } catch {
    return [];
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

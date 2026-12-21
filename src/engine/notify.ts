/**
 * Notifications made on the phone (free: no Apple developer account or push server needed).
 * - Reminders you ask for ("remind me at 3 to call Mike").
 * - A daily follow-up nudge at 9:00 with the TSR customers due a text.
 * - A Saturday 7:00 pm pay-week recap.
 * - A Sunday 6:00 pm weekly recap (tap it and he talks you through the week).
 * - Calendar alerts: an appointment cancelled or moved.
 * The daily and weekly ones are rescheduled with fresh numbers each time Jarvis checks the TSR kit.
 */
import * as Notifications from 'expo-notifications';
import { localDate } from './device';

let allowed: boolean | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function askNotificationPermission(): Promise<boolean> {
  try {
    const cur = await Notifications.getPermissionsAsync();
    if (cur.granted) return (allowed = true);
    if (!cur.canAskAgain) return (allowed = false);
    const r = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    return (allowed = r.granted);
  } catch {
    return (allowed = false);
  }
}

async function ok() {
  return allowed ?? (await askNotificationPermission());
}

export async function remindAt(body: string, when: string): Promise<Date | null> {
  const date = localDate(when);
  if (!date || +date < Date.now() + 5000 || !(await ok())) return null;
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Jarvis', body, sound: true, data: { kind: 'reminder' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
  });
  return date;
}

export async function notifyNow(title: string, body: string) {
  if (!(await ok())) return;
  await Notifications.scheduleNotificationAsync({ content: { title, body, sound: true }, trigger: null });
}

export type Kit = { weekStart: string; lastWeek?: { sold: number; total: number }; sold: number; total: number; pending: number; due: string[] };

function nextAt(hour: number, weekday?: number) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  if (weekday === undefined) {
    if (+d <= Date.now()) d.setDate(d.getDate() + 1);
  } else {
    let add = (weekday - d.getDay() + 7) % 7;
    if (add === 0 && +d <= Date.now()) add = 7;
    d.setDate(d.getDate() + add);
  }
  return d;
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Replaces the follow-up nudge and the pay-week recap with current numbers. Cheap: two local schedules. */
export async function scheduleRoutine(kit: Kit, weekAhead?: number) {
  if (!(await ok())) return;
  await Notifications.cancelScheduledNotificationAsync('jarvis-weekly').catch(() => {});
  // On Sunday the pay week has just rolled over, so "last week" is the week that ended yesterday.
  const sunday = nextAt(18, 0);
  const last = new Date().getDay() === 0 ? kit.lastWeek : { sold: kit.sold, total: kit.total };
  await Notifications.scheduleNotificationAsync({
    identifier: 'jarvis-weekly',
    content: {
      title: 'Your weekly recap',
      body: `${last ? `Last pay week: ${last.sold} sold, ${money(last.total)}. ` : ''}${kit.pending} pending, ${kit.due.length} follow-ups due` +
        `${weekAhead !== undefined ? `, ${weekAhead} appointments this week` : ''}. Tap and I'll walk you through it.`,
      sound: true,
      data: { action: 'recap' },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: sunday },
  });
  await Notifications.cancelScheduledNotificationAsync('jarvis-followups').catch(() => {});
  await Notifications.cancelScheduledNotificationAsync('jarvis-payweek').catch(() => {});
  if (kit.due.length) {
    const names = kit.due.slice(0, 4).join(', ') + (kit.due.length > 4 ? ` and ${kit.due.length - 4} more` : '');
    await Notifications.scheduleNotificationAsync({
      identifier: 'jarvis-followups',
      content: { title: `${kit.due.length} follow-up${kit.due.length === 1 ? '' : 's'} due`, body: `${names}. Say "text ${kit.due[0]}" and I'll draft it.`, sound: true },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: nextAt(9) },
    });
  }
  await Notifications.scheduleNotificationAsync({
    identifier: 'jarvis-payweek',
    content: {
      title: 'Pay-week recap',
      body: kit.sold
        ? `${kit.sold} job${kit.sold === 1 ? '' : 's'} sold this week, ${money(kit.total)} total. ${kit.pending} quotes still pending.`
        : `No jobs logged as sold this week yet, sir. ${kit.pending} quotes pending.`,
      sound: true,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: nextAt(19, 6) },
  });
}

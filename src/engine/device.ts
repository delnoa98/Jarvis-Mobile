/**
 * Things Jarvis does on the phone itself: calendar events, Reminders, Maps, where you are (for drive times) and photos
 * for camera vision. Each asks for its permission the first time it's needed and fails politely without it.
 */
import * as Calendar from 'expo-calendar/legacy';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Linking from 'expo-linking';

/** "2026-12-21T15:00" from the brain, read as local time (not UTC). */
export function localDate(when: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(when || '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Number.isNaN(+d) ? null : d;
}

export async function addCalendarEvent(title: string, when: string, minutes = 60, place?: string): Promise<boolean> {
  const start = localDate(when);
  if (!start) return false;
  try {
    const perm = await Calendar.requestCalendarPermissionsAsync();
    if (!perm.granted) return false;
    const cal = await Calendar.getDefaultCalendarAsync();
    await Calendar.createEventAsync(cal.id, {
      title,
      startDate: start,
      endDate: new Date(+start + minutes * 60000),
      location: place || undefined,
      notes: 'Added by Jarvis',
      alarms: [{ relativeOffset: -30 }],
    });
    return true;
  } catch {
    return false;
  }
}

/** Also puts the reminder in Apple's Reminders app (the alert itself comes from Jarvis's own notification). */
export async function addToReminders(title: string, when: string): Promise<boolean> {
  const due = localDate(when);
  try {
    const perm = await Calendar.requestRemindersPermissionsAsync();
    if (!perm.granted) return false;
    await Calendar.createReminderAsync(null, { title, dueDate: due || undefined, notes: 'Added by Jarvis' });
    return true;
  } catch {
    return false;
  }
}

export function openDirections(place: string, lat?: number, lon?: number) {
  const dest = lat !== undefined && lon !== undefined ? `${lat},${lon}` : encodeURIComponent(place);
  const name = encodeURIComponent(place);
  // Apple Maps with live traffic; the q= keeps the place's name on the pin.
  Linking.openURL(`maps://?daddr=${dest}&q=${name}&dirflg=d`).catch(() => {});
}

let lastFix: { lat: number; lon: number; at: number } | null = null;

/**
 * Roughly where you are, for "how long to my next appointment". Uses the last fix iOS already has (no GPS spin-up,
 * so it costs almost no battery); only asks the GPS when there's nothing recent.
 */
export async function roughLocation(): Promise<{ lat: number; lon: number } | null> {
  if (lastFix && Date.now() - lastFix.at < 5 * 60000) return lastFix;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const known = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60000, requiredAccuracy: 2000 });
    const pos = known || (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
    lastFix = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
    return lastFix;
  } catch {
    return null;
  }
}

export async function askLocationPermission() {
  try {
    const p = await Location.getForegroundPermissionsAsync();
    if (!p.granted && p.canAskAgain) await Location.requestForegroundPermissionsAsync();
  } catch {}
}

/** Opens the camera; returns a small JPEG (base64, about 1024 px wide) or null if cancelled. */
export async function takePhoto(): Promise<{ base64: string; uri: string } | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('I need the camera for that, sir. Allow it in Settings > Jarvis.');
  const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, exif: false });
  if (shot.canceled || !shot.assets?.[0]) return null;
  const small = await manipulateAsync(shot.assets[0].uri, [{ resize: { width: 1024 } }], {
    compress: 0.6,
    format: SaveFormat.JPEG,
    base64: true,
  });
  return small.base64 ? { base64: small.base64, uri: small.uri } : null;
}

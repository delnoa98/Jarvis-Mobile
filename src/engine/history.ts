/** The conversation, kept on the phone so it's still there after closing the app. */
import { File, Paths } from 'expo-file-system';
import type { Turn } from './jarvis';

const FILE = new File(Paths.document, 'jarvis-history.json');
const KEEP = 200;

export async function loadHistory(): Promise<Turn[]> {
  try {
    if (!FILE.exists) return [];
    const list = JSON.parse(await FILE.text());
    return Array.isArray(list) ? list.slice(-KEEP) : [];
  } catch {
    return [];
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Saves a moment later, so a burst of changes is written once. */
export function saveHistory(turns: Turn[]) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      FILE.write(JSON.stringify(turns.slice(-KEEP)));
    } catch {}
  }, 800);
}

export function clearHistory() {
  try {
    if (FILE.exists) FILE.delete();
  } catch {}
}

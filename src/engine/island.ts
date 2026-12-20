/** Jarvis in the Dynamic Island (and on the Lock Screen) through a Live Activity. */
import * as LiveActivity from 'expo-live-activity';

export type Mood = 'listening' | 'awake' | 'thinking' | 'speaking' | 'muted' | 'offline';

const LINES: Record<Mood, string> = {
  listening: 'Listening for "Hey Jarvis"',
  awake: 'Yes, sir?',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  muted: 'Not listening (triple clap to wake)',
  offline: "Can't reach my brain",
};

const CONFIG: LiveActivity.LiveActivityConfig = {
  backgroundColor: '#05070D',
  titleColor: '#7FD8FF',
  subtitleColor: '#C9E9FF',
  progressViewTint: '#2FB6FF',
  imagePosition: 'left',
  imageAlign: 'center',
  imageSize: { width: 44, height: 44 },
  padding: { horizontal: 16, top: 14, bottom: 14 },
};

const MAX_AGE = 7.5 * 60 * 60 * 1000; // iOS ends Live Activities at 8 hours; start a fresh one a bit before

let id: string | undefined;
let startedAt = 0;

export function showIsland(mood: Mood, detail?: string) {
  const state: LiveActivity.LiveActivityState = {
    title: 'JARVIS',
    subtitle: detail ? `${LINES[mood]} · ${detail}`.slice(0, 120) : LINES[mood],
    progressBar: {},
    imageName: `orb_${mood === 'muted' || mood === 'offline' ? 'dim' : mood === 'listening' ? 'idle' : 'lit'}`,
    dynamicIslandImageName: `orb_${mood === 'muted' || mood === 'offline' ? 'dim' : mood === 'listening' ? 'idle' : 'lit'}`,
  };
  try {
    if (id && Date.now() - startedAt > MAX_AGE) hideIsland();
    if (id) LiveActivity.updateActivity(id, state);
    else {
      id = LiveActivity.startActivity(state, CONFIG) || undefined;
      startedAt = Date.now();
    }
  } catch {
    id = undefined; // Live Activities switched off in Settings, or an older iPhone
  }
}

export function hideIsland() {
  if (!id) return;
  try {
    LiveActivity.stopActivity(id, { title: 'JARVIS', subtitle: 'Signed off', progressBar: {} });
  } catch {}
  id = undefined;
}

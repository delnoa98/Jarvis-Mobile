/** What the app needs to reach its brain, saved in the iPhone's Keychain (never in the code or on GitHub). */
import * as SecureStore from 'expo-secure-store';

export type Settings = {
  brainUrl: string; // https://jarvis-mobile.<your-subdomain>.workers.dev
  appKey: string; // the APP_KEY password set on the Worker
  sarcasm: number;
  humour: number;
  wakeThreshold: number;
  clapWake: boolean;
  listening: boolean; // the main switch: false = microphone fully off
};

export const DEFAULTS: Settings = {
  brainUrl: process.env.EXPO_PUBLIC_JARVIS_URL || '',
  appKey: '',
  sarcasm: 30,
  humour: 50,
  wakeThreshold: 0.5,
  clapWake: true,
  listening: true,
};

const KEY = 'jarvis.settings';

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export async function saveSettings(s: Settings) {
  await SecureStore.setItemAsync(KEY, JSON.stringify(s), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
}

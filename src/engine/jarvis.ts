/**
 * Jarvis Mobile's ears and mouth: listening for "Hey Jarvis" (or a double clap), recording what you say, asking the
 * brain (the Cloudflare Worker) and speaking the answer. Mirrors PC Jarvis's listener.py flow. With listening off the
 * microphone is fully off; a tap on the orb (or the Action Button) still lets you ask one thing.
 */
import { AppState, type AppStateStatus } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Battery from 'expo-battery';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import { OpenWakeWord, FRAME, type RunModel } from '../wake/openWakeWord';
import { ClapDetector } from '../wake/clap';
import { Framer, rms, wavBase64 } from './audio';
import { hideIsland, showIsland, type Mood } from './island';
import { calendarChanges, calendarLines, saveFactsLocally, saveHealth, todaysHealth } from './context';
import { addCalendarEvent, addToReminders, openDirections, roughLocation } from './device';
import { notifyNow, remindAt, scheduleRoutine, type Kit } from './notify';
import { loadHistory, saveHistory, clearHistory } from './history';
import { offlineAnswer, offlineAvailable, transcribe } from './offline';
import type { Settings } from './settings';

export type Phase = 'starting' | 'idle' | 'recording' | 'thinking' | 'speaking' | 'off' | 'error';
export type Turn = { role: 'you' | 'jarvis'; text: string; at: number; offline?: boolean };
export type TextDraft = { name: string; phone: string; body: string };
export type Snapshot = {
  phase: Phase; level: number; turns: Turn[]; note: string; listening: boolean; draft: TextDraft | null; pcOnline: boolean | null;
  osLink: string | null; osLan: string | null; kit: Kit | null; drive: boolean; photo: string | null; lowPower: boolean;
  translate: boolean; ringing: boolean;
};
export type Mic = { start: () => Promise<void>; stop: () => void };

const WAIT_FOR_SPEECH_MS = 5000;
const SILENCE_AFTER_MS = 1400; // natural pauses mid-sentence are shorter than this
const MAX_COMMAND_MS = 10000;
const NO_AUDIO_MS = 2500; // no audio at all from the mic: it has stalled
const MIN_SPEECH_MS = 600; // don't end before you've said something real
const IGNORE_START_MS = 450; // the chime
const WAKE_COOLDOWN_MS = 1500;
const MIN_SPEECH_LEVEL = 450; // int16 RMS; raised automatically in noisy rooms
// Battery: how often Jarvis checks in with his brain. Slower in the background and in Low Power Mode.
const POLL_FOREGROUND_MS = 20000;
const POLL_BACKGROUND_MS = 60000;
const POLL_LOW_POWER_MS = 180000;
const KIT_EVERY_MS = 30 * 60000;
const CALENDAR_EVERY_MS = 5 * 60000;
const PREROLL_FRAMES = 14; // ~1.1 s of audio kept so "Hey Jarvis" isn't clipped when the wake word wakes up
const GATE_HOLD_MS = 2500; // keep the wake word running this long after the last sound

const CHIME = require('../../assets/sounds/chime.wav');
const FIND_PHONE = require('../../assets/sounds/find_phone.wav');
export const SOUNDS = {
  'Power up': require('../../assets/sounds/power_up.wav'),
  'Charge & fire': require('../../assets/sounds/charge_fire.wav'),
  'Alert': require('../../assets/sounds/alert.wav'),
  'Scan': require('../../assets/sounds/scan.wav'),
  'Systems online': require('../../assets/sounds/online.wav'),
} as const;

export class Jarvis {
  private wake: OpenWakeWord;
  private claps = new ClapDetector();
  private framer = new Framer(FRAME);
  private queue: Int16Array[] = [];
  private busy = false;
  private phase: Phase = 'starting';
  private level = 0;
  private quiet: number[] = []; // recent loudness while idle, for the room's noise floor
  private turns: Turn[] = [];
  private note = '';
  private lastWake = 0;
  private rec: { frames: Int16Array[]; begin: number; started: boolean; lastLoud: number; peak: number; lastFrame: number; firstLoud: number } | null = null;
  private recTimer: ReturnType<typeof setInterval> | undefined;
  private player: AudioPlayer | null = null;
  private speechToken = 0;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private chime: AudioPlayer | null = null;
  private britishVoice: string | undefined;
  private listeners = new Set<(s: Snapshot) => void>();
  private listening = true; // the user's switch
  private micOn = false;
  private oneShot = false; // mic opened for a single question while listening is off
  private draft: TextDraft | null = null;
  private pcOnline: boolean | null = null;
  private lastEvent = 0;
  private eventTimer: ReturnType<typeof setInterval> | undefined;
  private micTimer: ReturnType<typeof setInterval> | undefined;
  private lastAudio = 0;
  private restartingMic = false;
  // battery savers
  private foreground = AppState.currentState === 'active';
  private lowPower = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private lastKit = 0;
  private tickToken = 0;
  private lastCalendar = 0;
  private floor = 300; // slow-moving estimate of the room's quiet level
  private gateUntil = 0; // the wake word only runs while there's sound (it's the biggest battery cost)
  private preroll: Int16Array[] = [];
  private lastEmit = 0;
  private subs: { remove: () => void }[] = [];
  // features
  private osLink: string | null = null;
  private osLan: string | null = null;
  private kit: Kit | null = null;
  private drive = false;
  private photo: { base64: string; uri: string } | null = null;
  private photoUntil = 0;
  private translate = false;
  private ringer: AudioPlayer | null = null;
  private fx: AudioPlayer | null = null;

  constructor(run: RunModel, private settings: Settings, private mic: Mic) {
    this.wake = new OpenWakeWord(run);
  }

  subscribe(fn: (s: Snapshot) => void) {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  updateSettings(s: Settings) {
    this.settings = s;
    this.lastKit = 0; // new brain address or key: fetch everything again
    this.tick();
  }

  async start() {
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: true,
      shouldPlayInBackground: true,
      allowsBackgroundRecording: true,
      interruptionMode: 'mixWithOthers',
    });
    await this.wake.init();
    this.chime = createAudioPlayer(CHIME, { keepAudioSessionActive: true });
    const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
    const gb = voices.filter((v) => v.language === 'en-GB');
    this.britishVoice = (gb.find((v) => /daniel/i.test(v.name)) || gb.find((v) => /arthur/i.test(v.name)) || gb[0])?.identifier;
    this.turns = await loadHistory();
    this.listening = this.settings.listening !== false;
    if (this.listening) await this.openMic();
    this.set(this.listening ? 'idle' : 'off');
    this.lowPower = await Battery.isLowPowerModeEnabledAsync().catch(() => false);
    this.subs.push(
      AppState.addEventListener('change', (st) => this.onAppState(st)),
      Battery.addLowPowerModeListener(({ lowPowerMode }) => {
        this.lowPower = lowPowerMode;
        this.emit(true);
      }),
    );
    this.tick();
    this.micTimer = setInterval(() => this.checkMic(), 2000);
    // Tapping the Sunday recap notification asks for the recap.
    this.subs.push(Notifications.addNotificationResponseReceivedListener((r) => {
      if (r.notification.request.content.data?.action === 'recap') setTimeout(() => this.ask({ text: 'Give me my weekly recap.', hidden: true }), 800);
    }));
  }

  /** One loop for all background checks, spaced out to save battery. */
  private async tick() {
    clearTimeout(this.pollTimer);
    const token = ++this.tickToken; // only the newest loop reschedules itself, so loops never pile up
    await this.pollEvents();
    if (token !== this.tickToken) return;
    const now = Date.now();
    if (now - this.lastKit > KIT_EVERY_MS) {
      this.lastKit = now;
      this.refreshKit();
    }
    if (now - this.lastCalendar > (this.foreground ? CALENDAR_EVERY_MS : CALENDAR_EVERY_MS * 2)) {
      this.lastCalendar = now;
      this.checkCalendar();
    }
    const wait = this.lowPower ? POLL_LOW_POWER_MS : this.foreground ? POLL_FOREGROUND_MS : POLL_BACKGROUND_MS;
    this.pollTimer = setTimeout(() => this.tick(), wait);
  }

  private onAppState(st: AppStateStatus) {
    const was = this.foreground;
    this.foreground = st === 'active';
    if (this.foreground && !was) {
      this.lastCalendar = 0; // fresh look when you open the app
      this.tick();
      if (this.micOn && Date.now() - this.lastAudio > 1500) this.restartMic();
    }
    this.emit(true);
  }

  private async refreshKit() {
    const { brainUrl, appKey } = this.settings;
    if (!brainUrl || !appKey) return;
    try {
      const res = await fetch(`${brainUrl.replace(/\/$/, '')}/kit`, { headers: { authorization: `Bearer ${appKey}` } });
      if (!res.ok) return;
      this.kit = await res.json();
      await scheduleRoutine(this.kit!, (await calendarLines()).length);
      this.emit(true);
    } catch {}
  }

  private async checkCalendar() {
    const alerts = await calendarChanges();
    for (const a of alerts) {
      notifyNow('Calendar change', a).catch(() => {});
      this.alert('calendar', a);
    }
  }

  stop() {
    clearInterval(this.eventTimer);
    clearTimeout(this.pollTimer);
    this.subs.forEach((x) => x.remove());
    clearInterval(this.micTimer);
    this.closeMic();
  }

  /** Raw microphone audio (16 kHz, int16) from expo-audio's AudioStream. */
  onAudio(data: ArrayBuffer) {
    this.lastAudio = Date.now();
    this.framer.push(new Int16Array(data), (f) => this.onFrame(f));
  }

  /** Tap on the orb, the Action Button or Siri: talk now, or cut Jarvis off. */
  async tap() {
    if (this.phase === 'recording') return this.finishRecording();
    if (this.phase === 'thinking') return;
    if (!this.micOn) {
      this.oneShot = true;
      await this.openMic();
    } else if (Date.now() - this.lastAudio > 1000) {
      await this.restartMic();
    }
    this.wakeUp();
  }

  async typed(text: string) {
    if (!text.trim() || this.phase === 'thinking') return;
    this.stopSpeaking();
    await this.ask({ text: text.trim() });
  }

  /** The listening switch: off turns the microphone fully off (no orange dot, no wake word, no claps). */
  async setListening(on: boolean) {
    this.listening = on;
    this.settings = { ...this.settings, listening: on };
    if (on) {
      this.oneShot = false;
      await this.openMic();
      if (this.phase === 'off') this.set('idle');
    } else {
      this.rec = null;
      if (this.phase === 'recording') this.set('off');
      if (this.phase !== 'speaking' && this.phase !== 'thinking') {
        this.closeMic();
        this.set('off');
      }
    }
    this.emit(true);
  }

  clearDraft() {
    this.draft = null;
    this.emit(true);
  }

  clearConversation() {
    this.turns = [];
    clearHistory();
    this.emit(true);
  }

  // ---- microphone

  private async openMic() {
    if (this.micOn) return;
    try {
      await this.mic.start();
      this.micOn = true;
      this.lastAudio = Date.now();
    } catch (e) {
      this.note = `Microphone problem: ${String(e)}`;
    }
  }

  /** iOS can silently stop the mic (other sounds, AirPods, calls). Turn it off and on again. */
  private async restartMic() {
    if (this.restartingMic) return;
    this.restartingMic = true;
    try {
      this.closeMic();
      await new Promise((r) => setTimeout(r, 250));
      await this.openMic();
      this.lastAudio = Date.now();
    } finally {
      this.restartingMic = false;
    }
  }

  private checkMic() {
    if (!this.micOn || this.restartingMic) return;
    if (Date.now() - this.lastAudio > NO_AUDIO_MS) this.restartMic();
  }

  private closeMic() {
    if (!this.micOn) return;
    this.mic.stop();
    this.micOn = false;
    this.framer.clear();
    this.queue = [];
  }

  /** After a reply: back to waiting, or mic off again if listening is switched off. */
  private settle() {
    if (!this.listening) {
      this.oneShot = false;
      this.closeMic();
      this.set('off');
    } else {
      this.set('idle');
    }
  }

  // ---- audio frames

  private onFrame(frame: Int16Array) {
    const level = rms(frame);
    this.level = level;
    if (this.settings.clapWake && this.listening) {
      const c = this.claps.feed(frame);
      if (c === 'triple') {
        this.setListening(false);
        this.speak('Going quiet, sir. Flip the switch or tap me when you need me.');
      } else if (c === 'double' && (this.phase === 'idle' || this.phase === 'speaking')) this.wakeUp();
    }
    if (this.phase === 'idle') {
      this.quiet.push(level);
      if (this.quiet.length > 25) this.quiet.shift();
      // falls quickly to quiet, rises slowly, so steady noise (fan, TV) slowly becomes "quiet"
      this.floor = level < this.floor ? this.floor * 0.7 + level * 0.3 : this.floor * 0.998 + level * 0.002;
    }
    if (this.phase === 'recording' && this.rec) this.recordFrame(frame, level);
    if (this.listening && (this.phase === 'idle' || this.phase === 'speaking')) {
      // Battery: the wake-word models only run while there's sound. In a quiet room they sleep.
      const now = Date.now();
      const open = now < this.gateUntil;
      if (level > Math.max(160, this.floor * 2.2)) {
        if (!open) {
          this.queue.push(...this.preroll); // the start of "Hey…" that came before the sound got loud
          this.preroll = [];
        }
        this.gateUntil = now + GATE_HOLD_MS;
      }
      if (now < this.gateUntil) {
        this.queue.push(frame);
        if (this.queue.length > 24) this.queue.splice(0, this.queue.length - 24); // phone busy: skip old audio
        this.drain();
      } else {
        this.preroll.push(frame);
        if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift();
      }
    }
    this.emit();
  }

  private async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const score = await this.wake.process(this.queue.shift()!);
        const now = Date.now();
        if (score >= this.settings.wakeThreshold && now - this.lastWake > WAKE_COOLDOWN_MS &&
            (this.phase === 'idle' || this.phase === 'speaking')) {
          this.lastWake = now;
          this.queue = [];
          this.wakeUp();
        }
      }
    } catch (e) {
      this.note = `Wake word error: ${String(e)}`;
    } finally {
      this.busy = false;
    }
  }

  // ---- talking

  private wakeUp() {
    this.stopSpeaking();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      this.chime?.seekTo(0);
      this.chime?.play();
    } catch {}
    const now = Date.now();
    this.rec = { frames: [], begin: now, started: false, lastLoud: now, peak: 0, lastFrame: now, firstLoud: 0 };
    this.set('recording');
    // A clock that doesn't depend on the microphone, so recording always ends even if audio stops arriving.
    clearInterval(this.recTimer);
    this.recTimer = setInterval(() => this.checkRecording(), 250);
  }

  private checkRecording() {
    const r = this.rec;
    if (!r || this.phase !== 'recording') {
      clearInterval(this.recTimer);
      return;
    }
    const now = Date.now();
    if (now - r.lastFrame > NO_AUDIO_MS && !r.started) {
      // The mic stalled before you spoke: restart it and keep listening.
      r.lastFrame = now;
      r.begin = now;
      this.restartMic();
    } else if (now - r.begin > MAX_COMMAND_MS || now - r.lastFrame > NO_AUDIO_MS) {
      this.finishRecording();
    } else if (!r.started && now - r.begin > WAIT_FOR_SPEECH_MS) {
      this.rec = null;
      this.settle();
    }
  }

  private speechLevel() {
    const sorted = this.quiet.slice().sort((a, b) => a - b);
    const floor = sorted.length ? sorted[sorted.length >> 1] : 0;
    return Math.max(MIN_SPEECH_LEVEL, floor * 3);
  }

  private recordFrame(frame: Int16Array, level: number) {
    const r = this.rec!;
    const now = Date.now();
    r.lastFrame = now;
    if (now - r.begin < IGNORE_START_MS) return;
    r.frames.push(frame);
    r.peak = Math.max(r.peak, level);
    // Speech is loud next to the room. Once you've spoken, anything under a third of your loudest counts as
    // silence, so a TV or fan can't keep him listening forever.
    const loud = level > this.speechLevel() && (!r.started || level > r.peak * 0.2);
    if (loud) {
      if (!r.started) r.firstLoud = now;
      r.started = true;
      r.lastLoud = now;
    }
    if (!r.started && now - r.begin > WAIT_FOR_SPEECH_MS) {
      this.rec = null;
      this.settle(); // nothing said: go back to waiting, quietly
    } else if (r.started && ((now - r.lastLoud > SILENCE_AFTER_MS && r.lastLoud - r.firstLoud > MIN_SPEECH_MS) ||
                             now - r.lastLoud > 2500 || now - r.begin > MAX_COMMAND_MS)) {
      this.finishRecording();
    }
  }

  private finishRecording() {
    clearInterval(this.recTimer);
    const r = this.rec;
    this.rec = null;
    if (!r || !r.frames.length) return this.settle();
    const all = new Int16Array(r.frames.length * FRAME);
    r.frames.forEach((f, i) => all.set(f, i * FRAME));
    this.ask({ audio: wavBase64(all) });
  }

  private async ask(input: { audio?: string; text?: string; hidden?: boolean }) {
    const { brainUrl, appKey, sarcasm, humour } = this.settings;
    if (input.text && !input.hidden) this.addTurn('you', input.text);
    this.set('thinking');
    if (!brainUrl || !appKey) return this.askOffline(input, 'Add my brain address and key in Settings to get my full brain.');
    const history = this.turns.slice(-12).map((t) => ({ role: t.role, text: t.text }));
    // A photo stays with your questions for 3 minutes, so you can ask follow-ups about it.
    if (this.photo && Date.now() > this.photoUntil) this.photo = null;
    const photo = this.photo;
    const [calendar, health, location] = await Promise.all([calendarLines(), todaysHealth(), roughLocation()]);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let res: Response;
    try {
      res = await fetch(`${brainUrl.replace(/\/$/, '')}/talk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${appKey}` },
        body: JSON.stringify({
          translate: this.translate,
          audio: input.audio, text: input.text, image: this.translate ? undefined : photo?.base64,
          history: input.text && !input.hidden ? history.slice(0, -1) : history,
          sarcasm, humour, calendar, drive: this.drive, location,
          health: health ? { steps: health.steps, sleep: health.sleep, workout: health.workout } : null,
        }),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      return this.askOffline(input, 'No connection: using my offline brain.');
    }
    clearTimeout(timer);
    try {
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new SpokenError("My brain doesn't recognise my key, sir. Check it in settings.");
      if (!res.ok) {
        if (data.detail) this.note = `Brain: ${String(data.detail).slice(0, 160)}`;
        // Gemini down or over its limit: the on-device brain can still answer
        if (await offlineAvailable()) return this.askOffline(input, 'Gemini is busy: using my offline brain.');
        throw new SpokenError(data.say || "I'm afraid my brain isn't answering, sir.");
      }
      if (input.audio && data.heard) this.addTurn('you', data.heard);
      if (data.memory?.remembered) this.note = `Remembered: ${data.memory.remembered}`;
      else if (data.memory?.forgot) this.note = `Forgot: ${data.memory.forgot}`;
      else this.note = '';
      if (data.memory) this.refreshFacts();
      if (data.action) await this.doAction(data.action);
      if (!data.reply) {
        const line = input.audio && !data.heard ? "Sorry sir, I didn't quite catch that." : "I'm not sure what to say to that, sir.";
        this.addTurn('jarvis', line);
        return this.speak(line);
      }
      this.addTurn('jarvis', data.reply);
      await this.speak(data.reply, data.voice);
    } catch (e) {
      const line = e instanceof SpokenError ? e.message : "Something went wrong talking to my brain, sir.";
      this.set('error', line);
      await this.speak(line);
    }
  }

  /** Carries out what the brain decided on the phone itself. */
  private async doAction(a: { type: string; [k: string]: any }) {
    try {
      if (a.type === 'text') this.draft = { name: a.name, phone: a.phone, body: a.body };
      else if (a.type === 'reminder') {
        const at = await remindAt(a.body, a.when);
        addToReminders(a.body, a.when).catch(() => {});
        this.note = at ? `Reminder set for ${at.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` :
          "Couldn't set that reminder: allow notifications for Jarvis in Settings.";
      } else if (a.type === 'event') {
        const ok = await addCalendarEvent(a.title, a.when, a.minutes, a.place);
        this.note = ok ? `Added to your calendar: ${a.title}` : "Couldn't add it: allow Calendar access for Jarvis in Settings.";
      } else if (a.type === 'directions') {
        setTimeout(() => openDirections(a.place, a.lat, a.lon), 2500); // after he starts talking
      }
    } catch {}
  }

  /** Camera vision: the next thing you ask (or "what's this?") goes with this photo. */
  async attachPhoto(p: { base64: string; uri: string }) {
    this.photo = p;
    this.photoUntil = Date.now() + 3 * 60000;
    this.emit(true);
    await this.ask({ text: 'What do you see in this photo?', hidden: true });
  }

  clearPhoto() {
    this.photo = null;
    this.emit(true);
  }

  /** Spanish interpreter: whatever is said next is translated out loud, back and forth, until it's switched off. */
  setTranslate(on: boolean) {
    this.translate = on;
    if (on && !this.listening) this.setListening(true);
    this.note = on ? 'Translator on: speak English or Spanish' : '';
    this.emit(true);
  }

  async pepTalk() {
    if (this.phase === 'thinking') return;
    this.stopSpeaking();
    await this.ask({ text: "Give me a fired-up 20-second pep talk before I knock on this homeowner's door. I'm about to crush it.", hidden: true });
  }

  playSound(name: keyof typeof SOUNDS) {
    try {
      this.fx?.remove();
      this.fx = createAudioPlayer(SOUNDS[name], { keepAudioSessionActive: true });
      this.fx.volume = 1;
      this.fx.play();
    } catch {}
  }

  /** A button on the PC tab: runs a command on PC Jarvis and says the answer. */
  async runPc(command: string) {
    const { brainUrl, appKey } = this.settings;
    if (!brainUrl || !appKey || this.phase === 'thinking') return;
    this.stopSpeaking();
    this.addTurn('you', command);
    this.set('thinking');
    try {
      const res = await fetch(`${brainUrl.replace(/\/$/, '')}/pc/run`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${appKey}` }, body: JSON.stringify({ command }),
      });
      const data = await res.json().catch(() => ({}));
      const reply = data.reply || "PC Jarvis didn't answer, sir.";
      this.addTurn('jarvis', reply);
      await this.speak(reply, data.voice);
    } catch {
      this.settle();
    }
  }

  /** "Jarvis, find my phone" on the PC: rings loudly (even on silent) until you tap "Found it". */
  private ring() {
    if (this.ringer) return;
    try {
      this.ringer = createAudioPlayer(FIND_PHONE, { keepAudioSessionActive: true });
      this.ringer.loop = true;
      this.ringer.volume = 1;
      this.ringer.play();
    } catch {}
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    notifyNow('Here I am!', 'PC Jarvis asked me to ring. Open Jarvis and tap "Found it".').catch(() => {});
    setTimeout(() => this.stopRinging(), 60000); // never rings forever
    this.emit(true);
  }

  stopRinging() {
    try {
      this.ringer?.pause();
      this.ringer?.remove();
    } catch {}
    this.ringer = null;
    this.emit(true);
  }

  setDrive(on: boolean) {
    this.drive = on;
    if (on && !this.listening) this.setListening(true);
    this.emit(true);
  }

  /** jarvis://home from an "Arrive Home" Shortcut automation: lights on and a quick recap. */
  async arrivedHome() {
    if (this.phase === 'thinking') return;
    this.stopSpeaking();
    await this.ask({ text: 'I just got home.', hidden: true });
  }

  /** jarvis://health?steps=…&sleep=…&workout=… from a Shortcut that reads Apple Health. briefing=1 asks for the briefing. */
  async healthFromShortcut(q: Record<string, string>, briefing: boolean) {
    const num = (v?: string) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
    let sleep = num(q.sleep);
    if (sleep !== undefined && sleep > 24 * 60) sleep /= 3600; // Shortcuts may send seconds…
    else if (sleep !== undefined && sleep > 24) sleep /= 60; // …or minutes
    saveHealth({ steps: num(q.steps), sleep, workout: num(q.workout) });
    if (briefing && this.phase !== 'thinking') {
      this.stopSpeaking();
      await this.ask({ text: 'Good morning, Jarvis. Give me my briefing.', hidden: true });
    } else {
      this.note = 'Health numbers updated';
      this.emit(true);
    }
  }

  private async askOffline(input: { audio?: string; text?: string }, why: string) {
    this.note = why;
    try {
      if (!(await offlineAvailable())) {
        const line = "I can't reach my brain, sir, and Apple Intelligence isn't available on this phone for offline answers.";
        this.set('error', line);
        return this.speak(line);
      }
      const question = input.text || (input.audio ? await transcribe(input.audio) : '');
      if (!question) return this.settle();
      if (input.audio) this.addTurn('you', question, true);
      const reply = await offlineAnswer(question, this.turns.map((t) => ({ role: t.role, text: t.text })));
      this.addTurn('jarvis', reply, true);
      await this.speak(reply);
    } catch (e) {
      const line = "My offline brain couldn't answer that, sir.";
      this.note = `Offline: ${String(e).slice(0, 120)}`;
      this.set('error', line);
      await this.speak(line);
    }
  }

  private async speak(text: string, mp3Base64?: string | null) {
    this.set('speaking');
    const token = ++this.speechToken;
    let finished = false;
    const done = () => {
      if (finished || token !== this.speechToken) return;
      finished = true;
      clearTimeout(this.watchdog);
      if (this.phase !== 'speaking') return;
      // A question back to you? Listen for the answer without needing "Hey Jarvis" again.
      if ((this.translate || /\?\s*$/.test(text)) && this.micOn) this.wakeUp();
      else this.settle();
    };
    // Never get stuck on "Speaking": give up after roughly how long the line should take, plus a margin.
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(done, 8000 + text.length * 90);

    const phoneVoice = () => {
      if (finished || token !== this.speechToken) return;
      Speech.speak(text, { language: 'en-GB', voice: this.britishVoice, rate: 1.02, onDone: done, onError: done });
    };

    if (!mp3Base64) return phoneVoice();
    try {
      const file = new File(Paths.cache, `jarvis-${Date.now()}.mp3`);
      await file.write(mp3Base64, { encoding: 'base64' }); // must finish before the player opens it
      if (token !== this.speechToken) return;
      this.player?.remove();
      const player = createAudioPlayer(file.uri, { keepAudioSessionActive: true });
      player.volume = 1;
      this.player = player;
      let started = false;
      const sub = player.addListener('playbackStatusUpdate', (st) => {
        if (st.playing) started = true;
        if (st.didJustFinish) {
          sub.remove();
          try { file.delete(); } catch {}
          done();
        }
      });
      player.play();
      // If his ElevenLabs voice hasn't started within 4 s, say it with the phone's own voice instead.
      setTimeout(() => {
        if (!started && !finished && token === this.speechToken) {
          sub.remove();
          try { player.remove(); } catch {}
          phoneVoice();
        }
      }, 4000);
    } catch {
      phoneVoice();
    }
  }

  private stopSpeaking() {
    if (this.phase !== 'speaking') return;
    this.speechToken++;
    clearTimeout(this.watchdog);
    try {
      this.player?.pause();
      this.player?.remove();
    } catch {}
    this.player = null;
    Speech.stop();
  }

  // ---- alerts from PC Jarvis (Blink motion and the like)

  private async pollEvents() {
    const { brainUrl, appKey } = this.settings;
    if (!brainUrl || !appKey) return;
    try {
      const res = await fetch(`${brainUrl.replace(/\/$/, '')}/events?since=${this.lastEvent}`, { headers: { authorization: `Bearer ${appKey}` } });
      if (!res.ok) return;
      const data = await res.json();
      this.pcOnline = Boolean(data.pc);
      if (data.os) this.osLink = data.os;
      if (data.osLan) this.osLan = data.osLan;
      const first = this.lastEvent === 0;
      this.lastEvent = Math.max(this.lastEvent, data.latest || 0, ...(data.events || []).map((e: { id: number }) => e.id));
      if (!first) {
        for (const e of data.events || []) {
          if (e.kind === 'findphone') this.ring();
          else {
            if (e.kind === 'laundry') notifyNow('Laundry', e.text).catch(() => {});
            this.alert(e.kind, e.text);
          }
        }
      }
      this.emit(true);
    } catch {}
  }

  private alert(kind: string, text: string) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    showIsland('alert', text);
    this.addTurn('jarvis', text);
    this.note = kind === 'motion' ? 'Blink camera alert' : kind === 'calendar' ? 'Calendar change' : kind === 'laundry' ? 'Laundry' : 'Alert from PC Jarvis';
    if (this.phase === 'idle' || this.phase === 'off') {
      this.speak(kind === 'motion' ? `Sir, ${text.replace(/^🎥\s*/, '').replace(/^Motion:\s*/i, 'motion at ')}.`
        : kind === 'calendar' ? `Heads up, sir. ${text}` : text);
    }
    setTimeout(() => { if (this.phase === 'idle' || this.phase === 'off') this.set(this.phase); }, 15000);
  }

  private async refreshFacts() {
    try {
      const { brainUrl, appKey } = this.settings;
      const res = await fetch(`${brainUrl.replace(/\/$/, '')}/memory`, { headers: { authorization: `Bearer ${appKey}` } });
      if (res.ok) saveFactsLocally((await res.json()).facts || []);
    } catch {}
  }

  // ---- state

  private addTurn(role: Turn['role'], text: string, offline = false) {
    this.turns = [...this.turns, { role, text, at: Date.now(), ...(offline ? { offline } : {}) }].slice(-200);
    saveHistory(this.turns);
  }

  private set(phase: Phase, note?: string) {
    this.phase = phase;
    if (note !== undefined) this.note = note;
    const mood: Mood =
      phase === 'recording' ? 'awake'
      : phase === 'thinking' ? 'thinking'
      : phase === 'speaking' ? 'speaking'
      : phase === 'off' ? 'muted'
      : phase === 'error' ? 'offline'
      : 'listening';
    const lastYou = [...this.turns].reverse().find((t) => t.role === 'you');
    // Listening switched off: no Dynamic Island at all, so nothing runs or shows. It comes back for a tapped question.
    if (phase === 'off') hideIsland();
    else showIsland(mood, phase === 'thinking' && lastYou ? `"${lastYou.text}"` : undefined);
    this.emit(true);
  }

  private snapshot(): Snapshot {
    return { phase: this.phase, level: this.level, turns: this.turns, note: this.note, listening: this.listening, draft: this.draft,
      pcOnline: this.pcOnline, osLink: this.osLink, osLan: this.osLan, kit: this.kit, drive: this.drive, photo: this.photo?.uri || null, lowPower: this.lowPower,
      translate: this.translate, ringing: Boolean(this.ringer) };
  }

  /** Updates the screen. Mic-level updates are skipped in the background and capped at ~8 a second (battery). */
  private emit(force = false) {
    const now = Date.now();
    if (!force && (!this.foreground || now - this.lastEmit < 120)) return;
    this.lastEmit = now;
    const s = this.snapshot();
    this.listeners.forEach((fn) => fn(s));
  }
}

class SpokenError extends Error {}

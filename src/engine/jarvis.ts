/**
 * Jarvis Mobile's ears and mouth: listening for "Hey Jarvis" (or a double clap), recording what you say, asking the
 * brain (the Cloudflare Worker) and speaking the answer. Mirrors PC Jarvis's listener.py flow. With listening off the
 * microphone is fully off; a tap on the orb (or the Action Button) still lets you ask one thing.
 */
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import { OpenWakeWord, FRAME, type RunModel } from '../wake/openWakeWord';
import { ClapDetector } from '../wake/clap';
import { Framer, rms, wavBase64 } from './audio';
import { hideIsland, showIsland, type Mood } from './island';
import { calendarLines, saveFactsLocally } from './context';
import { loadHistory, saveHistory, clearHistory } from './history';
import { offlineAnswer, offlineAvailable, transcribe } from './offline';
import type { Settings } from './settings';

export type Phase = 'starting' | 'idle' | 'recording' | 'thinking' | 'speaking' | 'off' | 'error';
export type Turn = { role: 'you' | 'jarvis'; text: string; at: number; offline?: boolean };
export type TextDraft = { name: string; phone: string; body: string };
export type Snapshot = { phase: Phase; level: number; turns: Turn[]; note: string; listening: boolean; draft: TextDraft | null; pcOnline: boolean | null };
export type Mic = { start: () => Promise<void>; stop: () => void };

const WAIT_FOR_SPEECH_MS = 5000;
const SILENCE_AFTER_MS = 1400; // natural pauses mid-sentence are shorter than this
const MAX_COMMAND_MS = 10000;
const NO_AUDIO_MS = 2500; // no audio at all from the mic: it has stalled
const MIN_SPEECH_MS = 600; // don't end before you've said something real
const IGNORE_START_MS = 450; // the chime
const WAKE_COOLDOWN_MS = 1500;
const MIN_SPEECH_LEVEL = 450; // int16 RMS; raised automatically in noisy rooms
const EVENT_POLL_MS = 20000;

const CHIME = require('../../assets/sounds/chime.wav');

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
    this.pollEvents();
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
    this.pollEvents();
    this.eventTimer = setInterval(() => this.pollEvents(), EVENT_POLL_MS);
    this.micTimer = setInterval(() => this.checkMic(), 1000);
  }

  stop() {
    clearInterval(this.eventTimer);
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
    this.emit();
  }

  clearDraft() {
    this.draft = null;
    this.emit();
  }

  clearConversation() {
    this.turns = [];
    clearHistory();
    this.emit();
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
    }
    if (this.phase === 'recording' && this.rec) this.recordFrame(frame, level);
    if (this.listening && (this.phase === 'idle' || this.phase === 'speaking')) {
      this.queue.push(frame);
      if (this.queue.length > 8) this.queue.splice(0, this.queue.length - 8); // phone busy: skip old audio
      this.drain();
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

  private async ask(input: { audio?: string; text?: string }) {
    const { brainUrl, appKey, sarcasm, humour } = this.settings;
    if (input.text) this.addTurn('you', input.text);
    this.set('thinking');
    if (!brainUrl || !appKey) return this.askOffline(input, 'Add my brain address and key in Settings to get my full brain.');
    const history = this.turns.slice(-12).map((t) => ({ role: t.role, text: t.text }));
    const calendar = await calendarLines();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let res: Response;
    try {
      res = await fetch(`${brainUrl.replace(/\/$/, '')}/talk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${appKey}` },
        body: JSON.stringify({ ...input, history: input.text ? history.slice(0, -1) : history, sarcasm, humour, calendar }),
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
      if (data.action?.type === 'text') this.draft = { name: data.action.name, phone: data.action.phone, body: data.action.body };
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
      if (/\?\s*$/.test(text) && this.micOn) this.wakeUp();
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
      const first = this.lastEvent === 0;
      this.lastEvent = Math.max(this.lastEvent, data.latest || 0, ...(data.events || []).map((e: { id: number }) => e.id));
      if (!first) {
        for (const e of data.events || []) this.alert(e.kind, e.text);
      }
      this.emit();
    } catch {}
  }

  private alert(kind: string, text: string) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    showIsland('alert', text);
    this.addTurn('jarvis', text);
    this.note = kind === 'motion' ? 'Blink camera alert' : 'Alert from PC Jarvis';
    if (this.phase === 'idle' || this.phase === 'off') {
      this.speak(kind === 'motion' ? `Sir, ${text.replace(/^🎥\s*/, '').replace(/^Motion:\s*/i, 'motion at ')}.` : text);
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
    this.emit();
  }

  private snapshot(): Snapshot {
    return { phase: this.phase, level: this.level, turns: this.turns, note: this.note, listening: this.listening, draft: this.draft, pcOnline: this.pcOnline };
  }

  private emit() {
    const s = this.snapshot();
    this.listeners.forEach((fn) => fn(s));
  }
}

class SpokenError extends Error {}

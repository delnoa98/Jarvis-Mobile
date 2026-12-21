/**
 * Jarvis Mobile's ears and mouth: always listening for "Hey Jarvis" (or a double clap), recording what you say,
 * asking the brain (the Cloudflare Worker), then speaking the answer. Mirrors PC Jarvis's listener.py flow.
 */
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { File, Paths } from 'expo-file-system';
import { OpenWakeWord, FRAME, type RunModel } from '../wake/openWakeWord';
import { ClapDetector } from '../wake/clap';
import { Framer, rms, wavBase64 } from './audio';
import { showIsland, type Mood } from './island';
import type { Settings } from './settings';

export type Phase = 'starting' | 'idle' | 'recording' | 'thinking' | 'speaking' | 'muted' | 'error';
export type Turn = { role: 'you' | 'jarvis'; text: string; at: number };
export type Snapshot = { phase: Phase; level: number; turns: Turn[]; note: string };

const WAIT_FOR_SPEECH_MS = 5000;
const SILENCE_AFTER_MS = 1000;
const MAX_COMMAND_MS = 12000;
const IGNORE_START_MS = 300; // the chime
const WAKE_COOLDOWN_MS = 1500;
const MIN_SPEECH_LEVEL = 450; // int16 RMS; raised automatically in noisy rooms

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
  private rec: { frames: Int16Array[]; begin: number; started: boolean; lastLoud: number } | null = null;
  private player: AudioPlayer | null = null;
  private speechToken = 0;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private chime: AudioPlayer | null = null;
  private britishVoice: string | undefined;
  private listeners = new Set<(s: Snapshot) => void>();

  constructor(run: RunModel, private settings: Settings) {
    this.wake = new OpenWakeWord(run);
  }

  subscribe(fn: (s: Snapshot) => void) {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => this.listeners.delete(fn);
  }

  updateSettings(s: Settings) {
    this.settings = s;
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
    this.chime = createAudioPlayer(CHIME);
    const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
    const gb = voices.filter((v) => v.language === 'en-GB');
    this.britishVoice = (gb.find((v) => /daniel/i.test(v.name)) || gb.find((v) => /arthur/i.test(v.name)) || gb[0])?.identifier;
    this.set('idle');
  }

  /** Raw microphone audio (16 kHz, int16) from expo-audio's AudioStream. */
  onAudio(data: ArrayBuffer) {
    this.framer.push(new Int16Array(data), (f) => this.onFrame(f));
  }

  /** Tap on the orb: talk without the wake word, or cut Jarvis off. */
  tap() {
    if (this.phase === 'muted') return this.toggleMute();
    if (this.phase === 'idle' || this.phase === 'speaking') return this.wakeUp();
    if (this.phase === 'recording') return this.finishRecording();
  }

  async typed(text: string) {
    if (!text.trim() || this.phase === 'thinking') return;
    this.stopSpeaking();
    await this.ask({ text: text.trim() });
  }

  toggleMute() {
    if (this.phase === 'muted') {
      this.set('idle');
      this.speak('Listening again, sir.');
    } else {
      this.stopSpeaking();
      this.rec = null;
      this.set('muted');
    }
  }

  // ---- audio frames ----

  private onFrame(frame: Int16Array) {
    const level = rms(frame);
    this.level = level;
    if (this.settings.clapWake) {
      const c = this.claps.feed(frame);
      if (c === 'triple') this.toggleMute();
      else if (c === 'double' && (this.phase === 'idle' || this.phase === 'speaking')) this.wakeUp();
    }
    if (this.phase === 'idle') {
      this.quiet.push(level);
      if (this.quiet.length > 25) this.quiet.shift();
    }
    if (this.phase === 'recording' && this.rec) this.recordFrame(frame, level);
    if (this.phase === 'idle' || this.phase === 'speaking') {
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

  // ---- talking ----

  private wakeUp() {
    this.stopSpeaking();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      this.chime?.seekTo(0);
      this.chime?.play();
    } catch {}
    this.rec = { frames: [], begin: Date.now(), started: false, lastLoud: Date.now() };
    this.set('recording');
  }

  private speechLevel() {
    const sorted = this.quiet.slice().sort((a, b) => a - b);
    const floor = sorted.length ? sorted[sorted.length >> 1] : 0;
    return Math.max(MIN_SPEECH_LEVEL, floor * 3);
  }

  private recordFrame(frame: Int16Array, level: number) {
    const r = this.rec!;
    const now = Date.now();
    if (now - r.begin < IGNORE_START_MS) return;
    r.frames.push(frame);
    if (level > this.speechLevel()) {
      r.started = true;
      r.lastLoud = now;
    }
    if (!r.started && now - r.begin > WAIT_FOR_SPEECH_MS) {
      this.rec = null;
      this.set('idle'); // nothing said: go back to waiting, quietly
    } else if (r.started && (now - r.lastLoud > SILENCE_AFTER_MS || now - r.begin > MAX_COMMAND_MS)) {
      this.finishRecording();
    }
  }

  private finishRecording() {
    const r = this.rec;
    this.rec = null;
    if (!r || !r.frames.length) return this.set('idle');
    const all = new Int16Array(r.frames.length * FRAME);
    r.frames.forEach((f, i) => all.set(f, i * FRAME));
    this.ask({ audio: wavBase64(all) });
  }

  private async ask(input: { audio?: string; text?: string }) {
    const { brainUrl, appKey, sarcasm, humour } = this.settings;
    if (!brainUrl || !appKey) {
      this.set('idle', 'Add my brain address and key in Settings first.');
      return this.speak("I can't reach my brain yet, sir. Add its address and key in my settings.");
    }
    if (input.text) this.addTurn('you', input.text);
    this.set('thinking');
    const history = this.turns.slice(-12).map((t) => ({ role: t.role, text: t.text }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch(`${brainUrl.replace(/\/$/, '')}/talk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${appKey}` },
        body: JSON.stringify({ ...input, history: input.text ? history.slice(0, -1) : history, sarcasm, humour }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new SpokenError("My brain doesn't recognise my key, sir. Check it in settings.");
      if (!res.ok) throw new SpokenError(data.say || "I'm afraid my brain isn't answering, sir.");
      if (input.audio && data.heard) this.addTurn('you', data.heard);
      if (!data.reply) return this.set('idle');
      this.addTurn('jarvis', data.reply);
      if (data.memory?.remembered) this.note = `Remembered: ${data.memory.remembered}`;
      if (data.memory?.forgot) this.note = `Forgot: ${data.memory.forgot}`;
      await this.speak(data.reply, data.voice);
    } catch (e) {
      const line = e instanceof SpokenError ? e.message : "I can't reach my brain right now, sir. Check the connection.";
      this.set('error', line);
      await this.speak(line);
    } finally {
      clearTimeout(timer);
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
      if (/\?\s*$/.test(text)) this.wakeUp();
      else this.set('idle');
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
      const player = createAudioPlayer(file.uri);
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

  // ---- state ----

  private addTurn(role: Turn['role'], text: string) {
    this.turns = [...this.turns, { role, text, at: Date.now() }].slice(-40);
  }

  private set(phase: Phase, note?: string) {
    this.phase = phase;
    if (note !== undefined) this.note = note;
    const mood: Mood =
      phase === 'recording' ? 'awake'
      : phase === 'thinking' ? 'thinking'
      : phase === 'speaking' ? 'speaking'
      : phase === 'muted' ? 'muted'
      : phase === 'error' ? 'offline'
      : 'listening';
    const lastYou = [...this.turns].reverse().find((t) => t.role === 'you');
    showIsland(mood, phase === 'thinking' && lastYou ? `"${lastYou.text}"` : undefined);
    this.emit();
  }

  private snapshot(): Snapshot {
    return { phase: this.phase, level: this.level, turns: this.turns, note: this.note };
  }

  private emit() {
    const s = this.snapshot();
    this.listeners.forEach((fn) => fn(s));
  }
}

class SpokenError extends Error {}

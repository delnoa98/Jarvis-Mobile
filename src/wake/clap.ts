/**
 * Port of PC Jarvis's ClapDetector (listener.py): two sharp claps 0.15–0.8 s apart wake him, three toggle
 * listening. A clap is a sudden loud crack that dies away within a few hundredths of a second; speech, music
 * and typing don't count.
 */
const GAP: [number, number] = [15, 80]; // blocks between claps (0.15–0.8 s)
const DONE = 85; // blocks without another clap: the claps are over
const BLOCK = 160; // 10 ms
const LOUD = 0.06;
const OVER = 10;

export type ClapResult = 'double' | 'triple' | null;

export class ClapDetector {
  private levels: number[] = [];
  private blocks = 0;
  private claps: number[] = [];
  private events: number[] = [];
  private pending: [number, number] | null = null;

  /** frame: int16 samples (any length). */
  feed(frame: ArrayLike<number>): ClapResult {
    let found: ClapResult = null;
    for (let start = 0; start + BLOCK <= frame.length; start += BLOCK) {
      let sum = 0;
      for (let i = start; i < start + BLOCK; i++) {
        const v = frame[i] / 32768;
        sum += v * v;
      }
      found = this.block(Math.sqrt(sum / BLOCK)) || found;
    }
    return found;
  }

  private block(level: number): ClapResult {
    const before = this.levels.slice();
    this.levels.push(level);
    if (this.levels.length > 150) this.levels.shift();
    const n = ++this.blocks;
    if (this.pending && n - this.pending[0] === 6) {
      const [at, peak] = this.pending;
      this.pending = null;
      if (Math.max(...this.levels.slice(-3)) < 0.25 * peak) this.clap(at);
    }
    if (this.claps.length && !this.pending && n - this.claps[this.claps.length - 1] > DONE) return this.count();
    const background = before.length > 10 ? median(before.slice(-40, -2)) : 1;
    const previous = before.length ? before[before.length - 1] : 1;
    const lastEvent = this.events[this.events.length - 1];
    if (level >= 0.4 * LOUD && level > 3 * previous && (!this.events.length || n - lastEvent > 4)) {
      this.events = [...this.events.slice(-60), n];
    }
    if (level >= LOUD && level >= OVER * Math.max(background, 0.002) && !this.pending) {
      this.pending = [n, level];
      if (this.events[this.events.length - 1] !== n) this.events.push(n);
    } else if (this.pending && level > this.pending[1]) {
      this.pending = [this.pending[0], level];
    }
    return null;
  }

  private clap(at: number) {
    const last = this.claps[this.claps.length - 1];
    if (this.claps.length && !(GAP[0] <= at - last && at - last <= GAP[1])) this.claps = [];
    this.claps.push(at);
  }

  private count(): ClapResult {
    const claps = this.claps;
    this.claps = [];
    const start = claps[0] - 50;
    this.events = this.events.filter((e) => e >= start);
    const others = this.events.filter((e) => claps.every((c) => Math.abs(e - c) > 5));
    if (others.length) return null;
    return claps.length === 2 ? 'double' : claps.length === 3 ? 'triple' : null;
  }
}

function median(a: number[]) {
  if (!a.length) return 1;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

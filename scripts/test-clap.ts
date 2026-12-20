import { readFileSync } from 'fs';
import { ClapDetector } from '../src/wake/clap';
const b = readFileSync('/home/claude/tests/claps.i16'); const a = new Int16Array(b.buffer, b.byteOffset, b.length / 2);
const d = new ClapDetector(); const out: string[] = [];
for (let i = 0; i + 1280 <= a.length; i += 1280) { const r = d.feed(a.subarray(i, i + 1280)); if (r) out.push(`${r}@${i}`); }
console.log(out.join(' ') || 'none');

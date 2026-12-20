/**
 * openWakeWord ("hey jarvis") in TypeScript: the same three ONNX models and streaming steps as the Python
 * library PC Jarvis uses (openwakeword/utils.py AudioFeatures + model.py Model.predict), so both wake the same way.
 *
 * Feed it 16 kHz, 16-bit audio in frames of exactly 1280 samples (80 ms). Each frame gives a score from 0 to 1.
 * The ONNX runtime is passed in, so the same code runs on the phone (onnxruntime-react-native) and in tests
 * (onnxruntime-node).
 */

export const FRAME = 1280; // 80 ms at 16 kHz
const MEL_BINS = 32;
const MEL_WINDOW = 76; // mel frames per embedding
const MEL_STEP = 8; // mel frames per 80 ms
const EMB = 96;
const FEATURES = 16; // embeddings the wake model looks at
const RAW_MAX = 16000 * 10;
const MEL_MAX = 10 * 97;
const FEATURE_MAX = 120;
const WARMUP_FRAMES = 5; // Model.predict ignores the first 5 predictions

/** Runs one ONNX model: input data + shape in, flat output out. */
export type RunModel = (model: 'mel' | 'embedding' | 'wake', data: Float32Array, dims: number[]) => Promise<Float32Array>;

export class OpenWakeWord {
  private raw: number[] = [];
  private mel: Float32Array[] = []; // rows of 32
  private features: Float32Array[] = []; // rows of 96
  private frames = 0;

  constructor(private run: RunModel) {}

  /** Fills the feature buffer from 4 s of quiet noise, like the library does, so scores start sensibly. */
  async init(noise?: Int16Array) {
    const n = noise ?? randomNoise(16000 * 4);
    this.mel = Array.from({ length: MEL_WINDOW }, () => new Float32Array(MEL_BINS).fill(1));
    const spec = await this.melspectrogram(Array.from(n));
    this.features = [];
    for (let i = 0; i + MEL_WINDOW <= spec.length; i += MEL_STEP) {
      this.features.push(await this.embed(spec.slice(i, i + MEL_WINDOW)));
    }
    this.raw = [];
    this.frames = 0;
  }

  /** One 80 ms frame in, the "hey jarvis" score (0..1) out. */
  async process(frame: ArrayLike<number>): Promise<number> {
    if (frame.length !== FRAME) throw new Error(`frames must be ${FRAME} samples`);
    for (let i = 0; i < FRAME; i++) this.raw.push(frame[i]);
    if (this.raw.length > RAW_MAX) this.raw.splice(0, this.raw.length - RAW_MAX);
    if (this.raw.length < 400) return 0;

    const fresh = await this.melspectrogram(this.raw.slice(-(FRAME + 160 * 3)));
    this.mel.push(...fresh);
    if (this.mel.length > MEL_MAX) this.mel.splice(0, this.mel.length - MEL_MAX);

    const win = this.mel.slice(-MEL_WINDOW);
    if (win.length === MEL_WINDOW) this.features.push(await this.embed(win));
    if (this.features.length > FEATURE_MAX) this.features.splice(0, this.features.length - FEATURE_MAX);

    const last = this.features.slice(-FEATURES);
    const input = new Float32Array(FEATURES * EMB);
    last.forEach((row, i) => input.set(row, i * EMB));
    const out = await this.run('wake', input, [1, FEATURES, EMB]);
    this.frames++;
    return this.frames <= WARMUP_FRAMES ? 0 : out[0];
  }

  private async melspectrogram(samples: number[]): Promise<Float32Array[]> {
    const x = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) x[i] = clamp16(samples[i]);
    const out = await this.run('mel', x, [1, x.length]);
    const rows: Float32Array[] = [];
    for (let r = 0; r < out.length / MEL_BINS; r++) {
      const row = new Float32Array(MEL_BINS);
      for (let c = 0; c < MEL_BINS; c++) row[c] = out[r * MEL_BINS + c] / 10 + 2;
      rows.push(row);
    }
    return rows;
  }

  private async embed(window: Float32Array[]): Promise<Float32Array> {
    const x = new Float32Array(MEL_WINDOW * MEL_BINS);
    window.forEach((row, i) => x.set(row, i * MEL_BINS));
    const out = await this.run('embedding', x, [1, MEL_WINDOW, MEL_BINS, 1]);
    return Float32Array.from(out.subarray(0, EMB));
  }
}

function clamp16(v: number) {
  const r = Math.round(v);
  return r > 32767 ? 32767 : r < -32768 ? -32768 : r;
}

function randomNoise(n: number) {
  const a = new Int16Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 2000) - 1000;
  return a;
}

import * as ort from 'onnxruntime-node';
import { readFileSync } from 'fs';
import { OpenWakeWord, FRAME } from '../src/wake/openWakeWord';
const d = '/home/claude/oww/';
(async () => {
  const s = {
    mel: await ort.InferenceSession.create(d + 'melspectrogram.onnx'),
    embedding: await ort.InferenceSession.create(d + 'embedding_model.onnx'),
    wake: await ort.InferenceSession.create(d + 'hey_jarvis_v0.1.onnx'),
  };
  const run = async (m: 'mel' | 'embedding' | 'wake', data: Float32Array, dims: number[]) => {
    const sess = s[m];
    const out = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', data, dims) });
    return out[sess.outputNames[0]].data as Float32Array;
  };
  const rd = (f: string) => { const b = readFileSync('/home/claude/tests/' + f); return new Int16Array(b.buffer, b.byteOffset, b.length / 2); };
  const w = new OpenWakeWord(run);
  await w.init(rd('noise.i16'));
  const audio = rd('audio.i16'); const scores: number[] = [];
  for (let i = 0; i + FRAME <= audio.length; i += FRAME) scores.push(await w.process(audio.subarray(i, i + FRAME)));
  console.log(JSON.stringify(scores));
})();

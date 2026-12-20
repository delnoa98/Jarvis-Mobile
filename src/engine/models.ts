/** Loads the three openWakeWord models bundled with the app into ONNX Runtime. */
import { Asset } from 'expo-asset';
import { InferenceSession, Tensor } from 'onnxruntime-react-native';
import type { RunModel } from '../wake/openWakeWord';

const FILES = {
  mel: require('../../assets/models/melspectrogram.onnx'),
  embedding: require('../../assets/models/embedding_model.onnx'),
  wake: require('../../assets/models/hey_jarvis.onnx'),
};

export async function loadWakeModels(): Promise<RunModel> {
  const sessions = {} as Record<keyof typeof FILES, InferenceSession>;
  for (const key of Object.keys(FILES) as (keyof typeof FILES)[]) {
    const asset = Asset.fromModule(FILES[key]);
    await asset.downloadAsync();
    const path = (asset.localUri || asset.uri).replace('file://', '');
    sessions[key] = await InferenceSession.create(path);
  }
  return async (model, data, dims) => {
    const s = sessions[model];
    const out = await s.run({ [s.inputNames[0]]: new Tensor('float32', data, dims) });
    return out[s.outputNames[0]].data as Float32Array;
  };
}

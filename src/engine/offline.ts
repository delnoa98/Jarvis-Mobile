/**
 * Offline mode: when the brain can't be reached, Jarvis hears you with the iPhone's on-device speech recognition and
 * answers with Apple Intelligence's on-device model. No internet, no keys; less clever, and no weather, search,
 * PC or TSR kit.
 */
import { File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { AppleLLMSession, isFoundationModelsEnabled } from 'react-native-apple-llm';
import { localFacts } from './context';

const BRIEF =
  "You are JARVIS, the user's voice assistant: a calm, polite, dry-witted British butler who calls the user 'sir'. " +
  'Your replies are read aloud: one to three short sentences, plain words, no markdown, lists or emojis. ' +
  "You're running offline on his iPhone right now, so you can't look anything up, check the weather or control " +
  "anything. If the question needs current information, say you can't check that while offline.";

let session: AppleLLMSession | null = null;

export async function offlineAvailable(): Promise<boolean> {
  try {
    return (await isFoundationModelsEnabled()) === 'available';
  } catch {
    return false;
  }
}

/** On-device transcription of a recorded WAV (base64). */
export async function transcribe(wavBase64: string): Promise<string> {
  const file = new File(Paths.cache, `offline-${Date.now()}.wav`);
  await file.write(wavBase64, { encoding: 'base64' });
  try {
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) return '';
    return await new Promise<string>((resolve) => {
      const finals: string[] = [];
      let latest = '';
      const subs = [
        ExpoSpeechRecognitionModule.addListener('result', (e) => {
          const t = e.results[0]?.transcript || '';
          if (e.isFinal) finals.push(t);
          else latest = t;
        }),
        ExpoSpeechRecognitionModule.addListener('end', () => finish()),
        ExpoSpeechRecognitionModule.addListener('error', () => finish()),
      ];
      const timer = setTimeout(() => finish(), 15000);
      function finish() {
        clearTimeout(timer);
        subs.forEach((s) => s.remove());
        resolve((finals.join(' ') || latest).trim());
      }
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        requiresOnDeviceRecognition: true,
        audioSource: { uri: file.uri },
        // keep the mic stream and the speaker working alongside it
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'mixWithOthers', 'allowBluetooth'], mode: 'default' },
      });
    });
  } finally {
    try { file.delete(); } catch {}
  }
}

/** Apple's on-device model answers as Jarvis. */
export async function offlineAnswer(question: string, history: { role: string; text: string }[]): Promise<string> {
  if (!session) {
    const facts = await localFacts();
    session = new AppleLLMSession();
    await session.configure({
      instructions: BRIEF + (facts.length ? `\nThings the user asked you to remember:\n- ${facts.join('\n- ')}` : ''),
    });
  }
  const recent = history.slice(-6).map((t) => `${t.role === 'jarvis' ? 'Jarvis' : 'User'}: ${t.text}`).join('\n');
  const prompt = (recent ? `Conversation so far:\n${recent}\n\n` : '') + `User: ${question}\nJarvis:`;
  return (await session.generateText({ prompt })).trim();
}

import { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import { useKeepAwake } from 'expo-keep-awake';
import { Jarvis, type Snapshot } from './engine/jarvis';
import { loadWakeModels } from './engine/models';
import { loadSettings, saveSettings, DEFAULTS, type Settings } from './engine/settings';
import { Orb } from './ui/Orb';
import { SettingsSheet } from './ui/SettingsSheet';

const STATUS: Record<Snapshot['phase'], string> = {
  starting: 'Booting up…',
  idle: 'Say "Hey Jarvis", double clap, or tap me',
  recording: 'Yes, sir?',
  thinking: 'Thinking…',
  speaking: 'Speaking (tap to interrupt)',
  muted: 'Not listening. Triple clap or tap to wake me.',
  error: 'Trouble reaching my brain',
};

export default function App() {
  const jarvis = useRef<Jarvis | null>(null);
  const [snap, setSnap] = useState<Snapshot>({ phase: 'starting', level: 0, turns: [], note: '' });
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [showSettings, setShowSettings] = useState(false);
  const [typed, setTyped] = useState('');
  const [bootError, setBootError] = useState('');
  const boot = useRef(new Animated.Value(0)).current;
  useKeepAwake('jarvis-foreground'); // screen stays on while he's open; in the background he keeps listening anyway

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer: (b) => jarvis.current?.onAudio(b.data),
  });

  useEffect(() => {
    Animated.timing(boot, { toValue: 1, duration: 1600, useNativeDriver: true }).start();
    let unsub: (() => void) | undefined;
    (async () => {
      try {
        const s = await loadSettings();
        setSettings(s);
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) throw new Error('I need the microphone to hear you, sir. Allow it in Settings > Jarvis.');
        const run = await loadWakeModels();
        const j = new Jarvis(run, s);
        jarvis.current = j;
        unsub = j.subscribe(setSnap);
        await j.start();
        await stream.start();
        if (!s.brainUrl || !s.appKey) setShowSettings(true);
      } catch (e) {
        setBootError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      unsub?.();
      stream.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeSettings = async (s?: Settings) => {
    setShowSettings(false);
    if (!s) return;
    setSettings(s);
    jarvis.current?.updateSettings(s);
    await saveSettings(s);
  };

  const send = () => {
    jarvis.current?.typed(typed);
    setTyped('');
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      <View style={styles.top}>
        <Text style={styles.brand}>J.A.R.V.I.S.</Text>
        <Pressable onPress={() => setShowSettings(true)} hitSlop={12}><Text style={styles.gear}>⚙︎</Text></Pressable>
      </View>

      <Animated.View style={[styles.center, { opacity: boot, transform: [{ scale: boot.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }]}>
        <Orb phase={snap.phase} level={snap.level} size={230} onPress={() => jarvis.current?.tap()} />
        <Text style={styles.status}>{bootError || STATUS[snap.phase]}</Text>
        {snap.note ? <Text style={styles.note}>{snap.note}</Text> : null}
      </Animated.View>

      <FlatList
        style={styles.list}
        contentContainerStyle={{ gap: 10, padding: 16 }}
        data={[...snap.turns].reverse()}
        inverted
        keyExtractor={(t) => `${t.at}-${t.role}`}
        renderItem={({ item }) => (
          <View style={[styles.bubble, item.role === 'you' ? styles.you : styles.him]}>
            <Text style={item.role === 'you' ? styles.youText : styles.himText}>{item.text}</Text>
          </View>
        )}
      />

      <View style={styles.inputRow}>
        <TextInput style={styles.input} value={typed} onChangeText={setTyped} placeholder="Or type to Jarvis…" placeholderTextColor="#4b5d70"
          onSubmitEditing={send} returnKeyType="send" />
        <Pressable onPress={() => jarvis.current?.toggleMute()} style={styles.mute} hitSlop={8}>
          <Text style={styles.muteText}>{snap.phase === 'muted' ? '🔇' : '🎙️'}</Text>
        </Pressable>
      </View>

      <SettingsSheet visible={showSettings} settings={settings} onClose={closeSettings} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#05070d', paddingTop: 60 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 22 },
  brand: { color: '#7fd8ff', fontSize: 18, letterSpacing: 6, fontWeight: '600' },
  gear: { color: '#7fd8ff', fontSize: 24 },
  center: { alignItems: 'center', paddingTop: 18, gap: 10 },
  status: { color: '#c9e9ff', fontSize: 16, textAlign: 'center', paddingHorizontal: 30 },
  note: { color: '#6f8aa0', fontSize: 13, textAlign: 'center', paddingHorizontal: 30 },
  list: { flex: 1 },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14 },
  you: { alignSelf: 'flex-end', backgroundColor: '#123049' },
  him: { alignSelf: 'flex-start', backgroundColor: '#0b1320', borderWidth: 1, borderColor: '#1d3448' },
  youText: { color: '#e6f6ff', fontSize: 15 },
  himText: { color: '#a8e4ff', fontSize: 15 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 34, paddingTop: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#1d3448', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, color: '#e6f6ff', backgroundColor: '#0b1320' },
  mute: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0b1320', borderWidth: 1, borderColor: '#1d3448' },
  muteText: { fontSize: 20 },
});

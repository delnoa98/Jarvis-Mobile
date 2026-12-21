import { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Linking from 'expo-linking';
import * as SMS from 'expo-sms';
import { Jarvis, type Snapshot } from './engine/jarvis';
import { loadWakeModels } from './engine/models';
import { loadSettings, saveSettings, DEFAULTS, type Settings } from './engine/settings';
import { askCalendarPermission } from './engine/context';
import { Orb } from './ui/Orb';
import { SettingsSheet } from './ui/SettingsSheet';

const STATUS: Record<Snapshot['phase'], string> = {
  starting: 'Booting up…',
  idle: 'Say "Hey Jarvis", double clap, or tap me',
  recording: 'Yes, sir?',
  thinking: 'Thinking…',
  speaking: 'Speaking (tap to interrupt)',
  off: 'Listening is off. Tap me to ask something.',
  error: 'Trouble reaching my brain',
};

export default function App() {
  return (
    <SafeAreaProvider>
      <JarvisScreen />
    </SafeAreaProvider>
  );
}

/** jarvis://talk (Action Button / Siri Shortcut) opens Jarvis ready to listen. */
function wantsTalk(url: string | null) {
  return Boolean(url && /^jarvis:\/\/(talk|listen)/i.test(url));
}

function JarvisScreen() {
  const jarvis = useRef<Jarvis | null>(null);
  const [snap, setSnap] = useState<Snapshot>({ phase: 'starting', level: 0, turns: [], note: '', listening: true, draft: null, pcOnline: null });
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [showSettings, setShowSettings] = useState(false);
  const [typed, setTyped] = useState('');
  const [bootError, setBootError] = useState('');
  const boot = useRef(new Animated.Value(0)).current;
  const pendingTalk = useRef(false);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // iPhone Duo: narrow outer screen when closed, big near-square inner screen when open. Lay out by the space we
  // actually have (it changes live as the phone folds), never by device type.
  const wide = width >= 600 && width / height > 0.75;
  const orbSize = Math.round(wide ? Math.min(height * 0.42, width * 0.3, 360) : Math.min(width * 0.58, height * 0.28, 260));

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer: (b) => jarvis.current?.onAudio(b.data),
  });

  // Screen stays on while he's listening and open. Listening off: the phone sleeps normally, saving battery.
  useEffect(() => {
    if (snap.listening) activateKeepAwakeAsync('jarvis').catch(() => {});
    else deactivateKeepAwake('jarvis').catch(() => {});
  }, [snap.listening]);

  useEffect(() => {
    Animated.timing(boot, { toValue: 1, duration: 1600, useNativeDriver: true }).start();
    let unsub: (() => void) | undefined;
    const linkSub = Linking.addEventListener('url', ({ url }) => {
      if (!wantsTalk(url)) return;
      if (jarvis.current) jarvis.current.tap();
      else pendingTalk.current = true;
    });
    (async () => {
      try {
        if (wantsTalk(await Linking.getInitialURL())) pendingTalk.current = true;
        const s = await loadSettings();
        setSettings(s);
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) throw new Error('I need the microphone to hear you, sir. Allow it in Settings > Jarvis.');
        askCalendarPermission();
        const run = await loadWakeModels();
        const j = new Jarvis(run, s, { start: () => stream.start(), stop: () => stream.stop() });
        jarvis.current = j;
        unsub = j.subscribe(setSnap);
        await j.start();
        if (!s.brainUrl || !s.appKey) setShowSettings(true);
        if (pendingTalk.current) {
          pendingTalk.current = false;
          j.tap();
        }
      } catch (e) {
        setBootError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      unsub?.();
      linkSub.remove();
      jarvis.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (s: Settings) => {
    setSettings(s);
    jarvis.current?.updateSettings(s);
    await saveSettings(s);
  };

  const closeSettings = async (s?: Settings) => {
    setShowSettings(false);
    if (s) await save(s);
  };

  const toggleListening = async (on: boolean) => {
    await jarvis.current?.setListening(on);
    await save({ ...settings, listening: on });
  };

  const send = () => {
    jarvis.current?.typed(typed);
    setTyped('');
  };

  const sendDraft = async () => {
    const d = snap.draft;
    if (!d) return;
    if (await SMS.isAvailableAsync()) await SMS.sendSMSAsync(d.phone ? [d.phone] : [], d.body); // opens Messages; you press send
    jarvis.current?.clearDraft();
  };

  const header = (
    <View style={styles.top}>
      <View>
        <Text style={styles.brand}>J.A.R.V.I.S.</Text>
        <Text style={styles.pc}>{snap.pcOnline === null ? ' ' : snap.pcOnline ? '● PC Jarvis online' : '○ PC Jarvis offline'}</Text>
      </View>
      <View style={styles.topRight}>
        <Text style={styles.listenLabel}>{snap.listening ? 'Listening' : 'Off'}</Text>
        <Switch value={snap.listening} onValueChange={toggleListening} trackColor={{ true: '#1E9BFF', false: '#22303d' }} />
        <Pressable onPress={() => setShowSettings(true)} hitSlop={12}><Text style={styles.gear}>⚙︎</Text></Pressable>
      </View>
    </View>
  );
  const orb = (
    <Animated.View style={[styles.center, { opacity: boot, transform: [{ scale: boot.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }]}>
      <Orb phase={snap.phase} level={snap.level} size={orbSize} onPress={() => jarvis.current?.tap()} />
      <Text style={[styles.status, wide && styles.statusWide]}>{bootError || STATUS[snap.phase]}</Text>
      {snap.note ? <Text style={styles.note} numberOfLines={3}>{snap.note}</Text> : null}
    </Animated.View>
  );
  const draft = snap.draft ? (
    <View style={styles.draft}>
      <Text style={styles.draftTitle}>Text to {snap.draft.name || 'someone'}{snap.draft.phone ? ` · ${snap.draft.phone}` : ''}</Text>
      <Text style={styles.draftBody}>{snap.draft.body}</Text>
      <View style={styles.draftRow}>
        <Pressable style={[styles.draftBtn, styles.draftSend]} onPress={sendDraft}><Text style={styles.draftSendText}>Open in Messages</Text></Pressable>
        <Pressable style={styles.draftBtn} onPress={() => jarvis.current?.clearDraft()}><Text style={styles.draftBtnText}>Dismiss</Text></Pressable>
      </View>
    </View>
  ) : null;
  const chat = (
    <FlatList
      style={styles.list}
      contentContainerStyle={{ gap: 10, padding: 16 }}
      data={[...snap.turns].reverse()}
      inverted
      keyExtractor={(t) => `${t.at}-${t.role}`}
      renderItem={({ item }) => (
        <View style={[styles.bubble, item.role === 'you' ? styles.you : styles.him]}>
          <Text style={[item.role === 'you' ? styles.youText : styles.himText, wide && styles.textWide]}>{item.text}</Text>
          {item.offline ? <Text style={styles.offlineTag}>offline</Text> : null}
        </View>
      )}
    />
  );
  const input = (
    <View style={[styles.inputRow, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <TextInput style={styles.input} value={typed} onChangeText={setTyped} placeholder="Or type to Jarvis…" placeholderTextColor="#4b5d70"
        onSubmitEditing={send} returnKeyType="send" />
    </View>
  );

  return (
    <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top + 8, paddingLeft: insets.left, paddingRight: insets.right }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      {header}
      {wide ? (
        <View style={styles.split}>
          <View style={styles.leftPane}>{orb}</View>
          <View style={styles.rightPane}>
            {draft}
            {chat}
            {input}
          </View>
        </View>
      ) : (
        <>
          {orb}
          {draft}
          {chat}
          {input}
        </>
      )}
      <SettingsSheet visible={showSettings} settings={settings} onClose={closeSettings} onClearHistory={() => jarvis.current?.clearConversation()} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#05070d' },
  split: { flex: 1, flexDirection: 'row' },
  leftPane: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 40 },
  rightPane: { flex: 1.15, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: '#1d3448' },
  statusWide: { fontSize: 19 },
  textWide: { fontSize: 17 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brand: { color: '#7fd8ff', fontSize: 18, letterSpacing: 6, fontWeight: '600' },
  pc: { color: '#5f7d93', fontSize: 11, marginTop: 2 },
  listenLabel: { color: '#9fc4dc', fontSize: 13 },
  gear: { color: '#7fd8ff', fontSize: 24, marginLeft: 4 },
  center: { alignItems: 'center', paddingTop: 12, gap: 8 },
  status: { color: '#c9e9ff', fontSize: 16, textAlign: 'center', paddingHorizontal: 30 },
  note: { color: '#6f8aa0', fontSize: 13, textAlign: 'center', paddingHorizontal: 30 },
  list: { flex: 1 },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14 },
  you: { alignSelf: 'flex-end', backgroundColor: '#123049' },
  him: { alignSelf: 'flex-start', backgroundColor: '#0b1320', borderWidth: 1, borderColor: '#1d3448' },
  youText: { color: '#e6f6ff', fontSize: 15 },
  himText: { color: '#a8e4ff', fontSize: 15 },
  offlineTag: { color: '#5f7d93', fontSize: 10, marginTop: 4 },
  draft: { margin: 14, marginBottom: 0, padding: 14, borderRadius: 16, backgroundColor: '#0b1a2a', borderWidth: 1, borderColor: '#2FB6FF55', gap: 8 },
  draftTitle: { color: '#7fd8ff', fontSize: 13, fontWeight: '600' },
  draftBody: { color: '#e6f6ff', fontSize: 15 },
  draftRow: { flexDirection: 'row', gap: 10 },
  draftBtn: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: '#1d3448' },
  draftBtnText: { color: '#9fc4dc' },
  draftSend: { backgroundColor: '#1E9BFF', borderColor: '#1E9BFF' },
  draftSendText: { color: '#fff', fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#1d3448', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, color: '#e6f6ff', backgroundColor: '#0b1320' },
});

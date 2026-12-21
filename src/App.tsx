import { useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { requestRecordingPermissionsAsync, useAudioStream } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Linking from 'expo-linking';
import * as SMS from 'expo-sms';
import * as Battery from 'expo-battery';
import { Jarvis, SOUNDS, type Snapshot } from './engine/jarvis';
import { loadWakeModels } from './engine/models';
import { loadSettings, saveSettings, DEFAULTS, type Settings } from './engine/settings';
import { askCalendarPermission } from './engine/context';
import { askLocationPermission, takePhoto } from './engine/device';
import { askNotificationPermission } from './engine/notify';
import { Orb } from './ui/Orb';
import { SettingsSheet } from './ui/SettingsSheet';
import { Hud } from './ui/Hud';
import { Drive } from './ui/Drive';
import { ListsScreen } from './ui/Lists';
import { OsScreen } from './ui/OsScreen';
import { PcScreen } from './ui/PcScreen';
import { PowerCore } from './ui/Core';

type Tab = 'home' | 'drive' | 'pc' | 'lists' | 'os';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'home', label: 'Jarvis', icon: '◉' },
  { id: 'drive', label: 'Drive', icon: '➤' },
  { id: 'pc', label: 'PC & Cams', icon: '▣' },
  { id: 'lists', label: 'Lists', icon: '☰' },
  { id: 'os', label: 'OS', icon: '⌂' },
];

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

/**
 * Links from Shortcuts, the widget and Control Center:
 * jarvis://talk (listen now), jarvis://home (arrived home), jarvis://health?steps=&sleep=&briefing=1,
 * jarvis://briefing, jarvis://drive, jarvis://hud.
 */
function readLink(url: string | null): { path: string; query: Record<string, string> } | null {
  if (!url || !/^jarvis:/i.test(url)) return null;
  const m = /^jarvis:\/\/([^?#/]*)[^?#]*(?:\?([^#]*))?/i.exec(url);
  if (!m) return null;
  const query: Record<string, string> = {};
  for (const pair of (m[2] || '').split('&')) {
    if (!pair) continue;
    const [k, v = ''] = pair.split('=');
    try {
      query[decodeURIComponent(k).toLowerCase()] = decodeURIComponent(v.replace(/\+/g, ' ')).trim();
    } catch {}
  }
  return { path: m[1].toLowerCase(), query };
}

function JarvisScreen() {
  const jarvis = useRef<Jarvis | null>(null);
  const [snap, setSnap] = useState<Snapshot>({ phase: 'starting', level: 0, turns: [], note: '', listening: true, draft: null, pcOnline: null,
    osLink: null, osLan: null, kit: null, drive: false, photo: null, lowPower: false, translate: false, ringing: false });
  const [tab, setTab] = useState<Tab>('home');
  const [booting, setBooting] = useState(true);
  const [sheet, setSheet] = useState<'history' | 'sounds' | null>(null);
  const [charging, setCharging] = useState(false);
  const [listsKey, setListsKey] = useState(0);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [showSettings, setShowSettings] = useState(false);
  const [typed, setTyped] = useState('');
  const [bootError, setBootError] = useState('');
  const pendingLink = useRef<string | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // iPhone Duo: narrow outer screen when closed, big near-square inner screen when open. Lay out by the space we
  // actually have (it changes live as the phone folds), never by device type.
  const wide = width >= 600 && width / height > 0.75;

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer: (b) => jarvis.current?.onAudio(b.data),
  });

  // Battery: the screen only stays on in drive mode, or on the HUD while charging (night clock). Otherwise it sleeps
  // normally and Jarvis keeps listening in the background.
  useEffect(() => {
    const sub = Battery.addBatteryStateListener(({ batteryState }) =>
      setCharging(batteryState === Battery.BatteryState.CHARGING || batteryState === Battery.BatteryState.FULL));
    Battery.getBatteryStateAsync().then((b) => setCharging(b === Battery.BatteryState.CHARGING || b === Battery.BatteryState.FULL)).catch(() => {});
    return () => sub.remove();
  }, []);
  const awake = tab === 'drive' || (tab === 'home' && charging) || snap.translate;
  useEffect(() => {
    if (awake) activateKeepAwakeAsync('jarvis').catch(() => {});
    else deactivateKeepAwake('jarvis').catch(() => {});
  }, [awake]);

  // Drive tab = drive mode (short answers, listening on).
  useEffect(() => {
    jarvis.current?.setDrive(tab === 'drive');
    if (tab === 'lists') setListsKey((k) => k + 1);
  }, [tab]);

  // A new list change by voice: refresh the Lists tab next time it's shown.
  const lastTurn = snap.turns[snap.turns.length - 1]?.at;
  useEffect(() => {
    if (tab === 'lists') setListsKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastTurn]);

  const handleLink = (url: string | null) => {
    const l = readLink(url);
    const j = jarvis.current;
    if (!l) return;
    if (!j) {
      pendingLink.current = url;
      return;
    }
    if (l.path === 'talk' || l.path === 'listen' || l.path === '') {
      setTab((t) => (t === 'drive' ? t : 'home'));
      j.tap();
    } else if (l.path === 'home') j.arrivedHome();
    else if (l.path === 'health') j.healthFromShortcut(l.query, l.query.briefing === '1' || l.query.briefing === 'true');
    else if (l.path === 'briefing') j.healthFromShortcut(l.query, true);
    else if (l.path === 'drive') setTab('drive');
    else if (l.path === 'hud') setTab('home');
  };

  useEffect(() => {
    let unsub: (() => void) | undefined;
    const linkSub = Linking.addEventListener('url', ({ url }) => handleLink(url));
    (async () => {
      try {
        pendingLink.current = await Linking.getInitialURL();
        const s = await loadSettings();
        setSettings(s);
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) throw new Error('I need the microphone to hear you, sir. Allow it in Settings > Jarvis.');
        await askCalendarPermission();
        await askNotificationPermission();
        askLocationPermission();
        const run = await loadWakeModels();
        const j = new Jarvis(run, s, { start: () => stream.start(), stop: () => stream.stop() });
        jarvis.current = j;
        unsub = j.subscribe(setSnap);
        await j.start();
        if (!s.brainUrl || !s.appKey) setShowSettings(true);
        if (pendingLink.current) {
          const url = pendingLink.current;
          pendingLink.current = null;
          handleLink(url);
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

  const camera = async () => {
    try {
      const p = await takePhoto();
      if (p) await jarvis.current?.attachPhoto(p);
    } catch (e) {
      setBootError(e instanceof Error ? e.message : String(e));
      setTimeout(() => setBootError(''), 5000);
    }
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
        <Text style={styles.pc}>{snap.pcOnline === null ? ' ' : snap.pcOnline ? '● PC Jarvis online' : '○ PC Jarvis offline'}{snap.lowPower ? '  · Low Power' : ''}</Text>
      </View>
      <View style={styles.topRight}>
        <Text style={styles.listenLabel}>{snap.listening ? 'Listening' : 'Off'}</Text>
        <Switch value={snap.listening} onValueChange={toggleListening} trackColor={{ true: '#1E9BFF', false: '#22303d' }} />
        <Pressable onPress={() => setShowSettings(true)} hitSlop={12}><Text style={styles.gear}>⚙︎</Text></Pressable>
      </View>
    </View>
  );
  const status = (
    <View style={styles.center}>
      <Text style={[styles.status, wide && styles.statusWide]}>{bootError || (snap.translate && snap.phase === 'idle' ? 'Translator on: speak English or Spanish' : STATUS[snap.phase])}</Text>
      {snap.note ? <Text style={styles.note} numberOfLines={2}>{snap.note}</Text> : null}
    </View>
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
  const lastYou = [...snap.turns].reverse().find((t) => t.role === 'you');
  const lastHim = [...snap.turns].reverse().find((t) => t.role === 'jarvis');
  const last = lastHim || lastYou ? (
    <Pressable style={styles.last} onPress={() => setSheet('history')}>
      {lastYou ? <Text style={styles.lastYou} numberOfLines={1}>You: {lastYou.text}</Text> : null}
      {lastHim ? <Text style={styles.lastHim} numberOfLines={wide ? 6 : 3}>{lastHim.text}</Text> : null}
      <Text style={styles.lastMore}>Tap for history</Text>
    </Pressable>
  ) : null;
  const photo = snap.photo ? (
    <View style={styles.photoRow}>
      <Text style={styles.photoText}>📷 Photo attached: ask about it for the next 3 minutes</Text>
      <Pressable onPress={() => jarvis.current?.clearPhoto()} hitSlop={10}><Text style={styles.photoX}>✕</Text></Pressable>
    </View>
  ) : null;
  const chips = (
    <View style={styles.chips}>
      <Chip label="🔥 Pep talk" onPress={() => jarvis.current?.pepTalk()} />
      <Chip label={snap.translate ? '🇪🇸 Translator ON' : '🇪🇸 Translate'} on={snap.translate} onPress={() => jarvis.current?.setTranslate(!snap.translate)} />
      <Chip label="🔊 Sounds" onPress={() => setSheet('sounds')} />
    </View>
  );
  const input = (
    <View style={styles.inputRow}>
      <Pressable style={styles.camBtn} onPress={camera} hitSlop={6} accessibilityLabel="Show Jarvis something with the camera">
        <Text style={styles.camIcon}>📷</Text>
      </Pressable>
      <TextInput style={styles.input} value={typed} onChangeText={setTyped} placeholder="Type to Jarvis…" placeholderTextColor="#4b5d70"
        onSubmitEditing={send} returnKeyType="send" />
    </View>
  );
  const home = (
    <Hud brainUrl={settings.brainUrl} kit={snap.kit} pcOnline={snap.pcOnline} dim={charging && new Date().getHours() >= 22}
      orb={(size) => <Orb phase={snap.phase} level={snap.level} size={size} onPress={() => jarvis.current?.tap()} />}
      status={status}
      below={<View style={{ flex: 1, justifyContent: 'flex-end' }}>{draft}{last}{photo}{chips}{input}</View>} />
  );
  const tabs = (
    <View style={[styles.tabs, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {TABS.map((t) => (
        <Pressable key={t.id} style={styles.tab} onPress={() => setTab(t.id)} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }}>
          <Text style={[styles.tabIcon, tab === t.id && styles.tabOn]}>{t.icon}</Text>
          <Text style={[styles.tabLabel, tab === t.id && styles.tabOn]}>{t.label}</Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top + 8, paddingLeft: insets.left, paddingRight: insets.right }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      {header}
      <View style={{ flex: 1 }}>
        {tab === 'home' && home}
        {tab === 'drive' && <Drive snap={snap} onTalk={() => jarvis.current?.tap()} onAsk={(t) => jarvis.current?.typed(t)} onExit={() => setTab('home')} />}
        {tab === 'pc' && <PcScreen brainUrl={settings.brainUrl} appKey={settings.appKey} pcOnline={snap.pcOnline}
          busy={snap.phase === 'thinking'} onCommand={(c) => jarvis.current?.runPc(c)} />}
        {tab === 'lists' && <ListsScreen brainUrl={settings.brainUrl} appKey={settings.appKey} refreshKey={listsKey} />}
        {tab === 'os' && <OsScreen links={[snap.osLink, snap.osLan]} pcOnline={snap.pcOnline} />}
      </View>
      {tab !== 'home' && snap.draft ? draft : null}
      {tabs}

      <Modal visible={sheet === 'history'} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSheet(null)}>
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>Conversation</Text>
            <Pressable onPress={() => setSheet(null)} hitSlop={10}><Text style={styles.done}>Done</Text></Pressable>
          </View>
          <FlatList
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 10, padding: 16 }}
            data={[...snap.turns].reverse()}
            inverted
            keyExtractor={(t) => `${t.at}-${t.role}`}
            renderItem={({ item }) => (
              <View style={[styles.bubble, item.role === 'you' ? styles.you : styles.him]}>
                <Text style={item.role === 'you' ? styles.youText : styles.himText}>{item.text}</Text>
                {item.offline ? <Text style={styles.offlineTag}>offline</Text> : null}
              </View>
            )}
          />
        </View>
      </Modal>

      <Modal visible={sheet === 'sounds'} animationType="slide" presentationStyle="formSheet" onRequestClose={() => setSheet(null)}>
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>Soundboard</Text>
            <Pressable onPress={() => setSheet(null)} hitSlop={10}><Text style={styles.done}>Done</Text></Pressable>
          </View>
          <View style={styles.soundGrid}>
            {(Object.keys(SOUNDS) as (keyof typeof SOUNDS)[]).map((n) => (
              <Pressable key={n} style={({ pressed }) => [styles.soundBtn, pressed && { opacity: 0.6 }]} onPress={() => jarvis.current?.playSound(n)}>
                <Text style={styles.soundText}>{n}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>

      {snap.ringing ? (
        <View style={styles.ringing}>
          <Text style={styles.ringTitle}>📱 Here I am!</Text>
          <Pressable style={styles.ringBtn} onPress={() => jarvis.current?.stopRinging()}><Text style={styles.ringBtnText}>Found it</Text></Pressable>
        </View>
      ) : null}

      <SettingsSheet visible={showSettings} settings={settings} onClose={closeSettings} onClearHistory={() => jarvis.current?.clearConversation()} />
      {booting ? <PowerCore size={Math.min(width, height) * 0.6} onDone={() => setBooting(false)} /> : null}
    </KeyboardAvoidingView>
  );
}

function Chip({ label, onPress, on }: { label: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && { opacity: 0.6 }]}>
      <Text style={[styles.chipText, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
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
  last: { marginHorizontal: 12, marginTop: 8, padding: 10, borderRadius: 14, backgroundColor: '#0b1320', borderWidth: 1, borderColor: '#1d3448', gap: 3 },
  lastYou: { color: '#7d97ab', fontSize: 12 },
  lastHim: { color: '#a8e4ff', fontSize: 15 },
  lastMore: { color: '#3f6680', fontSize: 10, alignSelf: 'flex-end' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  chip: { borderWidth: 1, borderColor: '#1d3448', borderRadius: 16, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: '#0b1320' },
  chipOn: { backgroundColor: '#1E9BFF', borderColor: '#1E9BFF' },
  chipText: { color: '#9fc4dc', fontSize: 13 },
  sheet: { flex: 1, backgroundColor: '#070b13', paddingTop: 16 },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingBottom: 8 },
  sheetTitle: { color: '#e6f6ff', fontSize: 22, fontWeight: '700' },
  done: { color: '#3cc8ff', fontSize: 17, fontWeight: '600' },
  soundGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 20 },
  soundBtn: { flexBasis: '46%', flexGrow: 1, height: 84, borderRadius: 18, borderWidth: 1, borderColor: '#2FB6FF66', backgroundColor: '#0b1a2a', alignItems: 'center', justifyContent: 'center' },
  soundText: { color: '#c9f0ff', fontSize: 16, fontWeight: '700' },
  ringing: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#05070dee', alignItems: 'center', justifyContent: 'center', gap: 24, zIndex: 40 },
  ringTitle: { color: '#e6f6ff', fontSize: 34, fontWeight: '800' },
  ringBtn: { backgroundColor: '#1E9BFF', borderRadius: 30, paddingHorizontal: 40, paddingVertical: 18 },
  ringBtnText: { color: '#fff', fontSize: 22, fontWeight: '700' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  camBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: '#1d3448', alignItems: 'center', justifyContent: 'center', backgroundColor: '#0b1320' },
  camIcon: { fontSize: 20 },
  photoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 8, padding: 10, borderRadius: 12, backgroundColor: '#0b1a2a', borderWidth: 1, borderColor: '#2FB6FF44' },
  photoText: { color: '#a8e4ff', fontSize: 13, flex: 1 },
  photoX: { color: '#7fd8ff', fontSize: 16, paddingLeft: 10 },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#1d3448', paddingTop: 6, backgroundColor: '#060a12' },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 2 },
  tabIcon: { color: '#4f6b80', fontSize: 18 },
  tabLabel: { color: '#4f6b80', fontSize: 11 },
  tabOn: { color: '#7fd8ff' },
  input: { flex: 1, borderWidth: 1, borderColor: '#1d3448', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, color: '#e6f6ff', backgroundColor: '#0b1320' },
});

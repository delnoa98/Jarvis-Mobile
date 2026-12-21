import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { Settings } from '../engine/settings';

export function SettingsSheet({ visible, settings, onClose, onClearHistory }: { visible: boolean; settings: Settings; onClose: (s?: Settings) => void; onClearHistory: () => void }) {
  const [s, setS] = useState(settings);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onShow={() => setS(settings)} onRequestClose={() => onClose()}>
      <ScrollView style={styles.sheet} contentContainerStyle={{ padding: 22, gap: 18 }} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.title}>Settings</Text>
          <Pressable onPress={() => onClose(s)}><Text style={styles.done}>Done</Text></Pressable>
        </View>

        <Text style={styles.label}>Brain address</Text>
        <TextInput style={styles.input} value={s.brainUrl} onChangeText={(v) => set('brainUrl', v.trim())} autoCapitalize="none" autoCorrect={false}
          placeholder="https://jarvis-mobile.yourname.workers.dev" placeholderTextColor="#4b5d70" keyboardType="url" />

        <Text style={styles.label}>Brain key (the APP_KEY you set on the Worker)</Text>
        <TextInput style={styles.input} value={s.appKey} onChangeText={(v) => set('appKey', v.trim())} autoCapitalize="none" autoCorrect={false}
          secureTextEntry placeholder="Type it here, never in a chat" placeholderTextColor="#4b5d70" />

        <Dial label="Sarcasm" value={s.sarcasm} onChange={(v) => set('sarcasm', v)} />
        <Dial label="Humour" value={s.humour} onChange={(v) => set('humour', v)} />

        <Dial label="Wake sensitivity" value={Math.round((1 - s.wakeThreshold) * 100)} step={10}
          onChange={(v) => set('wakeThreshold', Math.min(0.9, Math.max(0.2, 1 - v / 100)))} hint="Higher hears you from farther away but wakes by mistake more." />

        <View style={styles.row}>
          <Text style={styles.label}>Double clap wakes Jarvis</Text>
          <Switch value={s.clapWake} onValueChange={(v) => set('clapWake', v)} />
        </View>
        <Text style={styles.hint}>Triple clap turns listening off. Keep Jarvis open in the background (don't swipe him away) so he can hear you.</Text>

        <Text style={styles.section}>Action Button and Siri</Text>
        <Text style={styles.hint}>
          1. Open the Shortcuts app, tap +, add the action "Open URLs" and type jarvis://talk{'\n'}
          2. Name the shortcut "Jarvis".{'\n'}
          3. Settings → Action Button → Shortcut → Jarvis.{'\n'}
          Now one press, or "Hey Siri, Jarvis", opens him already listening.
        </Text>

        <Text style={styles.section}>Arrive home</Text>
        <Text style={styles.hint}>
          Shortcuts app → Automation → + → Arrive → pick Home → "Run Immediately" → action "Open URLs" → jarvis://home{'\n'}
          When you get home he turns the lights on through PC Jarvis and gives you a quick recap.
        </Text>

        <Text style={styles.section}>Health in your morning briefing</Text>
        <Text style={styles.hint}>
          Shortcuts app → Automation → + → Time of Day (7:00 AM, daily) → "Run Immediately", then add these actions:{'\n'}
          1. "Find Health Samples": Steps, Start Date is Today. Then "Calculate Statistics": Sum.{'\n'}
          2. "Find Health Samples": Sleep, Start Date is in the last 1 day. Then "Calculate Statistics": Sum (hours).{'\n'}
          3. "Open URLs": jarvis://health?briefing=1&steps=[Steps sum]&sleep=[Sleep sum]{'\n'}
          He'll greet you with weather, appointments, follow-ups, your pay week and your health numbers. Leave out briefing=1 to just send the numbers.
        </Text>

        <Text style={styles.section}>Widget, Control Center and StandBy</Text>
        <Text style={styles.hint}>
          Home Screen: hold an empty spot → Edit → Add Widget → Jarvis. Tap it to talk.{'\n'}
          Control Center: swipe down → hold → Add a Control → Jarvis.{'\n'}
          StandBy: charge the phone on its side, locked; swipe to the widgets and add Jarvis.
        </Text>

        <Text style={styles.section}>Lock Screen: next appointment</Text>
        <Text style={styles.hint}>Hold the Lock Screen → Customize → Lock Screen → tap the widget area → Jarvis. It shows your next appointment from your calendar.</Text>

        <Text style={styles.section}>Find my phone</Text>
        <Text style={styles.hint}>Say "Jarvis, find my phone" to PC Jarvis and this phone rings loudly, even on silent. It works while Jarvis is open in the background with Listening on.</Text>

        <Text style={styles.section}>After an appointment</Text>
        <Text style={styles.hint}>Say "Notes for the Garza quote: liked the grey flake, call back Friday". He tidies them up and saves them to that quote in your TSR kit.</Text>

        <Text style={styles.section}>Battery</Text>
        <Text style={styles.hint}>
          Turn the Listening switch off when you don't need "Hey Jarvis": the microphone, Dynamic Island and background work all stop. You can still tap him or use the Action Button. In Low Power Mode he checks in less often.
        </Text>

        <Text style={styles.section}>Home and PC</Text>
        <Text style={styles.hint}>Lights, Fire TV, Blink alerts and PC commands go through PC Jarvis on your gaming PC, so it needs to be on with the phone link set up.</Text>

        <Pressable style={styles.danger} onPress={onClearHistory}><Text style={styles.dangerText}>Clear conversation history</Text></Pressable>
      </ScrollView>
    </Modal>
  );
}

function Dial({ label, value, onChange, step = 10, hint }: { label: string; value: number; onChange: (v: number) => void; step?: number; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.row}>
        <Text style={styles.label}>{label}</Text>
        <View style={styles.row}>
          <Pressable style={styles.btn} onPress={() => onChange(Math.max(0, value - step))}><Text style={styles.btnText}>−</Text></Pressable>
          <Text style={styles.value}>{value}%</Text>
          <Pressable style={styles.btn} onPress={() => onChange(Math.min(100, value + step))}><Text style={styles.btnText}>+</Text></Pressable>
        </View>
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: '#070b13' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: '#e6f6ff', fontSize: 26, fontWeight: '700' },
  done: { color: '#3cc8ff', fontSize: 17, fontWeight: '600' },
  label: { color: '#b9d7ea', fontSize: 15 },
  hint: { color: '#6f8aa0', fontSize: 13 },
  input: { borderWidth: 1, borderColor: '#1d3448', borderRadius: 12, padding: 12, color: '#e6f6ff', fontSize: 15, backgroundColor: '#0b1320' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: '#1d3448', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#3cc8ff', fontSize: 20 },
  value: { color: '#e6f6ff', width: 48, textAlign: 'center', fontVariant: ['tabular-nums'] },
  section: { color: '#7fd8ff', fontSize: 16, fontWeight: '600', marginTop: 8 },
  danger: { marginTop: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#5a2a2a', alignItems: 'center' },
  dangerText: { color: '#ff8a8a' },
});

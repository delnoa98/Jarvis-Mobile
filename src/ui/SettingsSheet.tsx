import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { Settings } from '../engine/settings';

export function SettingsSheet({ visible, settings, onClose }: { visible: boolean; settings: Settings; onClose: (s?: Settings) => void }) {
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
        <Text style={styles.hint}>Triple clap stops or starts his listening. Keep Jarvis open in the background (don't swipe him away) so he can hear you.</Text>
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
});

/**
 * The PC tab: Blink camera tiles (the latest motion snapshots PC Jarvis sent) and a remote for the PC: lock, sleep,
 * status and temperatures, the trading bot and the lights. Battery: tiles load only while this tab is open
 * (and refresh every 2 minutes).
 */
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

type Shot = { id: number; text: string; created: number; image: string | null };

const REMOTE: { label: string; command: string }[] = [
  { label: 'PC status & temps', command: 'How is the PC doing? Give me the CPU and GPU temperatures and usage.' },
  { label: 'Trading bot', command: "How's the trading bot doing today?" },
  { label: 'Lock PC', command: 'Lock the PC' },
  { label: 'Sleep PC', command: 'Put the PC to sleep' },
  { label: 'Lights on', command: 'Turn on the lights' },
  { label: 'Lights off', command: 'Turn off the lights' },
  { label: 'Laundry status', command: 'Is the washer or dryer running?' },
  { label: 'Any motion today?', command: 'Any motion on the cameras today?' },
];

export function PcScreen({ brainUrl, appKey, pcOnline, onCommand, busy }: {
  brainUrl: string; appKey: string; pcOnline: boolean | null; onCommand: (c: string) => void; busy: boolean;
}) {
  const { width } = useWindowDimensions();
  const cols = width >= 600 ? 3 : 2;
  const [shots, setShots] = useState<Shot[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<Shot | null>(null);

  const load = useCallback(async () => {
    if (!brainUrl || !appKey) return;
    setLoading(true);
    try {
      const r = await fetch(`${brainUrl.replace(/\/$/, '')}/cams`, { headers: { authorization: `Bearer ${appKey}` } });
      if (r.ok) setShots((await r.json()).shots || []);
    } catch {} finally {
      setLoading(false);
    }
  }, [brainUrl, appKey]);

  useEffect(() => {
    load();
    const t = setInterval(load, 120000);
    return () => clearInterval(t);
  }, [load]);

  const ago = (ms: number) => {
    const m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.wrap}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#2FB6FF" />}>
      <Text style={styles.section}>REMOTE {pcOnline === false ? '· PC JARVIS OFFLINE' : ''}</Text>
      <View style={styles.grid}>
        {REMOTE.map((r) => (
          <Pressable key={r.label} disabled={busy} onPress={() => onCommand(r.command)}
            style={({ pressed }) => [styles.btn, { flexBasis: `${100 / cols - 3}%` }, (pressed || busy) && { opacity: 0.55 }]}>
            <Text style={styles.btnText}>{r.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.section}>CAMERAS</Text>
      {open ? (
        <Pressable onPress={() => setOpen(null)} style={styles.big}>
          {open.image ? <Image source={{ uri: `data:image/jpeg;base64,${open.image}` }} style={styles.bigImg} resizeMode="contain" /> : null}
          <Text style={styles.caption}>{open.text.replace(/^🎥\s*Motion:\s*/, '')} · {ago(open.created)} (tap to close)</Text>
        </Pressable>
      ) : null}
      {!shots.length ? <Text style={styles.hint}>No motion snapshots in the last 3 days. They appear here when a Blink camera sees motion.</Text> : null}
      <View style={styles.grid}>
        {shots.map((s) => (
          <Pressable key={s.id} onPress={() => setOpen(s)} style={[styles.tile, { flexBasis: `${100 / cols - 3}%` }]}>
            {s.image ? <Image source={{ uri: `data:image/jpeg;base64,${s.image}` }} style={styles.tileImg} /> : <View style={[styles.tileImg, styles.noImg]}><Text style={styles.hint}>No picture</Text></View>}
            <Text style={styles.caption} numberOfLines={1}>{s.text.replace(/^🎥\s*Motion:\s*/, '')}</Text>
            <Text style={styles.when}>{ago(s.created)}</Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 14, gap: 10 },
  section: { color: '#4f86a8', letterSpacing: 3, fontSize: 11, marginTop: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: { flexGrow: 1, minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: '#1d3448', backgroundColor: '#0b1320', alignItems: 'center', justifyContent: 'center', padding: 8 },
  btnText: { color: '#c9f0ff', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  tile: { flexGrow: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: '#0b1320', borderWidth: 1, borderColor: '#1d3448' },
  tileImg: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#070b13' },
  noImg: { alignItems: 'center', justifyContent: 'center' },
  caption: { color: '#c9f0ff', fontSize: 12, paddingHorizontal: 8, paddingTop: 5 },
  when: { color: '#6f8aa0', fontSize: 11, paddingHorizontal: 8, paddingBottom: 6 },
  big: { borderRadius: 14, overflow: 'hidden', backgroundColor: '#000', paddingBottom: 8 },
  bigImg: { width: '100%', aspectRatio: 16 / 9 },
  hint: { color: '#6f8aa0', fontSize: 13 },
});

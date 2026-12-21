/**
 * The Iron Man HUD: time, weather, PC status, the pay week, follow-ups and your next appointment around slowly
 * turning rings. Laid on its side while charging it doubles as a night clock (the screen stays on only then).
 * Battery: the rings turn on the native driver (no JavaScript per frame) and the numbers refresh every 30 s.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { nextAppointment } from '../engine/context';
import type { Kit } from '../engine/notify';

type Glance = { weather: { temp: number; sky: string; high: number; low: number } | null; pc: boolean };

export function Hud({ brainUrl, kit, pcOnline, onTalk, dim }: { brainUrl: string; kit: Kit | null; pcOnline: boolean | null; onTalk: () => void; dim: boolean }) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(width, height) * (width > height ? 0.78 : 0.86);
  const [now, setNow] = useState(new Date());
  const [glance, setGlance] = useState<Glance | null>(null);
  const [appt, setAppt] = useState<{ title: string; when: string; location: string } | null>(null);
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 60000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setNow(new Date());
      setAppt(await nextAppointment());
      if (brainUrl) {
        try {
          const r = await fetch(`${brainUrl.replace(/\/$/, '')}/glance`);
          if (r.ok && alive) setGlance(await r.json());
        } catch {}
      }
    };
    load();
    const clock = setInterval(() => setNow(new Date()), 30000);
    const data = setInterval(load, 10 * 60000);
    return () => {
      alive = false;
      clearInterval(clock);
      clearInterval(data);
    };
  }, [brainUrl]);

  const rot = (turns: number) => ({ transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${360 * turns}deg`] }) }] });
  const ring = (k: number, color: string, dash: boolean, turns: number) => (
    <Animated.View style={[styles.ring, rot(turns), {
      width: size * k, height: size * k, borderRadius: (size * k) / 2, borderColor: color, borderStyle: dash ? 'dashed' : 'solid',
      borderTopColor: dash ? color : 'transparent',
    }]} />
  );
  const w = glance?.weather;
  const pc = glance?.pc ?? pcOnline;
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/, '');
  const ampm = now.getHours() < 12 ? 'AM' : 'PM';

  return (
    <View style={[styles.wrap, dim && { opacity: 0.55 }]}>
      <Pressable onPress={onTalk} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {ring(1, '#1E9BFF55', true, 1)}
        {ring(0.86, '#2FB6FF', false, -2)}
        {ring(0.74, '#7FD8FF44', true, 3)}
        {ring(0.62, '#2FB6FF88', false, -1)}
        <Text style={[styles.time, { fontSize: size * 0.17 }]}>{time}<Text style={styles.ampm}> {ampm}</Text></Text>
        <Text style={styles.date}>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}</Text>
        {w ? <Text style={styles.weather}>{w.temp}°  {w.sky.toUpperCase()}  ·  H {w.high}°  L {w.low}°</Text> : null}
      </Pressable>
      <View style={[styles.panels, width > height && styles.panelsWide]}>
        <Panel label="PAY WEEK" value={kit ? `${kit.sold} sold · $${kit.total.toLocaleString('en-US')}` : '—'} />
        <Panel label="FOLLOW-UPS" value={kit ? (kit.due.length ? `${kit.due.length} due · ${kit.due[0]}` : 'All caught up') : '—'} />
        <Panel label="NEXT" value={appt ? `${appt.when} · ${appt.title}` : 'Nothing booked'} />
        <Panel label="PC JARVIS" value={pc === null || pc === undefined ? '—' : pc ? 'Online' : 'Offline'} ok={Boolean(pc)} />
      </View>
    </View>
  );
}

function Panel({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelLabel}>{label}</Text>
      <Text style={[styles.panelValue, ok === false && { color: '#ff8a8a' }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 },
  ring: { position: 'absolute', borderWidth: 2 },
  time: { color: '#c9f0ff', fontWeight: '200', letterSpacing: 2, fontVariant: ['tabular-nums'] },
  ampm: { fontSize: 18, color: '#7fd8ff' },
  date: { color: '#7fd8ff', letterSpacing: 3, fontSize: 12, marginTop: 4 },
  weather: { color: '#9fc4dc', letterSpacing: 1.5, fontSize: 12, marginTop: 10 },
  panels: { width: '92%', gap: 8 },
  panelsWide: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  panel: { borderWidth: 1, borderColor: '#1d3448', backgroundColor: '#07111dcc', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, minWidth: 200, flexGrow: 1 },
  panelLabel: { color: '#4f86a8', fontSize: 10, letterSpacing: 2 },
  panelValue: { color: '#c9f0ff', fontSize: 15, marginTop: 2 },
});

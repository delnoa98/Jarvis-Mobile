/**
 * Home: the HUD and Jarvis in one screen. Jarvis's orb sits inside slowly turning rings (tap it to talk), with the
 * time, weather, pay week, follow-ups, next appointment and PC status around it, his last answer, quick buttons and a
 * type box with the camera. Battery: rings turn on the native driver; numbers refresh every 30 s / 10 min.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { nextAppointment } from '../engine/context';
import type { Kit } from '../engine/notify';

type Glance = { weather: { temp: number; sky: string; high: number; low: number } | null; pc: boolean };

export function Hud({ brainUrl, kit, pcOnline, dim, orb, status, below }: {
  brainUrl: string; kit: Kit | null; pcOnline: boolean | null; dim: boolean;
  orb: (size: number) => ReactNode; // Jarvis's orb, drawn in the middle of the rings
  status: ReactNode; // what he's doing, under the rings
  below: ReactNode; // last answer, quick buttons and the type box
}) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 600 && width / height > 0.75; // iPhone Duo open
  const ringSize = Math.round(wide ? Math.min(height * 0.5, width * 0.36) : Math.min(width * 0.62, height * 0.28));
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
      const a = await nextAppointment();
      if (alive) setAppt(a);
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
      width: ringSize * k, height: ringSize * k, borderRadius: (ringSize * k) / 2, borderColor: color, borderStyle: dash ? 'dashed' : 'solid',
      borderTopColor: dash ? color : 'transparent',
    }]} />
  );
  const w = glance?.weather;
  const pc = glance?.pc ?? pcOnline;
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  const top = (
    <View style={styles.topLine}>
      <Text style={styles.time}>{time}</Text>
      <Text style={styles.date}>{now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}</Text>
      {w ? <Text style={styles.weather}>{w.temp}° {w.sky.toUpperCase()} · H {w.high}° L {w.low}°</Text> : null}
    </View>
  );
  const rings = (
    <View style={{ width: ringSize, height: ringSize, alignItems: 'center', justifyContent: 'center' }}>
      {ring(1, '#1E9BFF55', true, 1)}
      {ring(0.9, '#2FB6FF', false, -2)}
      {ring(0.8, '#7FD8FF44', true, 3)}
      {orb(Math.round(ringSize * 0.66))}
    </View>
  );
  const panels = (
    <View style={styles.panels}>
      <Panel label="PAY WEEK" value={kit ? `${kit.sold} sold · $${kit.total.toLocaleString('en-US')}` : '—'} />
      <Panel label="FOLLOW-UPS" value={kit ? (kit.due.length ? `${kit.due.length} due · ${kit.due[0]}` : 'All caught up') : '—'} />
      <Panel label="NEXT" value={appt ? `${appt.when} · ${appt.title}` : 'Nothing booked'} />
      <Panel label="PC JARVIS" value={pc === null || pc === undefined ? '—' : pc ? 'Online' : 'Offline'} bad={pc === false} />
    </View>
  );

  if (wide) {
    return (
      <View style={[styles.split, dim && styles.dim]}>
        <View style={styles.left}>{top}{rings}{status}</View>
        <View style={styles.right}>{panels}{below}</View>
      </View>
    );
  }
  return (
    <View style={[{ flex: 1 }, dim && styles.dim]}>
      {top}
      <View style={{ alignItems: 'center' }}>{rings}</View>
      {status}
      {panels}
      {below}
    </View>
  );
}

function Panel({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelLabel}>{label}</Text>
      <Text style={[styles.panelValue, bad && { color: '#ff8a8a' }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { opacity: 0.55 },
  split: { flex: 1, flexDirection: 'row' },
  left: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  right: { flex: 1.1, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: '#1d3448', paddingTop: 10 },
  ring: { position: 'absolute', borderWidth: 2 },
  topLine: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'baseline', gap: 10, paddingVertical: 4 },
  time: { color: '#c9f0ff', fontSize: 20, fontWeight: '300', fontVariant: ['tabular-nums'] },
  date: { color: '#7fd8ff', letterSpacing: 2, fontSize: 11 },
  weather: { color: '#9fc4dc', letterSpacing: 1, fontSize: 11 },
  panels: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 12, paddingTop: 6 },
  panel: { borderWidth: 1, borderColor: '#1d3448', backgroundColor: '#07111dcc', borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10, flexBasis: '47%', flexGrow: 1 },
  panelLabel: { color: '#4f86a8', fontSize: 9, letterSpacing: 2 },
  panelValue: { color: '#c9f0ff', fontSize: 13, marginTop: 1 },
});

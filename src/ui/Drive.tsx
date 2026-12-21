/**
 * Driving mode: huge buttons you can hit without looking long, his last answer in big type, answers kept to one
 * sentence (the brain is told you're driving), and listening kept on so "Hey Jarvis" works hands-free.
 */
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Snapshot } from '../engine/jarvis';

export function Drive({ snap, onTalk, onAsk, onExit }: { snap: Snapshot; onTalk: () => void; onAsk: (text: string) => void; onExit: () => void }) {
  const { width, height } = useWindowDimensions();
  const wide = width > height;
  const last = [...snap.turns].reverse().find((t) => t.role === 'jarvis');
  const busy = snap.phase === 'thinking';
  const label = snap.phase === 'recording' ? 'LISTENING…' : busy ? 'THINKING…' : snap.phase === 'speaking' ? 'TAP TO STOP' : 'TALK';
  return (
    <View style={[styles.wrap, wide && { flexDirection: 'row' }]}>
      <Pressable style={({ pressed }) => [styles.talk, wide ? { flex: 1.2 } : { flex: 1 }, pressed && { opacity: 0.7 },
        snap.phase === 'recording' && { backgroundColor: '#0d6fd1' }]} onPress={onTalk}>
        <Text style={styles.talkText}>{label}</Text>
        {last ? <Text style={styles.last} numberOfLines={4}>{last.text}</Text> : null}
      </Pressable>
      <View style={[styles.side, wide && { flex: 1 }]}>
        <Big text="What's next?" onPress={() => onAsk("What's my next appointment?")} />
        <Big text="Directions" onPress={() => onAsk('Directions to my next appointment')} />
        <Big text="Lights on" onPress={() => onAsk('Turn on the lights')} />
        <Big text="Exit drive mode" onPress={onExit} quiet />
      </View>
    </View>
  );
}

function Big({ text, onPress, quiet }: { text: string; onPress: () => void; quiet?: boolean }) {
  return (
    <Pressable style={({ pressed }) => [styles.big, quiet && styles.quiet, pressed && { opacity: 0.6 }]} onPress={onPress}>
      <Text style={[styles.bigText, quiet && { color: '#9fc4dc', fontSize: 18 }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 14, gap: 12 },
  talk: { borderRadius: 28, backgroundColor: '#0b2a47', borderWidth: 2, borderColor: '#2FB6FF', alignItems: 'center', justifyContent: 'center', padding: 20, gap: 16 },
  talkText: { color: '#e6f6ff', fontSize: 44, fontWeight: '800', letterSpacing: 4 },
  last: { color: '#a8e4ff', fontSize: 20, textAlign: 'center' },
  side: { gap: 12 },
  big: { minHeight: 76, borderRadius: 20, backgroundColor: '#0b1a2a', borderWidth: 1, borderColor: '#1d3448', alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  quiet: { minHeight: 56, flexGrow: 0, backgroundColor: 'transparent' },
  bigText: { color: '#c9f0ff', fontSize: 24, fontWeight: '700' },
});

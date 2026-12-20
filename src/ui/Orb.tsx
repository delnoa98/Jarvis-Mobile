/** PC Jarvis's island orb animation (his 12x10 sprite sheet), glowing with the microphone level. */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, View } from 'react-native';
import type { Phase } from '../engine/jarvis';

const SHEET = require('../../assets/ui/orb_sheet.png');
const COLS = 12;
const ROWS = 10;
const CELL = 96;

const FPS: Record<Phase, number> = { starting: 8, idle: 14, recording: 30, thinking: 40, speaking: 26, muted: 0, error: 6 };

export function Orb({ phase, level, size = 240, onPress }: { phase: Phase; level: number; size?: number; onPress?: () => void }) {
  const [frame, setFrame] = useState(0);
  const glow = useRef(new Animated.Value(0)).current;
  const scale = size / CELL;

  useEffect(() => {
    const fps = FPS[phase];
    if (!fps) return;
    const t = setInterval(() => setFrame((f) => (f + 1) % (COLS * ROWS)), 1000 / fps);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    const target = phase === 'recording' ? Math.min(1, level / 4000) : phase === 'speaking' ? 0.6 : phase === 'thinking' ? 0.4 : 0.15;
    Animated.timing(glow, { toValue: target, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [level, phase, glow]);

  const col = frame % COLS;
  const row = Math.floor(frame / COLS);
  const dim = phase === 'muted' || phase === 'error';

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Talk to Jarvis">
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View
          style={[
            styles.halo,
            { width: size * 1.1, height: size * 1.1, borderRadius: size, opacity: glow, transform: [{ scale: Animated.add(1, Animated.multiply(glow, 0.25)) }] },
          ]}
        />
        <View style={{ width: size, height: size, overflow: 'hidden', borderRadius: size / 2, opacity: dim ? 0.35 : 1 }}>
          <Image
            source={SHEET}
            style={{
              width: CELL * COLS * scale,
              height: CELL * ROWS * scale,
              transform: [{ translateX: -col * CELL * scale }, { translateY: -row * CELL * scale }],
            }}
          />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  halo: { position: 'absolute', backgroundColor: '#1E9BFF', shadowColor: '#3CC8FF', shadowOpacity: 1, shadowRadius: 40 },
});

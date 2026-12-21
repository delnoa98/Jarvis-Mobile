/** Jarvis's orb: PC Jarvis's 720 px hologram, so it stays sharp on iPhone Duo's big inner screen.
 * It turns slowly while he waits, faster while he thinks, and breathes with your voice and his. */
import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import type { Phase } from '../engine/jarvis';

const ORB = require('../../assets/ui/orb_hd.png');
const TURN_MS: Record<Phase, number> = { starting: 20000, idle: 24000, recording: 9000, thinking: 3500, speaking: 12000, muted: 0, error: 0 };

export function Orb({ phase, level, size = 240, onPress }: { phase: Phase; level: number; size?: number; onPress?: () => void }) {
  const spin = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0.15)).current;
  const breathe = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const ms = TURN_MS[phase];
    if (!ms) return;
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [phase, spin]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, { toValue: 1, duration: phase === 'speaking' ? 450 : 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(breathe, { toValue: 0, duration: phase === 'speaking' ? 450 : 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, breathe]);

  useEffect(() => {
    const target = phase === 'recording' ? 0.25 + Math.min(0.75, level / 4000) : phase === 'speaking' ? 0.55 : phase === 'thinking' ? 0.45 : phase === 'muted' || phase === 'error' ? 0 : 0.18;
    Animated.timing(glow, { toValue: target, duration: 120, useNativeDriver: true }).start();
  }, [level, phase, glow]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const scale = breathe.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1.03] });
  const dim = phase === 'muted' || phase === 'error';

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Talk to Jarvis">
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[styles.halo, { width: size * 0.55, height: size * 0.55, borderRadius: size, shadowRadius: size * 0.25, opacity: glow }]} />
        <Animated.Image
          source={ORB}
          resizeMode="contain"
          style={{ width: size, height: size, opacity: dim ? 0.3 : 1, transform: [{ rotate }, { scale }] }}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  halo: { position: 'absolute', backgroundColor: '#1E9BFF', shadowColor: '#3CC8FF', shadowOpacity: 1, shadowOffset: { width: 0, height: 0 } },
});

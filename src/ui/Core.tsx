/**
 * The boot animation: an original glowing power core that spins up, then fades into the app.
 * Battery: runs once at launch, on the native driver, about 2 seconds.
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

export function PowerCore({ size, onDone }: { size: number; onDone: () => void }) {
  const p = useRef(new Animated.Value(0)).current; // 0 → 1 spin-up
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.timing(p, { toValue: 1, duration: 1500, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(fade, { toValue: 0, duration: 450, useNativeDriver: true }),
    ]).start(() => onDone());
  }, [p, fade, onDone]);

  const spin = (turns: number) => ({ transform: [{ rotate: p.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${turns * 360}deg`] }) },
    { scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] });
  const ring = (k: number, w: number, color: string, turns: number, dashed = false) => (
    <Animated.View style={[styles.abs, spin(turns), { width: size * k, height: size * k, borderRadius: (size * k) / 2, borderWidth: w,
      borderColor: color, borderStyle: dashed ? 'dashed' : 'solid', borderLeftColor: dashed ? color : 'transparent' }]} />
  );
  // Eight light cells around the core, lighting up in turn.
  const cells = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const r = size * 0.3;
    return (
      <Animated.View key={i} style={[styles.cell, {
        left: size / 2 + Math.cos(a) * r - size * 0.035, top: size / 2 + Math.sin(a) * r - size * 0.035,
        width: size * 0.07, height: size * 0.07, borderRadius: size * 0.02,
        opacity: p.interpolate({ inputRange: [i / 10, i / 10 + 0.15, 1], outputRange: [0.1, 1, 0.9], extrapolate: 'clamp' }),
      }]} />
    );
  });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.wrap, { opacity: fade }]} pointerEvents="none">
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        {ring(1, 2, '#1E9BFF66', 0.5, true)}
        {ring(0.82, 3, '#2FB6FF', -1)}
        {ring(0.5, 2, '#7FD8FF88', 1.5)}
        {cells}
        <Animated.View style={[styles.glow, { width: size * 0.26, height: size * 0.26, borderRadius: size * 0.13,
          opacity: p, transform: [{ scale: p.interpolate({ inputRange: [0, 0.8, 1], outputRange: [0.3, 1.15, 1] }) }] }]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: '#05070d', alignItems: 'center', justifyContent: 'center', zIndex: 50 },
  abs: { position: 'absolute' },
  cell: { position: 'absolute', backgroundColor: '#7FD8FF', shadowColor: '#2FB6FF', shadowOpacity: 0.9, shadowRadius: 6 },
  glow: { backgroundColor: '#d9f4ff', shadowColor: '#2FB6FF', shadowOpacity: 1, shadowRadius: 30 },
});

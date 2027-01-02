import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, AppState, Easing, StyleSheet, useAnimatedValue, View } from 'react-native';

import { useReduceMotion } from './useReduceMotion';
import { colors } from '../theme/tokens';

const dotColors = [colors.primary, '#BADA43', '#FFCA28'];

function subscribeAppState(onChange: () => void) {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
}

function useMotionEnabled() {
  const reduceMotion = useReduceMotion();
  const foreground = useSyncExternalStore(subscribeAppState, () => AppState.currentState === 'active');
  return foreground && !reduceMotion;
}

export function LoadingDots({ compact = false }: { compact?: boolean }) {
  const enabled = useMotionEnabled();
  const phase = useAnimatedValue(0);

  useEffect(() => {
    if (!enabled) return;
    const loop = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    loop.start();
    return () => {
      loop.stop();
      phase.setValue(0);
    };
  }, [enabled, phase]);

  return (
    <View style={[styles.row, compact && { gap: 5 }]} aria-hidden>
      {dotColors.map((backgroundColor, index) => {
        const start = index * 0.2;
        const translateY = phase.interpolate({
          inputRange: [start, start + 0.1, start + 0.2, start + 0.3, start + 0.4],
          outputRange: compact ? [0, -1.5, -2, -1.5, 0] : [0, -4.5, -6, -4.5, 0],
          extrapolate: 'clamp',
        });
        return (
          <Animated.View key={backgroundColor}
            style={[styles.dot, compact && { width: 8, height: 8 }, { backgroundColor, transform: [{ translateY }] }]} />
        );
      })}
    </View>
  );
}

export function CheckBounce({ active, children }: { active: boolean; children: ReactNode }) {
  const enabled = useMotionEnabled();
  const wasActive = useRef(active);
  const progress = useAnimatedValue(0);

  useEffect(() => {
    const selected = active && !wasActive.current;
    wasActive.current = active;
    if (!enabled || !selected) return;
    const bounce = Animated.timing(progress, {
      toValue: 1, duration: 240, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    });
    bounce.start();
    return () => {
      bounce.stop();
      progress.setValue(0);
    };
  }, [active, enabled, progress]);

  const scale = progress.interpolate({
    inputRange: [0, 0.25, 0.4, 0.55, 1],
    outputRange: [1, 1.08, 1.1, 1.08, 1],
  });
  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignSelf: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8 },
});

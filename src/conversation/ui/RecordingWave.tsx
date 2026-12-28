import { Image } from 'expo-image';
import { useEffect } from 'react';
import { Animated, Easing, StyleSheet, useAnimatedValue } from 'react-native';

import type { VoiceControls } from '../voiceTypes';

const wave = require('./assets/control-wave.svg');
const cycleMs = Math.round(4800 / 0.7);
const tau = 2 * Math.PI;
const inputRange = Array.from({ length: 65 }, (_, i) => i / 64);

// 시안의 둘레 파형을 상단과 오른쪽 중앙에서 표본화한다. 원본 SVG는 그대로 두고
// 두 축에 기본·2배·4배 위상을 적용해 프레임마다 벡터를 다시 그리지 않는다.
function edgeMotion(distance: number) {
  const angle = tau * distance / (372 + 43 * tau);
  return inputRange.map(t => {
    const phase = tau * t;
    const delta = 3.7 + 1.35 * Math.sin(6 * angle - 2 * phase)
      + 0.7 * Math.cos(4 * angle + phase) + 0.45 * Math.sin(9 * angle + 4 * phase);
    return Math.min(6, delta) / 6;
  });
}
const top = edgeMotion(74);
const right = edgeMotion(148 + 43 * Math.PI / 2 + 19);

type Props = { voice: VoiceControls; scale: number; reduceMotion: boolean };

export function RecordingWave({ voice, scale, reduceMotion }: Props) {
  const subscribe = !reduceMotion && voice.phase === 'recording' ? voice.subscribeMetering : undefined;
  const level = useAnimatedValue(0);
  const phase = useAnimatedValue(0);

  useEffect(() => {
    if (!subscribe) return;
    let pulse: Animated.CompositeAnimation | undefined;
    const start = performance.now();
    function hide() {
      pulse?.stop();
      pulse = undefined;
      phase.setValue(0);
      level.setValue(0);
    }
    const unsubscribe = subscribe(db => {
      // 녹음기 dBFS 기준. 무음·미지원은 숨기고, -45~-15 dB 구간에서만 크기를 조절한다.
      if (db === undefined || !Number.isFinite(db) || db <= -45 || db > 0) {
        if (pulse) hide();
        return;
      }
      if (!pulse) {
        // 쉼 뒤에는 녹음 경과 시간에 맞는 위상에서 재개한다.
        const elapsed = ((performance.now() - start) % cycleMs) / cycleMs;
        phase.setValue(elapsed);
        pulse = Animated.loop(Animated.timing(phase, {
          toValue: elapsed + 1, duration: cycleMs, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
        }));
        pulse.start();
      }
      Animated.timing(level, {
        toValue: Math.min(1, (db + 45) / 30), duration: 200, easing: Easing.out(Easing.quad),
        useNativeDriver: true, isInteraction: false,
      }).start();
    });
    return () => { unsubscribe(); hide(); };
  }, [level, phase, subscribe]);

  if (!subscribe) return null;
  // 원본이 최대 6px인 상태다. 버튼 중심은 고정하고 원본 크기 안에서만 움직인다.
  const progress = Animated.modulo(phase, 1);
  const extent = (outputRange: number[], min: number) =>
    Animated.multiply(level, progress.interpolate({ inputRange, outputRange }))
      .interpolate({ inputRange: [0, 1], outputRange: [min, 1] });
  return (
    <Animated.View testID="recording-wave" pointerEvents="none" aria-hidden style={{
      position: 'absolute', left: -20 * scale, top: -20 * scale, width: 274 * scale, height: 164 * scale,
      opacity: level.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
      transform: [
        { scaleX: extent(right, 0.96) },
        { scaleY: extent(top, 0.92) },
      ],
    }}>
      <Image source={wave} style={StyleSheet.absoluteFill} contentFit="fill" accessible={false} />
    </Animated.View>
  );
}

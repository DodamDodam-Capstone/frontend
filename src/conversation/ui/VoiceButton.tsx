import { Image as Icon } from 'expo-image';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { LoadingDots } from '../../components/AuthMotion';
import { colors, fonts } from '../../theme/tokens';
import type { TurnRecoveryView, VoiceControls } from '../voiceTypes';

const microphone = require('./assets/microphone.svg');

const labels = {
  idle: '눌러서 말하기', preparing: '준비 중', recording: '멈추고 보내기', stopping: '준비 중',
  ready: '보내기', sending: '보내는 중', pending: '확인 안 됨', blocked: '눌러서 말하기',
};

type Props = {
  voice?: VoiceControls; waitPhase?: TurnRecoveryView['phase']; obscured: boolean;
  loadingReply?: boolean; seconds: number; size: number; scale: number; reduceMotion: boolean;
};

export function VoiceButton({ voice, waitPhase, obscured, loadingReply, seconds, size, scale, reduceMotion }: Props) {
  const ref = useRef<View>(null);
  const phase = loadingReply ? 'preparing' : voice?.phase;
  const recording = phase === 'recording';
  const ready = phase === 'ready';
  const accepted = voice?.phase === 'pending' && voice.pendingKind === 'processing';
  const waiting = phase === 'sending' || accepted || !!waitPhase;
  const limited = seconds > 0 && (phase === 'idle' || ready);
  const enabled = !waiting && !obscured && !limited && (phase === 'idle' || recording || ready);
  const busy = waiting || phase === 'preparing' || phase === 'stopping';
  const label = waitPhase === 'checking' ? '확인하는 중'
    : waitPhase || accepted ? '생각하는 중' : limited ? seconds + '초 후 가능'
    : phase === 'idle' && voice?.rerecord ? '다시 말하기' : phase ? labels[phase] : '준비 중';

  // 자동 정지 때 기존 터치 대상을 교체한다. 뒤늦게 도착하는 이전 버튼의 콜백도 폐기한다.
  const current = useRef(phase);
  useLayoutEffect(() => {
    current.current = enabled ? phase : undefined;
    return () => { current.current = undefined; };
  }, [enabled, phase]);

  // Android는 복원 안내와 버튼 중 한 곳만 읽는다. 준비 단계와 초 단위 갱신은 읽지 않는다.
  const restoreFocus = useRef(false);
  const spoken = !obscured && (recording || waiting || ready || phase === 'pending') && !limited ? label : undefined;
  const announced = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (Platform.OS === 'ios' && spoken && announced.current !== spoken && !restoreFocus.current) {
      AccessibilityInfo.announceForAccessibilityWithOptions(spoken, { queue: false });
    }
    announced.current = spoken;
  }, [spoken]);

  useEffect(() => {
    if (voice?.dialog) restoreFocus.current = true;
    if (!restoreFocus.current || voice?.dialog || phase === 'preparing' || !phase) return;
    const frame = requestAnimationFrame(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
      restoreFocus.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [phase, voice?.dialog]);

  return (
    <Pressable key={ready ? 'send' : 'mic'} ref={ref} disabled={!enabled}
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !enabled, busy }}
      accessibilityLiveRegion={spoken && waitPhase !== 'resuming' ? 'polite' : 'none'}
      onPress={() => { if (enabled && current.current === phase) voice?.onPress(); }}
      style={({ pressed }) => [
        styles.button, { width: size, minHeight: size, gap: (recording ? 16 : waiting ? 15 : 9) * scale },
        enabled && styles.enabled, waiting && styles.waiting, recording && styles.recording, pressed && styles.pressed,
      ]}>
      {recording ? <>
        <View pointerEvents="none" style={[styles.ring, { borderWidth: 8 * scale, inset: -8 * scale }]} />
        <View style={{ width: 29 * scale, height: 29 * scale, borderRadius: 6 * scale, backgroundColor: colors.surfaceWhite }} />
      </> : waiting ? (
        <View aria-hidden style={{ height: 20 * scale, justifyContent: 'center' }}>
          {reduceMotion
            ? <View style={{ flexDirection: 'row', gap: 9 * scale }}>
              {['#59B33F', '#A6D83D', '#FFCE39'].map(backgroundColor => (
                <View key={backgroundColor} style={{ backgroundColor, width: 11 * scale, aspectRatio: 1, borderRadius: 12 }} />
              ))}
            </View>
            : <View style={{ transform: [{ scale: 0.7 * scale }] }}><LoadingDots /></View>}
        </View>
      ) : !ready && (
        <Icon accessible={false} testID="conversation-mic-icon" source={microphone}
          tintColor={enabled ? colors.surfaceWhite : '#72695B'} style={{ width: 49 * scale, height: 49 * scale }} />
      )}
      <AppText style={[styles.label, { color: enabled ? '#173808' : waiting ? '#425332' : '#72695B',
        fontSize: (ready ? 18 : 15) * scale, lineHeight: (ready ? 24 : 18) * scale }]}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { backgroundColor: '#EDE8DE', borderRadius: 150, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 6, paddingHorizontal: 3 },
  label: { fontFamily: fonts.extraBold, textAlign: 'center', letterSpacing: -0.15 },
  enabled: { backgroundColor: colors.primary },
  waiting: { backgroundColor: '#DFEBD3' },
  recording: { backgroundColor: '#81DE2F', experimental_backgroundImage: [{
    type: 'linear-gradient', direction: 'to bottom',
    colorStops: [{ color: '#81DE2F', positions: ['36%'] }, { color: '#D7F8AD', positions: ['100%'] }],
  }] },
  ring: { position: 'absolute', borderColor: '#E2F8C6', borderRadius: 180 },
  pressed: { opacity: 0.8 },
});

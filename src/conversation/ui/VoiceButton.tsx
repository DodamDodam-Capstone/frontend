import { Image as Icon } from 'expo-image';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { AccessibilityInfo, type GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';

import { LoadingDots } from '../../components/AuthMotion';
import type { TurnRecoveryView, VoiceControls } from '../voiceTypes';
import { ActionButton } from './ConversationActions';

const microphone = require('./assets/control-mic.svg');
const mutedMicrophone = require('./assets/microphone.svg');
const send = require('./assets/control-send.svg');

const labels = {
  idle: '눌러서 말하기', preparing: '준비 중', recording: '멈추고 보내기', stopping: '준비 중',
  ready: '보내기', sending: '보내는 중', pending: '확인 안 됨', blocked: '눌러서 말하기',
};

type Props = {
  voice?: VoiceControls; waitPhase?: TurnRecoveryView['phase']; obscured: boolean; hidden: boolean;
  acceptTap: (event: GestureResponderEvent) => boolean;
  loadingReply?: boolean; seconds: number; scale: number; reduceMotion: boolean;
};

export function VoiceButton({ voice, waitPhase, obscured, hidden, acceptTap, loadingReply, seconds, scale, reduceMotion }: Props) {
  const ref = useRef<View>(null);
  const phase = loadingReply ? 'preparing' : voice?.phase;
  const recording = phase === 'recording';
  const ready = phase === 'ready';
  const accepted = voice?.phase === 'pending' && voice.pendingKind === 'processing';
  const waiting = phase === 'sending' || accepted || !!waitPhase;
  const showMic = !hidden && !recording && !waiting && !ready;
  const android = Platform.OS === 'android';
  const iconSize = { width: 52 * scale, height: 52 * scale };
  const limited = seconds > 0 && (phase === 'idle' || ready);
  const enabled = !waiting && !obscured && !limited && (phase === 'idle' || recording || ready);
  const showMainIcon = showMic && (!android || enabled);
  const showOriginal = showMic && !enabled;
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
    if (hidden) {
      restoreFocus.current = false;
      return;
    }
    if (voice?.dialog) restoreFocus.current = true;
    if (!restoreFocus.current || voice?.dialog || phase === 'preparing' || !phase) return;
    const frame = requestAnimationFrame(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
      restoreFocus.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [hidden, phase, voice?.dialog]);

  const onPress = enabled ? (event: GestureResponderEvent) => {
    if (current.current === phase && acceptTap(event)) voice?.onPress();
  } : undefined;
  const live = !!spoken && waitPhase !== 'resuming';
  return <>
    {/* Android의 보내기 SVG는 미리 그리되 자동 정지 전 터치와는 별도 버튼을 쓴다. */}
    {(android || ready) && <ActionButton key="send" scale={scale} hidden={!ready || hidden}
      label={label} buttonRef={ready ? ref : undefined} live={ready && live} onPress={ready ? onPress : undefined}>
      <Icon accessible={false} testID={ready && !hidden ? 'conversation-send-icon' : undefined} source={send} style={iconSize} />
    </ActionButton>}
    {!ready && <ActionButton key="mic" buttonRef={ref} scale={scale} label={label} busy={busy}
      hidden={hidden} live={live} onPress={onPress}>
      {/* Android에서 SVG 색이 남지 않도록 활성·비활성 원본을 각각 미리 준비한다. */}
      <Icon accessible={false} pointerEvents="none" testID={showMainIcon ? 'conversation-mic-icon' : undefined}
        source={microphone} tintColor={android || enabled ? undefined : '#72695B'}
        style={[iconSize, !showMainIcon && styles.hiddenMic]} />
      {android && <Icon accessible={false} pointerEvents="none" testID={showOriginal ? 'conversation-mic-icon' : undefined}
        source={mutedMicrophone} style={[iconSize, !showOriginal && styles.hiddenMic]} />}
      {!hidden && (recording ? (
        <View testID="conversation-stop" style={{ width: 29 * scale, height: 29 * scale, borderRadius: 6 * scale, backgroundColor: '#386526' }} />
      ) : waiting ? (
        <View aria-hidden style={{ height: 20 * scale, justifyContent: 'center' }}>
          {reduceMotion
            ? <View style={{ flexDirection: 'row', gap: 9 * scale }}>
              {['#59B33F', '#A6D83D', '#FFCE39'].map(backgroundColor => (
                <View key={backgroundColor} style={{ backgroundColor, width: 11 * scale, aspectRatio: 1, borderRadius: 12 }} />
              ))}
            </View>
            : <View style={{ transform: [{ scale: 0.7 * scale }] }}><LoadingDots /></View>}
        </View>
      ) : null)}
    </ActionButton>}
  </>;
}

const styles = StyleSheet.create({
  hiddenMic: { position: 'absolute', opacity: 0 },
});

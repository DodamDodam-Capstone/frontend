import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import type { VoiceControls } from '../voiceTypes';

type Kind = NonNullable<VoiceControls['dialog']>;
type Props = Pick<VoiceControls, 'onDismiss' | 'onConfirm'> & { kind: Kind; pending: boolean };
const recordingError = ['녹음하지 못했어요', '마이크를 눌러 다시 말해 주세요.'] as const;
const copy: Record<Kind, readonly [string, string]> = {
  permission: ['마이크를 사용해도 될까요?', '도담이에게 목소리를 들려줄 때만\n마이크를 사용해요.'],
  denied: ['마이크가 꺼져 있어요', '말하려면 마이크를 허용해 주세요.'],
  settings: ['마이크가 꺼져 있어요', '기기 설정에서 마이크를 켜 주세요.'],
  recordingError,
  format: recordingError,
  sendError: ['이야기를 보내지 못했어요', '보내기 버튼을 다시 눌러 주세요.'],
  tooLong: ['이야기가 너무 길어요', '조금씩 나눠서 말해 주세요.'],
  tooLarge: ['녹음 파일이 너무 커요', '조금 짧게 다시 말해 주세요.'],
  network: ['인터넷 연결을 확인해 주세요.', '잠시 후 다시 시도해 주세요.'],
  limited: ['요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.'],
};

export function VoiceFeedback({ kind, pending, onDismiss, onConfirm }: Props) {
  const [title, description] = pending && kind === 'network'
    ? ['도착했는지 확인하지 못했어요', '인터넷 연결을 확인해 주세요.'] : copy[kind];
  const choice = kind === 'permission' || kind === 'settings';
  const label = kind === 'permission' ? '계속' : kind === 'settings' ? '설정 열기' : '확인';
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => back.remove();
  }, [onDismiss]);

  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes"
    onAccessibilityEscape={onDismiss}>
    <FeedbackDialog compact={!choice} title={title} description={description}
      primary={{ label, onPress: onConfirm }}
      secondary={choice ? { label: '다음에', onPress: onDismiss } : undefined} />
  </View>;
}

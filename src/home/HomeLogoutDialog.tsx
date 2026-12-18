import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../components/FeedbackDialog';

const copy = {
  failed: ['로그아웃하지 못했어요', '잠시 후 다시 시도해 주세요.'],
  connection: ['로그아웃하지 못했어요', '인터넷 연결을 확인해 주세요.'],
  limited: ['요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.'],
} as const;

type Props = { kind: keyof typeof copy; onDismiss: () => void };

export function HomeLogoutDialog({ kind, onDismiss }: Props) {
  const [title, description] = copy[kind];
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => back.remove();
  }, [onDismiss]);

  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes"
    onAccessibilityEscape={onDismiss}>
    <FeedbackDialog compact alert title={title} description={description}
      primary={{ label: '확인', onPress: onDismiss }} />
  </View>;
}

import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';

export function ReplyFeedback({ timeout, onDismiss }: { timeout: boolean; onDismiss: () => void }) {
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => back.remove();
  }, [onDismiss]);

  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes"
    onAccessibilityEscape={onDismiss}>
    <FeedbackDialog compact alert title={timeout ? '답변 시간이 지났어요' : '답을 만들지 못했어요'}
      primary={{ label: '확인', onPress: onDismiss }} />
  </View>;
}

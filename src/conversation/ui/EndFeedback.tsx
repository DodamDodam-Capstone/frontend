import { useEffect } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors } from '../../theme/tokens';

export type EndControls = {
  phase: 'idle' | 'confirm' | 'closing' | 'lost' | 'unavailable' | 'limited' | 'midnight' | 'expired' | 'notFound' | 'unconfirmed';
  retryAt?: number;
  onFarewellEnd?: (completed?: boolean) => void;
  onOpen: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  onCheck: () => void;
  onLogin: () => void;
  onHome: () => void;
};

const now = () => performance.now();

// 종료를 선택한 이후에는 시스템 뒤로 가기로도 대화 내용을 다시 열지 않는다.
export function useEndBack(phase?: EndControls['phase'], onCancel?: () => void) {
  useEffect(() => {
    if (!phase || phase === 'idle') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phase === 'confirm') onCancel?.();
      return true;
    });
    return () => back.remove();
  }, [phase, onCancel]);
}

export function EndFeedback({ end }: { end: EndControls }) {
  const limited = end.phase === 'limited';
  // 202 본문을 신뢰할 수 없어도 받은 재확인 기한은 지킨다. 요청 제한 문구는 429에만 쓴다.
  const seconds = useRetrySeconds(limited || end.phase === 'unavailable' ? end.retryAt : undefined, now);
  let dialog;
  if (end.phase === 'notFound' || end.phase === 'unconfirmed') {
    dialog = <FeedbackDialog title={end.phase === 'notFound' ? '이야기를 찾을 수 없어요' : '이야기를 확인할 수 없어요'}
      description="홈으로 돌아가요." primary={{ label: '홈으로', onPress: end.onHome }} />;
  } else if (end.phase === 'expired') {
    dialog = <FeedbackDialog title="다시 로그인해 주세요" description="로그인 시간이 지났어요."
      primary={{ label: '로그인하기', onPress: end.onLogin }} />;
  } else {
    dialog = <FeedbackDialog title={limited ? '요청이 많아요' : '마쳤는지 확인하지 못했어요'}
      description={limited ? '잠시 기다린 뒤 다시 확인해 주세요.' : '잠시 후 다시 확인해 주세요.'}
      primary={{ label: seconds ? seconds + '초 후 다시 확인' : '다시 확인', disabled: seconds > 0, onPress: end.onCheck }} />;
  }
  return <View style={styles.cover}>
    <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes">
      {dialog}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  cover: { flex: 1, backgroundColor: colors.surface },
});

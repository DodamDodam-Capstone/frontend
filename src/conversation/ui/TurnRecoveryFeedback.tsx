import { useEffect } from 'react';
import { BackHandler, useWindowDimensions, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import type { TurnRecoveryView } from '../voiceTypes';

type Props = Pick<TurnRecoveryView, 'phase' | 'onCheck' | 'retryAt'> & {
  kind: NonNullable<TurnRecoveryView['dialog']>;
  onHome: () => void;
  onEnd?: () => void;
};

const copy = {
  network: ['도착했는지 확인하지 못했어요', '인터넷 연결을 확인해 주세요.'],
  unknown: ['답변을 확인하지 못했어요', '잠시 후 다시 확인해 주세요.'],
  limited: ['요청이 많아요', '잠시 기다린 뒤 다시 확인해 주세요.'],
};
const now = () => performance.now();

export function TurnRecoveryFeedback({ phase, kind, retryAt, onCheck, onHome, onEnd }: Props) {
  const { fontScale } = useWindowDimensions();
  const deadline = kind === 'limited' && retryAt && Number.isFinite(retryAt) && retryAt > 0 ? retryAt : undefined;
  const seconds = useRetrySeconds(deadline, now);
  const released = deadline !== undefined && seconds === 0;
  // 접수 후 통신이 끊겼다면 이미 도착한 이야기의 접수 여부를 다시 묻지 않는다.
  const title = kind === 'network' && phase !== 'checking' ? copy.unknown[0] : copy[kind][0];
  const description = copy[kind][1];
  const heading = fontScale > 1.2 ? title.replace(' 못했어요', '\n못했어요') : title;

  const exit = onEnd ?? onHome;
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      exit();
      return true;
    });
    return () => back.remove();
  }, [exit]);

  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes" onAccessibilityEscape={exit}>
    <FeedbackDialog
      title={released ? '다시 확인할 수 있어요' : heading}
      description={released ? '버튼을 눌러 다시 확인해 주세요.' : description}
      primary={{ label: seconds ? seconds + '초 후 다시 확인' : '다시 확인', disabled: seconds > 0, onPress: onCheck }}
      secondary={{ label: onEnd ? '마치기' : '홈으로', onPress: exit }}
    />
  </View>;
}

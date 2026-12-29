import { useWindowDimensions, View } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';

export type Failure = 'startFailed' | 'retryStart' | 'uncertain' | 'restoreFailed';

type Props = {
  phase: Failure;
  limited?: boolean;
  retryAt?: number;
  connection?: boolean;
  onRetry: () => void;
  onHome: () => void;
};

const now = () => performance.now();
const failures = {
  startFailed: ['이야기를 시작하지 못했어요', '잠시 후 다시 시도해 주세요.', '다시 시도'],
  retryStart: ['지금은 이어갈 이야기가 없어요', '다시 시도해 주세요.', '다시 시도'],
  uncertain: ['시작했는지 확인하지 못했어요', '이야기가 시작됐을 수 있어요.\n먼저 다시 확인해 주세요.', '다시 확인'],
  restoreFailed: ['이야기를 불러오지 못했어요', '잠시 후 다시 불러와 주세요.', '다시 불러오기'],
};

export function ConversationFeedback({ phase, limited, retryAt, connection, onHome, onRetry }: Props) {
  const { fontScale } = useWindowDimensions();
  const deadline = limited && retryAt && Number.isFinite(retryAt) && retryAt > 0 ? retryAt : undefined;
  const seconds = useRetrySeconds(deadline, now);
  const ready = deadline !== undefined && seconds === 0;
  const [title, description, action] = failures[phase];
  // 확대 시 마지막 한 글자만 다음 줄에 남지 않도록 어절 경계를 지킨다.
  const heading = fontScale >= 1.4 ? title.replace(' 못했어요', '\n못했어요').replace(' 이야기가 없어요', '\n이야기가 없어요') : title;
  const detail = phase === 'restoreFailed' && connection ? '인터넷 연결을 확인해 주세요.' : description;
  const limitedDetail = ready
    ? phase === 'uncertain' ? '버튼을 눌러 시작 여부를 확인해 주세요.' : '버튼을 눌러 다시 확인해 주세요.'
    : '잠시 기다린 뒤 다시 시도해 주세요.';
  const label = seconds ? seconds + '초 후 다시 확인' : '다시 확인';

  return (
    <View style={dialogStyles.overlay} accessibilityViewIsModal>
      <FeedbackDialog
        title={limited ? ready ? '다시 확인할 수 있어요' : '요청이 많아요' : heading}
        description={limited ? limitedDetail : detail}
        primary={{ label: limited ? label : action, disabled: seconds > 0, onPress: onRetry }}
        secondary={{ label: '홈으로', onPress: onHome }}
      />
    </View>
  );
}

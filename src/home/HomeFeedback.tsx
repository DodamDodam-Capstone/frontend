import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText } from '../components/AppText';
import { AuthEntryFeedback, FeedbackScene } from '../components/AuthEntryFeedback';
import { DialogButton } from '../components/FeedbackDialog';
import { useRetrySeconds } from '../components/useRetrySeconds';
import { colors, fonts, typography } from '../theme/tokens';

type Props = {
  kind: 'loading' | 'connection' | 'limited' | 'unknown' | 'child';
  retryAt?: number; onRetry: () => void; onLogout: () => void; logoutDisabled: boolean;
  logoutRetryAt?: number; logoutButtonRef?: React.RefObject<View | null>;
};

const monotonicNow = () => performance.now();
const icons = {
  limited: require('../../assets/images/home/feedback-clock.svg'),
  ready: require('../../assets/images/home/feedback-ready.svg'),
  unknown: require('../../assets/images/home/feedback-unknown.svg'),
};
const retry = '잠시 후 다시 시도해 주세요.';
const copy = {
  connection: ['홈을 불러오지 못했어요', '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  unknown: ['홈을 불러오지 못했어요', retry],
  limited: ['요청이 많아요', retry],
  ready: ['다시 시도할 수 있어요', '아래 버튼을 눌러 홈을 다시 불러와 주세요.'],
  child: ['아이의 홈 정보를 확인할 수 없어요', retry],
};

export function HomeFeedback({ kind, retryAt, onRetry, onLogout, logoutDisabled, logoutRetryAt, logoutButtonRef }: Props) {
  const logoutSeconds = useRetrySeconds(logoutRetryAt);
  const seconds = useRetrySeconds(kind === 'limited' ? retryAt : undefined, monotonicNow);
  const { width, height } = useWindowDimensions();
  const scale = Math.min(width / 1280, height / 800);
  if (kind === 'loading') return <AuthEntryFeedback kind="loading" message="홈 정보 확인 중" />;
  const state = kind === 'limited' && retryAt !== undefined && Number.isFinite(retryAt) && retryAt > 0 && !seconds
    ? 'ready' : kind;
  const [title, description] = copy[state];
  const icon = state === 'connection' ? undefined : state === 'child'
    ? <AppText allowFontScaling={false} style={[styles.question, { fontSize: 35 * scale }]}>?</AppText>
    : <Image source={icons[state]} style={{ width: 44 * scale, height: 44 * scale }} />;
  return <FeedbackScene icon={icon}>
    <AppText accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>{title}</AppText>
    <AppText accessibilityRole="alert" style={styles.body}>{description}</AppText>
    <View style={styles.actions}>
      <DialogButton large label={seconds ? seconds + '초 후 다시 시도 가능' : '다시 시도하기'}
        disabled={seconds > 0} onPress={onRetry} />
      <DialogButton large secondary buttonRef={logoutButtonRef} label={logoutSeconds ? logoutSeconds + '초 후 로그아웃 가능' : '로그아웃'}
        onPress={onLogout} disabled={logoutDisabled || logoutSeconds > 0} />
    </View>
  </FeedbackScene>;
}

const styles = StyleSheet.create({
  question: { color: colors.textLabel, fontFamily: fonts.extraBold },
  title: { ...typography.title, color: colors.textPrimary, textAlign: 'center', marginTop: 31, marginBottom: 12 },
  body: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  actions: { width: 260, maxWidth: '100%', marginTop: 38, gap: 12 },
});

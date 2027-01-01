import { useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, BackHandler, Pressable, ScrollView, StyleSheet, type Text, View,
} from 'react-native';

import { AppText } from '../../components/AppText';
import { dialogStyles } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors, fonts, typography } from '../../theme/tokens';
import { GuardianNotice } from './GuardianNotice';
import { GuardianPinForm } from './GuardianPinForm';

export type GuardianAccessViewProps = {
  stage: 'pin' | 'checking' | 'invalid' | 'limited' | 'network' | 'expired' | 'forbidden' | 'records' | 'locking' | 'lockFailed';
  retryAt?: number;
  onSubmit: (pin: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  onLock: () => void;
};

const notices = {
  network: ['PIN을 확인하지 못했어요', '잠시 후 다시 시도해 주세요.', '다시 입력하기'],
  forbidden: ['보호자 모드를 열 수 없어요', '보호자 권한이 필요해요.', '아이 홈으로'],
  lockFailed: ['아이 모드로 돌아가지 못했어요', '대화 기록은 가려 두었어요.', '다시 시도'],
} as const;

function AccessPin({ stage, retryAt, onClose, onSubmit }: GuardianAccessViewProps) {
  const checking = stage === 'checking';
  const expired = stage === 'expired';
  const deadline = stage === 'limited' && retryAt && Number.isFinite(retryAt) && retryAt > 0 ? retryAt : undefined;
  const seconds = useRetrySeconds(deadline);
  const [edited, setEdited] = useState(false);
  let error: string | undefined;
  if (seconds) error = seconds + '초 후에 다시 입력할 수 있어요.';
  else if (!edited && stage === 'limited' && !deadline) error = '요청이 많아요. 잠시 후 다시 입력해 주세요.';
  else if (!edited && stage === 'invalid') error = 'PIN이 맞지 않아요. 다시 입력해 주세요.';

  return <GuardianPinForm access={checking ? 'checking' : stage === 'limited' ? 'limited' : 'input'}
    title={expired ? 'PIN을 다시 입력해 주세요' : '보호자 PIN을 입력해 주세요'}
    description={checking ? 'PIN을 확인하고 있어요.' : expired ? '보호자 인증이 만료됐어요.' : '설정한 숫자 4자리를 입력해 주세요.'}
    error={error} busy={checking || seconds > 0} onEdit={() => setEdited(true)} onComplete={onSubmit} onClose={onClose} />;
}

// 기록 조회가 연결되기 전까지 보호된 경로와 아이 모드 복귀만 제공한다.
function Records({ onLock }: Pick<GuardianAccessViewProps, 'onLock'>) {
  const header = useRef<Text>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <View style={styles.records}>
    <View style={styles.sidebar}>
      <AppText style={styles.mode}>보호자 모드</AppText>
      <Pressable accessibilityRole="button" accessibilityLabel="아이 모드로 돌아가기" onPress={onLock}
        style={({ pressed }) => [styles.lockButton, pressed && styles.pressed]}>
        <AppText style={styles.lockLabel}>아이 모드로 돌아가기</AppText>
      </Pressable>
    </View>
    <ScrollView style={styles.main} contentContainerStyle={styles.content} bounces={false}>
      <AppText ref={header} accessibilityRole="header" style={styles.title}>대화 기록</AppText>
      <View style={styles.placeholder}>
        <AppText style={styles.caption}>대화 기록을 준비하고 있어요.</AppText>
      </View>
    </ScrollView>
  </View>;
}

function AccessContent(props: GuardianAccessViewProps) {
  const { stage, onLock, onConfirm } = props;
  const waitSeconds = useRetrySeconds(stage === 'lockFailed' ? props.retryAt : undefined);
  switch (stage) {
    case 'records': return <Records onLock={onLock} />;
    case 'locking': return <GuardianNotice title="아이 모드로 돌아가고 있어요." />;
    case 'network':
    case 'forbidden':
    case 'lockFailed': {
      const [title, description, label] = notices[stage];
      return <GuardianNotice title={title} action={{ description, label, onConfirm, alert: true, waitSeconds }} />;
    }
    default:
      return <AccessPin key={stage} {...props} />;
  }
}

export function GuardianAccessView(props: GuardianAccessViewProps) {
  const { stage, onLock, onClose } = props;
  const escape = stage === 'records' ? onLock
    : stage === 'locking' || stage === 'lockFailed' ? undefined : onClose;
  useLayoutEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      escape?.();
      return true;
    });
    return () => sub.remove();
  }, [escape]);

  const shield = stage === 'expired' || stage === 'forbidden' || stage === 'locking' || stage === 'lockFailed';
  return <View style={[dialogStyles.overlay, shield ? styles.shield : styles.overlay, stage === 'records' && styles.full]}
    accessibilityViewIsModal importantForAccessibility="yes" onAccessibilityEscape={escape}>
    <AccessContent {...props} />
  </View>;
}

const styles = StyleSheet.create({
  overlay: { backgroundColor: 'rgba(0,0,0,0.64)' },
  shield: { backgroundColor: '#8D877D' },
  full: { padding: 0, backgroundColor: colors.surface },
  records: { flex: 1, width: '100%', flexDirection: 'row' },
  sidebar: { width: '24%', maxWidth: 215, paddingHorizontal: 20, paddingVertical: 24, backgroundColor: '#FFE89E',
    justifyContent: 'space-between' },
  mode: { ...typography.body, fontFamily: fonts.extraBold, textAlign: 'center', color: colors.textPrimary },
  lockButton: { minHeight: 48, justifyContent: 'center', padding: 10, backgroundColor: colors.textPrimary, borderRadius: 12 },
  lockLabel: { ...typography.label, color: colors.surfaceWhite, textAlign: 'center' },
  pressed: { opacity: 0.8 },
  main: { flex: 1 },
  content: { flexGrow: 1, gap: 28, padding: 40 },
  title: { ...typography.title, fontSize: 24, lineHeight: 34, color: colors.textPrimary },
  placeholder: { flex: 1, justifyContent: 'center', padding: 24, borderRadius: 28, borderWidth: 2,
    borderColor: colors.border, backgroundColor: colors.surfaceWhite },
  caption: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
});

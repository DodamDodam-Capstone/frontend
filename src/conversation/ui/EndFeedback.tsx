import { useEffect, useRef } from 'react';
import { AccessibilityInfo, BackHandler, Pressable, ScrollView, StyleSheet, type Text, useWindowDimensions, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors, fonts } from '../../theme/tokens';

export type EndControls = {
  phase: 'idle' | 'confirm' | 'closing' | 'lost' | 'unavailable' | 'limited' | 'midnight' | 'expired' | 'notFound' | 'unconfirmed';
  retryAt?: number;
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

export function EndConfirmation({ end, scale }: { end: EndControls; scale: number }) {
  const title = useRef<Text>(null);
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.2;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function action(label: string, onPress: () => void, secondary = false) {
    return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.button, !stacked && styles.equal, secondary && styles.secondary, {
        borderRadius: 23 * scale, minHeight: Math.max(48, 70 * scale), opacity: pressed ? 0.8 : 1,
      }]}>
      <AppText style={[styles.label, secondary && styles.secondaryLabel, { fontSize: 20 * scale, lineHeight: 26 * scale }]}>
        {label}
      </AppText>
    </Pressable>;
  }
  const cancel = action('계속 이야기하기', end.onCancel, true);
  const confirm = action('마치고 홈으로', end.onConfirm);
  return <ScrollView accessibilityViewIsModal importantForAccessibility="yes" onAccessibilityEscape={end.onCancel}
    bounces={false} style={[styles.card, {
      borderRadius: 32 * scale, borderWidth: 2 * scale, marginHorizontal: 24 * scale, marginBottom: 30 * scale,
    }]} contentContainerStyle={{ padding: 22 * scale }}>
    <AppText ref={title} accessibilityRole="header" style={[styles.label, styles.title, { fontSize: 24 * scale, lineHeight: 27 * scale }]}>
      이야기를 마칠까?
    </AppText>
    <AppText style={[styles.description, { fontSize: 19 * scale, lineHeight: 22 * scale, marginTop: 7 * scale }]}>
      마치면 홈으로 돌아가요.
    </AppText>
    <View style={{ flexDirection: stacked ? 'column' : 'row', marginTop: 17 * scale, gap: (stacked ? 12 : 20) * scale }}>
      {stacked ? confirm : cancel}
      {stacked ? cancel : confirm}
    </View>
  </ScrollView>;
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
  card: { flexGrow: 0, flexShrink: 1, backgroundColor: '#FFF7E8', borderColor: '#FFC848', maxHeight: '85%' },
  title: { color: '#367919' },
  description: { color: colors.textPrimary, fontFamily: fonts.bold, textAlign: 'center', letterSpacing: -0.19 },
  button: { backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center', padding: 6 },
  equal: { flex: 1 },
  secondary: { backgroundColor: '#F1ECE4' },
  label: { color: colors.textPrimary, fontFamily: fonts.extraBold, textAlign: 'center', letterSpacing: -0.2 },
  secondaryLabel: { color: '#4B4034' },
});

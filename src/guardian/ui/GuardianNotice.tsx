import { useLayoutEffect, useRef } from 'react';
import {
  AccessibilityInfo, Pressable, ScrollView, StyleSheet, type Text, useWindowDimensions, View,
} from 'react-native';

import { AppText } from '../../components/AppText';
import { LoadingDots } from '../../components/AuthMotion';
import { dialogStyles } from '../../components/FeedbackDialog';
import { colors, fonts } from '../../theme/tokens';

type NoticeAction = { description: string; label: string; onConfirm: () => void; alert: boolean; waitSeconds?: number };

export function GuardianNotice({ title, action }: { title: string; action?: NoticeAction }) {
  const header = useRef<Text>(null);
  const { width, fontScale } = useWindowDimensions();
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [title]);
  if (!action) return <View style={[dialogStyles.surface, styles.saving]}>
    <View aria-hidden style={styles.dots}><LoadingDots /></View>
    <AppText ref={header} accessibilityRole="progressbar" accessibilityState={{ busy: true }}
      style={styles.wait}>{title}</AppText>
  </View>;

  const { description, label, onConfirm, waitSeconds = 0 } = action;
  const buttonLabel = waitSeconds > 0 ? `${waitSeconds}초 후 ${label}` : label;
  return <ScrollView style={[dialogStyles.surface, styles.result]} contentContainerStyle={styles.body} bounces={false}>
    <AppText ref={header} accessibilityRole={action.alert ? 'alert' : 'header'}
      style={dialogStyles.title}>{title}</AppText>
    <AppText style={styles.description}>
      {fontScale > 1.2 || width < 392 ? description.replace('\n', ' ') : description}
    </AppText>
    <Pressable accessibilityRole="button" accessibilityLabel={buttonLabel} onPress={onConfirm} disabled={waitSeconds > 0}
      style={({ pressed }) => [styles.confirm, pressed && styles.pressed]}>
      <AppText style={[styles.confirmText, waitSeconds > 0 && styles.disabled]}>{buttonLabel}</AppText>
    </Pressable>
  </ScrollView>;
}

const styles = StyleSheet.create({
  saving: { width: '100%', maxWidth: 320, minHeight: 152, justifyContent: 'center', alignItems: 'center', gap: 18, padding: 22 },
  dots: { transform: [{ scale: 0.83 }] },
  wait: { color: colors.textPrimary, fontFamily: fonts.extraBold, fontSize: 18, lineHeight: 23, textAlign: 'center' },
  result: { width: '100%', maxWidth: 360, maxHeight: '100%', flexGrow: 0, flexShrink: 1 },
  body: { padding: 22, paddingBottom: 17 },
  description: { marginTop: 8, fontFamily: fonts.bold, fontSize: 15, lineHeight: 20, letterSpacing: -0.3, color: '#67594C' },
  confirm: { marginTop: 10, marginRight: -13, paddingHorizontal: 14, minWidth: 68, minHeight: 48,
    alignSelf: 'flex-end', alignItems: 'center', justifyContent: 'center' },
  confirmText: { fontFamily: fonts.extraBold, fontSize: 16, lineHeight: 21, color: '#287323' },
  disabled: { color: '#67594C' },
  pressed: { opacity: 0.8 },
});

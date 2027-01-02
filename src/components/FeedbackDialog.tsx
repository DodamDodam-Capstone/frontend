import { type Ref, useEffect, useRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, type Text, useWindowDimensions, View } from 'react-native';

import { AuthNotice } from '../auth/AuthNotice';
import { colors, fonts } from '../theme/tokens';
import { AppText } from './AppText';
import { LoadingDots } from './AuthMotion';

type Action = { label: string; onPress: () => void; disabled?: boolean };

export function DialogButton({ label, onPress, disabled, secondary, large, buttonRef, loading, registration, resetPassword }: Action & {
  secondary?: boolean; large?: boolean; buttonRef?: Ref<View>; loading?: boolean; registration?: boolean; resetPassword?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const blocked = !!disabled || !!loading;
  return <Pressable ref={buttonRef} accessibilityRole="button" accessibilityLabel={label} disabled={blocked}
    accessibilityState={{ disabled: blocked, busy: !!loading }} onPress={onPress}
    style={({ pressed }) => [styles.button, secondary && styles.secondary, (large || fontScale >= 1.5) && styles.tall, large && styles.large,
      blocked && styles.disabled, resetPassword && disabled && { backgroundColor: '#E9E3D9' }, registration && styles.registration, registration && blocked && styles.registrationDisabled, pressed && styles.pressed]}>
    {loading && <ActivityIndicator color={colors.textPrimary} />}
    <AppText style={[styles.label, secondary && styles.secondaryLabel, large && styles.largeLabel,
      blocked && styles.disabledLabel, resetPassword && disabled && { color: '#746759' }, registration && blocked && styles.registrationWait]}>{label}</AppText>
  </Pressable>;
}

export function DialogActions({ primary, secondary, wide }: { primary: Action; secondary?: Action; wide?: boolean }) {
  const { fontScale, width } = useWindowDimensions();
  const stack = fontScale > 1.2 || width < (wide ? 440 : 390);
  const main = <DialogButton {...primary} />;
  if (!secondary) return main;
  if (stack) return <View style={styles.stack}>{main}<DialogButton {...secondary} secondary /></View>;
  return <View style={styles.row}>
    <View style={{ width: wide ? '35%' : 116 }}><DialogButton {...secondary} secondary /></View>
    <View style={styles.grow}>{main}</View>
  </View>;
}

type FeedbackProps = {
  title: string; description?: string; error?: string; primary?: Action; secondary?: Action;
  compact?: boolean; wide?: boolean; checking?: boolean; alert?: boolean; titleRef?: Ref<Text>;
};

export function FeedbackDialog({ title, description, error, primary, secondary, compact, wide, checking, alert, titleRef }: FeedbackProps) {
  const ref = useRef<Text>(null);
  useEffect(() => {
    if (titleRef) return;
    const frame = requestAnimationFrame(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [title, titleRef]);
  return <ScrollView accessibilityViewIsModal importantForAccessibility="yes" bounces={false}
    keyboardShouldPersistTaps="handled" style={[styles.card, compact && !wide && styles.compact]}
    contentContainerStyle={[styles.body, compact && styles.shortBody, checking && styles.checking]}>
    {checking && <View aria-hidden style={styles.dots}><LoadingDots /></View>}
    <AppText ref={titleRef ?? ref} accessibilityRole={checking ? 'progressbar' : alert ? 'alert' : 'header'}
      accessibilityState={{ busy: !!checking }} style={checking ? styles.label : styles.title}>{title}</AppText>
    {!!description && <AppText style={[styles.description, compact && styles.shortDescription]}>{description}</AppText>}
    {!!error && <View style={styles.notice}><AuthNotice message={error} start /></View>}
    {primary && (compact
      ? <Pressable accessibilityRole="button" accessibilityLabel={primary.label} disabled={primary.disabled}
          accessibilityState={{ disabled: !!primary.disabled }} style={[styles.confirm, wide && styles.wideConfirm]} onPress={primary.onPress}>
          <AppText style={styles.confirmLabel}>{primary.label}</AppText>
        </Pressable>
      : <View style={styles.actions}><DialogActions primary={primary} secondary={secondary} /></View>)}
  </ScrollView>;
}

export const dialogStyles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(24,18,6,0.48)', zIndex: 24,
    alignItems: 'center', justifyContent: 'center', padding: 16 },
  title: { fontFamily: fonts.extraBold, fontSize: 20, lineHeight: 27, letterSpacing: -0.2, color: colors.textPrimary },
  surface: { borderRadius: 24, backgroundColor: colors.surface, overflow: 'hidden' },
});

const styles = StyleSheet.create({
  ...dialogStyles,
  card: { ...dialogStyles.surface, width: '100%', maxWidth: 360, flexGrow: 0, flexShrink: 1, maxHeight: '100%' },
  body: { padding: 22 },
  compact: { maxWidth: 320 },
  shortBody: { paddingBottom: 17, minHeight: 152 },
  shortDescription: { lineHeight: 20 },
  description: { marginTop: 8, fontFamily: fonts.bold, fontSize: 15, lineHeight: 23, letterSpacing: -0.15, color: '#67594C' },
  checking: { minHeight: 200, justifyContent: 'center', alignItems: 'center', gap: 28 },
  dots: { transform: [{ scale: 0.875 }] },
  notice: { marginTop: 14 },
  actions: { marginTop: 22 },
  confirm: { marginTop: 10, marginRight: -13, minWidth: 68, minHeight: 48, alignSelf: 'flex-end', alignItems: 'center', justifyContent: 'center' },
  wideConfirm: { minWidth: 92, paddingHorizontal: 13 },
  confirmLabel: { fontFamily: fonts.extraBold, fontSize: 16, lineHeight: 21, letterSpacing: -0.16, color: '#287323' },
  row: { flexDirection: 'row', gap: 10 },
  registration: { minHeight: 64, flexDirection: 'row', gap: 8 },
  registrationDisabled: { backgroundColor: colors.border },
  registrationWait: { fontSize: 17, color: '#736654', flexShrink: 1 },
  stack: { gap: 12 },
  grow: { flex: 1 },
  button: { minHeight: 52, paddingHorizontal: 10, paddingVertical: 12, borderRadius: 15, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: '#F1ECE4' },
  disabled: { backgroundColor: '#D9D6D0' },
  pressed: { opacity: 0.8 },
  label: { flexShrink: 1, color: colors.textPrimary, fontFamily: fonts.extraBold, fontSize: 17, lineHeight: 23, textAlign: 'center' },
  secondaryLabel: { color: '#4B4034', fontSize: 16, lineHeight: 21 },
  disabledLabel: { color: '#625E57' },
  tall: { minHeight: 64 },
  large: { minHeight: 60, borderRadius: 20 },
  largeLabel: { fontSize: 20, lineHeight: 28 },
});

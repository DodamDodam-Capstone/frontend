import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Image, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { LoadingDots } from '../components/AuthMotion';

type Props = { disabled: boolean; busy: boolean; restoreFocus?: boolean; onPress: () => void };

export function GoogleButton({ disabled, busy, restoreFocus, onPress }: Props) {
  const button = useRef<View>(null);
  useEffect(() => {
    if (!restoreFocus || busy) return;
    const frame = requestAnimationFrame(() => {
      if (button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreFocus, busy]);

  return <Pressable ref={button} accessibilityRole="button" accessibilityLabel="Google로 로그인"
    accessibilityState={{ busy, disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, pressed && !disabled && styles.pressed]}>
    {busy ? <LoadingDots compact /> : <>
      <Image source={require('../../assets/images/login/google-g.png')} accessible={false} style={styles.logo} />
      <AppText style={styles.label}>Google로 로그인</AppText>
    </>}
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: 56, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 14, paddingVertical: 14, paddingHorizontal: 20, backgroundColor: '#F2F2F2' },
  pressed: { backgroundColor: '#E3E3E3' },
  logo: { width: 28, height: 28 },
  label: { flexShrink: 1, fontSize: 19.6, fontWeight: '500', lineHeight: 28, color: '#1F1F1F', textAlign: 'center' },
});

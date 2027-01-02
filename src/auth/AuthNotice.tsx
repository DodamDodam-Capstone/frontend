import { useEffect } from 'react';
import { AccessibilityInfo, Image, Platform, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { colors, fonts, typography } from '../theme/tokens';

export function logoutNotice(message: string) {
  return message === '로그아웃 요청을 처리할 수 없어요.' ? '로그아웃하지 못했어요. 다시 시도해 주세요.' : message;
}

type Props = { message: string; start?: boolean; countdown?: boolean; field?: boolean; google?: boolean };

export function AuthNotice({ message, start, countdown, field, google }: Props) {
  const offline = !field && message.includes('인터넷 연결');
  const clock = countdown || message.includes('새 인증번호를 받아주세요') || message.includes('요청이 많');
  const announcement = countdown ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : message;
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(announcement, { queue: true });
  }, [announcement]);

  return (
    <View style={[styles.notice, start && styles.start]}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {offline ? <Image source={require('../../assets/images/login/offline.png')} style={styles.offline} /> :
          clock ? <View style={styles.clock}><View style={styles.hand} /><View style={styles.minute} /></View> :
            <View style={google ? styles.googleRing : styles.disc}>
              <AppText allowFontScaling={false} style={[styles.mark, google && styles.googleMark]}>!</AppText>
            </View>}
      </View>
      <AppText accessibilityRole="alert" accessibilityLiveRegion={countdown ? 'none' : 'polite'}
        style={[styles.message, start && styles.left, field && styles.field, google && { fontSize: 16, lineHeight: 23, letterSpacing: -0.16 }]}>{message}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  start: { flexShrink: 1, justifyContent: 'flex-start' },
  offline: { width: 18, height: 16, tintColor: colors.textError },
  disc: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.textError, alignItems: 'center' },
  mark: { fontFamily: fonts.extraBold, fontSize: 12, lineHeight: 16, color: colors.surfaceWhite },
  googleRing: { width: 19, height: 19, borderRadius: 10, borderWidth: 1.5, borderColor: colors.textError,
    alignItems: 'center', justifyContent: 'center' },
  googleMark: { color: colors.textError, fontSize: 14 },
  clock: { width: 16, height: 16, borderWidth: 1.5, borderRadius: 8, borderColor: colors.textError },
  hand: { position: 'absolute', top: 2, left: 6, width: 1.5, height: 5, backgroundColor: colors.textError },
  minute: { position: 'absolute', top: 7, left: 6, width: 4, height: 1.5, backgroundColor: colors.textError, transform: [{ rotate: '30deg' }] },
  message: { ...typography.label, lineHeight: 20, color: colors.textError, textAlign: 'center', flexShrink: 1 },
  field: { fontFamily: fonts.bold, fontSize: 14 },
  left: { textAlign: 'left' },
});

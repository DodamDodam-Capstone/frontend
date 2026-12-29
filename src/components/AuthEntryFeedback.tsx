import type { ReactNode } from 'react';
import { Image, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { colors, typography } from '../theme/tokens';
import { AppText } from './AppText';
import { LoadingDots } from './AuthMotion';
import { Button } from './Button';

export function FeedbackScene({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const scale = Math.min(width / 1280, height / 800);
  return <ScrollView style={styles.error} contentContainerStyle={styles.content} bounces={false}>
    <View style={{ width: 358 * scale, height: 357 * scale }} aria-hidden>
      <Image source={require('../../assets/images/onboarding/girl-thinking.png')} style={styles.image} />
      <View style={styles.bubble}>
        <Image source={require('../../assets/images/login/feedback-bubble.png')} style={styles.image} />
        {icon ?? <Image source={require('../../assets/images/login/offline.png')} resizeMode="contain" style={styles.offline} />}
      </View>
    </View>
    {children}
  </ScrollView>;
}

type Props = { kind: 'loading' | 'error'; message?: string; onRetry?: () => void; disabled?: boolean };

export function AuthEntryFeedback({ kind, message, onRetry, disabled }: Props) {
  if (kind === 'loading') return (
    <View style={styles.loading} accessible accessibilityRole="progressbar" accessibilityState={{ busy: true }}
      accessibilityLabel={message ?? '로그인 상태 확인 중'}>
      <LoadingDots />
      <AppText style={styles.body}>잠시만 기다려 주세요</AppText>
    </View>
  );

  return (
    <FeedbackScene>
      <AppText accessibilityRole="header" style={styles.title}>연결이 원활하지 않아요</AppText>
      <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.body}>
        {message ?? '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'}
      </AppText>
      {onRetry && <View style={styles.retry}><Button label="다시 시도" onPress={onRetry} disabled={disabled} /></View>}
    </FeedbackScene>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: '#FFF6E6',
    experimental_backgroundImage: [{
      type: 'radial-gradient', shape: 'ellipse', size: { x: '105.836%', y: '100%' }, position: { left: '50%', top: 0 },
      colorStops: [{ color: '#FFF6E6', positions: ['0%'] }, { color: '#F0F9CB', positions: ['85.096%'] }],
    }],
  },
  error: {
    flex: 1, width: '100%', backgroundColor: '#F7F2E6',
    experimental_backgroundImage: [{ type: 'linear-gradient', direction: 'to bottom',
      colorStops: [{ color: '#F7F2E6', positions: ['0%'] }, { color: '#EAF2DE', positions: ['100%'] }] }],
  },
  content: { flexGrow: 1, padding: 24, alignItems: 'center', justifyContent: 'center' },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  bubble: { position: 'absolute', left: '65%', top: '1.4%', width: '31.6%', height: '20%', alignItems: 'center', justifyContent: 'center' },
  offline: { width: '35%', height: '45%' },
  title: { ...typography.title, marginTop: 32, marginBottom: 12, color: colors.textPrimary, textAlign: 'center' },
  body: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  retry: { width: 260, maxWidth: '100%', marginTop: 40 },
});

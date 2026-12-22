import { Image as Icon } from 'expo-image';
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { colors, fonts } from '../../theme/tokens';
import type { ConversationLayout } from './useConversationEntrance';

const hello = require('../../../assets/images/onboarding/girl-wave.png');
const neutral = require('../../../assets/images/conversation-motion/dodami-neutral.png');
const back = require('./assets/back.svg');
const tail = require('./assets/tail.svg');
const microphone = require('./assets/microphone.svg');
const finish = require('./assets/end.svg');

type Props = { layout: ConversationLayout; opening: boolean; showHome: boolean; greeting?: string; line?: string; announceLine?: boolean; onHome: () => void };

export function ConversationScene({ layout, opening, showHome, greeting, line, announceLine, onHome }: Props) {
  const { scale, panelLeft, centerX, feet, size, top, large, gap } = layout;
  const bubbleWidth = Math.min((large ? 506 : 420) * scale, 2 * (panelLeft - centerX - 12 * scale));
  return (
    <View style={{ width: panelLeft, opacity: opening ? 0 : 1 }} aria-hidden={opening}>
      {showHome && <Pressable accessibilityRole="button" accessibilityLabel="홈으로" onPress={onHome}
        style={({ pressed }) => [styles.home, {
          top, left: 34 * scale, paddingHorizontal: 12 * scale, paddingVertical: 6 * scale,
          minWidth: Math.max(96, 126 * scale), minHeight: Math.max(48, 48 * scale), opacity: pressed ? 0.8 : 1,
        }]}>
        <Icon accessible={false} source={back} style={{ width: 13 * scale, height: 24 * scale }} />
        <AppText style={[styles.bold, { fontSize: 22 * scale, lineHeight: 30 * scale }]}>홈으로</AppText>
      </Pressable>}
      <View aria-hidden={!announceLine} style={[styles.actor, { left: centerX - size / 2, top: feet - size, width: size, height: size }]}>
        {!!line && (
          <View style={[styles.bubble, { bottom: size + gap, minHeight: (large ? 132 : line.includes('\n') ? 114 : 100) * scale,
            maxWidth: bubbleWidth, minWidth: 322 * scale, paddingHorizontal: 24 * scale, paddingVertical: 14 * scale }]}>
            <AppText numberOfLines={3} adjustsFontSizeToFit={!!greeting} style={[styles.bold, {
              fontSize: 24 * scale, lineHeight: 34 * scale,
            }]}>{line}</AppText>
            <Icon accessible={false} testID="conversation-tail" source={tail} contentFit="fill"
              style={{ position: 'absolute', bottom: 1 - 14 * scale, width: 22 * scale, height: 14 * scale }} />
          </View>
        )}
        <Image accessible={false} testID="conversation-pose" source={greeting ? hello : neutral} resizeMode="contain" fadeDuration={0}
          style={{ width: size, height: size }} />
      </View>
    </View>
  );
}

// 04-D는 내부 검토용. 실제 녹음과 종료가 연결되기 전에는 동작을 등록하지 않는다.
export function PreviewControls({ scale, processing }: { scale: number; processing: boolean }) {
  const { fontScale } = useWindowDimensions();
  const grow = Math.max(1, Math.min(1.35, fontScale));
  const micSize = 128 * scale * grow;
  const endSize = 100 * scale * grow;
  return (
    <View style={{ paddingHorizontal: 28 * scale, paddingBottom: 36 * scale }}>
      {processing && (
        <View style={[styles.notice, { marginTop: 23 * scale, minHeight: 57 * scale }]}>
          <AppText accessibilityLiveRegion="polite" style={[styles.bold, styles.hint, { fontSize: 18 * scale, lineHeight: 24 * scale }]}>
            이전 이야기의 답을 기다리고 있어요.
          </AppText>
        </View>
      )}
      <View style={[styles.controls, { marginTop: 31 * scale }]}>
        <View style={styles.side} />
        <View accessible accessibilityRole="button" accessibilityState={{ disabled: true, busy: processing }}
          accessibilityLabel={processing ? '생각하는 중' : '준비 중'}
          style={[styles.circle, { minHeight: micSize, width: micSize }]}>
          <Icon accessible={false} testID="conversation-mic-icon" source={microphone} style={{ width: 49 * scale, height: 49 * scale }} />
          <AppText style={[styles.bold, styles.disabled, { fontSize: 15 * scale }]}>{processing ? '생각하는 중' : '준비 중'}</AppText>
        </View>
        <View style={styles.side}>
          <View accessible accessibilityRole="button" accessibilityLabel="이야기 마치기" accessibilityState={{ disabled: true }}
            style={[styles.circle, styles.end, { minHeight: endSize, width: endSize, marginRight: 6 * scale }]}>
            <Icon accessible={false} testID="conversation-end-icon" source={finish} style={{ width: 32 * scale, height: 32 * scale }} />
            <AppText style={[styles.bold, styles.disabled, { fontSize: 14 * scale }]}>이야기 마치기</AppText>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actor: { position: 'absolute', alignItems: 'center' },
  home: { position: 'absolute', zIndex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 13,
    backgroundColor: colors.surfaceWarm, borderRadius: 64, boxShadow: '0px 4px 10px #38261014' },
  bold: { color: colors.textPrimary, fontFamily: fonts.extraBold, textAlign: 'center', letterSpacing: -0.2 },
  bubble: { position: 'absolute', backgroundColor: '#FFFDFB', alignItems: 'center', justifyContent: 'center',
    borderRadius: 80, boxShadow: '0px 4px 10px #3826100F', zIndex: 1 },
  notice: { backgroundColor: '#F2EEE6', borderColor: '#DFD7C9', borderWidth: 1.5,
    borderRadius: 14, justifyContent: 'center', padding: 6 },
  hint: { color: '#524735' },
  controls: { flexDirection: 'row', alignItems: 'center' },
  side: { flex: 1, alignItems: 'flex-end' },
  circle: { backgroundColor: '#EDE8DE', borderRadius: 150, alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 6, paddingHorizontal: 3 },
  end: { gap: 6 },
  disabled: { color: '#72695B' },
});

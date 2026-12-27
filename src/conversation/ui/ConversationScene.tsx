import { Image as Icon } from 'expo-image';
import type { Ref } from 'react';
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors, fonts } from '../../theme/tokens';
import type { ReplyState } from '../reply/replyData';
import type { TurnRecoveryView, VoiceControls } from '../voiceTypes';
import { VoiceButton } from './VoiceButton';
import type { ConversationLayout } from './useConversationEntrance';

const hello = require('../../../assets/images/onboarding/girl-wave.png');
const neutral = require('../../../assets/images/conversation-motion/dodami-neutral.png');
const back = require('./assets/back.svg');
const tail = require('./assets/tail.svg');
const speakerIcon = require('../reply/playing.svg');
const listening = require('../../../assets/images/conversation-motion/dodami-listening-hold.webp');
const thinkingPose = require('../../../assets/images/conversation-motion/dodami-thinking-hold.webp');
const now = () => performance.now();
const finish = require('./assets/end.svg');

type Props = { recording?: boolean; thinking?: boolean; layout: ConversationLayout; opening: boolean; showHome: boolean; greeting?: string; line?: string; announceLine?: boolean; liveLine?: boolean; onHome: () => void; homeRef?: Ref<View>; farewell?: boolean };

export function ConversationScene({ recording, thinking, layout, opening, showHome, greeting, line, announceLine, liveLine, onHome, homeRef, farewell }: Props) {
  const { scale, panelLeft, centerX, feet, size, top, large, gap } = layout;
  const bubbleWidth = Math.min((large ? 506 : 420) * scale, 2 * (panelLeft - centerX - 12 * scale));
  return (
    <View style={{ width: panelLeft, opacity: opening ? 0 : 1 }} aria-hidden={opening}>
      {showHome && <Pressable ref={homeRef} accessibilityRole="button" accessibilityLabel="홈으로" onPress={onHome}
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
            <AppText accessibilityLiveRegion={liveLine ? 'polite' : undefined} numberOfLines={3} adjustsFontSizeToFit={!!greeting} style={[styles.bold, {
              fontSize: 24 * scale, lineHeight: 34 * scale,
            }]}>{line}</AppText>
            <Icon accessible={false} testID="conversation-tail" source={tail} contentFit="fill"
              style={{ position: 'absolute', bottom: 1 - 14 * scale, width: 22 * scale, height: 14 * scale }} />
          </View>
        )}
        {recording || thinking ? (
          <Icon accessible={false} testID={thinking ? 'conversation-thinking' : 'conversation-listening'}
            source={thinking ? thinkingPose : listening} autoplay={false} useAppleWebpCodec={false}
            contentFit="contain" placeholder={neutral} placeholderContentFit="contain" style={{ width: size, height: size }} />
        ) : <Image accessible={false} testID="conversation-pose" source={greeting || farewell ? hello : neutral} resizeMode="contain" fadeDuration={0}
          style={{ width: size, height: size }} />}
      </View>
    </View>
  );
}

export function ConversationControls({ scale, waitPhase, obscured, voice, reply, reduceMotion, onEnd, endRef }: {
  scale: number; waitPhase?: TurnRecoveryView['phase']; obscured: boolean;
  voice?: VoiceControls; reply?: ReplyState; reduceMotion: boolean;
  onEnd?: () => void; endRef?: Ref<View>;
}) {
  const seconds = useRetrySeconds(voice?.retryAt, now);
  const hint = voice?.phase === 'recording' ? '말을 마치면 아래 버튼을 한 번 눌러 줘.'
    : voice?.phase === 'ready' && !seconds ? '보내기 버튼을 눌러 줘.' : undefined;
  const { fontScale } = useWindowDimensions();
  const grow = Math.max(1, Math.min(1.35, fontScale));
  const micSize = 128 * scale * grow;
  const endSize = 100 * scale * grow;
  const playing = reply?.phase === 'playing';
  const rerecord = voice?.phase === 'idle' && voice.rerecord;
  const resuming = waitPhase === 'resuming';
  const warmNotice = !!reply?.notice || rerecord;
  const label = '도담이가 말해요';
  const visibleLabel = fontScale > 1.2 ? label.replace(' ', '\n') : label;
  const notice = resuming ? '이전 이야기의 답을 기다리고 있어요.'
    : rerecord ? '마이크를 눌러 다시 말해 줘.' : hint ?? reply?.notice;
  return (
    <View style={{ paddingHorizontal: 28 * scale, paddingBottom: 36 * scale }}>
      {!!notice && (
        <View style={[styles.notice, !!hint && styles.voiceNotice, warmNotice && styles.audioNotice,
          { marginTop: 23 * scale, minHeight: 57 * scale }]}>
          <AppText accessibilityLiveRegion={!obscured && (resuming || reply?.notice) ? 'polite' : 'none'} style={[styles.bold,
            hint ? styles.voiceHint : warmNotice ? styles.audioHint : styles.hint, { fontSize: 18 * scale, lineHeight: 24 * scale }]}>
            {notice}
          </AppText>
        </View>
      )}
      <View style={[styles.controls, { marginTop: 31 * scale }]}>
        <View style={styles.side} />
        {playing ? (
          <View accessible accessibilityRole="button" accessibilityState={{ disabled: true, busy: true }}
            accessibilityLabel={label}
            style={[styles.circle, { backgroundColor: '#E7F6CB', gap: 9 * scale, minHeight: micSize, width: micSize }]}>
            <Icon accessible={false} testID="reply-playing" source={speakerIcon} style={{ width: 49 * scale, height: 49 * scale }} />
            <AppText style={[styles.bold, styles.playing, { fontSize: 15 * scale, lineHeight: 18 * scale }]}>{visibleLabel}</AppText>
          </View>
        ) : (
          <VoiceButton seconds={seconds} scale={scale} size={micSize} waitPhase={waitPhase} obscured={obscured}
            voice={voice} loadingReply={reply?.phase === 'loading'} reduceMotion={reduceMotion} />
        )}
        <View style={styles.side}>
          <Pressable ref={endRef} accessibilityRole="button" accessibilityLabel="이야기 마치기"
            disabled={!onEnd || obscured} accessibilityState={{ disabled: !onEnd || obscured }} onPress={onEnd}
            style={({ pressed }) => [styles.circle, styles.end, onEnd && styles.enabled, {
              minHeight: endSize, width: endSize, marginRight: 6 * scale, opacity: pressed ? 0.8 : 1,
            }]}>
            <Icon accessible={false} testID="conversation-end-icon" source={finish} tintColor={onEnd ? '#783D09' : undefined}
              style={{ width: 32 * scale, height: 32 * scale }} />
            <AppText style={[styles.bold, onEnd ? styles.finish : styles.disabled, { fontSize: 14 * scale, lineHeight: 18 * scale }]}>
              이야기 마치기
            </AppText>
          </Pressable>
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
  audioNotice: { backgroundColor: '#FFEFDF', borderColor: '#EAB57F' },
  audioHint: { color: '#79431A' },
  playing: { color: '#376E17' },
  voiceNotice: { backgroundColor: '#EFF7DB', borderColor: '#BBDD89' },
  voiceHint: { color: '#395425' },
  hint: { color: '#524735' },
  controls: { flexDirection: 'row', alignItems: 'center' },
  side: { flex: 1, alignItems: 'flex-end' },
  circle: { backgroundColor: '#EDE8DE', borderRadius: 150, alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 6, paddingHorizontal: 3 },
  end: { gap: 6 },
  enabled: { backgroundColor: '#FFF0D2' },
  finish: { color: '#783D09' },
  disabled: { color: '#72695B' },
});

import { Image as Icon } from 'expo-image';
import type { Ref } from 'react';
import { type GestureResponderEvent, Platform, StyleSheet, type Text, View } from 'react-native';

import { CharacterMotionPlayer } from '../../characterMotion/CharacterMotionPlayer';
import { AppText } from '../../components/AppText';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors, fonts } from '../../theme/tokens';
import type { ReplyState } from '../reply/replyData';
import type { TurnRecoveryView, VoiceControls } from '../voiceTypes';
import { ActionButton, ConversationActions } from './ConversationActions';
import { RecordingWave } from './RecordingWave';
import { VoiceButton } from './VoiceButton';
import type { ConversationLayout } from './useConversationEntrance';

const tail = require('./assets/tail.svg');
const speakerIcon = require('../reply/playing.svg');
const now = () => performance.now();

type Props = {
  recording?: boolean;
  thinking?: boolean;
  foreground?: boolean;
  reply?: ReplyState;
  reduceMotion: boolean;
  layout: ConversationLayout;
  opening: boolean;
  greeting?: string;
  line?: string;
  announceLine?: boolean;
  liveLine?: boolean;
  questionRef?: Ref<Text>;
  onFarewellEnd?: (completed?: boolean) => void;
};

export function ConversationScene({ recording, thinking, foreground = true, reply, reduceMotion, layout, opening,
  greeting, line, announceLine, liveLine, questionRef, onFarewellEnd }: Props) {
  const speaking = reply?.phase === 'playing';
  const motion = onFarewellEnd ? 'ending' : recording ? 'listening' : thinking ? 'thinking' : speaking ? 'speaking' : 'neutral';
  const { scale, panelLeft, centerX, feet, size, large, gap } = layout;
  const bubbleWidth = Math.min((large ? 506 : 420) * scale, 2 * (panelLeft - centerX - 12 * scale));
  return (
    <View style={{ width: panelLeft, opacity: opening ? 0 : 1 }} aria-hidden={opening}>
      <View aria-hidden={!announceLine} style={[styles.actor, { left: centerX - size / 2, top: feet - size, width: size, height: size }]}>
        {!!line && (
          <View style={[styles.bubble, { bottom: size + gap, minHeight: (large ? 132 : line.includes('\n') ? 114 : 100) * scale,
            maxWidth: bubbleWidth, minWidth: 322 * scale, paddingHorizontal: 24 * scale, paddingVertical: 14 * scale }]}>
            <AppText ref={questionRef} accessibilityRole={questionRef ? 'header' : undefined}
              accessibilityLiveRegion={liveLine ? 'polite' : undefined} numberOfLines={3} adjustsFontSizeToFit={!!greeting} style={[styles.bold, {
              fontSize: 24 * scale, lineHeight: 34 * scale,
            }]}>{line}</AppText>
            <Icon accessible={false} testID="conversation-tail" source={tail} contentFit="fill"
              style={{ position: 'absolute', bottom: 1 - 14 * scale, width: 22 * scale, height: 14 * scale }} />
          </View>
        )}
        <View testID="conversation-pose" aria-hidden style={{ width: size, height: size }}>
          <CharacterMotionPlayer state={motion} size={size} active={!opening && foreground} reduceMotion={reduceMotion}
            speech={speaking ? { playing: true, subscribeLevel: reply.subscribeLevel } : undefined}
            onEnd={onFarewellEnd} />
        </View>
      </View>
    </View>
  );
}

export function ConversationControls({ scale, waitPhase, obscured, voice, reply, reduceMotion, onEnd, endRef, acceptVoiceTap, onContinue, unsent }: {
  scale: number; waitPhase?: TurnRecoveryView['phase']; obscured: boolean;
  voice?: VoiceControls; reply?: ReplyState; reduceMotion: boolean;
  acceptVoiceTap: (event: GestureResponderEvent) => boolean;
  onEnd?: (event: GestureResponderEvent) => void; endRef?: Ref<View>;
  onContinue?: (event: GestureResponderEvent) => void; unsent: boolean;
}) {
  const seconds = useRetrySeconds(voice?.retryAt, now);
  const confirming = !!onContinue;
  const playing = !confirming && reply?.phase === 'playing';
  const recording = !confirming && voice?.phase === 'recording';
  const resuming = waitPhase === 'resuming';
  const notice = resuming ? 'resuming' : recording ? 'recording'
    : voice?.phase === 'ready' && !seconds ? 'ready'
    : voice?.phase === 'idle' && voice.rerecord ? 'rerecord'
    : reply?.notice;
  return (
    <ConversationActions scale={scale} confirming={confirming} notice={confirming ? (unsent ? 'unsent' : undefined) : notice}
      live={!confirming && !obscured && (resuming || !!reply?.notice)}
      onEnd={obscured ? undefined : onEnd} endRef={endRef}>
      {recording && voice && <RecordingWave voice={voice} scale={scale} reduceMotion={reduceMotion} />}
      {Platform.OS === 'android' && <ActionButton scale={scale} label="계속 이야기하기" hidden={!confirming} onPress={onContinue} />}
      <ActionButton scale={scale} label="도담이가 말해요" busy={playing} hidden={!playing}>
        <Icon accessible={false} testID={playing ? 'reply-playing' : undefined} source={speakerIcon}
          style={{ width: 49 * scale, height: 49 * scale }} />
      </ActionButton>
      {!playing && <VoiceButton seconds={seconds} scale={scale} waitPhase={waitPhase} obscured={obscured || confirming} hidden={confirming}
        voice={voice} acceptTap={acceptVoiceTap} loadingReply={reply?.phase === 'loading'} reduceMotion={reduceMotion} />}
    </ConversationActions>
  );
}

const styles = StyleSheet.create({
  actor: { position: 'absolute', alignItems: 'center' },
  bold: { color: colors.textPrimary, fontFamily: fonts.extraBold, textAlign: 'center', letterSpacing: -0.2 },
  bubble: { position: 'absolute', backgroundColor: '#FFFDFB', alignItems: 'center', justifyContent: 'center',
    borderRadius: 80, boxShadow: '0px 4px 10px #3826100F', zIndex: 1 },
});

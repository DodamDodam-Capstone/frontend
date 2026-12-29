import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { LoadingDots } from '../../components/AuthMotion';
import { colors, fonts } from '../../theme/tokens';
import type { Message } from '../conversationData';
import { MessageMotion, useHistoryScroll } from './MessageMotion';

const neutral = require('../../../assets/images/conversation-motion/dodami-neutral.png');
const progressLabel = '내 말을 글로 옮기는 중';

function Transcribing({ scale, reduceMotion }: { scale: number; reduceMotion: boolean }) {
  return (
    <View style={[styles.progress, { gap: 10 * scale }]}>
      <AppText style={[styles.caption, { fontSize: 18 * scale, lineHeight: 27.5 * scale }]}>{progressLabel}</AppText>
      <View aria-hidden style={{ width: 28 * scale, alignItems: 'center' }}>
        {reduceMotion ? (
          <View style={{ flexDirection: 'row', gap: 4 * scale }}>
            {[colors.primary, '#BADA43', '#FFCA28'].map(backgroundColor => (
              <View key={backgroundColor} style={{ backgroundColor, width: 6 * scale, aspectRatio: 1, borderRadius: 8 }} />
            ))}
          </View>
        ) : <View style={{ transform: [{ scale: 0.4 * scale }] }}><LoadingDots /></View>}
      </View>
    </View>
  );
}

function Bubble({ role, text, scale, reduceMotion = false }: {
  role: Message['role']; text?: string; scale: number; reduceMotion?: boolean;
}) {
  const child = role === 'child';
  const size = 64 * scale;
  const pending = text === undefined;
  return (
    <View style={[styles.line, { gap: 10 * scale }, child && styles.right]}>
      {!child && (
        <View aria-hidden style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
          <Image source={neutral} resizeMode="contain"
            style={{ width: size * 2, height: size * 2, left: -size / 2 - 1, top: -1 }} />
        </View>
      )}
      <View accessible accessibilityLabel={pending ? progressLabel : (child ? '아이, ' : '도담이, ') + text}
        accessibilityRole={pending ? 'progressbar' : undefined} accessibilityState={pending ? { busy: true } : undefined}
        style={[styles.message, child && styles.child, {
          minHeight: size, paddingHorizontal: 22 * scale, paddingVertical: 13 * scale, borderRadius: 31 * scale,
        }]}>
        {pending ? <Transcribing scale={scale} reduceMotion={reduceMotion} />
          : <AppText style={[styles.text, { fontSize: 19 * scale, lineHeight: 27.5 * scale }]}>{text}</AppText>}
      </View>
    </View>
  );
}

type Props = {
  messages: readonly Message[]; greeting?: string; scale: number; transcribing?: boolean; reduceMotion?: boolean; obscured?: boolean;
};

export function ConversationHistory({ messages, greeting, scale, transcribing, reduceMotion = false, obscured }: Props) {
  const scroll = useHistoryScroll(reduceMotion);
  // 복원된 본문을 복사해 두지 않는다. 진입 효과는 새로 마운트되는 행에서만 시작한다.
  const [restored] = useState(() => new Set(messages.map(message => message.id)));
  const rows = transcribing ? [...messages, undefined] : messages;
  return (
    <ScrollView {...scroll} testID="conversation-history" style={styles.list}
      pointerEvents={obscured ? 'none' : 'auto'} aria-hidden={!!obscured} scrollEnabled={!obscured}
      contentContainerStyle={{ gap: 15 * scale, paddingHorizontal: 28 * scale, paddingTop: 21 * scale }}>
      {!!greeting && <Bubble text={greeting} role="dodam" scale={scale} />}
      {rows.map((message, index) => {
        const role = message?.role ?? 'child';
        // 전사 중에는 ID가 없다. 바로 앞 행을 기준으로 아이 문장이 같은 자리를 이어받는다.
        const key = message?.role === 'dodam' ? message.id : 'child-after:' + (messages[index - 1]?.id ?? '');
        return (
          <MessageMotion key={key} role={role} animate={!message || !restored.has(message.id)} reduceMotion={reduceMotion}>
            <Bubble role={role} text={message?.text} scale={scale} reduceMotion={reduceMotion} />
          </MessageMotion>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'flex-start' },
  right: { justifyContent: 'flex-end' },
  avatar: { backgroundColor: '#FFF1CA', overflow: 'hidden' },
  message: { flexShrink: 1, maxWidth: '80%', justifyContent: 'center',
    backgroundColor: '#F1F7DC' },
  child: { backgroundColor: '#FFF2DB' },
  progress: { flexDirection: 'row', alignItems: 'center' },
  caption: { flexShrink: 1, fontFamily: fonts.bold, color: colors.textSecondary, letterSpacing: -0.19 },
  text: { fontFamily: fonts.bold, color: colors.textPrimary, letterSpacing: -0.19 },
});

import { useRef } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { colors, fonts } from '../../theme/tokens';
import type { Message } from '../conversationData';

const neutral = require('../../../assets/images/conversation-motion/dodami-neutral.png');

function Bubble({ role, text, scale }: Pick<Message, 'role' | 'text'> & { scale: number }) {
  const child = role === 'child';
  const size = 64 * scale;
  return (
    <View style={[styles.line, { gap: 10 * scale }, child && styles.right]}>
      {!child && (
        <View aria-hidden style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
          <Image source={neutral} resizeMode="contain"
            style={{ width: size * 2, height: size * 2, left: -size / 2 - 1, top: -1 }} />
        </View>
      )}
      <View accessible accessibilityLabel={(child ? '아이, ' : '도담이, ') + text}
        style={[styles.message, child && styles.child, {
          minHeight: size, paddingHorizontal: 22 * scale, paddingVertical: 13 * scale, borderRadius: 31 * scale,
        }]}>
        <AppText style={[styles.text, { fontSize: 19 * scale, lineHeight: 27.5 * scale }]}>{text}</AppText>
      </View>
    </View>
  );
}

type Props = { messages: readonly Message[]; greeting?: string; scale: number };

export function ConversationHistory({ messages, greeting, scale }: Props) {
  const list = useRef<ScrollView>(null);
  const readingHistory = useRef(false);
  function showLatest() {
    // 복원 직후 끝에서 시작하되, 앞선 대화를 읽기 시작하면 위치를 빼앗지 않는다.
    if (!readingHistory.current) list.current?.scrollToEnd({ animated: false });
  }
  return (
    <ScrollView ref={list} testID="conversation-history" style={styles.list}
      contentContainerStyle={{ gap: 15 * scale, paddingHorizontal: 28 * scale, paddingTop: 21 * scale }}
      onLayout={showLatest} onContentSizeChange={showLatest}
      onScrollBeginDrag={() => { readingHistory.current = true; }}>
      {!!greeting && <Bubble text={greeting} role="dodam" scale={scale} />}
      {messages.map(message => <Bubble key={message.id} {...message} scale={scale} />)}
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
  text: { fontFamily: fonts.bold, color: colors.textPrimary, letterSpacing: -0.19 },
});

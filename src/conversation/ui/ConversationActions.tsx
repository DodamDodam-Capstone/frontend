import { Image as Icon } from 'expo-image';
import { type ReactNode, type Ref, useLayoutEffect, useRef } from 'react';
import { type GestureResponderEvent, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { fonts } from '../../theme/tokens';
import { replyNotices } from '../reply/replyData';

const home = require('./assets/control-home.svg');
const back = require('./assets/control-back.svg');
const notices = {
  recording: { text: '다 말했으면 눌러 줘!' },
  ready: { text: '보내기 버튼을 눌러 줘.' },
  resuming: { text: '이전 이야기의 답을\n기다리고 있어요.', icon: require('./assets/control-clock.svg') },
  rerecord: { text: '마이크를 눌러 다시 말해 줘.' },
  [replyNotices.book]: { text: replyNotices.book, icon: require('./assets/control-book.svg') },
  [replyNotices.read]: { text: replyNotices.read, icon: require('./assets/control-mute.svg') },
  [replyNotices.unavailable]: { text: replyNotices.unavailable, icon: require('./assets/control-mute.svg') },
  unsent: { text: '마치면 방금 녹음한 말이 사라져.', icon: require('./assets/control-warn.svg') },
};

type Notice = keyof typeof notices;

function Guide({ kind, scale, live }: { kind: Notice; scale: number; live: boolean }) {
  const guide = notices[kind];
  const action = kind === 'recording' || kind === 'ready';
  const color = action ? '#435C2A' : kind === 'resuming' ? '#645746' : '#85501F';
  const iconSize = (kind === 'resuming' || kind === 'unsent' ? 20 : 21) * scale;
  const line = { flexGrow: 1, backgroundColor: color, height: scale, borderRadius: 0.5 * scale };
  return <View testID="conversation-guide" style={[styles.row, {
    paddingLeft: 43 * scale, paddingRight: 33 * scale, gap: 16 * scale, marginBottom: 22 * scale,
  }]}>
    <View aria-hidden style={line} />
    <View style={[styles.row, { flexShrink: 1, gap: 7 * scale }]}>
      {'icon' in guide && <Icon accessible={false} source={guide.icon} style={{ width: iconSize, height: iconSize }} />}
      <AppText accessibilityLiveRegion={live ? 'polite' : 'none'} style={[styles.text, {
        color, fontSize: (action ? 21 : kind === 'unsent' ? 18 : 19) * scale, lineHeight: (action ? 29 : 26) * scale,
        letterSpacing: (action ? -0.45 : -0.4) * scale, flexShrink: 1,
      }]}>{guide.text}</AppText>
    </View>
    <View aria-hidden style={[line, { flexBasis: 10 * scale }]} />
  </View>;
}

type ActionsProps = {
  scale: number; notice?: Notice; live?: boolean; children: ReactNode;
  onEnd?: (event: GestureResponderEvent) => void; endRef?: Ref<View>; confirming?: boolean;
};

export function ConversationActions({ scale, notice, live = false, children, onEnd, endRef, confirming }: ActionsProps) {
  return <View testID="conversation-actions" style={{ alignSelf: 'center', width: 436 * scale, paddingTop: 22 * scale, paddingBottom: 42 * scale }}>
    {notice && <Guide kind={notice} scale={scale} live={live} />}
    <View style={[styles.row, { gap: 26 * scale }]}>
      <View style={{ width: 234 * scale, height: 124 * scale }}>{children}</View>
      <ActionButton secondary scale={scale} label={confirming ? '마치고 홈으로' : '이야기 마치기'}
        buttonRef={endRef} onPress={onEnd}>
        <Icon accessible={false} testID="conversation-end-icon" source={home} style={{ width: 36 * scale, height: 36 * scale }} />
      </ActionButton>
    </View>
  </View>;
}

type ButtonProps = {
  scale: number; label: string; secondary?: boolean; busy?: boolean; live?: boolean;
  buttonRef?: Ref<View>; onPress?: (event: GestureResponderEvent) => void;
  children?: ReactNode; hidden?: boolean;
};

export function isNonTouchClick(event: GestureResponderEvent) {
  const native = event?.nativeEvent;
  // Android 클릭의 빈 맵에 Fabric이 target과 timeStamp를 더한다. 터치의 timestamp는 구분한다.
  return event?.type === 'click' || (Platform.OS === 'android' && event?.type == null && native != null
    && typeof native === 'object' && Object.keys(native).every(key => key === 'target' || key === 'timeStamp'));
}

export function ActionButton({ scale, label, secondary, busy = false, live, buttonRef, onPress, children, hidden }: ButtonProps) {
  const disabled = !onPress;
  // Android에서 아이콘을 유지해도 누르는 도중 바뀐 동작은 새 터치로만 받는다.
  const android = Platform.OS === 'android';
  const touch = useRef<'started' | 'cancelled' | undefined>(undefined);
  useLayoutEffect(() => {
    if (touch.current === 'started') touch.current = 'cancelled';
  }, [label, disabled, hidden]);
  const muted = disabled && !secondary;
  const radius = (secondary ? 33 : 43) * scale;
  const width = (secondary ? 176 : 234) * scale;
  const height = (secondary ? 96 : 124) * scale;
  const face = secondary ? '#FFF0D6' : muted ? '#E8EFDD' : '#ADE18B';
  const edge = secondary ? '#EED9B4' : muted ? '#CAD7BD' : '#90C775';
  const color = secondary ? '#70401B' : muted ? '#4C6440' : '#23441A';
  const textTop = secondary ? 55 : children ? 73 : 70;
  return <Pressable ref={buttonRef} aria-hidden={!!hidden} accessible={!hidden} pointerEvents={hidden ? 'none' : 'auto'}
    accessibilityRole={hidden ? undefined : 'button'} accessibilityLabel={hidden ? undefined : label}
    accessibilityState={{ disabled, busy }} accessibilityLiveRegion={live ? 'polite' : 'none'}
    disabled={disabled} onTouchStart={android ? () => { touch.current = 'started'; } : undefined}
    onPress={android && onPress ? event => {
      if (touch.current === 'cancelled' && !isNonTouchClick(event)) return;
      touch.current = undefined;
      onPress(event);
    } : onPress}
    style={[{ width, height, borderRadius: radius, backgroundColor: edge,
      boxShadow: secondary ? '0px 2px 4px #4636170A' : '0px 3px 6px #4636170D' }, hidden && styles.hidden]}>
    {({ pressed }) => <View pointerEvents="none" style={{ alignItems: 'center', backgroundColor: face,
      height: height - (secondary ? 3 : 4) * scale, borderRadius: radius,
      transform: [{ translateY: pressed && !disabled ? (secondary ? 2 : 3) * scale : 0 }],
    }}>
      <View style={{ position: 'absolute', top: (secondary ? 14.5 : 15.5) * scale,
        height: (secondary ? 36 : 52) * scale, justifyContent: 'center', alignItems: 'center' }}>
        {children ?? <Icon accessible={false} testID={hidden ? undefined : 'conversation-continue-icon'}
          source={back} style={{ width: 46 * scale, height: 46 * scale }} />}
      </View>
      {!hidden && <View style={{ position: 'absolute', top: (textTop - (secondary ? 5 : 6)) * scale,
        height: (secondary ? 32 : 39) * scale, width: width - 10 * scale, justifyContent: 'center' }}>
        <AppText adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={secondary ? 1.34 : 1.4}
          style={[styles.text, { color, fontSize: (secondary ? 18 : 23) * scale, lineHeight: (secondary ? 22 : 27) * scale,
            letterSpacing: -0.55 * scale }]}>{label}</AppText>
      </View>}
    </View>}
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  text: { fontFamily: fonts.extraBold, textAlign: 'center', includeFontPadding: false },
  hidden: { position: 'absolute', opacity: 0 },
});

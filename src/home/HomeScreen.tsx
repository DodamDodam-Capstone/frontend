import { Image as ExpoImage } from 'expo-image';
import { type ReactNode, type Ref, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, BackHandler, Image, type ImageSourcePropType, type ImageStyle, Platform, Pressable,
  ScrollView, StatusBar, StyleSheet, type Text, useWindowDimensions, View, type ViewStyle,
} from 'react-native';

import { CharacterMotionPlayer } from '../characterMotion/CharacterMotionPlayer';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { LoadingDots } from '../components/AuthMotion';
import { useRetrySeconds } from '../components/useRetrySeconds';
import { useEntranceMotion } from '../components/useEntranceMotion';
import { ClosingPanel } from '../conversation/ConversationScreen';
import { conversationLayout, type ConversationLayout, useConversationEntrance } from '../conversation/ui/useConversationEntrance';
import { colors, fonts, typography } from '../theme/tokens';
import type { HomeData, HomeTalkState } from './homeData';

type HomeScreenProps = {
  onReturnComplete?: () => void;
  returningFromFarewell?: boolean;
  waitingForHome?: boolean;
  renderConversation?: (layout: ConversationLayout, opening?: Animated.Value) => ReactNode;
  onTalk: () => void;
  onGuardian: () => void;
  onLogout: () => void;
  onRefresh: () => void;
  logoutDisabled: boolean;
  logoutRetryAt?: number;
  logoutButtonRef?: RefObject<View | null>;
  guardianButtonRef?: RefObject<View | null>;
  animateRegistrationEntry?: boolean;
  refreshing?: boolean;
  reduceMotion: boolean;
} & (
  | { data: HomeData; talkState: HomeTalkState | 'checking'; fallback?: never }
  | { data?: never; talkState?: never; fallback: ReactNode }
);

type Box = readonly [x: number, y: number, width: number, height: number];
type Illustration = { source: ImageSourcePropType; box: Box; flip?: boolean };
type PressFeedback = { edge: Illustration; stars: readonly [Box, Box] };
type PairedPress = { active: boolean; onChange: (pressed: boolean) => void };
type UpcomingMenu = {
  title: string;
  image: ImageSourcePropType;
  hitBox: Box;
  feedback: PressFeedback;
  captionBox: Box;
};

const designWidth = 1280;
const designHeight = 800;
const pressHighlightColor = '#FFE7A0';
const days = ['월', '화', '수', '목', '금', '토', '일'];
const attendanceCircle = require('../../assets/images/home/attendance-circle.svg');
const attendanceEmpty = require('../../assets/images/home/attendance-empty.svg');
const attendanceSprout = require('../../assets/images/home/attendance-sprout.svg');
const room = require('../../assets/images/home/room.png');
const speech = require('../../assets/images/home/speech.png');
const sparkle = require('../../assets/images/home/sparkle.png');
const smallSparkle = require('../../assets/images/home/sparkle-small.png');
const dressUp = require('../../assets/images/home/dress-up.png');
const memories = require('../../assets/images/home/memories.png');
const play = require('../../assets/images/home/play.png');

const characterBox = { left: 420, top: 215, size: 441 };
const memoriesEdge: Illustration = {
  source: require('../../assets/images/home/memories-outline.png'), box: [170, 477, 231, 215],
};
const dressUpEdge: Illustration = {
  source: require('../../assets/images/home/dress-up-outline.png'), box: [934, 178, 178, 221],
};
const playEdge: Illustration = {
  source: require('../../assets/images/home/play-outline.png'), box: [808, 575, 254, 198],
};

const upcomingMenus: UpcomingMenu[] = [
  {
    title: '도담이 꾸미기', image: dressUp, hitBox: [902, 116, 240, 292], captionBox: [4, 0, 232, 43],
    feedback: { edge: dressUpEdge, stars: [[930, 249, 17, 21], [1101, 222, 14, 17]] },
  },
  {
    title: '추억 다시보기', image: memories, hitBox: [165, 416, 240, 278], captionBox: [4, 0, 232, 43],
    feedback: { edge: memoriesEdge, stars: [[165, 570, 18, 22], [382, 502, 14, 17]] },
  },
  {
    title: '같이 놀기', image: play, hitBox: [808, 509, 254, 266], captionBox: [27, 0, 200, 43],
    feedback: { edge: playEdge, stars: [[805, 627, 18, 22], [1051, 614, 14, 17]] },
  },
];

// 방의 가구와 그림 아이콘이 겹치는 시안 좌표를 같은 가로 장면에 배치한다.
const homeIllustrations: Illustration[] = [
  { source: memories, box: [165, 453, 240, 240] },
  memoriesEdge,
  { source: require('../../assets/images/home/memories-sparkle.png'), box: [204, 500, 11, 14] },
  { source: require('../../assets/images/home/memories-sparkle-large.png'), box: [364, 527, 14, 17], flip: true },
  { source: dressUp, box: [902, 175, 240, 240], flip: true },
  dressUpEdge,
  { source: sparkle, box: [1053, 175, 14, 17] },
  { source: smallSparkle, box: [972, 200, 11, 14], flip: true },
];

const attendanceIllustrations: Illustration[] = [
  { source: require('../../assets/images/home/attendance-character.png'), box: [45, 124, 380, 288] },
  { source: require('../../assets/images/home/clover-upper-right.png'), box: [382, 168, 40, 39] },
  { source: require('../../assets/images/home/clover-lower-right.png'), box: [322, 338, 40, 39] },
  { source: require('../../assets/images/home/clover-upper-left.png'), box: [72, 178, 40, 39] },
  { source: require('../../assets/images/home/clover-lower-left.png'), box: [62, 328, 40, 39] },
];

const position = (x: number, y: number, scale: number): Pick<ViewStyle, 'position' | 'left' | 'top'> => ({
  position: 'absolute', left: x * scale, top: y * scale,
});

function IllustrationLayer({ source, box: [x, y, width, height], flip, scale, style }: Illustration & {
  scale: number; style?: ImageStyle;
}) {
  return <Image source={source} accessible={false} resizeMode="stretch" style={[
    position(x, y, scale),
    { width: width * scale, height: height * scale },
    flip && { transform: [{ scaleX: -1 }] },
    style,
  ]} />;
}

function HomeButton({ label, onPress, disabled = false, blocked = false, scale, tone, buttonRef, pairedPress }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  blocked?: boolean;
  scale: number;
  tone?: 'attendance' | 'confirm';
  buttonRef?: RefObject<View | null>;
  pairedPress?: PairedPress;
}) {
  const unavailable = disabled || blocked;
  return (
    <Pressable ref={buttonRef} accessible={!blocked} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: unavailable }}
      disabled={unavailable} focusable={!unavailable} onPress={onPress}
      onPressIn={pairedPress && (() => pairedPress.onChange(true))}
      onPressOut={pairedPress && (() => pairedPress.onChange(false))}
      hitSlop={tone === 'attendance' ? { top: 8, bottom: 8, left: 5, right: 5 } : 4}
      style={({ pressed }) => [
        styles.pill, { minHeight: Math.max(40, 44 * scale), paddingHorizontal: 16 * scale },
        tone === 'attendance' && { backgroundColor: '#F1F7DC', minHeight: Math.max(32, 29 * scale) },
        tone === 'confirm' && { backgroundColor: colors.primary, borderRadius: 18 * scale, minHeight: Math.max(44, 58 * scale) },
        disabled && styles.disabled, pressed && !pairedPress && styles.pressed,
        pairedPress && styles.captionBorder, pairedPress && (pressed || pairedPress.active) && styles.captionHighlight,
      ]}>
      <AppText style={[styles.pillLabel, { fontSize: (tone === 'attendance' ? 15 : 18) * scale },
        tone === 'confirm' && styles.confirmLabel]}>{label}</AppText>
    </Pressable>
  );
}

function HomeArtButton({ label, hitBox, feedback, captionBox, scale, disabled = false, blocked = false, onPress, pairedPress, buttonRef }: {
  label: string;
  hitBox: Box;
  feedback?: PressFeedback;
  captionBox?: Box;
  scale: number;
  disabled?: boolean;
  blocked?: boolean;
  onPress: () => void;
  pairedPress?: PairedPress;
  buttonRef?: Ref<View>;
}) {
  const unavailable = disabled || blocked;
  const [x, y, width, height] = hitBox;
  const relative = ([left, top, width, height]: Box): Box => [left - x, top - y, width, height];
  return (
    <Pressable ref={buttonRef} accessible={!blocked} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: unavailable }} disabled={unavailable} focusable={!unavailable}
      pointerEvents={unavailable ? 'none' : 'auto'} onPress={onPress}
      onPressIn={pairedPress && (() => pairedPress.onChange(true))}
      onPressOut={pairedPress && (() => pairedPress.onChange(false))}
      style={[position(x, y, scale), { width: width * scale, height: height * scale }]}>
      {({ pressed }) => <>
        {pressed && feedback && (
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={StyleSheet.absoluteFill}>
            <IllustrationLayer {...feedback.edge} box={relative(feedback.edge.box)} scale={scale} style={styles.pressEdge} />
            <IllustrationLayer source={sparkle} box={relative(feedback.stars[0])} scale={scale} />
            <IllustrationLayer source={smallSparkle} box={relative(feedback.stars[1])} scale={scale} />
          </View>
        )}
        {captionBox && <View pointerEvents="none" style={[styles.pill, position(captionBox[0], captionBox[1], scale), {
          width: captionBox[2] * scale, minHeight: Math.max(44, captionBox[3] * scale),
          paddingHorizontal: 6,
        }, styles.captionBorder, pressed && styles.captionHighlight]}>
          <AppText style={[styles.pillLabel, { fontSize: 18 * scale }]}>{label}</AppText>
        </View>}
      </>}
    </Pressable>
  );
}

function UpcomingNotice({ menu, onClose }: { menu: UpcomingMenu; onClose: () => void }) {
  const title = useRef<Text>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => {
      cancelAnimationFrame(frame);
      back.remove();
    };
  }, [onClose]);
  return (
    <ScrollView bounces={false} style={styles.upcomingScreen} contentContainerStyle={styles.upcomingContent}>
      <Image source={menu.image} accessible={false} resizeMode="contain" style={styles.upcomingImage} />
      <AppText ref={title} accessibilityRole="header" style={styles.upcomingTitle}>{menu.title}</AppText>
      <AppText style={styles.upcomingMessage}>준비 중이에요.</AppText>
      <Button label="홈으로 돌아가기" variant="secondary" onPress={onClose} />
    </ScrollView>
  );
}

function AttendanceNotice({ scale, height, onClose }: { scale: number; height: number; onClose: () => void }) {
  const title = useRef<Text>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => {
      cancelAnimationFrame(frame);
      back.remove();
    };
  }, [onClose]);

  // 네이티브 Modal 포털 밖에 두어 홈의 개인정보 보호 가림이 팝업에도 그대로 적용된다.
  return (
    <View style={styles.dim} accessibilityViewIsModal importantForAccessibility="yes">
      <View style={[styles.attendancePanel, { width: 470 * scale, height, borderRadius: 27 * scale }]}>
        <ScrollView contentContainerStyle={{ padding: 22 * scale, gap: 10 * scale }}
          bounces={false}>
          <AppText style={[styles.attendanceText, { fontSize: 17 * scale }]}>오늘도 만나서 반가워!</AppText>
          <AppText ref={title} accessibilityRole="header" accessibilityLabel="출석 보상은 준비 중이에요!"
            style={[styles.attendanceTitle, { fontSize: 30 * scale }]}>
            <AppText style={styles.attendanceEmphasis}>{'출석 보상은\n'}</AppText>
            준비 중이에요!
          </AppText>
          <View style={{ height: 278 * scale, marginHorizontal: -22 * scale, overflow: 'hidden' }} pointerEvents="none">
            <View style={{ position: 'absolute', top: -124 * scale }}>
              {attendanceIllustrations.map(art => <IllustrationLayer key={art.box[0] + '-' + art.box[1]} {...art} scale={scale} />)}
            </View>
            <AppText style={[styles.attendanceNote, position(355, 121, scale), { width: 90 * scale, fontSize: 14 * scale }]}>
              {'꾸준히\n놀아줘서\n고마워!'}
            </AppText>
          </View>
          <HomeButton label="확인" onPress={onClose} scale={scale} tone="confirm" />
          <AppText style={[styles.attendanceNote, { fontSize: 14 * scale, paddingVertical: 18 * scale }]}>
            조금만 기다려 주세요. 곧 만나요!
          </AppText>
        </ScrollView>
      </View>
    </View>
  );
}

function HomeTime({ data, scale, openAttendance, attendanceAnchor, attendanceOpen, showTime }: {
  showTime: boolean;
  data: HomeData;
  scale: number;
  openAttendance: () => void;
  attendanceAnchor: RefObject<View | null>;
  attendanceOpen: boolean;
}) {
  const { serviceDate, opensAt, closesAt } = data.availability;
  const [, month, day] = serviceDate.split('-');
  // 서버가 확정한 한국 날짜를 기기의 시간대와 무관하게 요일로 변환한다.
  const todayIndex = (new Date(serviceDate).getUTCDay() + 6) % days.length;
  const todayLabel = `${days[todayIndex]}요일`;
  const dateLabel = `${Number(month)}월 ${Number(day)}일 ${todayLabel}`;
  const closeTime = closesAt.startsWith(serviceDate) ? closesAt.slice(11, 16) : '24:00';
  const markerSize = { width: 28 * scale, height: 28 * scale };

  return (
    <View style={[styles.timeCard, { width: 332 * scale, padding: 20 * scale, borderRadius: 32 * scale, gap: 10 * scale }]}>
      <View style={styles.timeRow}>
        <AppText style={[styles.dateLabel, { fontSize: 17 * scale, color: colors.textPrimary }]}>함께한 시간</AppText>
        <AppText style={[styles.dateLabel, { fontSize: 17 * scale }]}>{dateLabel}</AppText>
      </View>
      <View style={styles.timeRow}>
        <AppText style={[styles.daysTogether, { fontSize: 28 * scale }]}>{data.daysTogether}일째</AppText>
        <HomeButton label="출석 · 준비 중" onPress={openAttendance} scale={scale} tone="attendance"
          buttonRef={attendanceAnchor} blocked={attendanceOpen} />
      </View>
      <View style={[styles.week, { borderRadius: 16 * scale, padding: 12 * scale }]} accessible
        accessibilityLabel={`오늘 ${todayLabel} 출석`}>
        {days.map((dayLabel, index) => {
          const isToday = index === todayIndex;
          return (
            <View key={dayLabel} style={[styles.day, { gap: 8 * scale }]}>
              <View style={markerSize}>
                <ExpoImage source={isToday ? attendanceCircle : attendanceEmpty} accessible={false} style={markerSize} />
                {isToday && (
                  <ExpoImage source={attendanceSprout} accessible={false} testID="home-attendance-sprout"
                    style={[position(5, 9, scale), { width: 18 * scale, height: 13 * scale }]} />
                )}
              </View>
              <AppText style={[styles.dayLabel, { fontSize: 14 * scale }]}>{dayLabel}</AppText>
            </View>
          );
        })}
      </View>
      {showTime && <View style={styles.timeRow} accessible accessibilityLabel={`이용시간 ${opensAt.slice(11, 16)}–${closeTime}`}>
        <AppText style={[styles.dateLabel, { fontSize: 15 * scale }]}>이용시간</AppText>
        <AppText style={[styles.greeting, { fontSize: 15 * scale }]}>{opensAt.slice(11, 16)}–{closeTime}</AppText>
      </View>}
    </View>
  );
}

export function HomeScreen({
  data, talkState, fallback, onTalk, onGuardian, onLogout, onRefresh, logoutDisabled, logoutButtonRef, guardianButtonRef, logoutRetryAt,
  animateRegistrationEntry = false, refreshing = false, reduceMotion, renderConversation, onReturnComplete,
  returningFromFarewell = false, waitingForHome = false,
}: HomeScreenProps) {
  const window = useWindowDimensions();
  const logoutSeconds = useRetrySeconds(logoutRetryAt);
  const homeEntrance = useEntranceMotion(animateRegistrationEntry, {
    reduceMotion, duration: 180, enabled: data !== undefined && animateRegistrationEntry,
  });
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [upcomingMenu, setUpcomingMenu] = useState<UpcomingMenu>();
  const [talkPressed, setTalkPressed] = useState(false);
  const closeUpcoming = useCallback(() => setUpcomingMenu(undefined), []);
  const [speechHeight, setSpeechHeight] = useState(0);
  const closeAttendance = useCallback(() => setAttendanceOpen(false), []);
  const attendanceAnchor = useRef<View>(null);
  const menuAnchors = useRef(new Map<UpcomingMenu, View>());
  const returnFocus = useRef<UpcomingMenu | 'attendance' | undefined>(undefined);
  const availableWidth = size.width || window.width;
  const availableHeight = size.height || window.height;
  const scale = Math.min(availableWidth / designWidth, availableHeight / designHeight);
  const layout = conversationLayout(availableWidth, availableHeight, window.fontScale);
  const returning = !!onReturnComplete || waitingForHome;
  const transition = useConversationEntrance(!!renderConversation, reduceMotion, layout, onReturnComplete);
  const hideHomeActor = !!renderConversation && !transition.opening;
  const sceneWidth = designWidth * scale;
  const attendanceHeight = Math.min(560 * scale + 60 * Math.max(0, window.fontScale - 1), availableHeight - 24);
  const statusHeight = Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 24;
  const showTime = talkState !== 'outside' && talkState !== 'checking';
  const controlsTop = statusHeight + (showTime ? 12 : 20);
  const controlsSide = (availableWidth - sceneWidth) / 2 + 32 * scale;
  const hasRoom = data !== undefined;

  useEffect(() => {
    const target = returnFocus.current;
    if (!hasRoom || refreshing || attendanceOpen || upcomingMenu || !target) return;
    const frame = requestAnimationFrame(() => {
      if (returnFocus.current !== target) return;
      const anchor = target === 'attendance' ? attendanceAnchor.current : menuAnchors.current.get(target);
      if (anchor) {
        returnFocus.current = undefined;
        AccessibilityInfo.sendAccessibilityEvent(anchor, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [attendanceOpen, hasRoom, refreshing, upcomingMenu]);

  if (upcomingMenu) return <UpcomingNotice menu={upcomingMenu} onClose={closeUpcoming} />;

  const hidden = attendanceOpen || !!renderConversation || returning;
  const backgroundAccessibility = {
    pointerEvents: hidden ? 'none' : 'auto',
    accessibilityElementsHidden: hidden,
    importantForAccessibility: hidden ? 'no-hide-descendants' : 'auto',
  } as const;

  function renderRoom(data: HomeData, talkState: HomeTalkState | 'checking') {
    const talkAllowed = talkState === 'start' || talkState === 'resume';
    const talkLabel = talkState === 'resume' ? '이어하기' : '대화하기';
    const talkPress = { active: talkAllowed && !attendanceOpen && talkPressed, onChange: setTalkPressed };
    const largeText = window.fontScale > 1.25;
    const outside = talkState === 'outside';
    const speechWidth = largeText ? 260 : outside ? 211 : 175;
    const greetings = {
      start: '안녕 오늘은 무슨\n이야기를 해볼까?',
      resume: '우리 이야기\n이어서 해볼까?',
      outside: '지금은 쉬는 시간!\n아침에 이야기하자',
      closing: '대화를\n마무리하고 있어요.',
      checking: '이용시간을\n확인하고 있어요.',
    };

    return (
      <View pointerEvents="box-none" style={{ width: sceneWidth, height: designHeight * scale }}>
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={StyleSheet.absoluteFill}>
          {talkPress.active && (
            <View testID="home-character-press-glow"
              style={[styles.characterPressGlow, position(516, 608, scale), { width: 248 * scale, height: 76 * scale }]} />
          )}
          {homeIllustrations.map(({ source, box, flip }) =>
            <IllustrationLayer key={`${box[0]}-${box[1]}`} source={source} box={box} flip={flip} scale={scale} />)}
          <View style={[position(815, 538, scale), { width: 240 * scale, height: 240 * scale, overflow: 'hidden' }]}>
            <Image source={play} accessible={false} resizeMode="stretch"
              style={[position(-11.52, 0, scale), { width: 262.5 * scale, height: 262.5 * scale }]} />
          </View>
          <IllustrationLayer {...playEdge} scale={scale} />
          <IllustrationLayer source={sparkle} box={[867, 563, 14, 17]} scale={scale} />
          <IllustrationLayer source={sparkle} box={[1032, 576, 14, 17]} scale={scale} />
          <IllustrationLayer source={smallSparkle} box={[840, 580, 11, 14]} scale={scale} flip />
        </View>
        <View style={[position(640, 155, scale), { alignItems: 'center', width: 215 * scale, marginLeft: -107.5 * scale }]}>
          {talkState === 'checking'
            ? <View accessible accessibilityRole="progressbar" accessibilityLabel="이용시간 확인 중"
                accessibilityState={{ busy: true }} style={[styles.pill, styles.waiting, { width: 124 * scale, height: 44 * scale }]}>
                <View style={{ transform: [{ scale: 0.8 * scale }] }}><LoadingDots /></View>
              </View>
            : talkState === 'closing'
              ? <HomeButton label="다시 확인" onPress={onRefresh} scale={scale} blocked={attendanceOpen} />
              : <HomeButton label={talkLabel} onPress={onTalk} pairedPress={talkPress}
                  disabled={!talkAllowed} blocked={attendanceOpen} scale={scale} />}
        </View>
        <HomeArtButton label={`도담이 캐릭터로 ${talkLabel}`} hitBox={[510, 226, 237, 423]}
          scale={scale} disabled={!talkAllowed} blocked={attendanceOpen}
          pairedPress={talkPress} onPress={onTalk} />
        <View pointerEvents="none" style={[styles.speech, position(701, 195, scale), {
          width: speechWidth * scale, minHeight: (outside ? 134 : 110) * scale,
          paddingHorizontal: (largeText ? 20 : 10) * scale, paddingVertical: (largeText ? 32 : 23) * scale,
        }]} onLayout={event => setSpeechHeight(event.nativeEvent.layout.height)}>
          <Image source={speech} testID="home-speech-bubble" accessible={false} resizeMode="stretch" style={[
            position(0, 0, scale), { width: speechWidth * scale, height: speechHeight || 109 * scale, tintColor: colors.surfaceWhite },
          ]} />
          <AppText accessibilityLiveRegion="polite" style={[styles.greeting, { fontSize: 17 * scale }]}>{greetings[talkState]}</AppText>
          {talkState === 'outside' && data.availability.nextOpensAt && (
            <AppText style={[styles.availability, { fontSize: 15 * scale }]}>
              오전 {Number(data.availability.nextOpensAt.slice(11, 13))}시에 만나요
            </AppText>
          )}
        </View>

        {upcomingMenus.map(menu => (
          <HomeArtButton key={menu.title} label={`${menu.title} · 준비 중`}
            hitBox={menu.hitBox} feedback={menu.feedback} captionBox={menu.captionBox} blocked={attendanceOpen}
            buttonRef={anchor => {
              if (anchor) menuAnchors.current.set(menu, anchor);
              else menuAnchors.current.delete(menu);
            }}
            scale={scale} onPress={() => {
              returnFocus.current = menu;
              setUpcomingMenu(menu);
            }} />
        ))}
      </View>
    );
  }

  return (
    <View style={styles.screen} onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      setSize(current => current.width === width && current.height === height ? current : { width, height });
    }}>
      {(data || attendanceOpen || returning) && <Animated.Image source={room} accessible={false} style={[styles.room, homeEntrance, transition.room]} resizeMode="stretch" />}
      {(data || returning) && (
        <Animated.View pointerEvents="none" aria-hidden style={[styles.roomContent, homeEntrance, hideHomeActor && styles.hiddenActor]}>
          <View style={{ width: sceneWidth, height: designHeight * scale }}>
            <Animated.View style={[position(characterBox.left, characterBox.top, scale), transition.actor]}>
              <CharacterMotionPlayer state="home" size={characterBox.size * scale}
                holdHome={Platform.OS === 'android' && returningFromFarewell && !!transition.closing}
                active={!attendanceOpen} pauseHome={hideHomeActor} reduceMotion={reduceMotion} />
            </Animated.View>
          </View>
        </Animated.View>
      )}
      {data && (!renderConversation || transition.opening) && (
        <Animated.View {...backgroundAccessibility} style={[styles.roomContent, homeEntrance, transition.menu]}>
          <View testID="home-top-controls" pointerEvents="box-none"
            style={[styles.topControls, { top: controlsTop, left: controlsSide, right: controlsSide }]}>
            <HomeTime showTime={showTime} data={data} scale={scale} attendanceAnchor={attendanceAnchor} attendanceOpen={attendanceOpen} openAttendance={() => {
              returnFocus.current = 'attendance';
              setAttendanceOpen(true);
            }} />
            <View style={[styles.guardianActions, { maxWidth: sceneWidth - (64 + 332 + 16) * scale }]}>
              <HomeButton buttonRef={logoutButtonRef} label={logoutSeconds ? logoutSeconds + '초 후 로그아웃 가능' : '로그아웃'}
                scale={scale} disabled={logoutDisabled || logoutSeconds > 0} blocked={attendanceOpen} onPress={onLogout} />
              <HomeButton label="보호자 모드" buttonRef={hidden || refreshing ? undefined : guardianButtonRef}
                scale={scale} disabled={refreshing} blocked={attendanceOpen} onPress={onGuardian} />
            </View>
          </View>
          {renderRoom(data, talkState)}
        </Animated.View>
      )}
      {!reduceMotion && (renderConversation || transition.closing) && (
        <ClosingPanel layout={layout} progress={transition.closing} />
      )}
      {waitingForHome && <View accessible accessibilityRole="progressbar" accessibilityLabel="홈 정보 확인 중"
        accessibilityState={{ busy: true }} style={[styles.pill, styles.waiting, {
          position: 'absolute', top: (availableHeight - designHeight * scale) / 2 + 155 * scale,
          width: 124 * scale, height: 44 * scale,
        }]}>
        <View style={{ transform: [{ scale: 0.8 * scale }] }}><LoadingDots /></View>
      </View>}
      {!data && !attendanceOpen && !returning && <View style={styles.fallback}>{fallback}</View>}
      {renderConversation && <View style={StyleSheet.absoluteFill}>{renderConversation(layout, transition.opening)}</View>}
      {attendanceOpen && <AttendanceNotice scale={scale} height={attendanceHeight} onClose={closeAttendance} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceWarm },
  fallback: { flex: 1, alignSelf: 'stretch' },
  room: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  hiddenActor: { opacity: 0 },
  roomContent: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  topControls: { position: 'absolute', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', zIndex: 1 },
  pill: {
    backgroundColor: colors.surfaceWarm, borderRadius: 99, alignItems: 'center', justifyContent: 'center',
    boxShadow: '0px 2px 5px rgba(0, 0, 0, 0.05)',
  },
  pillLabel: { fontFamily: fonts.extraBold, color: '#46250B', textAlign: 'center' },
  confirmLabel: { color: colors.surfaceWhite },
  disabled: { backgroundColor: '#E6DBC9' },
  pressed: { opacity: 0.82 },
  pressEdge: { tintColor: pressHighlightColor },
  captionBorder: { borderWidth: 2, borderColor: 'transparent' },
  captionHighlight: {
    borderColor: pressHighlightColor,
    boxShadow: `0px 0px 4px ${pressHighlightColor}, 0px 0px 12px rgba(255, 218, 112, 0.9)`,
  },
  characterPressGlow: {
    experimental_backgroundImage: 'radial-gradient(ellipse closest-side, rgba(255, 231, 160, 0.86) 0%, rgba(255, 207, 89, 0.44) 50%, rgba(255, 207, 89, 0) 100%)',
  },
  upcomingScreen: { flex: 1, backgroundColor: colors.surfaceWarm },
  upcomingContent: {
    flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 24,
  },
  upcomingImage: { width: 168, height: 168 },
  upcomingTitle: { ...typography.title, color: colors.textPrimary, textAlign: 'center' },
  upcomingMessage: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  timeCard: { backgroundColor: colors.surfaceWarm, boxShadow: '0px 5px 5px rgba(0, 0, 0, 0.05)' },
  timeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  dateLabel: { color: colors.textSecondary, fontFamily: fonts.bold, flexShrink: 1 },
  daysTogether: { color: '#4F971D', fontFamily: fonts.extraBold, flexShrink: 1 },
  week: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#FFF7E7' },
  day: { alignItems: 'center' },
  dayLabel: { fontFamily: fonts.regular, color: colors.textPrimary },
  speech: { justifyContent: 'center', gap: 4 },
  greeting: { fontFamily: fonts.extraBold, color: colors.textBubble, textAlign: 'center' },
  availability: { fontFamily: fonts.bold, color: colors.textSecondary, textAlign: 'center' },
  waiting: { backgroundColor: '#F1F7DC' },
  guardianActions: { flexDirection: 'row', gap: 10 },
  dim: {
    ...StyleSheet.absoluteFill, backgroundColor: 'rgba(24, 18, 6, 0.62)',
    alignItems: 'center', justifyContent: 'center', padding: 12,
  },
  attendancePanel: { backgroundColor: '#FCFAF5', maxHeight: '100%', flexShrink: 1, overflow: 'hidden' },
  attendanceText: { color: colors.textPrimary, fontFamily: fonts.bold, textAlign: 'center' },
  attendanceTitle: { color: colors.textPrimary, fontFamily: fonts.extraBold, textAlign: 'center' },
  attendanceEmphasis: { color: '#58B522' },
  attendanceNote: { color: '#3E5728', fontFamily: fonts.bold, textAlign: 'center' },
});

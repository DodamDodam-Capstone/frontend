import { Image as Icon } from 'expo-image';
import { memo, useEffect, useEffectEvent, useRef } from 'react';
import { AccessibilityInfo, Animated, Platform, StyleSheet, type Text, useWindowDimensions, View } from 'react-native';

import { AppText } from '../components/AppText';
import { LoadingDots } from '../components/AuthMotion';
import { colors, fonts } from '../theme/tokens';
import type { Message } from './conversationData';
import type { ReplyState } from './reply/replyData';
import { ReplyFeedback } from './reply/ReplyFeedback';
import { ConversationFeedback, type Failure } from './ui/ConversationFeedback';
import { ConversationHistory } from './ui/ConversationHistory';
import { ConversationScene, ConversationControls } from './ui/ConversationScene';
import { EndConfirmation, type EndControls, EndFeedback, useEndBack } from './ui/EndFeedback';
import { TurnRecoveryFeedback } from './ui/TurnRecoveryFeedback';
import { conversationLayout, type ConversationLayout } from './ui/useConversationEntrance';
import { VoiceFeedback } from './ui/VoiceFeedback';
import type { TurnRecoveryView, VoiceControls } from './voiceTypes';

const voiceLines: Partial<Record<VoiceControls['phase'], string>> = {
  recording: '듣고 있어!\n천천히 말해 줘.',
  ready: '녹음이 끝났어!',
  sending: '네 이야기를\n보내고 있어!',
  pending: '도착했는지\n확인하지 못했어요',
};

const recoveryLines = {
  checking: '네 이야기가 도착했는지\n확인하고 있어.',
  thinking: '잠깐만,\n네 이야기를 생각하고 있어.',
  resuming: '조금만 기다려 줘.\n답을 생각하고 있어.',
};

export type ConversationScreenProps = {
  end?: EndControls;
  voice?: VoiceControls;
  recovery?: TurnRecoveryView;
  transcribing?: boolean;
  awaitingReply?: boolean;
  opening?: Animated.Value;
  layout?: ConversationLayout;
  phase: 'checking' | 'starting' | 'restoring' | 'active' | Failure;
  checkingStart?: boolean;
  connection?: boolean;
  serviceDate?: string;
  greeting?: string;
  resumeGreeting?: string;
  emptyResume?: boolean;
  latestReply?: string | null;
  messages: readonly Message[];
  processing: boolean;
  reply?: ReplyState;
  onDismissReply?: () => void;
  retryAt?: number;
  limited?: boolean;
  onRetry: () => void;
  onHome: () => void;
  reduceMotion: boolean;
};

const calendar = require('./ui/assets/calendar.svg');
const wave = require('./ui/assets/wave.svg');
const weekdays = ['일', '월', '화', '수', '목', '금', '토'];

function dateLabel(serviceDate?: string) {
  const date = serviceDate ? new Date(serviceDate) : new Date(Date.now() + 9 * 60 * 60 * 1000);
  return `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 ${weekdays[date.getUTCDay()]}요일`;
}

function PanelHeader({ serviceDate, scale, active, obscured, blank = false }: Pick<ConversationScreenProps, 'serviceDate'> & {
  scale: number; active: boolean; obscured?: boolean; blank?: boolean;
}) {
  const title = useRef<Text>(null);
  const focusTitle = useEffectEvent(() => {
    if (!obscured && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
  });
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => focusTitle());
    return () => cancelAnimationFrame(frame);
  }, [active]);

  // 복귀 때도 같은 글꼴과 줄 높이로 빈 두 행만 측정한다. 날짜·제목·초점은 남기지 않는다.
  const calendarSize = { width: 20 * scale, height: 20 * scale };
  return <View testID="conversation-panel-header" aria-hidden={blank || !!obscured}
    style={[styles.header, { minHeight: 79 * scale, paddingVertical: 12 * scale, gap: 5 * scale }]}>
    {/* 글자를 키워도 물결은 날짜 아래 하단에 고정한다. */}
    <Icon testID="conversation-wave" source={wave} style={[styles.wave, { height: 79 * scale }]} contentFit="fill" accessible={false} />
    <AppText ref={title} accessibilityRole={blank ? undefined : 'header'} style={[styles.heading, { fontSize: 24 * scale, lineHeight: 27 * scale }]}>
      {blank ? '\u00a0' : '오늘의 이야기'}
    </AppText>
    <View style={styles.date}>
      {blank ? <View style={calendarSize} /> :
        <Icon testID="conversation-calendar" source={calendar} tintColor="#4C752E" accessible={false} style={calendarSize} />}
      <AppText style={[styles.heading, { color: '#625A49', fontSize: 16 * scale, lineHeight: 18 * scale }]}>
        {blank ? '\u00a0' : dateLabel(serviceDate)}
      </AppText>
    </View>
  </View>;
}

function Waiting({ label, scale, reduceMotion, detail }: { label?: string; scale: number; reduceMotion: boolean; detail?: string }) {
  const helper = detail ?? (label ? '잠시만 기다려 주세요.' : '잠시만 기다려 주세요');
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label ?? helper}
    accessibilityLiveRegion="polite" accessibilityState={{ busy: true }} style={styles.wait}>
    {reduceMotion ? (
      <View aria-hidden style={{ flexDirection: 'row', gap: (label ? 9 : 14) * scale }}>
        {['#59B33F', '#A6D83D', '#FFCE39'].map(backgroundColor => (
          <View key={backgroundColor} style={{ backgroundColor, width: (label ? 13 : 20) * scale, aspectRatio: 1, borderRadius: 20 }} />
        ))}
      </View>
    ) : <View style={{ transform: [{ scale: (label ? 0.86 : 1.25) * scale }] }}><LoadingDots /></View>}
    {!!label && <AppText style={[styles.status, { fontSize: 25 * scale, lineHeight: 30 * scale }]}>{label}</AppText>}
    <AppText style={[styles.helper, { fontSize: (label ? 20 : 24) * scale, marginTop: label ? 14 : 30,
      color: label ? colors.textPrimary : colors.textSecondary }]}>{helper}</AppText>
  </View>;
}

function waitingLabel(phase: ConversationScreenProps['phase']) {
  if (phase === 'checking' || phase === 'uncertain') return '이야기가 시작됐는지 확인하고 있어요';
  if (phase === 'restoring' || phase === 'restoreFailed') return '이전 이야기를 불러오고 있어요';
  return '이야기를 준비하고 있어요';
}

function panelStyle({ width, panelLeft, height, right, scale }: ConversationLayout, progress?: Animated.Value) {
  const entrance = progress && {
    opacity: progress.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0, 1] }),
    transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [width - panelLeft, 0] }) }],
  };
  return [styles.panel, {
    marginVertical: Math.max(37 * scale, height * 0.04625), marginRight: right, borderRadius: 50 * scale,
  }, entrance];
}

// 대화 중에 빈 헤더의 SVG를 미리 표시 트리에 올리고, 복귀 첫 프레임에도 같은 이미지를 유지한다.
const BlankHeader = memo(function BlankHeader({ scale }: { scale: number }) {
  return <PanelHeader scale={scale} active={false} blank />;
});

export function ClosingPanel({ layout, progress }: { layout: ConversationLayout; progress?: Animated.Value }) {
  return <View pointerEvents="none" aria-hidden style={[StyleSheet.absoluteFill, styles.row, !progress && styles.hidden]}>
    <View style={{ width: layout.panelLeft }} />
    <Animated.View testID="conversation-closing-panel" style={panelStyle(layout, progress)}>
      <BlankHeader scale={layout.scale} />
    </Animated.View>
  </View>;
}

export function ConversationScreen(props: ConversationScreenProps) {
  const window = useWindowDimensions();
  const layout = props.layout ?? conversationLayout(window.width, window.height, window.fontScale);
  const { end, serviceDate, reduceMotion } = props;
  useEndBack(end?.phase, end?.onCancel);
  // 종료 승인 뒤에는 지연된 발화·복구 상태가 남아 있어도 대화 트리를 다시 만들지 않는다.
  if (end && end.phase !== 'idle' && end.phase !== 'confirm') {
    return <EndResult end={end} layout={layout} serviceDate={serviceDate} reduceMotion={reduceMotion} />;
  }
  return <ConversationBody {...props} layout={layout} />;
}

function EndResult({ end, layout, serviceDate, reduceMotion }: {
  end: EndControls; layout: ConversationLayout; serviceDate?: string; reduceMotion: boolean;
}) {
  // 응답이 끊긴 동안에는 자동 요청이 없다. 직접 다시 확인한 뒤에만 11-B를 표시한다.
  if (end.phase === 'expired' || end.phase === 'unavailable' || end.phase === 'limited'
    || end.phase === 'notFound' || end.phase === 'unconfirmed') return <EndFeedback end={end} />;
  const midnight = end.phase === 'midnight';
  const checking = end.phase === 'lost';
  const line = midnight ? '지금은 쉬는 시간이야.\n아침에 만나!' : checking ? undefined : '오늘 이야기해 줘서\n고마워!';
  const { scale } = layout;
  const detail = end.retryAt ? '마치면 홈으로 이동해요.' : '잠시만 기다려 주세요.\n마치면 홈으로 이동해요.';
  return <View style={styles.row}>
    <ConversationScene layout={layout} opening={false} showHome={midnight} onHome={end.onHome}
      line={line} announceLine farewell={!midnight && !checking && !end.retryAt && !reduceMotion} />
    <View style={panelStyle(layout)}>
      <PanelHeader scale={scale} serviceDate={serviceDate} active={false} />
      {midnight ? <View style={styles.wait} accessible accessibilityRole="alert" accessibilityLiveRegion="polite">
        <AppText style={[styles.status, { fontSize: 25 * scale, lineHeight: 30 * scale }]}>오늘 이야기는 여기까지예요</AppText>
        <AppText style={[styles.helper, { fontSize: 20 * scale, marginTop: 14 * scale }]}>오전 8시에 다시 만나요.</AppText>
      </View> : <Waiting scale={scale} reduceMotion={reduceMotion}
        label={checking ? '마쳤는지 확인하고 있어요' : '이야기를 마무리하고 있어요'}
        detail={checking ? undefined : detail} />}
    </View>
  </View>;
}

function ConversationBody(props: ConversationScreenProps & { layout: ConversationLayout }) {
  const { phase, messages, greeting, processing, onHome, serviceDate, layout } = props;
  const { scale } = layout;
  const { opening } = props;
  const active = !opening && phase === 'active';
  const end = active ? props.end : undefined;
  const confirming = end?.phase === 'confirm';
  const homeRef = useRef<View>(null);
  const endRef = useRef<View>(null);
  const origin = useRef(homeRef);
  const restore = useRef(false);
  const openEnd = end && (() => {
    origin.current = endRef;
    end.onOpen();
  });
  const recovery = active ? props.recovery : undefined;
  const waitPhase = active && props.awaitingReply ? 'thinking'
    : recovery?.phase ?? (active && processing ? 'resuming' : undefined);
  const reply = active && !waitPhase ? props.reply : undefined;
  const voice = active && !waitPhase ? props.voice : undefined;
  const rerecord = voice?.phase === 'idle' && voice.rerecord;
  const noSpeech = reply?.failure === 'noSpeech';
  const missed = rerecord ? '잘 못 들었어.\n다시 말해 줄래?' : '잘 못 들었어.';
  const announcement = !confirming && reply?.phase === 'done' ? (noSpeech ? missed : reply.notice) : undefined;
  const showFailure = reply?.failure === 'failed' || reply?.failure === 'timeout';
  const dialog = showFailure || !!voice?.dialog || !!recovery?.dialog;
  useEffect(() => {
    if (confirming) {
      restore.current = true;
      return;
    }
    if (!restore.current) return;
    restore.current = false;
    const target = origin.current;
    origin.current = homeRef;
    // 복원한 오류창은 공통 팝업이 직접 초점을 받는다.
    if (!active || dialog) return;
    const frame = requestAnimationFrame(() => {
      if (target.current) AccessibilityInfo.sendAccessibilityEvent(target.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [active, confirming, dialog]);
  useEffect(() => {
    // 답변 음성과 팝업 제목은 별도 공지하지 않는다. Android는 화면의 live region이 담당한다.
    if (Platform.OS === 'ios' && announcement) {
      AccessibilityInfo.announceForAccessibilityWithOptions(announcement, { queue: true });
    }
  }, [announcement]);

  if (phase === 'checking' && !props.checkingStart) {
    return <View style={styles.screen}><Waiting reduceMotion={props.reduceMotion} scale={scale} /></View>;
  }

  const failure = phase === 'startFailed' || phase === 'retryStart' || phase === 'uncertain' || phase === 'restoreFailed' ? phase : undefined;
  const last = messages[messages.length - 1];
  // null은 마지막 실제 발화에 표시할 답변이 없다는 뜻이다. 속성을 생략한 호출만 목록을 참고한다.
  const { latestReply = last?.role === 'dodam' ? last.text : undefined } = props;
  const emptyResume = active && props.emptyResume && !greeting && !waitPhase && !messages.length;
  const thinking = voice?.phase === 'pending' && voice.pendingKind === 'processing';
  const voiceLine = waitPhase ? recoveryLines[waitPhase] : thinking ? recoveryLines.thinking
    : rerecord ? '다시 한번 말해 줄래?' : voice ? voiceLines[voice.phase] : undefined;
  // 녹음 정리 중에는 듣기 안내를 걷고, 기존 인사나 이전 답변도 잠깐 다시 띄우지 않는다.
  const stopping = voice?.phase === 'stopping';
  const line = noSpeech ? announcement : stopping ? undefined
    : voiceLine ?? (emptyResume ? '우리 이야기 이어서 해볼까?' : greeting ?? latestReply ?? undefined);

  const hidden = !!failure || !!opening || (!confirming && dialog);
  const transcribing = active && props.transcribing && !props.awaitingReply && !hidden
    && waitPhase !== 'resuming' && !reply && !rerecord;
  return <View style={styles.row}>
    {/* 팝업을 열고 닫을 때도 Android가 대화 패널을 다른 부모로 옮기지 않도록 한다. */}
    <View collapsable={false} style={styles.row} pointerEvents={hidden ? 'none' : 'auto'} accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>
      <ConversationScene layout={layout} opening={!!opening} showHome={!hidden && !confirming}
        recording={!confirming && voice?.phase === 'recording'} thinking={!confirming && (!!waitPhase || thinking)}
        greeting={!confirming && active && !voiceLine && !stopping ? greeting : undefined}
        line={confirming ? '이야기를 마치면\n홈으로 돌아가요.' : active ? line : undefined}
        announceLine={!confirming && (!!voiceLine || emptyResume || noSpeech)} liveLine={noSpeech && !confirming}
        homeRef={homeRef} onHome={end?.onOpen ?? onHome} />
      <Animated.View testID="conversation-panel" style={panelStyle(layout, opening)}>
        <PanelHeader scale={scale} serviceDate={serviceDate} active={active && !showFailure && !recovery?.dialog}
          obscured={confirming || !!voice?.dialog} />
        {opening ? null : active ? <>
          <ConversationHistory scale={scale} messages={messages} greeting={greeting ?? props.resumeGreeting}
            transcribing={transcribing} reduceMotion={props.reduceMotion} obscured={confirming} />
          {confirming ? <EndConfirmation end={end} scale={scale} />
            : <ConversationControls scale={scale} waitPhase={waitPhase} obscured={hidden} voice={showFailure ? undefined : voice}
              reply={reply} reduceMotion={props.reduceMotion} onEnd={openEnd} endRef={endRef} />}
        </> : <Waiting reduceMotion={props.reduceMotion} scale={scale} label={waitingLabel(phase)} />}
      </Animated.View>
    </View>
    {!confirming && recovery?.dialog && <TurnRecoveryFeedback phase={recovery.phase} kind={recovery.dialog} retryAt={recovery.retryAt}
      onCheck={recovery.onCheck} onHome={onHome} onEnd={end?.onOpen} />}
    {!confirming && showFailure && props.onDismissReply && <ReplyFeedback timeout={reply?.failure === 'timeout'} canRerecord={!!voice} onDismiss={props.onDismissReply} />}
    {!confirming && voice?.dialog && <VoiceFeedback key={voice.dialog} kind={voice.dialog} pending={voice.phase === 'pending' && voice.pendingKind !== 'processing'}
      onConfirm={voice.onConfirm} onDismiss={voice.onDismiss} />}
    {!opening && failure && <ConversationFeedback phase={failure} limited={props.limited} retryAt={props.retryAt}
      connection={props.connection} onRetry={props.onRetry} onHome={onHome} />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row' },
  hidden: { opacity: 0 },
  panel: { flex: 1, backgroundColor: colors.surfaceWarm, overflow: 'hidden' },
  header: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#EDF7DF' },
  wave: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  date: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  heading: { fontFamily: fonts.extraBold, color: '#354C23', letterSpacing: -0.2 },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  status: { fontFamily: fonts.extraBold, color: '#46250B', textAlign: 'center', marginTop: 28 },
  helper: { fontFamily: fonts.bold, textAlign: 'center' },
});

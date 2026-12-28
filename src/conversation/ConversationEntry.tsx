import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { AppState, type Animated } from 'react-native';

import { readEnvironment } from '../config/env';
import type { HomeData } from '../home/homeData';
import { useEntrySession } from '../navigation/entrySession';
import { createConversationController, type ConversationVisit } from './conversationController';
import { firstGreeting } from './conversationData';
import { ConversationScreen } from './ConversationScreen';
import { greetingEnabled, previewMode, previewReply } from './reply/replyPreview';
import type { ConversationLayout } from './ui/useConversationEntrance';

type Props = ConversationVisit & {
  layout: ConversationLayout;
  opening?: Animated.Value;
  visit: number;
  home: HomeData;
  deadline: number;
  reduceMotion: boolean;
  onHome: (animate: boolean) => void;
  onRequestHome: () => void;
};

export function ConversationEntry({ layout, opening, visit, scope, returnIntent, home, deadline, reduceMotion, onHome, onRequestHome }: Props) {
  const session = useEntrySession();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const { appEnv, apiMode } = readEnvironment();
  const mode = previewMode();
  const preview = !!mode && mode !== 'voice';
  const [controller] = useState(() => createConversationController({
    client: session.client, scope, returnIntent, home, deadline, onHome, preview, greetingAudio: greetingEnabled(),
    devMock: appEnv === 'development' && apiMode === 'mock', refreshEntry: session.refreshEntry,
    current: () => session.isHomeVisitCurrent(visit),
    receiveProtectedAuthResult: session.receiveProtectedAuthResult,
    rememberHomeRetry: retryAt => session.rememberHomeRetry(visit, retryAt),
  }));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const end = useSyncExternalStore(controller.end.subscribe, controller.end.getSnapshot);
  useLayoutEffect(() => {
    // 동작 줄이기가 작별을 즉시 끝낼 수 있으므로 최신 복귀 조건부터 연결한다.
    controller.setHomeHandler(onHome);
    controller.end.setMotionEnabled(!reduceMotion);
  }, [controller, onHome, reduceMotion]);
  useLayoutEffect(() => {
    controller.setInactive(AppState.currentState !== 'active');
    const subscription = AppState.addEventListener('change', status => {
      controller.setInactive(status !== 'active');
      setForeground(status === 'active');
    });
    let mounted = true;
    let started = false;
    void Promise.resolve().then(() => {
      if (!mounted) return;
      started = true;
      return controller.begin();
    });
    return () => {
      subscription.remove();
      mounted = false;
      if (started) controller.stop();
    };
  }, [controller]);

  // 시작 응답이 먼저 도착해도 진입 전환이 끝나고 실제로 그린 ACTIVE만 복귀 대상이다.
  useLayoutEffect(() => {
    if (!opening && state.phase === 'active') controller.panelReady();
  }, [controller, opening, state.phase]);

  const previewId = preview && !opening && state.phase === 'active' && state.greeting ? state.conversationId : undefined;
  useLayoutEffect(() => {
    if (!previewId) return;
    const sample = previewReply(home.child.childId, previewId);
    if (!sample) return;
    const receive = controller.beginReply(sample.owner);
    const timer = setTimeout(() => { void receive?.(sample.data); }, 1500);
    return () => clearTimeout(timer);
  }, [controller, home.child.childId, previewId]);

  if (state.phase === 'stopped' || !session.isHomeVisitCurrent(visit)) return null;
  // 이미 인증된 홈에서 begin() 직전의 초기 스냅숏만 건너뛴다. 계정 재확인은 상위 보호 화면이 맡는다.
  if (opening && state.phase === 'checking' && !state.checkingStart && end.phase === 'idle') return null;
  const active = state.phase === 'active' ? state : undefined;
  const latest = active?.turns[active.turns.length - 1];
  const latestReply = latest?.messages.find(message => message.role === 'dodam')?.text ?? null;
  const error = 'limited' in state ? state : undefined;
  return <ConversationScreen foreground={foreground} layout={layout} opening={opening} phase={state.phase} checkingStart={state.phase === 'checking' && state.checkingStart}
    transcribing={active?.transcribing} awaitingReply={active?.awaitingReply}
    reply={active?.reply} onDismissReply={controller.dismissReply}
    recovery={active?.recovery} voice={active?.voice} serviceDate={home.availability.serviceDate} reduceMotion={reduceMotion}
    messages={active?.turns.flatMap(turn => turn.messages) ?? []} processing={!!active?.processingTurnId}
    emptyResume={active?.turns.length === 0 && !active.greeting && active.processingTurnId === null}
    resumeGreeting={active && !active.greeting ? firstGreeting(home.child.nickname) : undefined}
    latestReply={latestReply} greeting={active?.greeting} retryAt={error?.retryAt} limited={error?.limited} connection={error?.connection}
    end={active || end.phase !== 'idle' ? end : undefined}
    onHomeAvailable={controller.setHomeAvailable}
    onHome={() => {
      if (controller.getSnapshot() === state && controller.canRequestHome()) onRequestHome();
    }} onRetry={() => { void controller.retry(); }} />;
}

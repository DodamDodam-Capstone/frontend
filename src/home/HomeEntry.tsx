import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, type Animated, BackHandler, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { classifyRecovery } from '../api/recovery';
import { parseApiResponse } from '../api/response';
import type { LogoutFailure } from '../auth/logout';
import { GoogleEntrance } from '../auth/GoogleEntrance';
import { AppText } from '../components/AppText';
import { DialogButton } from '../components/FeedbackDialog';
import { useRetrySeconds } from '../components/useRetrySeconds';
import type { ConversationVisit } from '../conversation/conversationController';
import { ConversationEntry } from '../conversation/ConversationEntry';
import type { ConversationLayout } from '../conversation/ui/useConversationEntrance';
import { GuardianSetupView } from '../guardian/ui/GuardianSetupView';
import { GuardianAccessView } from '../guardian/ui/GuardianAccessView';
import { useEntrySession } from '../navigation/entrySession';
import { HOME_DESTINATIONS, type HomeDestination } from '../navigation/routes';
import { colors, typography } from '../theme/tokens';
import { getHomeBoundaryDelay, getHomeTalkState, parseHomeData, type HomeData } from './homeData';
import { HomeDestinationPreview } from './HomeDestinationPreview';
import { HomeFeedback } from './HomeFeedback';
import { HomeLogoutDialog } from './HomeLogoutDialog';
import { HomeScreen } from './HomeScreen';

type HomeState =
  | { kind: 'loading' }
  | { kind: 'connection' | 'unknown' | 'child' | 'limited'; retryAt?: number }
  | {
      kind: 'ready';
      data: HomeData;
      refreshAt: number;
      refreshing?: boolean;
      talkUntil?: number;
      talkLocked: boolean;
      animateRegistrationEntry: boolean;
    };

const loading: HomeState = { kind: 'loading' };
const monotonicNow = () => performance.now();
const noSetup = () => null;
const noSubscription = () => () => {};

type HomeEntryProps = {
  visit: number;
  childId?: string;
  openGuardianOnEntry?: boolean;
  animateRegistrationEntry?: boolean;
  animateGoogleEntry?: boolean;
  reduceMotion: boolean;
  logoutRetryAt?: number;
  logoutFeedback?: string;
  logoutFailure?: LogoutFailure;
  logoutPending?: boolean;
};

export function HomeEntry({
  visit, childId, openGuardianOnEntry, animateGoogleEntry, animateRegistrationEntry = false, reduceMotion, logoutRetryAt, logoutFeedback, logoutFailure, logoutPending,
}: HomeEntryProps) {
  const {
    getGuardianSetup, getGuardianAccess,
    client, receiveProtectedAuthResult, submitLogout, dismissLogoutFeedback, isHomeVisitCurrent, getConversationScope, takeConversationReturn, getHomeRetryAt, rememberHomeRetry,
  } = useEntrySession();
  const [state, setState] = useState<HomeState>(loading);
  const [destination, setDestination] = useState<HomeDestination>();
  const [conversation, setConversation] = useState<ConversationVisit>();
  const [returnPhase, setReturnPhase] = useState<'manual' | 'farewell' | 'waiting'>();
  const finishReturn = useCallback(() => setReturnPhase('waiting'), []);
  if (returnPhase && (reduceMotion || (returnPhase === 'waiting' && state.kind !== 'loading'))) {
    setReturnPhase(undefined);
  }
  const opened = useRef(false);
  const request = useRef<AbortController | null>(null);
  const registrationEntrancePending = useRef(animateRegistrationEntry);
  const [showGoogleEntry, setShowGoogleEntry] = useState(animateGoogleEntry);
  const logoutSeconds = useRetrySeconds(logoutRetryAt);
  const logoutButtonRef = useRef<View>(null);
  const guardianButtonRef = useRef<View>(null);
  const [dismissed, setDismissed] = useState(false);
  const dialogOpen = !!logoutFeedback && !dismissed;
  const guardian = getGuardianSetup?.(visit);
  const setup = useSyncExternalStore(guardian?.subscribe ?? noSubscription, guardian?.getSnapshot ?? noSetup);
  const access = childId ? getGuardianAccess?.(visit, childId) : undefined;
  const gate = useSyncExternalStore(access?.subscribe ?? noSubscription, access?.getSnapshot ?? noSetup);
  const blocked = !!logoutPending || dialogOpen || !!setup || !!gate;
  const restoreFocus = useRef<{ visit: number; button: 'logout' | 'guardian' } | null>(null);

  useLayoutEffect(() => {
    if (openGuardianOnEntry && !dialogOpen) access?.open();
  }, [openGuardianOnEntry, access, dialogOpen]);

  useEffect(() => {
    if (!guardian || !setup?.expiresAt || setup.busy || setup.issue === 'codeExpired') return;
    const timer = setTimeout(guardian.syncTime, Math.max(0, setup.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [guardian, setup?.busy, setup?.expiresAt, setup?.issue]);

  // 홈 재조회 동안에는 버튼이 없다. 같은 방문에서 마지막으로 닫은 창의 진입점만 복원한다.
  useLayoutEffect(() => {
    const pending = restoreFocus.current;
    if (!pending) return;
    const guardianFocus = pending.button === 'guardian';
    if (blocked || pending.visit !== visit || !isHomeVisitCurrent(visit)
      || (guardianFocus && (destination || returnPhase || !childId))) {
      restoreFocus.current = null;
      return;
    }
    const button = guardianFocus ? guardianButtonRef : logoutButtonRef;
    const target = button.current;
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      if (restoreFocus.current !== pending) return;
      restoreFocus.current = null;
      if (button.current !== target || !isHomeVisitCurrent(visit) || guardian?.getSnapshot() || access?.getSnapshot()) return;
      if (!guardianFocus) target.focus?.();
      AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  });

  function dismiss() {
    if (!dialogOpen || !isHomeVisitCurrent(visit)) return;
    restoreFocus.current = { visit, button: 'logout' };
    setDismissed(true);
    // 로그아웃으로 중단된 홈 조회만 정리한다. 복귀하면서 새로 시작한 조회는 보존한다.
    if (!request.current) {
      if (state.kind === 'loading') setState({ kind: 'unknown' });
      if (state.kind === 'ready' && state.refreshing) setState({ ...state, refreshing: false });
    }
    dismissLogoutFeedback?.(visit);
  }

  const load = useCallback(async (action: 'enter' | 'refresh' | 'retry' = 'enter') => {
    if (!childId || opened.current || request.current || !isHomeVisitCurrent(visit)) return;
    const retryAt = getHomeRetryAt(visit);
    // 429는 기한이 지나도 같은 계정·아이의 명시적인 재시도에서만 해제한다.
    if (retryAt !== undefined) {
      if (action !== 'retry' || (retryAt !== null && retryAt > monotonicNow())) {
        setState({ kind: 'limited', retryAt: retryAt ?? undefined });
        return;
      }
      rememberHomeRetry(visit, undefined);
    }
    const returning = action !== 'refresh' ? takeConversationReturn?.(visit) : undefined;
    const aborter = new AbortController();
    request.current = aborter;
    const isCurrent = () => request.current === aborter && isHomeVisitCurrent(visit);
    setState(current => action === 'refresh' && current.kind === 'ready' ? { ...current, refreshing: true } : loading);
    try {
      const sentAt = monotonicNow();
      const result = await client.request({ method: 'GET', path: `/children/${childId}/home`, signal: aborter.signal });
      const receivedAt = monotonicNow();
      if (!isCurrent()) return;
      if (result.kind !== 'response') {
        setState({ kind: result.kind === 'transport_error' ? 'connection' : 'unknown' });
        return;
      }
      if (!client.isCurrentContext(result.context)) return;
      if (result.response.status === 401) {
        setState(loading);
        if (await receiveProtectedAuthResult(result, isCurrent)) return;
      }
      if (!isCurrent() || !client.isCurrentContext(result.context)) return;
      const parsed = await parseApiResponse(result.response, { kind: 'json', statuses: [200] });
      if (!isCurrent() || !client.isCurrentContext(result.context)) return;
      const data = parsed.kind === 'json' ? parseHomeData(parsed.data, childId) : null;
      if (data) {
        const delay = getHomeBoundaryDelay(data);
        // 서버 시간은 초 단위다. 자정 직전의 나머지 밀리초와 왕복 지연만큼 보수적으로 잠근다.
        const talkUntil = data.availability.canEnter ? sentAt + delay - 999 : undefined;
        const talkLocked = talkUntil !== undefined && monotonicNow() >= talkUntil;
        const enterWithFade = registrationEntrancePending.current;
        registrationEntrancePending.current = false;
        setState({ kind: 'ready', data, refreshAt: receivedAt + delay, talkUntil, talkLocked, animateRegistrationEntry: enterWithFade });
        const conversationId = data.activeConversationId;
        const ending = returning?.scope.ending;
        if (returning && ending) {
          if (data.availability.reason === 'OUTSIDE_SERVICE_HOURS' || returning.scope.serviceDate !== data.availability.serviceDate
            || (conversationId && conversationId.toLowerCase() !== ending.conversationId)) {
            returning.scope.ending = undefined;
            return;
          }
          // CLOSING에는 활성 ID가 없을 수 있다. 이전에 확정한 종료 의사만 복원한다.
          ending.deadline = Math.min(ending.deadline, sentAt + delay - 999);
          opened.current = true;
          setConversation(returning);
          setDestination({ route: HOME_DESTINATIONS.conversation, childId, intent: 'resume', conversationId: ending.conversationId });
        } else if (returning?.returnIntent && conversationId && talkUntil !== undefined && !talkLocked
          && returning.scope.serviceDate === data.availability.serviceDate
          && returning.returnIntent.conversationId === conversationId.toLowerCase()
          && monotonicNow() < returning.returnIntent.deadline) {
          opened.current = true;
          setConversation(returning);
          setDestination({ route: HOME_DESTINATIONS.conversation, childId, intent: 'resume', conversationId });
        }
        return;
      }
      const recovery = classifyRecovery(parsed, 'general');
      if (recovery.kind === 'rate_limited') {
        const deadline = recovery.retryAfter.kind === 'valid' ? receivedAt + recovery.retryAfter.seconds * 1000 : undefined;
        const nextRetry = deadline !== undefined && deadline <= Number.MAX_SAFE_INTEGER ? deadline : undefined;
        rememberHomeRetry(visit, nextRetry ?? null);
        setState({ kind: 'limited', retryAt: nextRetry });
      } else if (recovery.kind === 'resource_not_found') {
        setState({ kind: 'child' });
      } else {
        setState({ kind: 'unknown' });
      }
    } finally {
      if (request.current === aborter) request.current = null;
    }
  }, [childId, client, getHomeRetryAt, isHomeVisitCurrent, receiveProtectedAuthResult, rememberHomeRetry, takeConversationReturn, visit]);

  useLayoutEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => {
      if (mounted) return load();
    });
    return () => {
      mounted = false;
      const pending = request.current;
      request.current = null;
      pending?.abort();
    };
  }, [load]);

  useLayoutEffect(() => {
    if (!logoutPending) return;
    // 홈을 다시 요청하지 않고 기존 장면만 보존한다. 전환 전 조회는 새 문맥에 적용하지 않는다.
    const pending = request.current;
    request.current = null;
    pending?.abort();
  }, [logoutPending]);

  useEffect(() => {
    if (blocked || state.kind !== 'ready' || state.refreshing || destination) return;
    const refresh = setTimeout(() => { void load('refresh'); }, Math.max(0, state.refreshAt - monotonicNow()));
    const lock = state.talkUntil !== undefined && !state.talkLocked
      ? setTimeout(() => {
        setState(current => current === state ? { ...state, talkLocked: true } : current);
      }, Math.max(0, state.talkUntil - monotonicNow()))
      : undefined;
    return () => {
      clearTimeout(refresh);
      clearTimeout(lock);
    };
  }, [blocked, destination, load, state]);

  const backToHome = useCallback((transition?: 'manual' | 'farewell') => {
    if (blocked || !opened.current || !isHomeVisitCurrent(visit)) return;
    // 수동 복귀와 정상 작별만 장면을 되감는다. 자동 만료·보호 전환은 기다리지 않는다.
    if (transition && conversation && !reduceMotion && state.kind === 'ready'
      && state.talkUntil !== undefined && monotonicNow() < state.talkUntil) {
      setReturnPhase(transition);
    }
    conversation?.scope.stop?.();
    setConversation(undefined);
    opened.current = false;
    setDestination(undefined);
    void load();
  }, [blocked, conversation, isHomeVisitCurrent, load, reduceMotion, state, visit]);
  const finishConversation = useCallback((animate: boolean) => {
    backToHome(animate ? 'farewell' : undefined);
  }, [backToHome]);

  useEffect(() => {
    if (blocked || (!destination && !returnPhase) || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (destination && !conversation?.scope.back?.()) backToHome('manual');
      return true;
    });
    return () => subscription.remove();
  }, [backToHome, blocked, conversation, destination, returnPhase]);

  function open(next: HomeDestination) {
    if (blocked || guardian?.getSnapshot() || access?.getSnapshot() || returnPhase || opened.current || request.current || !isHomeVisitCurrent(visit)) return;
    restoreFocus.current = null;
    if (next.route === HOME_DESTINATIONS.guardian) {
      if (access) access.open();
      else if (!getGuardianAccess) guardian?.open();
      return;
    }
    opened.current = true;
    setDestination(next);
  }

  function openConversation() {
    if (guardian?.getSnapshot() || access?.getSnapshot()) return;
    if (!childId || state.kind !== 'ready' || state.talkUntil === undefined || monotonicNow() >= state.talkUntil) return;
    if (blocked || returnPhase || opened.current || request.current || !isHomeVisitCurrent(visit)) return;
    if (getConversationScope) {
      const scope = getConversationScope(visit, childId, state.data.availability.serviceDate);
      if (!scope) return;
      setConversation({ scope });
    }
    const conversationId = state.data.activeConversationId;
    open(conversationId
      ? { route: HOME_DESTINATIONS.conversation, childId, intent: 'resume', conversationId }
      : { route: HOME_DESTINATIONS.conversation, childId, intent: 'start' });
  }

  function closeGuardian(confirm = false) {
    if (!guardian || !setup || guardian.getSnapshot() !== setup) return;
    if (confirm) guardian.confirm();
    else guardian.close();
    if (!guardian.getSnapshot() && isHomeVisitCurrent(visit)) {
      restoreFocus.current = { visit, button: 'guardian' };
      void load();
    }
  }

  async function accessAction(action: () => void | Promise<void>) {
    if (!access || !gate || access.getSnapshot() !== gate) return;
    await action();
    if (!access.getSnapshot() && !guardian?.getSnapshot() && isHomeVisitCurrent(visit)) {
      restoreFocus.current = { visit, button: 'guardian' };
      void load();
    }
  }

  function logout() {
    if (blocked || returnPhase || logoutSeconds || !isHomeVisitCurrent(visit)) return;
    restoreFocus.current = null;
    setDismissed(false);
    void submitLogout();
  }

  // 요청 중에는 민감한 화면 트리를 제거하되 현재 방문의 목적지와 조회 결과는 유지한다.
  if (logoutPending) {
    // 로그아웃이 거절돼 같은 방문의 홈을 다시 그려도 진입 효과는 반복하지 않는다.
    if (showGoogleEntry) setShowGoogleEntry(false);
    return null;
  }

  // CLOSING 복귀에서도 안내가 끝날 때까지 같은 화면을 유지한다. 실제 요청 기한은 이전 값으로 제한한다.
  const deadline = state.kind === 'ready' ? state.talkUntil ?? state.refreshAt : undefined;
  const renderConversation = conversation && destination?.route === HOME_DESTINATIONS.conversation
    && state.kind === 'ready' && deadline !== undefined
    ? (layout: ConversationLayout, opening?: Animated.Value) => (
      <ConversationEntry home={state.data} {...conversation} visit={visit} deadline={deadline}
        layout={layout} opening={opening} reduceMotion={reduceMotion} onHome={finishConversation} onRequestHome={() => backToHome('manual')} />
    ) : undefined;

  const logoutProps = { onLogout: logout, logoutButtonRef, logoutDisabled: logoutSeconds > 0, logoutRetryAt };
  const display = state.kind === 'ready' ? {
    data: state.data,
    refreshing: state.refreshing,
    talkState: state.refreshing || state.talkLocked ? 'checking' as const : getHomeTalkState(state.data),
    animateRegistrationEntry: state.animateRegistrationEntry,
  } : {
    fallback: <HomeFeedback kind={state.kind} retryAt={state.kind === 'limited' ? state.retryAt : undefined}
      onRetry={() => { if (!blocked) void load('retry'); }} {...logoutProps} />,
  };

  const home = (
    <View style={styles.screen} pointerEvents={blocked ? 'none' : 'auto'} accessibilityElementsHidden={blocked}
      importantForAccessibility={blocked ? 'no-hide-descendants' : 'auto'}>
      {(destination && !renderConversation) || !childId
        ? <ScrollView bounces={false} style={styles.screen} contentContainerStyle={styles.container}>
          {destination ? <HomeDestinationPreview destination={destination} onBack={() => backToHome()} /> : <>
            <AppText accessibilityRole="header" style={styles.title}>홈</AppText>
            <AppText style={styles.description}>화면을 준비하고 있어요.</AppText>
          </>}
          <DialogButton large secondary buttonRef={logoutButtonRef} disabled={logoutSeconds > 0} onPress={logout}
            label={logoutSeconds ? logoutSeconds + '초 후 로그아웃 가능' : '로그아웃'} />
        </ScrollView>
        : <HomeScreen renderConversation={renderConversation} {...display} {...logoutProps} reduceMotion={reduceMotion} onTalk={openConversation}
          onReturnComplete={returnPhase === 'manual' || returnPhase === 'farewell' ? finishReturn : undefined}
          returningFromFarewell={returnPhase === 'farewell'} waitingForHome={returnPhase === 'waiting'}
          guardianButtonRef={guardianButtonRef} onGuardian={() => open({ route: HOME_DESTINATIONS.guardian, childId })}
          onRefresh={() => { if (!blocked && !returnPhase) void load('refresh'); }} />}
    </View>
  );
  return <View style={styles.screen}>
    {showGoogleEntry
      ? <GoogleEntrance reduceMotion={reduceMotion} ready={state.kind === 'ready'}>{home}</GoogleEntrance>
      : home}
    {dialogOpen && <HomeLogoutDialog kind={logoutFailure ?? 'failed'} onDismiss={dismiss} />}
    {guardian && setup && !dialogOpen && <GuardianSetupView {...setup} issue={setup.issue}
      onCodeChange={guardian.changeCode} onIssue={guardian.issue} onVerify={guardian.verify}
      onSave={guardian.save} onClose={() => closeGuardian()} onConfirm={() => closeGuardian(true)} />}
    {access && gate && !dialogOpen && <GuardianAccessView {...gate}
      onSubmit={pin => { void accessAction(() => access.submit(pin)); }}
      onClose={() => { void accessAction(access.close); }} onConfirm={() => { void accessAction(access.confirm); }}
      onLock={() => { void accessAction(access.lock); }} />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  title: { ...typography.title, color: colors.textPrimary, textAlign: 'center' },
  description: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  container: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 32 },
});

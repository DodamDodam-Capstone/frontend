import { uuid } from 'expo-modules-core';

import type { ApiClient, ApiResult, AuthContext } from '../api/client';
import type { HomeData } from '../home/homeData';
import { createReplyReceiver, type ActiveConversation } from './reply/replyReceiver';
import { createEndController, type EndIntent } from './endController';
import { firstGreeting } from './conversationData';
import { requestConversation, type RequestIntent } from './conversationRequest';
import { createTurnRecovery } from './turnRecoveryController';
import { recoveryFor, replaceResolved, withProcessing } from './turnRecoveryState';
import { clearVoice, createVoiceController, reconcileVoice, type PermissionPrompt, type VoiceHandoff, type VoiceScope } from './voiceController';

type PresentedConversation = { conversationId: string; deadline: number };
export type ConversationReturn = PresentedConversation & (
  | { kind: 'active' }
  | { kind: 'permission'; prompt: PermissionPrompt }
);
export type ConversationVisit = { scope: ConversationScope; returnIntent?: ConversationReturn };

// 대화 내용은 방문 범위다. 복귀할 때는 같은 대화를 서버에서 다시 확인한다.
export type ConversationScope = {
  serviceDate: string;
  voice?: VoiceScope;
  presented?: PresentedConversation;
  greetedId?: string;
  startKey?: string;
  uncertain?: boolean;
  limit?: number | null;
  stop?: () => void;
  back?: () => boolean;
  ending?: EndIntent;
  expire?: (context: AuthContext) => boolean;
  pendingLimit?: {
    context: AuthContext; startKey?: string; retryAt: number;
    conversation?: { serviceDate: string; deadline: number };
  };
};

// 헤더 수신 시점의 정보만 보관한다. 화면이 먼저 닫혀도 같은 요청의 기한을 한 번만 인계한다.
export function retainPendingLimit(scope: ConversationScope, client: ApiClient, rememberHomeRetry: (retryAt: number) => void) {
  const pending = scope.pendingLimit;
  scope.pendingLimit = undefined;
  if (!pending || scope.startKey !== pending.startKey || !client.isCurrentContext(pending.context)) return;
  const { conversation, retryAt } = pending;
  if (!conversation) return rememberHomeRetry(retryAt);
  if (conversation.serviceDate !== scope.serviceDate || performance.now() >= conversation.deadline) return;
  if (retryAt > (scope.limit ?? 0)) scope.limit = retryAt;
}

type Snapshot =
  | { phase: 'checking' | 'starting' | 'restoring'; checkingStart?: boolean }
  | { phase: 'startFailed' | 'retryStart' | 'uncertain' | 'restoreFailed'; limited?: boolean; retryAt?: number; connection?: boolean }
  | ActiveConversation
  | { phase: 'stopped'; status?: 'CLOSING' | 'ENDED' };

type Options = ConversationVisit & {
  client: ApiClient;
  preview?: boolean;
  devMock?: boolean;
  refreshEntry?: () => Promise<void>;
  greetingAudio?: boolean;
  home: HomeData;
  deadline: number;
  current: () => boolean;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
  rememberHomeRetry: (deadline: number | null | undefined) => void;
  onHome: (animate: boolean) => void;
  receiveTurn?: (handoff: VoiceHandoff) => void;
};

export function createConversationController(options: Options) {
  const { home, scope, client, returnIntent } = options;
  let onHome = options.onHome;
  let deadline = Math.min(options.deadline, returnIntent?.deadline ?? Infinity, scope.ending?.deadline ?? Infinity);
  const day = { ...home.availability, childId: home.child.childId };
  const listeners = new Set<() => void>();
  const aborter = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inactive = false;
  let homeAvailable = false;
  let panelReady = false;
  // 안내 말풍선은 이번 화면에서 보낸 녹음에만 속한다. 복원이나 수동 재확인에서는 만들지 않는다.
  let transcribing = false;
  let greetingPending = !!options.greetingAudio && !options.preview && !returnIntent;
  let recovery: ReturnType<typeof createTurnRecovery> | undefined;
  let voice: ReturnType<typeof createVoiceController> | undefined;
  let snapshot: Snapshot = { phase: 'checking' };
  let intent: RequestIntent;
  const context = client.captureCurrentContext();

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach(listener => listener());
  }

  function sameHome() {
    return options.current() && client.isCurrentContext(context) && day.canEnter
      && day.serviceDate === scope.serviceDate && performance.now() < deadline;
  }

  function current() {
    return !aborter.signal.aborted && scope.stop === stop && sameHome();
  }

  const reply = createReplyReceiver({
    client, current, leave, publish, childId: day.childId, panelReady: () => panelReady,
    hide() {
      // 접근 거절을 받은 뒤 본문 판독 중 앱을 떠나면 자동 복원할 수 없다.
      scope.presented = undefined;
      publish({ phase: 'checking' });
    },
    read: () => snapshot.phase === 'active' ? snapshot : undefined,
    receiveProtectedAuthResult: options.receiveProtectedAuthResult,
  });

  const end = createEndController({
    scope, client, childId: day.childId, deadline: () => deadline,
    current: () => scope.stop === stop && options.current() && client.isCurrentContext(context)
      && day.serviceDate === scope.serviceDate,
    activeId: () => snapshot.phase === 'active' ? snapshot.conversationId : undefined,
    prompt(open) {
      if (open) voice?.openEndPrompt();
      else voice?.cancelEndPrompt();
      recovery?.setInactive(open || inactive);
    },
    protect() {
      stopActivity(true);
      publish({ phase: 'checking' });
    },
    home: leave,
    login() {
      if (context && scope.expire?.(context)) return;
      recheck();
    },
    recheck,
  });

  // 종료 결과를 기다리는 동안에도 기존 녹음·발화·재생은 즉시 무효화한다.
  function stopActivity(discard: boolean) {
    if (aborter.signal.aborted) return;
    aborter.abort();
    greetingPending = false;
    recovery?.stop();
    recovery = undefined;
    voice?.stop();
    voice = undefined;
    reply.interrupt();
    if (scope.stop !== stop) return;
    scope.presented = undefined;
    if (discard) {
      clearVoice(scope.voice);
      scope.voice = undefined;
    }
  }

  function stop(status?: 'CLOSING' | 'ENDED') {
    if (snapshot.phase === 'stopped') return;
    clearTimeout(timer);
    end.stop();
    stopActivity(!!status || performance.now() >= deadline);
    if (scope.stop === stop) {
      // 네이티브 전경 세대가 먼저 바뀌었으면 진입 컨트롤러가 문맥을 폐기할 때 인계한다.
      if (options.current()) retainPendingLimit(scope, client, options.rememberHomeRetry);
      scope.back = undefined;
      scope.stop = undefined;
    }
    publish({ phase: 'stopped', status });
  }

  function leave(status?: 'CLOSING' | 'ENDED', animate = false) {
    if (scope.stop !== stop) return;
    stop(status);
    if (options.current()) onHome(animate);
  }

  function recheck() {
    if (!options.refreshEntry) return leave();
    stop();
    void options.refreshEntry();
  }

  function scheduleClose() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (end.getSnapshot().phase === 'midnight') return;
      if (snapshot.phase === 'active' || scope.ending || end.getSnapshot().onFarewellEnd) end.midnight();
      else leave('CLOSING');
    }, Math.max(0, Math.ceil(deadline - performance.now())));
  }

  function failure() {
    if (intent.kind === 'start') return 'startFailed';
    if (intent.kind === 'resume') return 'restoreFailed';
    return 'uncertain';
  }

  function startRecovery(owner: VoiceScope, initial: ActiveConversation) {
    const pending = owner.pending;
    const state = recoveryFor(owner, day.childId, initial);
    owner.recovery = state;
    let visible = initial;
    recovery = createTurnRecovery({
      client, state, devMock: options.devMock === true, restored: !!initial.processingTurnId,
      current: () => current() && scope.voice === owner && owner.pending === pending && owner.recovery === state,
      receiveProtectedAuthResult: options.receiveProtectedAuthResult,
      close: leave,
      protect() {
        reply.pauseChild();
        scope.presented = undefined;
        publish({ phase: 'checking' });
      },
      recheck,
      publish(view) {
        if (view.dialog || view.phase !== 'thinking') transcribing = false;
        visible = { ...visible, recovery: view, canInput: false, transcribing };
        publish(visible);
        rememberPresentation();
      },
      progress({ target, turn }) {
        const next = withProcessing(visible, target, turn);
        if (!next) return false;
        if (turn?.messages.some(message => message.role === 'child')) transcribing = false;
        visible = next;
        return true;
      },
      complete({ data, turn, target }) {
        if (!voice || snapshot !== visible || inactive) return false;
        const last = visible.turns[visible.turns.length - 1];
        if (visible.processingTurnId && last?.clientRequestId
          && last.clientRequestId.toLowerCase() !== target.clientRequestId?.toLowerCase()) return false;
        // resume이 이미 보여 준 최종 발화는 문구만 갱신한다. 음성을 다시 요청하지 않는다.
        const turns = replaceResolved(visible, target.clientRequestId, turn);
        const result = turns
          ? { turns, state: { phase: 'done' } as const }
          : reply.prepareUpload(target, data, true);
        if (!result) return false;
        recovery = undefined;
        voice.complete(result, turn);
        return true;
      },
    });
    if (inactive || end.getSnapshot().phase === 'confirm') publish(initial);
    else recovery.setInactive(false);
  }

  async function run(): Promise<void> {
    if (!current()) return;
    publish(intent.kind === 'check' ? { phase: 'checking', checkingStart: true }
      : { phase: intent.kind === 'resume' ? 'restoring' : 'starting' });
    const attempt = intent;
    const startKey = attempt.kind === 'start' ? attempt.key : scope.startKey;
    const ownsAttempt = () => current() && (attempt.kind === 'resume' || scope.startKey === startKey);
    const result = await requestConversation(client, day, attempt, {
      current: ownsAttempt, signal: aborter.signal, receiveProtectedAuthResult: options.receiveProtectedAuthResult,
      startRejected: key => {
        if (ownsAttempt() && scope.startKey === key) scope.uncertain = false;
      },
      onLimitHeaders: retryAt => {
        if (!context || !ownsAttempt()) return;
        scope.pendingLimit = {
          context, startKey, retryAt,
          conversation: attempt.kind === 'check' ? undefined : { serviceDate: day.serviceDate, deadline },
        };
      },
      rememberCsrfLimit: retryAt => {
        // 홈으로 돌아간 뒤에는 화면을 복원하지 않고 같은 계정·아이의 기한만 연장한다.
        if (sameHome() && retryAt > (scope.limit ?? 0)) scope.limit = retryAt;
      },
      // POST가 실제로 전송된 뒤 이탈하면 다음 방문에서도 상태 확인만 허용한다.
      sent: () => { if (attempt.kind === 'start') scope.uncertain = true; },
    });
    if (!ownsAttempt() || result.kind === 'ignored') return;
    scope.pendingLimit = undefined;
    if (attempt.kind === 'start' && result.kind !== 'lost') {
      scope.uncertain = false;
      // 종료된 대화의 시작 키는 폐기하고 다음 명시적 대화 시작에서만 새 키를 만든다.
      if (result.kind === 'ended') scope.startKey = undefined;
    }
    if ((result.kind === 'available' || result.kind === 'existing') && result.deadline !== undefined && result.deadline < deadline) {
      deadline = result.deadline;
      if (!current()) return leave('CLOSING');
      scheduleClose();
    }
    switch (result.kind) {
      case 'available':
        // 빈 홈은 미접수 증거가 아니다. 이 방문의 별도 사용자 동작에서만 기존 키를 다시 보낸다.
        if (!startKey) return publish({ phase: 'uncertain' });
        intent = { kind: 'start', key: startKey };
        publish({ phase: 'retryStart' });
        return;
      case 'existing':
        scope.uncertain = false;
        scope.startKey = undefined;
        intent = { kind: 'resume', id: result.id };
        return run();
      case 'active': {
        const { conversationId, processingTurnId } = result.conversation;
        if (scope.voice?.conversationId !== conversationId) {
          clearVoice(scope.voice);
          scope.voice = { conversationId };
        }
        if (intent.kind === 'resume') reconcileVoice(scope.voice, day.childId, result.conversation.turns, options.receiveTurn);
        if (!current()) return;
        scope.startKey = undefined;
        scope.uncertain = false;
        const active = { phase: 'active', status: 'ACTIVE', ...result.conversation,
          canInput: !processingTurnId, greeting: intent.kind === 'start' ? firstGreeting(home.child.nickname) : undefined } as const;
        // 시작 200·409 및 유실 후 발견한 기존 대화는 위에서 resume으로 바뀐다.
        // 생성 201만 허용한다. 인사 도중 나가도 같은 대화에서 다시 틀지 않는다.
        greetingPending = greetingPending && intent.kind === 'start' && !processingTurnId
          && !scope.voice.pending && scope.greetedId !== conversationId;
        if (greetingPending) scope.greetedId = conversationId;
        if (options.preview) return publish(active);
        const owner = scope.voice;
        if (!processingTurnId && !owner.pending) owner.recovery = undefined;
        voice = createVoiceController({
          client, childId: day.childId, deadline, scope: scope.voice,
          current: () => current() && snapshot.phase === 'active' && snapshot.conversationId === conversationId
            && !snapshot.recovery && !snapshot.processingTurnId && (!snapshot.reply || snapshot.canInput),
          prepareReply: reply.prepareUpload,
          publish(controls, result, failure) {
            // 첫 진입 이후에는 새로 누적된 발화와 인사 상태를 유지한다.
            const previous = snapshot.phase === 'active' ? snapshot : active;
            if (controls.phase !== 'pending') transcribing = !inactive && controls.phase === 'sending';
            const next = { ...previous, transcribing, voice: controls, reply: undefined, canInput: controls.phase === 'idle' && !controls.dialog };
            if (controls.phase === 'pending') {
              return startRecovery(owner, { ...next, voice: { ...controls, dialog: undefined } });
            }
            if (failure) return void reply.present(next, { turns: previous.turns, state: { phase: 'done', failure } });
            if (greetingPending) return publish({ ...next, canInput: false, reply: { phase: 'loading' } });
            if (result) void reply.present(next, result);
            else if (next.canInput) reply.enableInput(next);
            else publish(next);
          },
          close: () => leave('CLOSING'), receiveProtectedAuthResult: options.receiveProtectedAuthResult,
          receiveTurn: options.receiveTurn,
        });
        voice.begin(returnIntent?.kind === 'permission' ? returnIntent.prompt : undefined, !!processingTurnId);
        if (inactive) voice.setInactive(true);
        return;
      }
      case 'lost':
        intent = { kind: 'check' };
        publish({ phase: 'uncertain' });
        return;
      case 'failed':
        if (result.limited) {
          if (intent.kind === 'check') options.rememberHomeRetry(result.retryAt ?? null);
          else scope.limit = result.retryAt ?? null;
        }
        publish({ phase: failure(), limited: result.limited, retryAt: result.retryAt, connection: result.connection });
        return;
      case 'closed':
      case 'ended':
        leave(result.kind === 'closed' ? 'CLOSING' : 'ENDED');
    }
  }

  // Android의 지연 후 뒤로 가기와 실제 표시된 오류창에서만 수동 복귀를 허용한다.
  function canRequestHome() {
    return homeAvailable && !inactive && current() && snapshot.phase !== 'active'
      && !(snapshot.phase === 'checking' && !snapshot.checkingStart) && end.getSnapshot().phase === 'idle';
  }

  async function begin() {
    if (aborter.signal.aborted || snapshot.phase !== 'checking' || scope.stop === stop || !options.current()) return;
    scope.stop?.();
    scope.stop = stop;
    scope.back = () => inactive || (snapshot.phase === 'active' && !panelReady)
      || end.back() || !canRequestHome();
    if (scope.ending) {
      // 복귀가 허용돼도 종료한 대화를 resume하거나 새 대화를 열지 않는다.
      if (day.serviceDate !== scope.serviceDate
        || (home.activeConversationId && home.activeConversationId.toLowerCase() !== scope.ending.conversationId)) {
        scope.ending = undefined;
        return leave();
      }
      scheduleClose();
      return end.restore();
    }
    if (!current()) return leave('CLOSING');
    // 복귀는 동일 ACTIVE에 대한 resume만 가능하다. start나 다른 대화로 대체하지 않는다.
    if (returnIntent && (returnIntent.conversationId !== home.activeConversationId?.toLowerCase()
      || returnIntent.conversationId !== scope.voice?.conversationId || scope.limit !== undefined)) return leave();
    scheduleClose();
    if (scope.voice && home.activeConversationId?.toLowerCase() !== scope.voice.conversationId) {
      clearVoice(scope.voice);
      scope.voice = undefined;
    }
    if (home.activeConversationId) {
      scope.uncertain = false;
      scope.startKey = undefined;
      intent = { kind: 'resume', id: home.activeConversationId };
    } else if (scope.uncertain) {
      intent = { kind: 'check' };
    } else {
      scope.startKey ??= uuid.v4();
      intent = { kind: 'start', key: scope.startKey };
    }
    if (scope.limit !== undefined) {
      publish({ phase: failure(), limited: true, retryAt: scope.limit ?? undefined });
      return;
    }
    if (intent.kind === 'check') return publish({ phase: 'uncertain' });
    await run();
  }

  async function retry() {
    if (!current() || (snapshot.phase !== 'uncertain' && snapshot.phase !== 'startFailed'
      && snapshot.phase !== 'restoreFailed' && snapshot.phase !== 'retryStart')
      || (intent.kind === 'start' && (intent.key !== scope.startKey || (scope.limit ?? 0) > performance.now()))
      || (snapshot.retryAt !== undefined && performance.now() < snapshot.retryAt)) return;
    if (intent.kind === 'check') options.rememberHomeRetry(undefined);
    // 시작 429 후 수동 확인으로 넘어온 경우에도 사용자가 기다린 기한만 소비한다.
    if (intent.kind !== 'check' || scope.limit === snapshot.retryAt) scope.limit = undefined;
    await run();
  }

  // 보호막 뒤에서 응답이나 전환이 끝날 수 있다. 두 조건이 함께 충족된 최초 표시만 기억한다.
  function rememberPresentation() {
    if (panelReady && !inactive && current() && snapshot.phase === 'active') {
      scope.presented ??= { conversationId: snapshot.conversationId, deadline };
      reply.panelVisible(snapshot);
    }
  }

  return {
    beginReply: reply.begin, dismissReply: reply.dismiss,
    begin, retry, stop, end, exit: () => { if (!aborter.signal.aborted) leave(); },
    setHomeHandler(handler: Options['onHome']) { onHome = handler; },
    setHomeAvailable(value: boolean) { homeAvailable = value; },
    canRequestHome,
    panelReady() {
      panelReady = true;
      rememberPresentation();
      if (greetingPending && snapshot.phase === 'active' && !inactive && current()) {
        greetingPending = false;
        void reply.greet(snapshot);
      }
    },
    setInactive(value: boolean) {
      inactive = value;
      end.setInactive(value);
      if (aborter.signal.aborted) return;
      // 보호막 뒤에 준비된 인사는 복귀해도 뒤늦게 시작하지 않는다.
      if (inactive) {
        greetingPending = false;
        if (transcribing && snapshot.phase === 'active') publish({ ...snapshot, transcribing: false });
        transcribing = false;
      }
      reply.setForeground(!value);
      if (!inactive) rememberPresentation();
      voice?.setInactive(value);
      recovery?.setInactive(value || end.getSnapshot().phase === 'confirm');
    },
    signal: aborter.signal,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    accepts(conversationId: string, turnId?: string) {
      return current() && snapshot.phase === 'active' && snapshot.conversationId === conversationId.toLowerCase()
        && (turnId === undefined || snapshot.processingTurnId?.toLowerCase() === turnId.toLowerCase());
    },
  };
}

import { uuid } from 'expo-modules-core';
import { Linking, Platform } from 'react-native';

import type { ApiClient, ApiResult } from '../api/client';
import { getMicrophonePermission, requestMicrophonePermission } from '../onboarding/microphonePermission';
import type { Turn } from './conversationData';
import type { RecoveryState } from './turnRecoveryController';
import type { ReplyOwner, ReplyResult, ReplyState } from './reply/replyData';
import { VoiceFileError } from './voiceFile';
import { createVoiceRecorder } from './voiceRecorder';
import { requestVoice, type VoiceOutcome, type VoiceUpload } from './voiceRequest';
import type { VoiceControls } from './voiceTypes';

export type VoiceHandoff = { upload: VoiceUpload; outcome: VoiceOutcome };
export type PermissionPrompt = {
  deadline: number;
  result: ReturnType<typeof requestMicrophonePermission>;
};

export type VoiceScope = {
  prompt?: PermissionPrompt;
  conversationId: string;
  pending?: VoiceHandoff;
  statusWindow?: { receivedAt: number; retryAt?: number };
  recovery?: RecoveryState;
  expiry?: ReturnType<typeof setTimeout>;
  retryAt?: number;
  checkSettings?: boolean;
  checkedOnReturn?: boolean;
};

function takeBack(scope: VoiceScope, item: VoiceUpload) {
  if (scope.pending?.upload !== item) return;
  clearTimeout(scope.expiry);
  scope.expiry = undefined;
  scope.pending = undefined;
  scope.statusWindow = undefined;
  scope.checkedOnReturn = false;
}

export function clearVoice(scope?: VoiceScope) {
  if (!scope) return;
  scope.recovery = undefined;
  if (!scope.pending) return;
  const { upload } = scope.pending;
  takeBack(scope, upload);
  upload.file.dispose();
}

// 권한이 사라지면 원본만 지운다. 미확인 요청의 식별자와 중복 방지는 유지한다.
export async function checkPendingVoicePermission(scope?: VoiceScope, foreground = false) {
  if (!scope) return;
  const upload = scope.pending?.upload;
  if (!scope.checkSettings && !upload?.file.size) return;
  scope.checkSettings = false;
  // 같은 복귀의 홈 → 이어하기에서 권한을 중복 조회하지 않는다.
  if (!foreground && scope.checkedOnReturn) {
    scope.checkedOnReturn = false;
    return;
  }
  scope.checkedOnReturn = foreground && !!upload;
  const permission = await getMicrophonePermission().catch(() => undefined);
  if (upload && scope.pending?.upload === upload && permission !== 'granted') upload.file.dispose();
}

export function reconcileVoice(scope: VoiceScope, childId: string, turns: Turn[], receive?: (handoff: VoiceHandoff) => void) {
  const pending = scope.pending;
  if (!pending) return;
  const { upload, outcome } = pending;
  if (upload.childId.toLowerCase() !== childId.toLowerCase() || upload.conversationId !== scope.conversationId) {
    clearVoice(scope);
    return;
  }
  // resume의 발화 순서나 마지막 문장으로 응답 유실 건의 성공을 추정하지 않는다.
  const target = scope.recovery?.target;
  const turnId = outcome.kind === 'processing' ? outcome.turnId
    : target?.clientRequestId === upload.clientRequestId ? target.turnId : undefined;
  if (turnId) {
    const turn = turns.find(item => item.turnId.toLowerCase() === turnId.toLowerCase());
    if (turn && turn.status !== 'PROCESSING' && (target?.sequence === undefined || turn.sequence === target.sequence)
      && (!turn.clientRequestId || turn.clientRequestId.toLowerCase() === upload.clientRequestId.toLowerCase())) {
      clearVoice(scope);
      receive?.({ upload, outcome: turn.status === 'SUCCEEDED' ? { kind: 'succeeded', turnId }
        : { kind: 'failed', turnId, errorCode: turn.errorCode } });
      return;
    }
  }
  void checkPendingVoicePermission(scope);
}

type Options = {
  scope: VoiceScope;
  childId: string;
  deadline: number;
  client: ApiClient;
  current: () => boolean;
  prepareReply?: (owner: ReplyOwner, data: unknown) => ReplyResult | undefined;
  publish: (controls: VoiceControls, reply?: ReplyResult, failure?: ReplyState['failure']) => void;
  close: () => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
  receiveTurn?: (handoff: VoiceHandoff) => void;
};

export function createVoiceController(options: Options) {
  const { scope, client } = options;
  let controls: VoiceControls;
  let recorder: ReturnType<typeof createVoiceRecorder> | undefined;
  let meter: ((db: number | undefined) => void) | undefined;
  let upload: VoiceUpload | undefined;
  let attempt = new AbortController();
  let stopped = false;
  let inactive = false;
  let requesting = false;
  let endPrompt = false;
  let sendQueued = false;

  function current() {
    return !stopped && options.current() && performance.now() < options.deadline;
  }

  function update(phase: VoiceControls['phase'], dialog?: VoiceControls['dialog'], reply?: ReplyResult, failed?: ReplyState['failure']) {
    // 이미 교체된 버튼이나 닫힌 팝업의 이벤트는 다음 동작으로 해석하지 않는다.
    const next: VoiceControls = {
      phase, dialog, retryAt: scope.retryAt,
      pendingKind: phase === 'pending' ? (scope.pending?.outcome.kind === 'processing' ? 'processing' : 'uncertain') : undefined,
      onPress() {
        if (controls !== next || endPrompt || inactive || !current() || dialog || (scope.retryAt ?? 0) > performance.now()) return;
        if (phase === 'idle') void start();
        if (phase === 'recording') void finish(false);
        if (phase === 'ready') void send();
      },
      onConfirm() {
        if (controls !== next || endPrompt || inactive || !current() || !dialog) return;
        if (dialog === 'permission' || dialog === 'settings') void allow(dialog);
        else update(phase);
      },
      onDismiss() { if (controls === next && !endPrompt && current() && dialog) update(phase); },
    };
    meter = undefined;
    if (phase === 'recording') {
      next.subscribeMetering = receive => {
        if (controls === next) meter = receive;
        return () => { if (controls === next && meter === receive) meter = undefined; };
      };
    }
    controls = next;
    options.publish(next, reply, failed);
  }

  function discard() {
    meter = undefined;
    sendQueued = false;
    attempt.abort();
    recorder?.discard();
    recorder = undefined;
    if (upload && scope.pending?.upload === upload) {
      // 전송 후 응답을 받기 전에 이탈하면 이때부터 같은 키의 결과가 불명확하다.
      scope.statusWindow ??= { receivedAt: performance.now() };
    } else upload?.file.dispose();
    upload = undefined;
  }

  function failure(error?: unknown) {
    discard();
    if (current()) update('idle', error instanceof VoiceFileError ? error.dialog : 'recordingError');
  }

  async function allow(dialog: 'permission' | 'settings') {
    requesting = true;
    update('preparing');
    try {
      if (dialog === 'settings') {
        scope.checkSettings = true;
        await Linking.openSettings();
        if (current()) update('idle');
        return;
      }
      const result = requestMicrophonePermission();
      // Android에서는 Activity 복귀보다 늦게 도착할 수 있는 권한 결과를 따로 인계한다.
      if (Platform.OS === 'android') scope.prompt = { deadline: options.deadline, result };
      const permission = await result;
      if (current()) {
        scope.prompt = undefined;
        update('idle', permission === 'granted' ? undefined : 'denied');
      }
    } catch {
      if (current()) {
        scope.prompt = undefined;
        scope.checkSettings = false;
        failure();
      }
    } finally { requesting = false; }
  }

  async function finishPrompt(prompt: PermissionPrompt) {
    const { signal } = attempt;
    const live = () => current() && !signal.aborted;
    update('preparing');
    try {
      // 복귀보다 OS 결과가 늦을 수 있다. 이전 결과만으로 현재 권한을 판단하지 않는다.
      await prompt.result;
      if (!live()) return;
      const permission = await getMicrophonePermission();
      if (live()) update('idle', permission === 'granted' ? undefined : 'denied');
    } catch { if (live()) failure(); }
  }

  async function start() {
    scope.retryAt = undefined;
    attempt = new AbortController();
    const { signal } = attempt;
    const live = () => !signal.aborted && current();
    update('preparing');
    try {
      const permission = await getMicrophonePermission();
      if (!live()) return;
      if (permission !== 'granted') return update('idle', permission === 'blocked' ? 'settings' : 'permission');
      const device = createVoiceRecorder(db => {
        if (recorder === device && live()) meter?.(db);
      });
      recorder = device;
      await device.start(live, interrupted => {
        if (recorder !== device || !live()) return;
        if (interrupted) return failure();
        if (controls.phase === 'recording') void finish(true);
      });
      if (recorder !== device) return;
      if (!live()) return discard();
      update('recording');
    } catch (error) { if (!signal.aborted) failure(error); }
  }

  async function finish(automatic: boolean) {
    if (!recorder || controls.phase !== 'recording') return;
    const { signal } = attempt;
    sendQueued = !automatic;
    update('stopping');
    try {
      const result = await recorder.stop();
      if (!current() || signal.aborted) return result.file.dispose();
      recorder = undefined;
      upload = Object.freeze({ file: result.file, childId: options.childId,
        conversationId: scope.conversationId, clientRequestId: uuid.v4() });
      if (sendQueued && !result.automatic) await send();
      else {
        sendQueued = false;
        update('ready');
      }
    } catch (error) { if (!signal.aborted) failure(error); }
  }

  function rememberPending(handoff: VoiceHandoff) {
    scope.pending = handoff;
    scope.expiry ??= setTimeout(() => clearVoice(scope), Math.max(0, options.deadline - performance.now()));
  }

  async function send() {
    const item = upload;
    if (!item || endPrompt || scope.pending || !current()) return;
    const { signal } = attempt;
    const live = () => current() && !signal.aborted && upload === item;
    sendQueued = true;
    update('sending');
    let outcome: VoiceOutcome;
    let reply: ReplyResult | undefined;
    try {
      const permission = await getMicrophonePermission();
      if (!live()) return;
      if (permission !== 'granted') {
        discard();
        return update('idle', permission === 'blocked' ? 'settings' : 'denied');
      }
      outcome = await requestVoice(client, item, {
        current: live, signal, receiveProtectedAuthResult: options.receiveProtectedAuthResult,
        sent() {
          // POST 직전부터 같은 계정·아이·대화의 복구 수신자가 원본과 키를 소유한다.
          sendQueued = false;
          rememberPending({ upload: item, outcome: { kind: 'lost' } });
        },
        acceptFinal(turnId, data) {
          if (!options.prepareReply) return true;
          const { childId, conversationId, clientRequestId } = item;
          reply = options.prepareReply({ childId, conversationId, clientRequestId, turnId }, data);
          return !!reply;
        },
        onRejected: () => takeBack(scope, item),
        onStatusHeaders(retryAt) {
          if (scope.pending?.upload === item) scope.statusWindow = { receivedAt: performance.now(), retryAt };
        },
        onLimited(retryAt) { scope.retryAt = retryAt; },
      });
    } catch {
      if (!live()) return;
      if (!scope.pending) return failure();
      outcome = { kind: 'lost' };
    }
    if (!live() || outcome.kind === 'ignored') return;
    sendQueued = false;
    const handoff = { upload: item, outcome };
    const pending = outcome.kind === 'lost' || outcome.kind === 'processing' || outcome.kind === 'turn_in_progress'
      || outcome.kind === 'idempotency_conflict';
    if (pending) rememberPending(handoff);
    else takeBack(scope, item);
    if (outcome.kind === 'limited') scope.retryAt = outcome.retryAt;
    options.receiveTurn?.(handoff);
    if (!live()) return;
    if (pending) {
      upload = undefined;
      return update('pending', outcome.kind === 'lost' && outcome.network ? 'network' : undefined);
    }
    if (outcome.kind === 'limited') return update('ready', 'limited');
    if (outcome.kind === 'network' || outcome.kind === 'csrf_invalid') {
      return update('ready', outcome.kind === 'network' ? 'network' : 'sendError');
    }
    discard();
    // 원본과 전송 잠금을 정리한 다음 녹음 대기와 답변 상태를 한 번에 게시한다.
    if (reply) return update('idle', undefined, reply);
    switch (outcome.kind) {
      case 'closed': return options.close();
      case 'succeeded': return update('idle');
      case 'stt_no_speech': return update('idle', undefined, undefined, 'noSpeech');
      case 'ai_timeout': return update('idle', undefined, undefined, 'timeout');
      case 'ai_upstream_failed': return update('idle', undefined, undefined, 'failed');
      case 'audio_too_large':
      case 'request_too_large': return update('idle', 'tooLarge');
      case 'audio_format_unsupported':
      case 'unsupported_media_type': return update('idle', 'format');
      default: return update('idle', 'recordingError');
    }
  }

  return {
    openEndPrompt() {
      if (endPrompt || stopped) return;
      endPrompt = true;
      if (controls.phase === 'preparing' && !requesting) {
        discard();
        update('idle');
      } else if (controls.phase === 'recording') {
        void finish(true);
      } else if (sendQueued) {
        // 정지가 끝나기 전에 취소해도 이전 전송 의사를 복원하지 않는다.
        sendQueued = false;
        if (controls.phase === 'sending') {
          // 권한·CSRF 대기만 중지하고 원본과 요청 키는 수동 전송에 재사용한다.
          attempt.abort();
          attempt = new AbortController();
          update('ready');
        }
      }
    },
    cancelEndPrompt() { endPrompt = false; },
    begin(prompt?: PermissionPrompt, processing = false) {
      if (prompt && !scope.pending && !processing) return void finishPrompt(prompt);
      update(scope.pending || processing ? 'pending' : 'idle');
    },
    complete(result: ReplyResult, turn: Turn) {
      if (stopped || inactive || controls.phase !== 'pending') return;
      const pending = scope.pending;
      clearVoice(scope);
      if (pending) options.receiveTurn?.({ upload: pending.upload, outcome: turn.status === 'SUCCEEDED'
        ? { kind: 'succeeded', turnId: turn.turnId }
        : { kind: 'failed', turnId: turn.turnId, errorCode: turn.errorCode } });
      if (!stopped) update('idle', undefined, result);
    },
    setInactive(value: boolean) {
      inactive = value;
      if (!value) return;
      // OS 권한 창도 inactive가 된다. 사용자가 요청한 권한 결과만 받고 녹음 준비는 취소한다.
      if (!current() || requesting || attempt.signal.aborted) return;
      if (controls.phase === 'preparing' || recorder || upload) {
        discard();
        update(scope.pending ? 'pending' : 'idle', scope.pending ? undefined : 'recordingError');
      }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      scope.prompt = undefined;
      discard();
    },
  };
}

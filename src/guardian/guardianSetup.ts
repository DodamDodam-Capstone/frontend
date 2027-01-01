import type { ApiClient, ApiResult } from '../api/client';
import { createEmailVerification, type PinSetupChallenge } from '../auth/emailVerification';
import { saveGuardianPin, type SaveResult } from './pinRequest';

type Stage = 'request' | 'code' | 'pin' | 'saving' | 'complete' | 'expired' | 'forbidden' | 'failed' | 'limited' | 'unknown' | 'alreadySet';
type Issue = 'delivery' | 'code' | 'codeExpired' | 'reissueFailed' | 'network' | 'resendNetwork' | 'security' | 'limited';
type Limits = { issueRetryAt?: number; verifyRetryAt?: number };
type Snapshot = Limits & {
  stage: Stage; code: string; email: string; busy: boolean; expiresAt?: number; issue?: Issue; showResendHint?: boolean;
};
export type GuardianReturn = Limits & { challenge?: PinSetupChallenge; saveRetryAt?: number; unresolved?: boolean };
export type GuardianSetup = ReturnType<typeof createGuardianSetup>;

export function maskedEmail(email: string) {
  const at = email.lastIndexOf('@');
  const visible = Math.min(2, Math.max(0, at - 1));
  return email.slice(0, visible) + '•'.repeat(at - visible) + email.slice(at);
}

type Options = {
  email: string;
  hasPin: boolean;
  current: () => boolean;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
  previous?: GuardianReturn;
};

// 한 번의 인증된 홈 방문이 소유한다. PIN 확인·잠금 해제와 설정 완료는 별개의 동작이다.
export function createGuardianSetup(client: ApiClient, options: Options) {
  const listeners = new Set<() => void>();
  const { email, previous } = options;
  let hasPin = options.hasPin;
  let state: Snapshot | null = null;
  let disposed = false;
  let revision = 0;
  let saving: AbortController | undefined;
  let saveRetryAt = previous?.saveRetryAt;
  let problem: 'network' | 'delivery' | 'limited' | 'code' | 'expired' | 'security' | undefined;
  let terminal: Stage | undefined;
  const current = () => !disposed && options.current();
  const flow = createEmailVerification(client, 'PIN_SETUP', {
    setupChallenge: !hasPin ? previous?.challenge : undefined,
    isActive: () => current() && !!state,
    receiveProtectedAuthResult: result => {
      const started = revision;
      return options.receiveProtectedAuthResult(result, () => started === revision && current());
    },
    onPinIssue: issue => { problem = issue; },
    onPinUnavailable: reason => { terminal = reason === 'pin_already_set' ? 'alreadySet' : 'forbidden'; },
  });

  function limits(): Limits {
    const { issueRetryAt, verifyRetryAt } = flow.getSnapshot();
    return { issueRetryAt, verifyRetryAt };
  }
  function applyLimits(saved?: Limits) {
    if (saved?.issueRetryAt) flow.deferUntil(saved.issueRetryAt, 'issue', false);
    if (saved?.verifyRetryAt) flow.deferUntil(saved.verifyRetryAt, 'verify', false);
  }
  function update(next: Snapshot | null) {
    state = next?.stage === 'code' ? { ...next, showResendHint: flow.getSnapshot().showResendHint } : next;
    listeners.forEach(listener => listener());
  }
  function show(stage: Stage, issue?: Issue, expiresAt?: number) {
    update({ stage, email, busy: stage === 'saving', code: '', issue, expiresAt, ...limits(),
      ...(stage === 'limited' && saveRetryAt ? { issueRetryAt: saveRetryAt } : {}) });
  }
  function open() {
    if (!current() || state) return;
    if (hasPin) return show('alreadySet');
    if ((saveRetryAt ?? 0) > Date.now()) return show('limited');
    saveRetryAt = undefined;
    show('request');
    flow.openEmail();
  }

  applyLimits(previous);
  if (previous?.unresolved) show(hasPin ? 'alreadySet' : 'unknown');
  else if (!hasPin && previous?.challenge) {
    const { expiresAt } = previous.challenge;
    if (expiresAt > Date.now()) show('code', undefined, expiresAt);
    else show('code', 'codeExpired', expiresAt);
  }

  function close() {
    if (!current() || !state || state.stage === 'saving') return;
    const recheck = state.stage === 'unknown' || (state.stage === 'alreadySet' && !hasPin);
    revision++;
    const saved = limits();
    flow.reset();
    applyLimits(saved);
    update(null);
    if (recheck) void options.refresh();
  }

  function confirm() {
    const restart = state?.stage === 'expired';
    close();
    if (restart) open();
  }

  function syncTime() {
    if (!state || !current() || state.busy) return;
    flow.syncTime();
    if (state.stage === 'pin' && flow.getSnapshot().step !== 'verified') show('expired');
    else if (state.stage === 'code' && state.expiresAt !== undefined && state.expiresAt <= Date.now()
      && state.issue !== 'codeExpired') show('code', 'codeExpired', state.expiresAt);
  }

  function changeCode(code: string) {
    syncTime();
    if (!current() || state?.stage !== 'code' || state.busy || !/^[0-9]{0,6}$/.test(code)
      || !flow.getSnapshot().challengeId || state.code === code) return;
    update({ ...state, code, issue: undefined });
  }

  async function submit(verify: boolean) {
    syncTime();
    if (!current() || !state || state.busy || (state.stage !== 'request' && state.stage !== 'code')) return;
    const old = state;
    const attempt = ++revision;
    const resend = !verify && old.stage === 'code';
    if (!verify && flow.getSnapshot().step === 'form') flow.openEmail();
    const before = flow.getSnapshot();
    if (verify && (!before.challengeId || old.code.length !== 6)) return;
    if (((verify ? before.verifyRetryAt : before.issueRetryAt) ?? 0) > Date.now()) return;
    problem = undefined;
    terminal = undefined;
    update({ ...old, issue: old.issue === 'codeExpired' ? old.issue : undefined, busy: true });
    if (verify) await flow.verify(old.code);
    else await flow.issue();
    if (!current() || revision !== attempt) return;
    const next = flow.getSnapshot();
    if (terminal) return show(terminal);
    if (next.step === 'success') {
      flow.finish();
      return show(flow.getSnapshot().step === 'verified' ? 'pin' : 'expired', undefined, next.tokenExpiresAt);
    }
    if (problem === 'limited') {
      const until = verify ? next.verifyRetryAt : next.issueRetryAt;
      if (!until && !next.challengeId) return show('limited');
      update({ ...old, ...limits(), busy: false, issue: until ? undefined : 'limited' });
      syncTime();
      return;
    }
    if (next.step === 'code' && !problem && !verify) return show('code', undefined, next.expiresAt);
    if (problem === 'expired' || ((verify || !problem) && old.expiresAt !== undefined && old.expiresAt <= Date.now() && !next.challengeId)) {
      return show('code', 'codeExpired', old.expiresAt);
    }
    if (problem === 'security') {
      if (!next.challengeId) return show(old.stage, 'security');
      update({ ...old, busy: false, issue: 'security', expiresAt: next.expiresAt });
      return;
    }
    if (resend && next.challengeId && problem === 'network') {
      update({ ...old, busy: false, issue: 'resendNetwork' });
      return;
    }
    if (verify) {
      // 확인 결과가 불명확하면 기존 번호를 다시 쓰지 않는다. 발송 실패는 실제 재발급에만 표시한다.
      if (!next.challengeId) return show('code', problem === 'network' ? 'network' : 'security');
      update({ ...old, ...limits(), busy: false, issue: problem === 'network' ? 'network' : 'code' });
      return;
    }
    // 전송 후 응답이 끊긴 경우 이전 번호를 소비했을 수 있다. 새 발급만 수동으로 허용한다.
    if (resend) return show('code', problem === 'network' ? 'resendNetwork' : 'reissueFailed');
    show('request', problem === 'network' ? 'network' : 'delivery');
  }

  async function save(pin: string) {
    if (!current() || state?.stage !== 'pin' || !/^[0-9]{4}$/.test(pin)) return;
    const expiresAt = state.expiresAt;
    const token = flow.takeToken('PIN_SETUP');
    if (!token || !expiresAt) return show('expired');
    const attempt = new AbortController();
    saving = attempt;
    show('saving');
    // 클라이언트 대기 상한이다. 서버의 저장 실패나 미접수를 뜻하지 않는다.
    const timeout = setTimeout(() => attempt.abort(), 30_000);
    const cancelled = new Promise<SaveResult>(resolve => {
      attempt.signal.addEventListener('abort', () => resolve({ stage: 'unknown' }), { once: true });
    });
    const request = saveGuardianPin(client, pin, token, expiresAt, {
      signal: attempt.signal, current: () => current() && saving === attempt,
      onLimit: until => { saveRetryAt = until; },
      receiveProtectedAuthResult: options.receiveProtectedAuthResult,
    });
    const result = await Promise.race([request, cancelled]).catch(() => ({ stage: 'unknown' } as const));
    clearTimeout(timeout);
    if (!current() || saving !== attempt) return;
    saving = undefined;
    if (result.stage === 'ignored') return show('unknown');
    if (result.stage === 'complete') hasPin = true;
    if (result.stage === 'limited') saveRetryAt = result.retryAt;
    show(result.stage);
  }

  function detach(): GuardianReturn {
    disposed = true;
    revision++;
    saving?.abort();
    flow.suspend();
    const { challengeId, expiresAt, showResendHint } = flow.getSnapshot();
    const checkpoint = { ...limits(), saveRetryAt, unresolved: (state?.stage === 'saving' && !saveRetryAt) || state?.stage === 'unknown',
      challenge: state?.stage === 'code' && challengeId && expiresAt
      ? { challengeId, expiresAt, showResendHint } : undefined };
    flow.reset();
    state = null;
    listeners.clear();
    return checkpoint;
  }

  return {
    hasPin: () => hasPin,
    clearAuthorization() {
      const saved = limits();
      revision++;
      flow.reset();
      applyLimits(saved);
      update(null);
    },
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open, close, confirm, changeCode, syncTime, issue: () => submit(false), verify: () => submit(true), save, detach,
  };
}

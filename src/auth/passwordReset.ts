import type { ApiClient, AuthContext } from '../api/client';
import { csrfRetryEpoch, type CsrfFailure } from '../api/csrf';
import { classifyRecovery } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';
import { validateSignupPassword } from './signupPassword';

type Snapshot = {
  status: 'idle' | 'ready' | 'saving' | 'complete' | 'expired' | 'google' | 'failed'
    | 'unavailable' | 'uncertain' | 'limited' | 'security';
  retryAt?: number;
  expiresAt?: number;
};
type Attempt = { controller: AbortController; sent: boolean; retryAt?: number };

function csrfFailure(failure?: CsrfFailure): Snapshot {
  const limit = failure?.reason === 'deferred' ? failure : failure?.reason === 'http' ? failure.sharedLimit : undefined;
  if (limit) return { status: 'limited', retryAt: csrfRetryEpoch(limit.retryAt) };
  return { status: failure?.reason === 'network' ? 'failed' : 'security' };
}

// RESET_PASSWORD 인증에서 한 번 인계받은 토큰은 화면 상태나 복귀 데이터에 노출하지 않는다.
export function createPasswordReset(client: ApiClient, isActive: () => boolean,
  onLimited?: (deadline: number) => void, entryCsrf?: () => Promise<void> | undefined) {
  const listeners = new Set<() => void>();
  let state: Snapshot = { status: 'idle' };
  let token: string | undefined;
  let scope: AuthContext | undefined;
  let pending: Attempt | undefined;

  function update(next: Snapshot) {
    state = next;
    listeners.forEach(listener => listener());
  }

  function cancel() {
    const attempt = pending;
    pending = undefined;
    attempt?.controller.abort();
  }

  function finish(status: 'idle' | 'expired' | 'google' | 'uncertain' | 'complete') {
    cancel();
    token = undefined;
    scope = undefined;
    update({ status });
  }

  function grant(verificationToken: string, expiresAt: number) {
    if (!isActive()) return;
    cancel();
    scope = client.captureCurrentContext();
    if (!scope || !verificationToken || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      return finish('expired');
    }
    token = verificationToken;
    update({ status: 'ready', expiresAt });
  }

  function deferUntil(deadline: number) {
    if (!token || pending?.sent || !Number.isSafeInteger(deadline) || deadline <= Date.now()
      || deadline <= (state.retryAt ?? 0)) return;
    if (pending) {
      pending.retryAt = Math.max(pending.retryAt ?? 0, deadline);
      return;
    }
    update({ status: 'limited', retryAt: deadline, expiresAt: state.expiresAt });
  }

  function syncTime() {
    if (!token || pending?.sent) return;
    if (scope && !client.isCurrentContext(scope)) return finish('idle');
    if (state.expiresAt === undefined || state.expiresAt <= Date.now()) return finish('expired');
    if (state.retryAt !== undefined && state.retryAt <= Date.now()) {
      update({ status: 'ready', expiresAt: state.expiresAt });
    }
  }

  function suspend() {
    // 복귀 시 같은 공개 흐름을 유지할지는 진입 컨트롤러가 /auth/me로 판정한다.
    scope = undefined;
    const attempt = pending;
    if (attempt) {
      if (attempt.sent && !attempt.retryAt) return finish('uncertain');
      cancel();
      update(attempt.retryAt ? { status: 'limited', retryAt: attempt.retryAt, expiresAt: state.expiresAt }
        : { status: 'ready', expiresAt: state.expiresAt });
    }
    syncTime();
  }

  async function submit(password: string, confirmation: string) {
    if (!isActive() || pending) return;
    syncTime();
    const { expiresAt, retryAt } = state;
    if (!token || !expiresAt || retryAt !== undefined || password !== confirmation || validateSignupPassword(password)) return;
    const body = prepareRequestBody({ kind: 'json', value: { verificationToken: token, newPassword: password } });
    if (!body.ok) return;
    const context = scope ?? client.captureCurrentContext();
    if (!context) return;
    scope = context;
    const attempt: Attempt = { controller: new AbortController(), sent: false };
    const { signal } = attempt.controller;
    const current = () => pending === attempt && !signal.aborted && isActive() && client.isCurrentContext(context);
    pending = attempt;
    update({ status: 'saving', expiresAt });

    const send = async (): Promise<Snapshot> => {
      // 복귀 시 /me가 먼저 끝나도 기존 CSRF 조회의 제한을 확인하고 저장한다.
      const checking = entryCsrf?.();
      if (checking) await checking;
      if (!current()) return { status: 'failed' };
      if (expiresAt <= Date.now()) return { status: 'expired' };
      if (attempt.retryAt) return { status: 'limited', retryAt: attempt.retryAt };
      const result = await client.request({
        method: 'POST', path: '/auth/password-resets', ...body.value, signal, shareCsrfLimit: true,
        onRetryAt: deadline => {
          if (!current()) return;
          attempt.retryAt = deadline;
          onLimited?.(deadline);
        },
      }, () => {
        if (!current() || attempt.retryAt || expiresAt <= Date.now()) return false;
        attempt.sent = true;
        return true;
      });
      if (result.kind === 'not_sent') {
        if (attempt.retryAt) return { status: 'limited', retryAt: attempt.retryAt };
        return csrfFailure(result.reason === 'csrf_unavailable' ? result.csrf : undefined);
      }
      if (result.kind !== 'response' || !current()) return { status: 'uncertain' };
      const parsed = await parseApiResponse(result.response, { kind: 'empty', statuses: [204] });
      if (!current()) return { status: 'uncertain' };
      if (parsed.kind === 'empty') return { status: 'complete' };
      const decision = classifyRecovery(parsed, 'general');
      switch (decision.kind) {
        case 'verification_invalid': return { status: 'expired' };
        case 'validation_failed':
          return { status: parsed.kind === 'http_error' && parsed.error.fields.some(f => f.field === 'verificationToken')
            ? 'expired' : 'failed' };
        case 'password_reset_not_available': return { status: 'google' };
        // 저장 취소가 보장되지는 않는다. 원래 기한 안에서 사용자 선택으로만 다시 보낸다.
        case 'auth_state_unavailable': return { status: 'unavailable' };
        case 'rate_limited': return { status: 'limited', retryAt: attempt.retryAt };
        case 'csrf_invalid': {
          // 서버가 거절한 변경은 다시 보내지 않고 CSRF만 복구한다.
          attempt.sent = false;
          const recovery = await client.recoverCsrf(result.context);
          return csrfFailure(recovery.kind === 'failed' ? recovery.failure : undefined);
        }
        default:
          if (attempt.retryAt) return { status: 'limited', retryAt: attempt.retryAt };
          return { status: parsed.meta.status >= 400 && parsed.meta.status < 500 ? 'failed' : 'uncertain' };
      }
    };

    // 클라이언트 대기 상한은 저장 실패의 증거가 아니다. 전송 후 응답 유실은 재사용을 차단한다.
    const timeout = setTimeout(() => attempt.controller.abort(), 30_000);
    const cancelled = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    const result = await Promise.race([send(), cancelled]).catch(() => undefined);
    clearTimeout(timeout);
    if (pending !== attempt) return;
    pending = undefined;
    if (!client.isCurrentContext(context)) return finish('idle');
    if (!isActive() || !result) {
      if (attempt.sent && !attempt.retryAt) return finish('uncertain');
      update({ status: attempt.retryAt ? 'limited' : 'failed', retryAt: attempt.retryAt, expiresAt });
    } else if (result.status === 'complete' || result.status === 'google'
      || result.status === 'expired' || result.status === 'uncertain') {
      return finish(result.status);
    } else {
      if (result.status === 'unavailable' && expiresAt <= Date.now()) return finish('expired');
      if (result.retryAt) onLimited?.(result.retryAt);
      update({ ...result, expiresAt });
    }
    syncTime();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    grant, submit, suspend, deferUntil, reset: () => finish('idle'), syncTime,
  };
}

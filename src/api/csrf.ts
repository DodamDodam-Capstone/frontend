import { classifyRecovery, createCsrfHttpFailure, readCsrfFailure } from './recovery';
import type { ResponseMetadata } from './response';

export type CsrfFailure =
  | { ok: false; reason: 'deferred'; retryAt?: number }
  | { ok: false; reason: 'network' | 'invalid_response' | 'auth_transition' | 'invalidated' }
  | { ok: false; reason: 'http'; status: number; requestId?: string; meta: ResponseMetadata; sharedLimit?: { retryAt?: number } };
export type CsrfResult = { ok: true } | CsrfFailure;

// 단조 시각으로 남은 시간만 화면 시각으로 바꾼다. 원래 초를 다시 더하지 않는다.
export function csrfRetryEpoch(retryAt?: number): number | undefined {
  if (retryAt === undefined || !Number.isSafeInteger(Math.ceil(retryAt))) return;
  const remaining = Math.ceil(retryAt - performance.now());
  const epoch = Date.now() + remaining;
  if (remaining > 0 && Number.isSafeInteger(epoch)) return epoch;
}

// token은 client 내부 메모리에서만 사용하고 공개 준비 결과에는 포함하지 않는다.
export function createCsrfManager(load: () => Promise<Response>, expectedUrl: string) {
  let token: string | undefined;
  let revision = 0;
  let version: object | undefined;
  let pending: Promise<CsrfResult> | undefined;
  let shareLimit = false;
  let retryAt = 0;

  function clearLimit() {
    retryAt = 0;
  }

  async function issue(): Promise<CsrfResult> {
    const started = revision;
    let response: Response;
    try {
      response = await load();
    } catch {
      return { ok: false, reason: 'network' };
    }
    if (response.status !== 200) {
      const failure = createCsrfHttpFailure(response);
      // 대화에서 공유를 요청한 발급만 같은 세션의 다른 발급 경로에도 적용한다.
      if (shareLimit && failure.reason === 'http' && failure.status === 429) {
        const receivedAt = performance.now();
        const receivedEpoch = Date.now();
        const parsed = await readCsrfFailure(failure);
        const decision = parsed && classifyRecovery(parsed, 'general');
        if (revision !== started) return { ok: false, reason: 'invalidated' };
        if (decision?.kind === 'rate_limited') {
          // 유효 기한이 없어도 발급을 공유한 진입 요청은 계정 대조를 거쳐야 한다.
          failure.sharedLimit = {};
          if (decision.retryAfter.kind === 'valid') {
            const delay = decision.retryAfter.seconds * 1000;
            const deadline = receivedAt + delay;
            if (Number.isSafeInteger(receivedEpoch + delay) && csrfRetryEpoch(deadline) !== undefined) {
              failure.sharedLimit.retryAt = deadline;
              retryAt = deadline;
            }
          }
        }
      }
      return failure;
    }
    if (response.redirected || (response.url && response.url !== expectedUrl)
      || response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return { ok: false, reason: 'invalid_response' };
    }
    try {
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object') return { ok: false, reason: 'invalid_response' };
      const value = body as Record<string, unknown>;
      if (value.headerName !== 'X-XSRF-TOKEN' || value.parameterName !== '_csrf'
        || typeof value.token !== 'string' || !value.token.length
        || value.token.trim() !== value.token || /[\u0000-\u001f\u007f]/.test(value.token)) {
        return { ok: false, reason: 'invalid_response' };
      }
      // 헤더 생성 시 거절되거나 정규화될 값은 사용하지 않는다. 원문은 변형하지 않는다.
      if (new Headers({ 'X-XSRF-TOKEN': value.token }).get('X-XSRF-TOKEN') !== value.token) {
        return { ok: false, reason: 'invalid_response' };
      }
      // 만료 중 끝난 발급이 이전 token과 준비 성공을 되살리지 못하게 한다.
      if (revision !== started) return { ok: false, reason: 'invalidated' };
      token = value.token;
      // 같은 문자열이 재발급되어도 성공한 발급의 문맥은 새로 구분한다.
      version = Object.freeze({});
      return { ok: true };
    } catch {
      return { ok: false, reason: 'invalid_response' };
    }
  }

  function invalidate() {
    revision += 1;
    clearLimit();
    token = undefined;
    version = undefined;
  }

  function prepare(fresh = false, share = false): Promise<CsrfResult> {
    if (retryAt > performance.now()) return Promise.resolve({ ok: false, reason: 'deferred', retryAt });
    // 진행 중인 발급은 공유하고, 새 조회가 실패해도 이전 토큰으로 전송하지 않는다.
    if (fresh && !pending && token) invalidate();
    if (token) return Promise.resolve({ ok: true });
    shareLimit ||= share;
    if (!pending) pending = issue().finally(() => {
      pending = undefined;
      shareLimit = false;
    });
    return pending;
  }

  return {
    prepare, clearLimit, token: () => token, version: () => version,
    settlePending: () => pending,
    // pending은 유지하여 이미 시작한 쿠키 응답의 대기 순서를 보존한다.
    invalidate,
  };
}

import type { ApiClient, ApiResult } from '../api/client';
import { csrfRetryEpoch, type CsrfFailure } from '../api/csrf';
import { classifyRecovery, readCsrfFailure, retryDeadlineFromHeaders, type RecoveryDecision } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';

export type SaveResult =
  | { stage: 'complete' | 'expired' | 'forbidden' | 'failed' | 'unknown' | 'alreadySet' | 'ignored' }
  | { stage: 'limited'; retryAt?: number };

type Controls = {
  signal: AbortSignal;
  current: () => boolean;
  onLimit: (until: number) => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

function limit(decision: RecoveryDecision, receivedAt: number): SaveResult {
  if (decision.kind === 'rate_limited' && decision.retryAfter.kind === 'valid') {
    const retryAt = receivedAt + decision.retryAfter.seconds * 1000;
    if (Number.isSafeInteger(retryAt)) return { stage: 'limited', retryAt };
  }
  return { stage: 'limited' };
}

async function csrfFailure(failure?: CsrfFailure): Promise<SaveResult> {
  if (failure?.reason === 'deferred') return { stage: 'limited', retryAt: csrfRetryEpoch(failure.retryAt) };
  if (failure?.reason === 'http' && failure.sharedLimit) {
    return { stage: 'limited', retryAt: csrfRetryEpoch(failure.sharedLimit.retryAt) };
  }
  const receivedAt = Date.now();
  const parsed = failure && await readCsrfFailure(failure);
  const decision = parsed && classifyRecovery(parsed, 'general');
  return decision?.kind === 'rate_limited' ? limit(decision, receivedAt) : { stage: 'failed' };
}

export async function saveGuardianPin(client: ApiClient, pin: string, verificationToken: string,
  expiresAt: number, controls: Controls): Promise<SaveResult> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && controls.current() && client.isCurrentContext(context);
  if (!current()) return { stage: 'ignored' };
  if (!/^[0-9]{4}$/.test(pin) || !verificationToken) return { stage: 'failed' };
  if (!(expiresAt > Date.now())) return { stage: 'expired' };
  const body = prepareRequestBody({ kind: 'json', value: { pin, verificationToken } });
  if (!body.ok) return { stage: 'failed' };
  const result = await client.request({ method: 'POST', path: '/guardian/pin', ...body.value, signal: controls.signal, shareCsrfLimit: true },
    () => current() && expiresAt > Date.now());
  if (!current()) return { stage: 'ignored' };
  if (result.kind === 'not_sent') {
    if (expiresAt <= Date.now()) return { stage: 'expired' };
    return csrfFailure(result.reason === 'csrf_unavailable' ? result.csrf : undefined);
  }
  if (result.kind !== 'response') return { stage: 'unknown' };
  const receivedAt = Date.now();
  const until = retryDeadlineFromHeaders(result.response, receivedAt);
  if (until !== undefined) controls.onLimit(until);
  if (result.response.status === 401 && await controls.receiveProtectedAuthResult(result, current)) return { stage: 'ignored' };
  if (!current()) return { stage: 'ignored' };
  const parsed = await parseApiResponse(result.response, { kind: 'empty', statuses: [204] });
  if (!current()) return { stage: 'ignored' };
  if (parsed.kind === 'empty') return { stage: 'complete' };
  const decision = classifyRecovery(parsed, 'general');
  switch (decision.kind) {
    case 'validation_failed':
      return { stage: parsed.kind === 'http_error' && parsed.error.fields.some(f => f.field === 'verificationToken')
        ? 'expired' : 'failed' };
    case 'verification_invalid': return { stage: 'expired' };
    case 'pin_setup_authorization_required': return { stage: 'forbidden' };
    case 'pin_already_set': return { stage: 'alreadySet' };
    case 'rate_limited': return limit(decision, receivedAt);
    case 'csrf_invalid': {
      // 보안 토큰만 복구한다. 이미 사용한 인증 결과나 PIN으로 저장을 재시도하지 않는다.
      const recovery = await client.recoverCsrf(result.context);
      return csrfFailure(recovery.kind === 'failed' ? recovery.failure : undefined);
    }
    case 'pin_invalid':
    case 'request_too_large':
    case 'unsupported_media_type': return { stage: 'failed' };
    default: return { stage: 'unknown' };
  }
}

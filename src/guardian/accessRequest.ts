import { isKstDateTime } from '../api/accountView';
import type { ApiClient, ApiResult } from '../api/client';
import { csrfRetryEpoch, type CsrfFailure } from '../api/csrf';
import { classifyRecovery } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';

type Result =
  | { kind: 'unlocked'; until: number }
  | { kind: 'limited'; retryAt?: number }
  | { kind: 'locked' | 'invalid' | 'expired' | 'network' | 'forbidden' | 'missing' | 'recheck' | 'ignored' };

type Controls = {
  current: () => boolean;
  sent: () => void;
  settled: (receivedHeaders: boolean) => void;
  locked: () => void;
  onLimit: (until: number) => void;
  activeLimit: () => number | undefined;
  signal: AbortSignal;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

export function guardianDeadline(value: unknown, receivedAt: number, date: string | null, sentAt: number) {
  if (!isKstDateTime(value)) return;
  // 정규 HTTP Date만 시계차 보정에 사용한다. 누락·오류 시 수신 시각 기준 상한을 유지한다.
  const server = date?.length === 29 ? Date.parse(date) : NaN;
  const trusted = Number.isFinite(server) && new Date(server).toUTCString() === date;
  const remaining = Date.parse(value) - (trusted ? server : receivedAt);
  if (remaining > 30 * 60_000) return;
  // HTTP Date는 초 미만이 잘린다. 상한 검증 후에만 1초와 왕복 지연을 보수적으로 제외한다.
  return trusted ? Math.min(sentAt, receivedAt) + remaining - 1000 : receivedAt + remaining;
}

function csrfError(failure?: CsrfFailure): Result {
  const limit = failure?.reason === 'deferred' ? failure : failure?.reason === 'http' ? failure.sharedLimit : undefined;
  return limit ? { kind: 'limited', retryAt: csrfRetryEpoch(limit.retryAt) } : { kind: 'network' };
}

export async function requestGuardianAccess(client: ApiClient, action: { pin: string } | 'lock', controls: Controls): Promise<Result> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && controls.current() && client.isCurrentContext(context);
  if (!current()) return { kind: 'ignored' };
  const locking = action === 'lock';
  if (!locking && !/^[0-9]{4}$/.test(action.pin)) return { kind: 'forbidden' };
  let retryAt = controls.activeLimit();
  if (retryAt !== undefined) return { kind: 'limited', retryAt };
  const body = prepareRequestBody(locking ? { kind: 'none' } : { kind: 'json', value: { pin: action.pin } });
  if (!body.ok) return { kind: 'forbidden' };
  let sentAt = Date.now();
  const result = await client.request({
    method: 'POST', path: locking ? '/guardian/lock' : '/guardian/unlock',
    ...body.value, signal: controls.signal, shareCsrfLimit: true,
    onNoContent: locking ? controls.locked : undefined,
    onRetryAt: deadline => { retryAt = deadline; controls.onLimit(deadline); },
  }, () => {
    if (!current()) return false;
    retryAt = controls.activeLimit();
    if (retryAt !== undefined) return false;
    sentAt = Date.now();
    controls.sent();
    return true;
  }).then(response => {
    controls.settled(response.kind === 'response' || response.kind === 'stale_response');
    return response;
  }, error => {
    controls.settled(false);
    throw error;
  });
  if (!current()) return { kind: 'ignored' };
  if (result.kind === 'not_sent' && retryAt !== undefined) return { kind: 'limited', retryAt };
  if (result.kind === 'not_sent') return csrfError(result.reason === 'csrf_unavailable' ? result.csrf : undefined);
  if (result.kind !== 'response') return { kind: 'network' };
  const receivedAt = Date.now();
  if (result.response.status === 401) {
    if (await controls.receiveProtectedAuthResult(result, current)) return { kind: 'ignored' };
    return { kind: 'recheck' };
  }
  const parsed = await parseApiResponse(result.response, locking
    ? { kind: 'empty', statuses: [204] } : { kind: 'json', statuses: [200] });
  if (!current()) return { kind: 'ignored' };
  if (locking && parsed.kind === 'empty') return { kind: 'locked' };
  if (!locking && parsed.kind === 'json') {
    const data = parsed.data;
    if (data && typeof data === 'object' && Object.keys(data).length === 1 && 'guardianUnlockedUntil' in data) {
      const until = guardianDeadline(data.guardianUnlockedUntil, receivedAt, result.response.headers.get('Date'), sentAt);
      if (until !== undefined) return until > Date.now() ? { kind: 'unlocked', until } : { kind: 'expired' };
    }
    return { kind: 'network' };
  }
  const decision = classifyRecovery(parsed, 'general');
  switch (decision.kind) {
    case 'pin_invalid': return { kind: 'invalid' };
    case 'pin_not_set': return { kind: 'missing' };
    case 'guardian_unlock_required': return { kind: 'expired' };
    case 'rate_limited': return { kind: 'limited', retryAt };
    case 'csrf_invalid': {
      const recovery = await client.recoverCsrf(result.context);
      return csrfError(recovery.kind === 'failed' ? recovery.failure : undefined);
    }
    default: return { kind: parsed.meta.status === 403 ? 'forbidden' : 'network' };
  }
}

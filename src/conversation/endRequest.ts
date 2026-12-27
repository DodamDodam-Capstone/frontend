import { isUuid } from '../api/accountView';
import type { ApiClient } from '../api/client';
import type { CsrfFailure } from '../api/csrf';
import { classifyRecovery, parseRetryAfter, type RetryAfterResult } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';
import { serviceSecond } from '../home/homeData';

export type EndResult =
  | { kind: 'ended'; endedAt: string; summaryStatus: string }
  | { kind: 'closing'; retryAt: number }
  | { kind: 'limited'; retryAt?: number }
  | { kind: 'notFound' | 'unconfirmed' }
  | { kind: 'lost' | 'denied' | 'expired' | 'recheck' | 'outside' | 'ignored' | 'unavailable' };

type Controls = {
  signal: AbortSignal;
  current: () => boolean;
  onRetryAt?: (retryAt: number) => void;
  onRejection?: (phase: 'unconfirmed' | 'unavailable') => void;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function deadline(after: RetryAfterResult, receivedAt: number) {
  if (after.kind !== 'valid') return;
  const until = receivedAt + after.seconds * 1000;
  return Number.isSafeInteger(Math.ceil(until)) ? until : undefined;
}

function csrfFailure(failure?: CsrfFailure): EndResult {
  if (failure?.reason === 'deferred') return { kind: 'limited', retryAt: failure.retryAt };
  if (failure?.reason === 'http' && failure.sharedLimit) {
    return { kind: 'limited', retryAt: failure.sharedLimit.retryAt };
  }
  return { kind: 'unavailable' };
}

// 한 번의 종료 요청만 담당한다. 같은 대화의 재확인 시점은 종료 흐름에서 결정한다.
export async function requestEnd(
  client: ApiClient, childId: string, conversationId: string, controls: Controls,
): Promise<EndResult> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && controls.current() && client.isCurrentContext(context);
  if (!current()) return { kind: 'ignored' };
  if (!isUuid(childId) || !isUuid(conversationId)) return { kind: 'unavailable' };
  const body = prepareRequestBody({ kind: 'none' });
  if (!body.ok) return { kind: 'unavailable' };
  const path = '/children/' + childId + '/conversations/' + conversationId + '/end';
  const result = await client.request({
    method: 'POST', path, ...body.value, signal: controls.signal, shareCsrfLimit: true,
  }, current);
  const receivedAt = performance.now();
  if (!current() || result.kind === 'stale_response') return { kind: 'ignored' };
  if (result.kind === 'not_sent') {
    return result.reason === 'csrf_unavailable' ? csrfFailure(result.csrf) : { kind: 'unavailable' };
  }
  if (result.kind === 'transport_error') return { kind: 'lost' };
  const { response } = result;
  // 본문 검증 전에는 수동 확인의 제한만 전달한다. 자동 확인은 같은 대화의 CLOSING에서만 허용한다.
  const retryAt = response.status === 202 || response.status === 429
    ? deadline(parseRetryAfter(response.headers.get('Retry-After')), receivedAt) : undefined;
  if (retryAt !== undefined) {
    controls.onRetryAt?.(retryAt);
    if (!current()) return { kind: 'ignored' };
  }
  if (response.status === 429) return { kind: 'limited', retryAt };
  // 거절 헤더만 받은 채 방문이 끝나면 같은 end를 다시 보내지 않는다.
  if (response.status === 403 || response.status === 404) controls.onRejection?.('unconfirmed');
  const parsed = await parseApiResponse(response, { kind: 'json', statuses: [200, 202] });
  if (!current()) return { kind: 'ignored' };
  const decision = classifyRecovery(parsed, 'conversation_end');
  if (response.status === 401) {
    return { kind: decision.kind === 'authentication_required' ? 'expired' : 'recheck' };
  }
  if (parsed.kind === 'json') {
    const data = parsed.data;
    if (!record(data) || !isUuid(data.conversationId) || data.conversationId.toLowerCase() !== conversationId.toLowerCase()) {
      return { kind: 'unavailable' };
    }
    if (decision.kind === 'end_pending') {
      return retryAt === undefined ? { kind: 'unavailable' } : { kind: 'closing', retryAt };
    }
    if (parsed.meta.status !== 200 || Object.keys(data).length !== 4 || data.status !== 'ENDED'
      || typeof data.endedAt !== 'string' || !serviceSecond(data.endedAt)
      || typeof data.summaryStatus !== 'string' || !data.summaryStatus.trim()) {
      return { kind: 'unavailable' };
    }
    return { kind: 'ended', endedAt: data.endedAt, summaryStatus: data.summaryStatus };
  }
  if (decision.kind === 'csrf_invalid') {
    controls.onRejection?.('unavailable');
    const recovery = await client.recoverCsrf(result.context);
    if (!current()) return { kind: 'ignored' };
    return csrfFailure(recovery.kind === 'failed' ? recovery.failure : undefined);
  }
  if (decision.kind === 'service_hours_closed') return { kind: 'outside' };
  if (decision.kind === 'child_session_required' || decision.kind === 'conversation_ended'
    || decision.kind === 'conversation_closing') return { kind: 'denied' };
  if (decision.kind === 'resource_not_found') return { kind: 'notFound' };
  if (response.status === 403 || response.status === 404) return { kind: 'unconfirmed' };
  return parsed.kind === 'body_read_error' && response.ok ? { kind: 'lost' } : { kind: 'unavailable' };
}

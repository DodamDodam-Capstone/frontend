import type { ApiClient, ApiResult } from '../api/client';
import type { CsrfFailure } from '../api/csrf';
import { isUuid } from '../api/accountView';
import { classifyRecovery, parseRetryAfter, readCsrfFailure, type RetryAfterResult } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';
import { getHomeBoundaryDelay, parseHomeData } from '../home/homeData';
import { parseConversation, type Conversation, type ConversationDay } from './conversationData';

export type RequestIntent =
  | { kind: 'start'; key: string }
  | { kind: 'check' }
  | { kind: 'resume'; id: string };

type Controls = {
  signal: AbortSignal;
  current: () => boolean;
  sent: () => void;
  startRejected?: (key: string) => void;
  rememberCsrfLimit?: (retryAt: number) => void;
  onLimitHeaders?: (retryAt: number) => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

type Outcome =
  | { kind: 'active'; conversation: Conversation }
  | { kind: 'existing'; id: string; deadline?: number }
  | { kind: 'available'; deadline: number }
  | { kind: 'closed' | 'ended' | 'ignored' | 'lost' }
  | { kind: 'failed'; connection?: true; limited?: true; retryAt?: number };

function retryDeadline(retryAfter: RetryAfterResult, receivedAt: number) {
  if (retryAfter.kind !== 'valid') return;
  const deadline = receivedAt + retryAfter.seconds * 1000;
  return deadline <= Number.MAX_SAFE_INTEGER ? deadline : undefined;
}

function limited(retryAfter: RetryAfterResult, receivedAt: number) {
  return { kind: 'failed', limited: true, retryAt: retryDeadline(retryAfter, receivedAt) } as const;
}

export async function requestConversation(
  client: ApiClient, day: ConversationDay, intent: RequestIntent, controls: Controls,
): Promise<Outcome> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && controls.current() && client.isCurrentContext(context);
  const ignored = { kind: 'ignored' } as const;
  if (!current()) return ignored;
  if (!isUuid(day.childId) || (intent.kind === 'start' && !isUuid(intent.key))
    || (intent.kind === 'resume' && !isUuid(intent.id))) return { kind: 'failed' };

  const root = '/children/' + day.childId;
  const path = intent.kind === 'check' ? root + '/home'
    : root + '/conversations' + (intent.kind === 'resume' ? '/' + intent.id + '/resume' : '');
  const body = prepareRequestBody(intent.kind === 'start'
    ? { kind: 'json', value: { clientRequestId: intent.key } } : { kind: 'none' });
  if (!body.ok) return { kind: 'failed' };
  // 공유 CSRF GET은 화면 이탈 뒤에도 끝날 수 있다. 같은 인증 문맥의 유효한 기한만 인계한다.
  async function csrfLimit(failure: CsrfFailure, receivedAt: number) {
    if (failure.reason === 'deferred') return { kind: 'failed', limited: true, retryAt: failure.retryAt } as const;
    if (failure.reason !== 'http' || failure.status !== 429) return;
    if (failure.sharedLimit) {
      if (!client.isCurrentContext(context)) return;
      const until = failure.sharedLimit.retryAt;
      const retryAt = until !== undefined && until > performance.now() ? until : undefined;
      if (retryAt !== undefined) controls.rememberCsrfLimit?.(retryAt);
      return { kind: 'failed', limited: true, retryAt } as const;
    }
    const parsed = await readCsrfFailure(failure);
    if (!parsed || !client.isCurrentContext(context)) return;
    const decision = classifyRecovery(parsed, 'general');
    if (decision.kind !== 'rate_limited') return;
    const limit = limited(decision.retryAfter, receivedAt);
    if (limit.retryAt !== undefined && limit.retryAt > performance.now()) controls.rememberCsrfLimit?.(limit.retryAt);
    return limit;
  }

  const sentAt = performance.now();
  const result = await client.request({
    method: intent.kind === 'check' ? 'GET' : 'POST', path, ...body.value, signal: controls.signal,
    shareCsrfLimit: intent.kind !== 'check',
  }, () => {
    if (!current()) return false;
    controls.sent();
    return true;
  }, failure => { void csrfLimit(failure, performance.now()); });
  const receivedAt = performance.now();
  if (result.kind === 'not_sent') {
    const failure = result.reason === 'csrf_unavailable' ? result.csrf : undefined;
    const limit = failure && await csrfLimit(failure, receivedAt);
    if (!current()) return ignored;
    if (failure?.reason === 'network') return { kind: 'failed', connection: true };
    return limit ?? { kind: 'failed' };
  }
  if (!current() || result.kind === 'stale_response') return ignored;
  if (result.kind === 'transport_error') {
    return intent.kind === 'start' ? { kind: 'lost' } : { kind: 'failed', connection: true };
  }
  if (result.response.status === 401 && await controls.receiveProtectedAuthResult(result, current)) return ignored;
  if (!current()) return ignored;
  if (result.response.status === 429) {
    const retryAt = retryDeadline(parseRetryAfter(result.response.headers.get('Retry-After')), receivedAt);
    if (retryAt !== undefined) controls.onLimitHeaders?.(retryAt);
  }
  const parsed = await parseApiResponse(result.response, intent.kind === 'start'
    ? { kind: 'json', statuses: [200, 201], errorContext: 'conversation_start' }
    : { kind: 'json', statuses: [200] });
  if (!current()) return ignored;
  const ambiguous = intent.kind === 'start' ? 'lost' : 'failed';
  if (parsed.kind === 'json') {
    if (intent.kind === 'check') {
      const home = parseHomeData(parsed.data, day.childId);
      if (!home) return { kind: 'failed' };
      if (!home.availability.canEnter || home.availability.serviceDate !== day.serviceDate) return { kind: 'closed' };
      const deadline = sentAt + getHomeBoundaryDelay(home) - 999;
      if (deadline <= performance.now()) return { kind: 'closed' };
      return home.activeConversationId ? { kind: 'existing', id: home.activeConversationId, deadline }
        : { kind: 'available', deadline };
    }
    const restored = parseConversation(parsed.data, day, intent.kind === 'resume' ? intent.id : undefined);
    if (!restored) return { kind: ambiguous };
    // 같은 시작 키의 200은 기존 대화다. 시작 응답에는 전체 기록이 없으므로 resume으로 복원한다.
    if (intent.kind === 'start' && parsed.meta.status === 200) return { kind: 'existing', id: restored.conversationId };
    return { kind: 'active', conversation: restored };
  }

  const decision = classifyRecovery(parsed, 'general');
  switch (decision.kind) {
    case 'active_conversation_exists':
      if (intent.kind === 'start' && parsed.kind === 'http_error' && isUuid(parsed.error.activeConversationId)) {
        return { kind: 'existing', id: parsed.error.activeConversationId };
      }
      return { kind: ambiguous };
    case 'conversation_ended':
      return { kind: 'ended' };
    case 'child_session_required':
    case 'conversation_closing':
    case 'service_hours_closed':
      return { kind: 'closed' };
    case 'rate_limited':
      return limited(decision.retryAfter, receivedAt);
    case 'csrf_invalid': {
      // 이 POST의 거절은 토큰 재발급 결과와 무관하게 이미 확정됐다.
      if (intent.kind === 'start') controls.startRejected?.(intent.key);
      const recovery = await client.recoverCsrf(result.context);
      const limit = recovery.kind === 'failed' ? await csrfLimit(recovery.failure, performance.now()) : undefined;
      if (!current()) return ignored;
      return limit ?? { kind: 'failed' };
    }
    case 'validation_failed':
    case 'resource_not_found':
    case 'unsupported_media_type':
    case 'request_too_large':
      return { kind: 'failed' };
    default:
      return { kind: ambiguous };
  }
}

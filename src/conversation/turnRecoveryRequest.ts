import { isUuid } from '../api/accountView';
import type { ApiClient, ApiResult } from '../api/client';
import { classifyRecovery, parseRetryAfter } from '../api/recovery';
import { parseApiResponse } from '../api/response';
import { parseTurn, type Turn } from './conversationData';
import type { ReplyOwner } from './reply/replyData';

export type TurnTarget = ReplyOwner & { sequence?: number };
type Controls = {
  signal: AbortSignal;
  current: () => boolean;
  protect: () => void;
  onRetryAfter?: (retryAt: number | undefined, limited: boolean) => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};
export type TurnCheck =
  | { kind: 'processing'; target: TurnTarget; turn?: Turn }
  | { kind: 'final'; target: TurnTarget; turn: Turn; data: unknown }
  | { kind: 'limited'; retryAt?: number }
  | { kind: 'missing' | 'network' | 'unknown' | 'recheck' | 'stale' | 'closed' | 'ended' };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function same(value: unknown, id: string) {
  return isUuid(value) && value.toLowerCase() === id.toLowerCase();
}

function root(owner: ReplyOwner) {
  return '/children/' + owner.childId + '/conversations/' + owner.conversationId;
}

// 서버 문자열을 그대로 요청하지 않는다. 공통 client가 /api/v1을 붙인다.
export function validStatusUrl(value: unknown, owner: ReplyOwner, id: string) {
  const path = root(owner) + '/turns/' + id;
  return value === path || value === '/api/v1' + path;
}

function readStatus(data: unknown, owner: TurnTarget): TurnCheck {
  const unknown = { kind: 'unknown' } as const;
  if (!record(data)) return unknown;
  const item = 'turn' in data ? data.turn : data;
  if (!record(item) || !isUuid(item.turnId)) return unknown;
  const { turnId, status } = item;
  if (owner.turnId && !same(turnId, owner.turnId)) return unknown;
  let key = owner.clientRequestId;
  for (const source of [data, item]) {
    if (('childId' in source && !same(source.childId, owner.childId))
      || ('conversationId' in source && !same(source.conversationId, owner.conversationId))
      || ('turnId' in source && !same(source.turnId, turnId))
      || ('status' in source && source.status !== status)
      || ('statusUrl' in source && !validStatusUrl(source.statusUrl, owner, turnId))) return unknown;
    if ('clientRequestId' in source) {
      if (!isUuid(source.clientRequestId) || (key && !same(source.clientRequestId, key))) return unknown;
      key = source.clientRequestId;
    }
  }
  const target = { ...owner, clientRequestId: key, turnId };
  if ('sequence' in item) {
    if (typeof item.sequence !== 'number' || !Number.isSafeInteger(item.sequence) || item.sequence < 0
      || (owner.sequence !== undefined && owner.sequence !== item.sequence)) return unknown;
    target.sequence = item.sequence;
  }
  if (status === 'PROCESSING') {
    const turn = parseTurn(item);
    if (turn) turn.messages = turn.messages.filter(message => message.role === 'child');
    return { kind: 'processing', target, turn };
  }
  if (status !== 'SUCCEEDED' && status !== 'FAILED') return unknown;
  // 키 조회에서 발화 위치만 확인한 경우 상세 GET으로 진행한다.
  if (item === data && !owner.turnId && 'statusUrl' in data && !('sequence' in data)) return { kind: 'processing', target };
  const turn = parseTurn(item);
  if (!turn) return unknown;
  return { kind: 'final', target, turn, data: item === data ? { turn: item, audio: data.audio } : data };
}

// 헤더를 받은 시각을 기준으로 계산한다. 본문 읽기와 앱 복귀로 제한을 늘리지 않는다.
export function turnRetryAt(response: Response) {
  const after = parseRetryAfter(response.headers.get('Retry-After'));
  if (after.kind !== 'valid') return;
  const until = performance.now() + after.seconds * 1000;
  return Number.isSafeInteger(Math.ceil(until)) ? until : undefined;
}

export async function requestTurnStatus(client: ApiClient, target: TurnTarget, controls: Controls): Promise<TurnCheck> {
  const { childId, conversationId, clientRequestId, turnId } = target;
  if (!isUuid(childId) || !isUuid(conversationId) || (!turnId && !clientRequestId)
    || (turnId !== undefined && !isUuid(turnId)) || (clientRequestId !== undefined && !isUuid(clientRequestId))) {
    return { kind: 'unknown' };
  }
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && client.isCurrentContext(context) && controls.current();
  if (!current()) return { kind: 'stale' };
  const path = root(target) + (turnId ? '/turns/' + turnId : '/turn-requests/' + clientRequestId);
  const result = await client.request({ path, method: 'GET', signal: controls.signal, headers: { 'Cache-Control': 'no-store' } }, current);
  if (!current() || result.kind === 'stale_response') return { kind: 'stale' };
  if (result.kind !== 'response') return { kind: result.kind === 'transport_error' ? 'network' : 'unknown' };
  const { response } = result;
  const retryAt = turnRetryAt(response);
  if (response.status === 429 || retryAt !== undefined) controls.onRetryAfter?.(retryAt, response.status === 429);
  if (response.status === 429) return { kind: 'limited', retryAt };
  if (response.status === 401 || response.status === 403) {
    controls.protect();
    if (response.status === 401 && await controls.receiveProtectedAuthResult(result, current)) return { kind: 'stale' };
    return { kind: current() ? 'closed' : 'stale' };
  }
  if (response.status === 409) controls.protect();
  const parsed = await parseApiResponse(response, { kind: 'json', statuses: [200] });
  if (!current()) return { kind: 'stale' };
  if (parsed.kind === 'json') return readStatus(parsed.data, target);
  switch (classifyRecovery(parsed, 'general').kind) {
    case 'resource_not_found': return { kind: turnId ? 'unknown' : 'missing' };
    case 'conversation_closing': return { kind: 'closed' };
    case 'conversation_ended': return { kind: 'ended' };
    case 'idempotency_conflict':
    case 'turn_in_progress': return { kind: 'unknown' };
    default: return { kind: response.status === 409 ? 'recheck' : 'unknown' };
  }
}

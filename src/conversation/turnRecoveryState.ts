import type { Conversation, Turn } from './conversationData';
import type { RecoveryState } from './turnRecoveryController';
import { validStatusUrl, type TurnTarget } from './turnRecoveryRequest';
import type { VoiceScope } from './voiceController';

function same(a?: string, b?: string) {
  return a?.toLowerCase() === b?.toLowerCase();
}

// 기존 원본이 있으면 202의 ID나 유실된 요청 키가 우선이다. 다른 처리 중 발화로 대체하지 않는다.
export function recoveryFor(scope: VoiceScope, childId: string, conversation: Conversation): RecoveryState {
  const { conversationId, processingTurnId, turns } = conversation;
  const { pending, recovery } = scope;
  const current = turns.find(turn => turn.status === 'PROCESSING');
  const target: TurnTarget = { childId, conversationId };
  if (pending) {
    target.clientRequestId = pending.upload.clientRequestId;
    if (pending.outcome.kind === 'processing') {
      const { turnId, statusUrl } = pending.outcome;
      if (validStatusUrl(statusUrl, target, turnId)) target.turnId = turnId;
    }
  } else if (processingTurnId) {
    target.turnId = processingTurnId;
    target.clientRequestId = current?.clientRequestId;
  }
  if (current && same(target.turnId, current.turnId)) target.sequence = current.sequence;
  if (recovery && same(recovery.target.childId, childId) && same(recovery.target.conversationId, conversationId)
    && (pending ? same(recovery.target.clientRequestId, target.clientRequestId) : same(recovery.target.turnId, target.turnId))) {
    // 후속 resume에서 처음 받은 요청 키만 보완한다. 기존 제한·기한과 이미 확인한 키는 바꾸지 않는다.
    if (!pending && target.sequence !== undefined && target.sequence === recovery.target.sequence
      && !recovery.target.clientRequestId && target.clientRequestId) {
      recovery.target.clientRequestId = target.clientRequestId;
    }
    return recovery;
  }
  return { target, ...(pending && scope.statusWindow) };
}

// 처리 중 본문은 이 방문에만 둔다. 같은 순번·ID의 최종 응답으로 교체하며 이전 문구를 보충하지 않는다.
export function withProcessing<T extends Conversation>(state: T, target: TurnTarget, turn?: Turn): T | undefined {
  const id = target.turnId;
  const last = state.turns[state.turns.length - 1];
  const replace = !!state.processingTurnId;
  if (state.processingTurnId && (!same(state.processingTurnId, id) || last?.status !== 'PROCESSING'
    || !same(last.turnId, id) || (target.sequence !== undefined && target.sequence !== last.sequence)
    || (last.clientRequestId && !same(last.clientRequestId, target.clientRequestId)))) return;
  if (!turn) {
    if (!replace || !last.messages.length) return state;
    return { ...state, turns: [...state.turns.slice(0, -1), { ...last, messages: [] }] };
  }
  if (!replace && (state.turns.some(item => same(item.turnId, id)) || (last && turn.sequence <= last.sequence))) return;
  return { ...state, processingTurnId: turn.turnId, turns: [...(replace ? state.turns.slice(0, -1) : state.turns), turn] };
}

// 복원 뒤 키 조회가 확정한 기존 행에도 최신 생략·대체 정책을 적용한다. 다른 행과 순서는 그대로 둔다.
export function replaceResolved(state: Conversation, key: string | undefined, turn: Turn) {
  if (state.processingTurnId) return;
  const index = state.turns.findIndex(item => same(item.turnId, turn.turnId)
    && item.sequence === turn.sequence && item.status === turn.status && (!item.clientRequestId || same(item.clientRequestId, key)));
  if (index < 0) return;
  const turns = state.turns.slice();
  turns[index] = turn;
  return turns;
}

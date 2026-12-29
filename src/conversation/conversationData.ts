import { isUuid } from '../api/accountView';
import { serviceSecond } from '../home/homeData';

export type Message = { id: string; role: 'child' | 'dodam'; text: string };
export type Turn = {
  turnId: string;
  clientRequestId?: string;
  sequence: number;
  status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  messages: Message[];
  errorCode?: string;
};
export type Conversation = {
  conversationId: string;
  turns: Turn[];
  processingTurnId: string | null;
};

export function firstGreeting(nickname: string) {
  const name = nickname.trim();
  const syllable = name.charCodeAt(name.length - 1) - 0xac00;
  if (!(syllable >= 0 && syllable <= 11171)) return '안녕! 오늘 만나서 반가워!';
  return name + (syllable % 28 ? '아' : '야') + ', 오늘 만나서 반가워!';
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseTurn(value: unknown): Turn | undefined {
  if (!record(value)) return;
  const { turnId, sequence, status, childText, replyText, childTextVisibility, replyTextVisibility } = value;
  if (!isUuid(turnId) || typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0
    || (status !== 'PROCESSING' && status !== 'SUCCEEDED' && status !== 'FAILED')) return;
  // 허용된 양쪽 텍스트만 독립적으로 복사한다. 원본 응답과 음성 정보는 보관하지 않는다.
  const messages: Message[] = [];
  if ((childTextVisibility === 'VISIBLE' || childTextVisibility === 'REDACTED') && typeof childText === 'string' && childText.trim()) {
    messages.push({ id: turnId + ':child', role: 'child', text: childText });
  }
  if ((replyTextVisibility === 'VISIBLE' || replyTextVisibility === 'REDACTED') && typeof replyText === 'string' && replyText.trim()) {
    messages.push({ id: turnId + ':dodam', role: 'dodam', text: replyText });
  }
  const errorCode = status === 'FAILED' && typeof value.errorCode === 'string' ? value.errorCode : undefined;
  return { turnId, sequence, status, messages, ...(errorCode ? { errorCode } : {}) };
}

export type ConversationDay = { childId: string; serviceDate: string; opensAt: string; closesAt: string };

export function parseConversation(value: unknown, day: ConversationDay, resumeId?: string): Conversation | undefined {
  if (!record(value) || value.status !== 'ACTIVE' || !isUuid(value.conversationId)
    || value.serviceDate !== day.serviceDate
    || (value.childId !== undefined && (!isUuid(value.childId) || value.childId.toLowerCase() !== day.childId.toLowerCase()))
    || (value.scheduledEndAt !== undefined && serviceSecond(value.scheduledEndAt, 'boundary') !== day.closesAt)) return;
  if (value.startedAt !== undefined) {
    const startedAt = serviceSecond(value.startedAt);
    if (!startedAt || startedAt < day.opensAt || startedAt >= day.closesAt) return;
  }
  const conversationId = value.conversationId.toLowerCase();
  if (resumeId === undefined) {
    if (!value.startedAt || !value.scheduledEndAt) return;
    return { conversationId, turns: [], processingTurnId: null };
  }
  const processingTurnId = 'processingTurnId' in value ? value.processingTurnId : null;
  if (conversationId !== resumeId.toLowerCase() || !Array.isArray(value.turns)
    || (processingTurnId !== null && !isUuid(processingTurnId))) return;
  const turns: Turn[] = [];
  const seen = new Set<string>();
  const order = new Set<number>();
  for (const item of value.turns) {
    const turn = parseTurn(item);
    if (!turn || seen.has(turn.turnId.toLowerCase()) || order.has(turn.sequence)) return;
    if ((turn.status === 'PROCESSING') !== (turn.turnId.toLowerCase() === processingTurnId?.toLowerCase())) return;
    if (record(item) && 'clientRequestId' in item) {
      if (!isUuid(item.clientRequestId)) return;
      turn.clientRequestId = item.clientRequestId;
    }
    if (turn.status === 'PROCESSING') turn.messages = turn.messages.filter(message => message.role === 'child');
    seen.add(turn.turnId.toLowerCase());
    order.add(turn.sequence);
    turns.push(turn);
  }
  if (processingTurnId && !seen.has(processingTurnId.toLowerCase())) return;
  return { conversationId, turns: turns.sort((a, b) => a.sequence - b.sequence), processingTurnId };
}

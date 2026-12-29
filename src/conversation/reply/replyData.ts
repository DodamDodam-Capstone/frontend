import { isUuid } from '../../api/accountView';
import type { SubscribeSpeechLevel } from '../../characterMotion/speechMotion';
import { readEnvironment } from '../../config/env';
import { parseTurn, type Conversation, type Turn } from '../conversationData';

export type ReplyOwner = {
  childId: string;
  conversationId: string;
  clientRequestId?: string;
  turnId?: string;
};

export const replyNotices = {
  book: '목소리 대신 글로 읽어 줘.',
  read: '지금은 글로 읽어 줘.',
  unavailable: '지금은 소리를 들을 수 없어.',
} as const;

export type ReplyState = {
  phase: 'loading' | 'playing' | 'done';
  subscribeLevel?: SubscribeSpeechLevel;
  notice?: typeof replyNotices[keyof typeof replyNotices];
  failure?: 'failed' | 'timeout' | 'noSpeech';
};

const formats = new Map([
  ['audio/wav', 'wav'], ['audio/x-wav', 'wav'], ['audio/wave', 'wav'],
  ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'],
  ['audio/mp4', 'm4a'], ['audio/m4a', 'm4a'], ['audio/x-m4a', 'm4a'], ['audio/aac', 'aac'],
]);

export const acceptAudio = Array.from(formats.keys()).join(', ');
export function audioExtension(value: unknown) {
  if (typeof value !== 'string' || /[\r\n\0]/.test(value)) return;
  return formats.get(value.split(';')[0].trim().toLowerCase());
}

export type ReplyAudio = { path: string; expiresAt: number; extension: string };
export type ReplyResult = { turns: Turn[]; state: ReplyState; audio?: ReplyAudio };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function same(value: unknown, expected?: string) {
  return isUuid(value) && value.toLowerCase() === expected?.toLowerCase();
}

export function ownsReply(owner: ReplyOwner, childId: string, conversation: Conversation) {
  return same(owner.childId, childId) && same(owner.conversationId, conversation.conversationId)
    && (owner.clientRequestId === undefined || isUuid(owner.clientRequestId))
    && (owner.turnId === undefined || isUuid(owner.turnId))
    && (conversation.processingTurnId
      ? same(owner.turnId, conversation.processingTurnId)
      : isUuid(owner.clientRequestId));
}

function matches(value: Record<string, unknown>, owner: ReplyOwner, turnId: string) {
  return (value.childId === undefined || same(value.childId, owner.childId))
    && (value.conversationId === undefined || same(value.conversationId, owner.conversationId))
    && (value.turnId === undefined || same(value.turnId, turnId))
    && (value.clientRequestId === undefined || same(value.clientRequestId, owner.clientRequestId));
}

export function audioPath(owner: ReplyOwner, turnId: string) {
  return '/children/' + owner.childId + '/conversations/' + owner.conversationId + '/turns/' + turnId + '/audio';
}

// 서버가 제공한 현재 발화의 경로만 허용한다. URL 파서가 변형할 수 있는 경로는 비교 전에 보정하지 않는다.
function parseAudio(value: unknown, owner: ReplyOwner, turnId: string): ReplyAudio | undefined {
  if (!record(value) || !matches(value, owner, turnId) || typeof value.url !== 'string') return;
  const path = audioPath(owner, turnId);
  const base = readEnvironment().apiBaseUrl?.replace(/\/+$/, '');
  if (value.url !== path && value.url !== '/api/v1' + path && (!base || value.url !== base + path)) return;
  const extension = audioExtension(value.contentType);
  if (!extension) return;
  const stamp = value.expiresAt;
  if (typeof stamp !== 'string' || /\s/.test(stamp) ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(stamp)) return;
  const expiresAt = Date.parse(stamp);
  if (!Number.isFinite(expiresAt) || new Date(stamp.slice(0, 10)).toISOString().slice(0, 10) !== stamp.slice(0, 10)) return;
  return { path, expiresAt, extension };
}

export function unavailable(turn: Turn): ReplyState {
  const text = turn.messages.some(message => message.role === 'dodam');
  return { phase: 'done', notice: text ? replyNotices.read : replyNotices.unavailable };
}

// 업로드·상태 조회의 최종 data 전용. resume의 기록은 이 경로를 거치지 않는다.
export function parseReply(data: unknown, owner: ReplyOwner, conversation: Conversation): ReplyResult | undefined {
  if (!record(data) || !record(data.turn)) return;
  const turn = parseTurn(data.turn);
  if (!turn || turn.status === 'PROCESSING' || (owner.turnId && !same(turn.turnId, owner.turnId))
    || !matches(data, owner, turn.turnId) || !matches(data.turn, owner, turn.turnId)) return;
  const previous = conversation.turns;
  const last = previous[previous.length - 1];
  if (conversation.processingTurnId) {
    if (last?.status !== 'PROCESSING' || !same(turn.turnId, last.turnId) || last.sequence !== turn.sequence) return;
  } else if ((last && turn.sequence <= last.sequence) || previous.some(item => same(item.turnId, turn.turnId))) return;
  const turns = [...(conversation.processingTurnId ? previous.slice(0, -1) : previous), turn];
  if (turn.status === 'FAILED') {
    // errorCode만으로 음성 생성 실패를 추측하지 않는다.
    const readable = turn.messages.some(message => message.role === 'dodam');
    const code = data.turn.errorCode;
    if (readable && code === 'AI_UPSTREAM_FAILED') {
      return { turns, state: { phase: 'done', notice: replyNotices.book } };
    }
    const failure = code === 'AI_TIMEOUT' ? 'timeout' : code === 'STT_NO_SPEECH' ? 'noSpeech' : 'failed';
    return { turns, state: { phase: 'done', failure } };
  }
  if (data.audio === null) return { turns, state: { phase: 'done' } };
  const audio = parseAudio(data.audio, owner, turn.turnId);
  if (!audio || audio.expiresAt <= Date.now()) return { turns, state: unavailable(turn) };
  return { turns, state: { phase: 'loading' }, audio };
}

import { expect, it } from '@jest/globals';
import { firstGreeting, parseConversation } from './conversationData';

const day = { childId: '11111111-1111-4111-8111-111111111111', serviceDate: '2026-12-21',
  opensAt: '2026-12-21T08:00:00+09:00', closesAt: '2026-12-22T00:00:00+09:00' };
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const first = { turnId: '22222222-2222-4222-8222-222222222222', sequence: 1, status: 'SUCCEEDED',
  childText: '대체문', childTextVisibility: 'REDACTED', replyText: '답변', replyTextVisibility: 'VISIBLE' };
const next = { ...first, sequence: 2, turnId: '33333333-3333-4333-8333-333333333333',
  replyText: '비공개', replyTextVisibility: 'OMITTED', childTextVisibility: 'VISIBLE', childText: '질문' };
const data = { conversationId: id, serviceDate: day.serviceDate, status: 'ACTIVE', processingTurnId: null, turns: [next, first] };

it.each([['미연', '미연아,'], ['지우', '지우야,'], ['May', '안녕!']])('애칭 %s 인사를 기록과 분리한다', (name, prefix) => {
  expect(firstGreeting(name)).toBe(prefix + ' 오늘 만나서 반가워!');
});

it('허용된 전체 발화를 순서대로 복원하고 숨긴 원문을 폐기한다', () => {
  const restored = parseConversation(data, day, id.toUpperCase());
  expect(restored?.turns.flatMap(turn => turn.messages.map(m => m.text))).toEqual(['대체문', '답변', '질문']);
  expect(JSON.stringify(restored)).not.toContain('비공개');
});

it('실패한 발화에서도 답변 대체문만 복원한다', () => {
  const turn = { ...first, status: 'FAILED', childTextVisibility: 'OMITTED', childText: null,
    replyTextVisibility: 'REDACTED', replyText: '대체 답변' };
  expect(parseConversation({ ...data, turns: [turn] }, day, id)?.turns[0].messages)
    .toEqual([{ role: 'dodam', id: first.turnId + ':dodam', text: '대체 답변' }]);
});

it.each([{ processingTurnId: id }, { serviceDate: '2026-12-20' }, { status: 'CLOSING' }, { status: 'ENDED' }, { conversationId: first.turnId },
  { turns: [first, first] }, { turns: [first, { ...next, sequence: 1 }] }, { processingTurnId: first.turnId },
  { turns: [{ ...first, status: 'PROCESSING' }] }, { childId: next.turnId },
])('현재 대화와 모순되는 복원 결과를 거절한다 %#', change => {
  expect(parseConversation({ ...data, ...change }, day, id)).toBeUndefined();
});

const started = { ...data, startedAt: '2026-12-21T08:00:00.000001+09:00',
  scheduledEndAt: '2026-12-22T00:00:00.000000000+09:00' };

it.each(['08:00:00.0', '08:00:00.000001', '23:59:59.999999999'])('시작과 복원에서 이용 시간 내 소수초 %s를 받는다', time => {
  const value = { ...started, startedAt: '2026-12-21T' + time + '+09:00' };
  expect(parseConversation(value, day)?.conversationId).toBe(id);
  expect(parseConversation(value, day, id)?.turns).toHaveLength(2);
});

it.each([
  { startedAt: '2026-12-21T07:59:59.999999+09:00' },
  { startedAt: '2026-12-22T00:00:00.000+09:00' },
  { startedAt: '2026-12-21T24:00:00.000+09:00' },
  { startedAt: '2026-12-21T10:61:00.00+09:00' },
  { startedAt: '2026-12-21T10:00:00.42Z' },
  { startedAt: '2026-12-21T10:00:00.42+08:00' },
  { startedAt: '2026-12-21T10:00:00.+09:00' },
  { startedAt: '2026-12-21T10:00:00.5.5+09:00' },
  { startedAt: '2026-12-21T10:00:00.1+09:00\n' },
  { scheduledEndAt: '2026-12-22T00:00:00.000000001+09:00' },
  { scheduledEndAt: '2026-12-21T23:59:59.999+09:00' },
])('소수초가 있어도 잘못된 시간과 종료 경계를 거절한다 %#', change => {
  expect(parseConversation({ ...started, ...change }, day)).toBeUndefined();
  expect(parseConversation({ ...started, ...change }, day, id)).toBeUndefined();
});

it('달력에 없는 날짜를 소수초로 정규화하지 않는다', () => {
  const invalid = { ...day, serviceDate: '2026-02-29', opensAt: '2026-02-29T08:00:00+09:00', closesAt: '2026-03-01T00:00:00+09:00' };
  expect(parseConversation({ ...data, serviceDate: invalid.serviceDate, startedAt: '2026-02-29T09:00:00.123+09:00' },
    invalid, id)).toBeUndefined();
});

it('처리 중인 발화가 없으면 processingTurnId 생략을 null로 해석한다', () => {
  const withoutId = { status: 'ACTIVE', conversationId: id, serviceDate: day.serviceDate, turns: [first] };
  expect(parseConversation(withoutId, day, id)).toEqual(parseConversation({ ...withoutId, processingTurnId: null }, day, id));
  expect(parseConversation({ ...withoutId, turns: [] }, day, id)?.processingTurnId).toBeNull();
  expect(parseConversation({ ...withoutId, turns: [{ ...first, status: 'PROCESSING' }] }, day, id)).toBeUndefined();
});

it.each([undefined, false, '', 0, {}, 'not-an-id'])('명시적 processingTurnId 이상값은 허용하지 않는다 %#', processingTurnId => {
  expect(parseConversation({ ...data, processingTurnId }, day, id)).toBeUndefined();
});

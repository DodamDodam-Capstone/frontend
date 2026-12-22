import { expect, test } from '@jest/globals';
import { registerExampleHandlers } from '../api/mockAuthMe';
import { getHomeBoundaryDelay, getHomeTalkState, parseHomeData, type HomeTalkState } from './homeData';
import { createHomeFixture, MOCK_CHILD_ID } from './homeFixture';

const conversationId = '33333333-3333-4333-8333-333333333333';
const afternoon = '2026-11-24T13:00:00+09:00';

test.each<[string, string, string | null, boolean, HomeTalkState, number]>([
  ['새 대화', '2026-11-24T08:00:00+09:00', null, false, 'start', 16 * 3600_000],
  ['이어하기', '2026-11-24T23:59:59+09:00', conversationId, false, 'resume', 1000],
  ['종료 처리 중', afternoon, null, true, 'closing', 11 * 3600_000],
  ['자정 이후, 종료 처리 중보다 시간 외 우선', '2026-11-25T00:00:00+09:00', conversationId, true, 'outside', 8 * 3600_000],
  ['시작 직전', '2026-11-24T07:59:59+09:00', null, false, 'outside', 1000],
])('%s 상태를 서버 시각과 응답으로 판별한다', (_label, serverTime, activeConversationId, closing, talkState, delay) => {
  const fixture = createHomeFixture({ serverTime, activeConversationId, closing });
  const data = parseHomeData(fixture, MOCK_CHILD_ID);
  expect(data).toEqual(fixture);
  expect(data?.child.nickname).toBe('별이');
  expect(data?.greeting).toContain('별이');
  expect(data && getHomeTalkState(data)).toBe(talkState);
  expect(data && getHomeBoundaryDelay(data)).toBe(delay);
});

test('다른 아이의 응답을 홈 화면에 제공하지 않는다', () => {
  expect(parseHomeData(createHomeFixture(), conversationId)).toBeNull();
});

test('서버가 준 함께한 날과 인사를 재계산하지 않는다', () => {
  const fixture = { ...createHomeFixture({ serverTime: afternoon }), daysTogether: 47, greeting: '별이, 환영해!' };
  expect(parseHomeData(fixture, MOCK_CHILD_ID)).toEqual(fixture);
});

test('가상 프로필의 등록 시각은 고정하고 KST 날짜가 바뀌면 함께한 날을 증가시킨다', () => {
  const before = createHomeFixture({ serverTime: '2026-11-24T23:59:59+09:00' });
  const after = createHomeFixture({ serverTime: '2026-11-25T00:00:00+09:00' });
  expect(after.joinedAt).toBe(before.joinedAt);
  expect(after.daysTogether).toBe(before.daysTogether + 1);
});

test('애칭 길이를 Unicode 코드포인트 단위로 검사한다', () => {
  const valid = createHomeFixture({ nickname: '🌟'.repeat(20) });
  const tooLong = createHomeFixture({ nickname: '🌟'.repeat(21) });
  expect(parseHomeData(valid, MOCK_CHILD_ID)).toEqual(valid);
  expect(parseHomeData(tooLong, MOCK_CHILD_ID)).toBeNull();
});

test('응답 속성 누락, 잘못된 시각과 서로 모순되는 대화 상태를 거절한다', () => {
  const good = createHomeFixture({ serverTime: afternoon });
  const closing = createHomeFixture({ serverTime: afternoon, closing: true });
  const outside = createHomeFixture({ serverTime: '2026-11-24T07:59:59+09:00' });
  const bad = [
    null,
    { ...good, activeConversationId: undefined },
    { ...good, activeConversationId: 'bad-id' },
    { ...good, child: { ...good.child, nickname: '  ' } },
    { ...good, daysTogether: 0 },
    { ...good, daysTogether: 1.5 },
    { ...good, joinedAt: '2026-02-30T09:30:00+09:00' },
    { ...good, availability: { ...good.availability, timeZone: 'UTC' } },
    { ...good, availability: { ...good.availability, serverTime: '2026-11-24T07:59:59+09:00' } },
    { ...good, availability: { ...good.availability, serviceDate: '2026-11-25' } },
    { ...good, availability: { ...good.availability, closesAt: '2026-11-26T00:00:00+09:00' } },
    { ...good, availability: { ...good.availability, opensAt: '2026-11-24T09:00:00+09:00' } },
    { ...good, menus: good.menus.slice().reverse() },
    { ...good, menus: [{ code: 'TALK', status: 'UNAVAILABLE' }, good.menus[1]] },
    { ...good, menus: [good.menus[0], { code: 'PLAY', status: 'AVAILABLE' }] },
    { ...closing, activeConversationId: conversationId },
    { ...closing, availability: { ...closing.availability, nextOpensAt: closing.availability.opensAt } },
    { ...outside, availability: { ...outside.availability, nextOpensAt: null } },
    { ...outside, availability: { ...outside.availability, reason: 'CONVERSATION_CLOSING', nextOpensAt: null } },
  ];
  for (const value of bad) expect(parseHomeData(value, MOCK_CHILD_ID)).toBeNull();
});

test('등록된 아이 mock의 계정·목록·홈 조회와 기본 fixture는 동일한 아이와 캐릭터를 제공한다', async () => {
  const mock = registerExampleHandlers('childRegistered');
  const account = await mock({ method: 'GET', path: '/auth/me' });
  const { data: { childId } } = await account.json();
  const list = await mock({ method: 'GET', path: '/children' });
  expect(list.status).toBe(200);
  expect(await list.json()).toMatchObject({ data: { items: [{ childId, characterId: 'dodam-girl' }] } });
  const home = await mock({ method: 'GET', path: `/children/${childId}/home` });
  const { data } = await home.json();
  expect(childId).toBe(MOCK_CHILD_ID);
  expect(home.status).toBe(200);
  expect(home.headers.get('Cache-Control')).toBe('no-store');
  expect(parseHomeData(data, childId)?.child).toMatchObject({ childId, nickname: '별이', characterId: 'dodam-girl' });
  expect(createHomeFixture().child).toMatchObject({ childId, characterId: 'dodam-girl' });
  await expect(mock({ method: 'GET', path: `/children/${conversationId}/home` })).rejects.toThrow('Unsupported example request');
});

test.each(['signedIn', 'signedOut'] as const)('%s mock은 등록된 아이의 홈 데이터 요청을 거절한다', async (scenario) => {
  const mock = registerExampleHandlers(scenario);
  await expect(mock({ method: 'GET', path: `/children/${MOCK_CHILD_ID}/home` })).rejects.toThrow('Unsupported example request');
});

test.each<[string, string, boolean, number]>([
  ['07:59:59', '.999999', false, 1],
  ['08:00:00', '.000000', true, 16 * 3600_000],
  ['08:00:00', '.000001', true, 16 * 3600_000 - 1],
  ['23:59:59', '.12', true, 880],
  ['23:59:59', '.567891', true, 432],
  ['23:59:59', '.999999999', true, 0],
])('KST 소수초 %s%s를 보존하고 개장 전에는 일찍 열지 않고 자정 뒤까지 허용하지 않는다', (time, fraction, open, delay) => {
  const fixture = createHomeFixture({ serverTime: '2026-11-24T' + time + '+09:00' });
  const { availability } = fixture;
  const serverTime = availability.serverTime.replace('+09:00', fraction + '+09:00');
  const joinedAt = '2024-02-29T08:00:00.000001+09:00';
  const result = parseHomeData({ ...fixture, joinedAt, availability: { ...availability, serverTime,
    opensAt: availability.opensAt.replace('+09:00', '.000+09:00'),
    closesAt: availability.closesAt.replace('+09:00', '.000000000+09:00'),
    nextOpensAt: open ? null : availability.opensAt.replace('+09:00', '.0+09:00'),
  } }, MOCK_CHILD_ID);
  expect(result?.joinedAt).toBe(joinedAt);
  expect(result?.availability).toEqual({ ...availability, serverTime });
  expect(result && getHomeBoundaryDelay(result)).toBe(delay);
});

test.each([
  { opensAt: '2026-11-24T08:00:00.000001+09:00' },
  { closesAt: '2026-11-25T00:00:00.000000001+09:00' },
  { nextOpensAt: '2026-11-24T08:00:00.000001+09:00' },
  { serverTime: '2026-11-24T07:59:59.+09:00' },
  { serverTime: '2026-11-24T07:59:59.2Z' },
  { serverTime: '2026-11-24T07:59:59.5+08:00' },
  { serverTime: '2026-11-24T08:00:00.000001+09:00' },
])('홈 이용시간 정각과 모순되거나 잘못된 소수초는 거절한다 %#', change => {
  const before = createHomeFixture({ serverTime: '2026-11-24T07:59:59+09:00' });
  expect(parseHomeData({ ...before, availability: { ...before.availability, ...change } }, MOCK_CHILD_ID)).toBeNull();
});

test('홈 가입일도 달력에 없는 KST 소수초 날짜는 거절한다', () => {
  const data = createHomeFixture({ serverTime: afternoon });
  expect(parseHomeData({ ...data, joinedAt: '2026-02-29T00:00:00.500+09:00' }, MOCK_CHILD_ID)).toBeNull();
});

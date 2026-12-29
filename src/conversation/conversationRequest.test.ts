import { afterEach, expect, it, jest } from '@jest/globals';
import { createApiClient, type ApiFetch } from '../api/client';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import { requestConversation } from './conversationRequest';

const key = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const config = { appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' };
const startedAt = '2026-12-21T10:00:00+09:00';
const day = { ...createHomeFixture({ serverTime: startedAt }).availability, childId: MOCK_CHILD_ID };
const data = { serviceDate: day.serviceDate, startedAt, scheduledEndAt: day.closesAt, status: 'ACTIVE', conversationId: id };
const start = '/children/' + MOCK_CHILD_ID + '/conversations';
const csrf = { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' };
const controls = { signal: new AbortController().signal, current: () => true, sent: () => {}, receiveProtectedAuthResult: async () => false };

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => { jest.useRealTimers(); });

it.each([200, 201])('시작 %d에서 같은 키와 세션을 전송하고 이어하기는 본문 없이 보낸다', async status => {
  const send = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/auth/csrf')) return json(csrf);
    if (url.endsWith('/resume')) return json({ data: { ...data, turns: [], processingTurnId: null } });
    return json({ data }, status);
  });
  const client = createApiClient(config, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  expect(await requestConversation(client.value, day, { kind: 'start', key }, controls))
    .toMatchObject(status === 201 ? { kind: 'active' } : { kind: 'existing', id });
  expect(await requestConversation(client.value, day, { kind: 'resume', id }, controls)).toMatchObject({ kind: 'active' });
  const calls = send.mock.calls;
  expect(calls.map(([url]) => url)).toEqual(['/auth/csrf', start, start + '/' + id + '/resume'].map(path => config.apiBaseUrl + path));
  for (const [, init] of calls.slice(1)) {
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe(csrf.token);
  }
  expect(JSON.parse(String(calls[1][1].body))).toEqual({ clientRequestId: key });
  expect(calls[2][1].body).toBeUndefined();
  expect(new Headers(calls[2][1].headers).has('Content-Type')).toBe(false);
});

it('Mock은 같은 키를 재사용하고 다른 키 충돌과 홈·복원에서 같은 ID를 돌려준다', async () => {
  jest.useFakeTimers({ now: Date.parse(startedAt) });
  const client = createApiClient({ ...config, appEnv: 'development', apiMode: 'mock' }, { scenario: 'childRegistered' });
  if (!client.ok) throw new Error('configuration');
  const api = client.value;
  const first = await requestConversation(api, day, { kind: 'start', key }, controls);
  if (first.kind !== 'active') throw new Error(first.kind);
  const activeId = first.conversation.conversationId;
  expect(await requestConversation(api, day, { kind: 'start', key }, controls)).toEqual({ kind: 'existing', id: activeId });
  expect(await requestConversation(api, day, { kind: 'start', key: other }, controls)).toEqual({ kind: 'existing', id: activeId });
  expect(await requestConversation(api, day, { kind: 'check' }, controls)).toMatchObject({ kind: 'existing', id: activeId });
  expect(await requestConversation(api, day, { kind: 'resume', id: activeId }, controls)).toEqual(first);
  jest.setSystemTime(Date.parse(day.closesAt));
  expect(await requestConversation(api, day, { kind: 'check' }, controls)).toEqual({ kind: 'closed' });
});

it('CSRF 준비 도중 떠나면 시작 POST와 전송 표식이 없다', async () => {
  let done!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { done = resolve; });
  const send = jest.fn<ApiFetch>(async () => pending);
  const client = createApiClient(config, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  const aborter = new AbortController();
  const sent = jest.fn();
  const begin = requestConversation(client.value, day, { kind: 'start', key }, { ...controls, sent, signal: aborter.signal });
  aborter.abort();
  done(json(csrf));
  expect(await begin).toEqual({ kind: 'ignored' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(sent).not.toHaveBeenCalled();
});

it('보안 확인 중 연결 실패와 시작 응답 유실을 구분한다', async () => {
  const send = jest.fn<ApiFetch>(async () => { throw new TypeError('offline'); });
  const client = createApiClient(config, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  const sent = jest.fn();
  expect(await requestConversation(client.value, day, { kind: 'start', key }, { ...controls, sent }))
    .toEqual({ kind: 'failed', connection: true });
  expect(send).toHaveBeenCalledTimes(1);
  expect(sent).not.toHaveBeenCalled();
});

it('403 CSRF_INVALID는 토큰만 다시 받고 시작을 자동 반복하지 않는다', async () => {
  const send = jest.fn<ApiFetch>(async url => url.endsWith('/auth/csrf') ? json(csrf)
    : json({ error: { code: 'CSRF_INVALID', message: 'fixture', requestId: id, fields: [] } }, 403));
  const client = createApiClient(config, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  expect(await requestConversation(client.value, day, { kind: 'start', key }, controls)).toEqual({ kind: 'failed' });
  expect(send.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST', 'GET']);
});

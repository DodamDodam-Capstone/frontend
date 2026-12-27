import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { requestEnd } from './endRequest';

const config = { appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://fixture.invalid/api/v1' };
const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const endpoint = config.apiBaseUrl + '/children/' + childId + '/conversations/' + conversationId + '/end';
const endedAt = '2026-12-27T11:00:00.123456+09:00';
const ended = { conversationId, status: 'ENDED', endedAt, summaryStatus: 'PENDING' };
const closing = { conversationId, status: 'CLOSING' };
const csrf = { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic' };
const json = (value: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const error = (status: number, code: string, headers = {}) =>
  json({ error: { code, requestId, message: 'fixture' } }, status, headers);

function setup(response: Response | Promise<Response>) {
  const fetchImpl = jest.fn<ApiFetch>(async url => url.endsWith('/auth/csrf') ? json(csrf) : response);
  const result = createApiClient(config, { fetchImpl });
  if (!result.ok) throw Error('configuration');
  const client = result.value;
  const aborter = new AbortController();
  const current = jest.fn(() => true);
  const onRetryAt = jest.fn<(retryAt: number) => void>();
  const run = (child = childId, id = conversationId) => requestEnd(client, child, id, { signal: aborter.signal, current, onRetryAt });
  return { fetchImpl, client, aborter, current, onRetryAt, run };
}

beforeEach(() => { jest.useFakeTimers({ now: Date.parse(endedAt) }); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it.each(['PENDING', 'EMPTY'])('현재 대화에만 본문 없는 종료 POST를 한 번 보내 요약 %s 상태에서도 완료한다', async summaryStatus => {
  const { run, fetchImpl, aborter } = setup(json({ data: { ...ended, conversationId: conversationId.toUpperCase(), summaryStatus } }));
  expect(await run()).toEqual({ kind: 'ended', endedAt, summaryStatus });
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([config.apiBaseUrl + '/auth/csrf', endpoint]);
  const init = fetchImpl.mock.calls[1][1];
  expect(init).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error' });
  expect(init.signal).toBe(aborter.signal);
  expect(init).not.toHaveProperty('body');
  expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe(csrf.token);
  expect(new Headers(init.headers).has('Content-Type')).toBe(false);
});

it.each([undefined, null, [], { ...ended, conversationId: requestId }, { ...ended, status: 'CLOSING' },
  { ...ended, extra: true }, { ...ended, endedAt: '2026-02-29T11:00:00+09:00' }, { ...ended, endedAt: 'invalid' },
  { ...ended, summaryStatus: '  ' }, { ...ended, summaryStatus: null }, { ...ended, summaryStatus: 1 }, closing])(
  '200의 종료 정보가 불완전하거나 다른 대화이면 성공으로 처리하지 않는다 %j', async data => {
    expect(await setup(json({ data })).run()).toEqual({ kind: 'unavailable' });
  });

it('202의 재확인 시각은 헤더를 받은 때부터 세고 요청 함수가 직접 반복하지 않는다', async () => {
  const response = json({ data: closing }, 202, { 'Retry-After': '1' });
  const text = await response.clone().text();
  jest.spyOn(response, 'text').mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(text), 600)));
  const { run, fetchImpl, onRetryAt } = setup(response);
  await jest.advanceTimersByTimeAsync(237);
  const work = run();
  await jest.advanceTimersByTimeAsync(0);
  expect(onRetryAt).toHaveBeenCalledWith(1237);
  expect(onRetryAt.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(response.text).mock.invocationCallOrder[0]);
  await jest.advanceTimersByTimeAsync(600);
  expect(await work).toEqual({ kind: 'closing', retryAt: 1237 });
  expect(onRetryAt).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(60000);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it.each([ended, { ...closing, conversationId: requestId }, { ...closing, status: 'PROCESSING' },
  { ...closing, endedAt }, { ...closing, summaryStatus: 'EMPTY' }])('202에 두 필드 외 다른 정보나 식별자가 있으면 거절한다 %j', async data => {
  const { run, onRetryAt } = setup(json({ data }, 202, { 'Retry-After': '3' }));
  expect(await run()).toEqual({ kind: 'unavailable' });
  expect(onRetryAt).toHaveBeenCalledWith(3000);
});

it.each([undefined, '', '0', '-1', '0.5', '1, 1', '9007199254741', 'Mon, 01 Jan 2024 00:00:00 GMT'])(
  '유효하지 않은 재확인 시각 %s에 임의 대기 시간을 만들지 않는다', async value => {
    const headers = value === undefined ? {} : { 'Retry-After': value };
    const pending = setup(json({ data: closing }, 202, headers));
    const limited = setup(error(429, 'RATE_LIMITED', headers));
    expect(await pending.run()).toEqual({ kind: 'unavailable' });
    expect(await limited.run()).toEqual({ kind: 'limited' });
    expect(pending.onRetryAt).not.toHaveBeenCalled();
    expect(limited.onRetryAt).not.toHaveBeenCalled();
  });

it('429는 본문이 유실돼도 유효한 헤더의 대기 시간을 적용한다', async () => {
  const response = new Response(null, { status: 429, headers: { 'Retry-After': '3' } });
  await jest.advanceTimersByTimeAsync(200);
  const { run, onRetryAt } = setup(response);
  expect(await run()).toEqual({ kind: 'limited', retryAt: 3200 });
  expect(onRetryAt).toHaveBeenCalledWith(3200);
});

it.each(['본문 유실', '방문 종료', '세션 교체'])('202 헤더 뒤 %s 시 제한만 넘기고 자동 확인 권한을 주지 않는다', async reason => {
  const response = json({ data: closing }, 202, { 'Retry-After': '2' });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  jest.spyOn(response, 'text').mockImplementation(async () => {
    await hold;
    if (reason === '본문 유실') throw new TypeError();
    return JSON.stringify({ data: closing });
  });
  const { run, onRetryAt, client, aborter, fetchImpl } = setup(response);
  const pending = run();
  await jest.advanceTimersByTimeAsync(100);
  expect(onRetryAt).toHaveBeenCalledWith(2000);
  if (reason === '방문 종료') aborter.abort();
  if (reason === '세션 교체') client.discardRequestContexts();
  release();
  expect(await pending).toEqual({ kind: reason === '본문 유실' ? 'lost' : 'ignored' });
  await jest.advanceTimersByTimeAsync(3000);
  expect(onRetryAt).toHaveBeenCalledTimes(1);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it.each([202, 429])('%i 헤더 수신 전에 방문을 교체하면 이전 제한을 넘기지 않는다', async status => {
  let release!: (response: Response) => void;
  const { run, current, onRetryAt, fetchImpl } = setup(new Promise(resolve => { release = resolve; }));
  const pending = run();
  await jest.advanceTimersByTimeAsync(0);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  current.mockReturnValue(false);
  release(json({ data: closing }, status, { 'Retry-After': '10' }));
  expect(await pending).toEqual({ kind: 'ignored' });
  expect(onRetryAt).not.toHaveBeenCalled();
});

it.each<[number, string, string]>([
  [401, 'AUTHENTICATION_REQUIRED', 'expired'], [401, 'LOGIN_FAILED', 'recheck'],
  [403, 'AUTHENTICATION_REQUIRED', 'unconfirmed'], [403, 'CHILD_SESSION_REQUIRED', 'denied'],
  [403, 'SERVICE_HOURS_CLOSED', 'outside'], [404, 'RESOURCE_NOT_FOUND', 'notFound'],
  [403, 'RESOURCE_NOT_FOUND', 'unconfirmed'], [403, 'GUARDIAN_UNLOCK_REQUIRED', 'unconfirmed'],
  [404, 'CHILD_SESSION_REQUIRED', 'unconfirmed'], [404, 'CSRF_INVALID', 'unconfirmed'],
  [409, 'CONVERSATION_CLOSING', 'denied'], [409, 'CONVERSATION_ENDED', 'denied'],
  [400, 'VALIDATION_FAILED', 'unavailable'], [503, 'AUTH_STATE_UNAVAILABLE', 'unavailable'],
])('%i %s를 종료 성공이나 재전송으로 처리하지 않는다', async (status, code, kind) => {
  const { run, fetchImpl } = setup(error(status, code));
  expect(await run()).toEqual({ kind });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it.each([403, 404])('%i 본문을 확인할 수 없으면 거절 원인이나 완료 여부를 추측하지 않는다', async status => {
  const code = status === 403 ? 'CHILD_SESSION_REQUIRED' : 'RESOURCE_NOT_FOUND';
  const broken = error(status, code);
  jest.spyOn(broken, 'text').mockRejectedValue(new Error());
  for (const response of [new Response('<html/>', { status }), json({ error: { code } }, status), broken]) {
    const { run, fetchImpl } = setup(response);
    expect(await run()).toEqual({ kind: 'unconfirmed' });
    expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST']);
  }
});

it.each(['HTML', '잘못된 응답 구조', '본문 유실'])('401 %s은 인증 만료를 단정하지 않고 계정을 다시 확인한다', async reason => {
  const response = reason === 'HTML' ? new Response('<html/>', { status: 401, headers: { 'Content-Type': 'text/html' } })
    : reason === '잘못된 응답 구조' ? json({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401)
      : error(401, 'AUTHENTICATION_REQUIRED');
  if (reason === '본문 유실') jest.spyOn(response, 'text').mockRejectedValue(new Error());
  const { run, fetchImpl, onRetryAt } = setup(response);
  expect(await run()).toEqual({ kind: 'recheck' });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(onRetryAt).not.toHaveBeenCalled();
});

it('이전 세션의 늦은 401 인증 만료는 새 계정에 적용하지 않는다', async () => {
  const response = error(401, 'AUTHENTICATION_REQUIRED');
  const { run, client } = setup(response);
  const text = await response.clone().text();
  jest.spyOn(response, 'text').mockImplementation(async () => {
    client.discardRequestContexts();
    return text;
  });
  expect(await run()).toEqual({ kind: 'ignored' });
});

it('403 CSRF_INVALID는 토큰만 다시 발급하고 종료 POST를 자동으로 보내지 않는다', async () => {
  const { run, fetchImpl } = setup(error(403, 'CSRF_INVALID'));
  expect(await run()).toEqual({ kind: 'unavailable' });
  expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST', 'GET']);
});

it.each(['발급', '갱신'])('CSRF %s 제한은 같은 세션의 다음 요청에도 기존 기한을 유지한다', async step => {
  const { run, fetchImpl } = setup(json({ data: ended }));
  if (step === '갱신') fetchImpl.mockResolvedValueOnce(json(csrf)).mockResolvedValueOnce(error(403, 'CSRF_INVALID'));
  fetchImpl.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '2' }));
  expect(await run()).toEqual({ kind: 'limited', retryAt: 2000 });
  await jest.advanceTimersByTimeAsync(1500);
  expect(await run()).toEqual({ kind: 'limited', retryAt: 2000 });
  expect(fetchImpl).toHaveBeenCalledTimes(step === '발급' ? 1 : 3);
});

it.each(['csrf', 'post', 'body'])('연결이 %s에서 끊기면 미전송과 유실을 구분한다', async phase => {
  const response = json({ data: ended });
  const { run, fetchImpl } = setup(response);
  if (phase === 'body') jest.spyOn(response, 'text').mockRejectedValue(new Error());
  else {
    if (phase === 'post') fetchImpl.mockResolvedValueOnce(json(csrf));
    fetchImpl.mockRejectedValueOnce(new TypeError());
  }
  expect(await run()).toEqual({ kind: phase === 'csrf' ? 'unavailable' : 'lost' });
  expect(fetchImpl).toHaveBeenCalledTimes(phase === 'csrf' ? 1 : 2);
});

it('잘못된 ID·이탈 상태에서는 CSRF 발급도 요청하지 않는다', async () => {
  const { run, fetchImpl, current } = setup(json({ data: ended }));
  expect(await run('bad-child')).toEqual({ kind: 'unavailable' });
  expect(await run(childId, conversationId + '/resume')).toEqual({ kind: 'unavailable' });
  current.mockReturnValue(false);
  expect(await run()).toEqual({ kind: 'ignored' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each(['csrf', 'post', 'body'])('인증 문맥이 %s 대기 중 무효화되면 늦은 성공을 버린다', async phase => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const response = json({ data: ended });
  const { run, fetchImpl, client } = setup(response);
  if (phase === 'csrf') fetchImpl.mockImplementationOnce(async () => { await hold; return json(csrf); });
  if (phase === 'post') fetchImpl.mockResolvedValueOnce(json(csrf)).mockImplementationOnce(async () => { await hold; return response; });
  if (phase === 'body') jest.spyOn(response, 'text').mockImplementation(async () => { await hold; return JSON.stringify({ data: ended }); });
  const work = run();
  await jest.advanceTimersByTimeAsync(0);
  client.discardRequestContexts();
  release();
  expect(await work).toEqual({ kind: 'ignored' });
  expect(fetchImpl).toHaveBeenCalledTimes(phase === 'csrf' ? 1 : 2);
});

it('CSRF 대기 중 취소하면 늦은 발급 성공으로 종료하지 않는다', async () => {
  const { run, fetchImpl, aborter } = setup(json({ data: ended }));
  const work = run();
  aborter.abort();
  expect(await work).toEqual({ kind: 'ignored' });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

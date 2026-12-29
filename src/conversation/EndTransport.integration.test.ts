import { afterEach, expect, jest, test } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { createEndController } from './endController';

afterEach(() => { jest.useRealTimers(); });

test('같은 종료 흐름에서 CSRF 갱신과 429는 수동 확인만, 202는 기한 뒤 본문 없이 한 번만 재확인한다', async () => {
  jest.useFakeTimers();
  const apiBaseUrl = 'https://fixture.invalid/api/v1';
  const conversationId = '33333333-3333-4333-8333-333333333333';
  const end = apiBaseUrl + '/children/' + childId + '/conversations/' + conversationId + '/end';
  const csrf = apiBaseUrl + '/auth/csrf';
  let issued = 0;
  let posts = 0;
  const home = jest.fn();
  const protect = jest.fn();
  const json = (status: number, body: unknown, headers = {}) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
  const fetchImpl = jest.fn<ApiFetch>(async url => {
    if (url === csrf) return json(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture-' + ++issued });
    if (url !== end) throw new Error('Unexpected request');
    posts++;
    if (posts <= 2) {
      const code = posts === 1 ? 'CSRF_INVALID' : 'RATE_LIMITED';
      return json(posts === 1 ? 403 : 429, {
        error: { code, message: 'fixture', requestId: '55555555-5555-4555-8555-555555555555' },
      }, posts === 2 ? { 'Retry-After': '3' } : {});
    }
    if (posts === 3) return json(202, { data: { conversationId, status: 'CLOSING' } }, { 'Retry-After': '2' });
    return json(200, { data: { conversationId, status: 'ENDED', endedAt: '2026-12-27T11:00:00+09:00', summaryStatus: 'PENDING' } });
  });
  const client = createApiClient({ apiBaseUrl, apiMode: 'real', appEnv: 'test' }, { fetchImpl });
  if (!client.ok) throw new Error('Invalid fixture configuration');
  const flow = createEndController({
    client: client.value, childId, scope: {}, current: () => true, activeId: () => conversationId,
    deadline: () => 60000, prompt: jest.fn(), protect, home, login: jest.fn(), recheck: jest.fn(),
  });
  flow.getSnapshot().onOpen();
  const confirm = flow.getSnapshot().onConfirm;
  confirm();
  confirm();
  expect(protect).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1000);
  expect(flow.getSnapshot().phase).toBe('unavailable');
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([csrf, end, csrf]);
  flow.getSnapshot().onCheck();
  await jest.advanceTimersByTimeAsync(2999);
  expect(flow.getSnapshot().phase).toBe('limited');
  const retry = flow.getSnapshot().onCheck;
  retry();
  await jest.advanceTimersByTimeAsync(1001);
  expect(posts).toBe(2);
  retry();
  retry();
  await jest.advanceTimersByTimeAsync(1999);
  expect(flow.getSnapshot().phase).toBe('closing');
  expect(posts).toBe(3);
  expect(home).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(home).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(30000);
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([csrf, end, csrf, end, end, end]);
  const requests = fetchImpl.mock.calls.filter(([url]) => url === end);
  for (const [index, [, init]] of requests.entries()) {
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error' });
    expect(init).not.toHaveProperty('body');
    const headers = new Headers(init.headers);
    expect(headers.has('Content-Type')).toBe(false);
    expect(headers.get('X-XSRF-TOKEN')).toBe(index === 0 ? 'fixture-1' : 'fixture-2');
  }
  flow.stop();
});

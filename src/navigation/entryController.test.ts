import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createApiClient, type ApiClient, type ApiFetch } from '../api/client';
import type { ExampleScenario } from '../api/mockAuthMe';
import { CHILD_CHARACTERS } from '../childRegistration/childRegistrationData';
import { createEntryController } from './entryController';

function controllerForTest(api: ApiClient, readGeneration = () => 0) {
  return createEntryController(api, readGeneration);
}

const baseUrl = 'https://example.test/api/v1';
const requestId = '33333333-3333-4333-8333-333333333333';
const childId = '22222222-2222-4222-8222-222222222222';
const account = {
  accountId: '11111111-1111-4111-8111-111111111111', email: 'guardian@example.com',
  childId: null, hasPin: false, guardianUnlockedUntil: null,
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function error(status: number, code: string, headers?: Record<string, string>) {
  return json({ error: { code, message: '합성 응답', requestId, fields: [] } }, status, headers);
}

function csrf() {
  return json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic-csrf-token' });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function client(fetchImpl: ApiFetch, scenario?: ExampleScenario, apiMode = 'real') {
  const result = createApiClient({ appEnv: apiMode === 'mock' ? 'development' : 'test', apiMode, apiBaseUrl: baseUrl }, { fetchImpl, scenario });
  if (!result.ok) throw new Error('Invalid test configuration');
  return result.value;
}

describe('SCRUM-170 앱 진입', () => {
  afterEach(() => { jest.useRealTimers(); });

  it.each<[string, () => Response]>([
    ['200', () => json({ data: { ...account, childId } })],
    ['401', () => error(401, 'AUTHENTICATION_REQUIRED')],
    ['503', () => error(503, 'AUTH_STATE_UNAVAILABLE')],
    ['429', () => error(429, 'RATE_LIMITED', { 'Retry-After': '30' })],
  ])('OS가 먼저 전환되면 이전 세대의 %s를 버리고 카드 복귀에서 다시 확인한다', async (_, oldResponse) => {
    let generation = 7;
    let accountRequests = 0;
    const first = deferred<Response>();
    const sent = deferred<void>();
    const api = client(async url => {
      if (url.endsWith('/auth/csrf')) return csrf();
      sent.resolve();
      return ++accountRequests === 1 ? first.promise : json({ data: account });
    });
    const entry = controllerForTest(api, () => generation);
    const checking = entry.start();
    await sent.promise;
    generation++;
    first.resolve(oldResponse());
    await checking;
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    const routed = deferred<void>();
    entry.subscribe(() => { if (entry.getSnapshot().kind === 'route') routed.resolve(); });
    entry.reenterTask(generation);
    await routed.promise;
    expect(accountRequests).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/children/register', generation: 8 });
  });

  it('AppState 복귀 조회 중이거나 끝난 세대의 카드 이벤트는 같은 조회를 반복하지 않는다', async () => {
    let generation = 1;
    let accountRequests = 0;
    const held = deferred<Response>();
    const sent = deferred<void>();
    const api = client(async url => {
      if (url.endsWith('/auth/csrf')) return csrf();
      if (++accountRequests === 1) return json({ data: account });
      sent.resolve();
      return held.promise;
    });
    const entry = controllerForTest(api, () => generation);
    await entry.start();
    entry.suspend();
    generation++;
    const resumed = entry.resume();
    await sent.promise;
    entry.reenterTask(generation);
    held.resolve(json({ data: { ...account, childId } }));
    await resumed;
    entry.reenterTask(generation);
    expect(accountRequests).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', generation: 2 });
  });

  it('전환기에 머무는 동안 받은 CSRF 429는 카드 복귀 조회에 대기 기한을 부과하지 않는다', async () => {
    let generation = 1;
    let csrfRequests = 0;
    const held = deferred<Response>();
    const sent = deferred<void>();
    const api = client(async url => {
      if (url.endsWith('/auth/me')) return json({ data: account });
      sent.resolve();
      return ++csrfRequests === 1 ? held.promise : csrf();
    });
    const entry = controllerForTest(api, () => generation);
    const started = entry.start();
    await sent.promise;
    generation = -1;
    held.resolve(error(429, 'RATE_LIMITED', { 'Retry-After': '30' }));
    await started;
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    generation = 2;
    const routed = deferred<void>();
    entry.subscribe(() => { if (entry.getSnapshot().kind === 'route') routed.resolve(); });
    entry.reenterTask(generation);
    await routed.promise;
    expect(csrfRequests).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/children/register', generation: 2 });
  });

  it.each<[ExampleScenario, string]>([
    ['signedOut', '/login'], ['signedIn', '/children/register'], ['childRegistered', '/home'],
  ])('mock 계약 %s → %s', async (scenario, route) => {
    const fetchImpl = jest.fn<ApiFetch>();
    const entry = controllerForTest(client(fetchImpl, scenario, 'mock'));
    await entry.start();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route, visit: expect.any(Number), generation: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('real 모드에서 mock 선택은 적용되지 않고 실제 전송 경계에서 상태를 읽는다', async () => {
    const fetchImpl = jest.fn<ApiFetch>(async (url) => url.endsWith('/auth/me') ? json({ data: account }) : csrf());
    const entry = controllerForTest(client(fetchImpl, 'signedOut'));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/children/register', visit: expect.any(Number), generation: 0 });
    expect(fetchImpl).toHaveBeenCalledWith(`${baseUrl}/auth/me`, expect.objectContaining({
      method: 'GET', credentials: 'include', cache: 'no-store',
    }));
  });

  it('CSRF 준비 중 보호 UI를 숨기고 실패 후 사용자 재시도로 복구한다', async () => {
    const pending = deferred<Response>();
    let csrfRequests = 0;
    const entry = controllerForTest(client(async (url) => {
      if (url.endsWith('/auth/me')) return json({ data: { ...account, childId } });
      return ++csrfRequests === 1 ? pending.promise : csrf();
    }));
    const start = entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    pending.resolve(error(503, 'AUTH_STATE_UNAVAILABLE'));
    await start;
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'csrf_unavailable' });
    await entry.retry();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
    expect(csrfRequests).toBe(2);
  });

  it('확정된 401은 끝나지 않은 CSRF에 막히지 않는다', async () => {
    const pending = deferred<Response>();
    const entry = controllerForTest(client((url) => url.endsWith('/auth/me')
      ? Promise.resolve(error(401, 'AUTHENTICATION_REQUIRED')) : pending.promise));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/login', visit: expect.any(Number), generation: 0 });
    pending.resolve(csrf());
  });

  it.each(['transport', 'unavailable', 'malformed'])('CSRF가 대기 중이어도 %s 계정 조회 실패를 알린다', async (failure) => {
    const pending = deferred<Response>();
    const issued = deferred<void>();
    const entry = controllerForTest(client(async (url) => {
      if (!url.endsWith('/auth/me')) return pending.promise;
      issued.resolve();
      if (failure === 'transport') throw new Error('Synthetic network failure');
      return failure === 'unavailable' ? error(503, 'AUTH_STATE_UNAVAILABLE') : json({ wrong: true });
    }));
    const checking = entry.start();
    await issued.promise;
    const reason = failure === 'transport' ? 'request_failed' : failure === 'unavailable'
      ? 'auth_state_unavailable' : 'invalid_response';
    const changed = deferred<void>();
    const unsubscribe = entry.subscribe(() => { if (entry.getSnapshot().kind === 'error') changed.resolve(); });
    await changed.promise;
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason });
    unsubscribe();
    pending.resolve(csrf());
    await checking;
  }, 1_000);

  it('계정 조회가 대기 중이어도 CSRF 오류를 알리고 이후 확정된 401을 적용한다', async () => {
    const pending = deferred<Response>();
    const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me')
      ? pending.promise : error(503, 'AUTH_STATE_UNAVAILABLE')));
    const changed = deferred<void>();
    const unsubscribe = entry.subscribe(() => { if (entry.getSnapshot().kind === 'error') changed.resolve(); });
    const checking = entry.start();
    await changed.promise;
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'csrf_unavailable' });
    pending.resolve(error(401, 'AUTHENTICATION_REQUIRED'));
    await checking;
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/login', visit: expect.any(Number), generation: 0 });
    unsubscribe();
  }, 1_000);

  it.each<[number, string, string]>([
    [401, 'LOGIN_FAILED', 'invalid_response'], [403, 'AUTHENTICATION_REQUIRED', 'invalid_response'],
    [503, 'AUTH_STATE_UNAVAILABLE', 'auth_state_unavailable'],
  ])('HTTP %i %s을 로그인으로 오인하지 않는다', async (status, code, reason) => {
    const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me') ? error(status, code) : csrf()));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason });
  });

  it.each([
    { childId: undefined }, { childId: 'not-an-id' }, { accountId: 'not-an-id' },
    { email: 'guardian' }, { email: 'a@@b' }, { email: '.a..b@example.com' }, { email: 'a@example..com' },
    { email: '"guardian home"@example.com' }, { email: 'a@[IPv6:not-an-address]' },
    { email: `${'a'.repeat(65)}@example.com` }, { hasPin: null }, { guardianUnlockedUntil: undefined },
    { guardianUnlockedUntil: '2026-02-30T15:00:00+09:00' }, { guardianUnlockedUntil: '2026-11-22T05:00:00Z' },
    { unexpected: true },
  ])('잘못된 AccountView 필드 %j를 정상 경로로 통과시키지 않는다', async (changes) => {
    const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me')
      ? json({ data: { ...account, ...changes } }) : csrf()));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'invalid_response' });
  });

  it.each([
    'guardian+fixture@example.com', '"guardian@home"@[192.0.2.1]', 'guardian@[IPv6:2001:db8::1]',
    'guardian."home@tablet"@example.com',
  ])(
    '유효한 이메일 %s, KST 시각과 PIN이 포함돼도 아이 상태로 홈을 선택하고 DTO를 공개하지 않는다', async (email) => {
      const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me') ? json({ data: {
        ...account, email, childId, hasPin: true,
        guardianUnlockedUntil: '2026-12-02T01:02:03+09:00',
      } }) : csrf()));
      await entry.start();
      expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
    },
  );

  it('정리 후 보관된 재조회 콜백은 새 요청을 시작하지 않는다', async () => {
    const fetchImpl = jest.fn<ApiFetch>(async (url) => url.endsWith('/auth/me') ? json({ data: account }) : csrf());
    const entry = controllerForTest(client(fetchImpl));
    await entry.start();
    const refresh = entry.refresh;
    await refresh();
    expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/auth/me'))).toHaveLength(2);
    entry.stop();
    await refresh();
    expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/auth/me'))).toHaveLength(2);
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
  });

  it('확인된 429는 두 응답 중 가장 늦은 시각 전까지 재시도하지 않는다', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    let checks = 0;
    const fetchImpl = jest.fn<ApiFetch>(async (url) => {
      if (!url.endsWith('/auth/me')) return checks ? csrf() : error(429, 'RATE_LIMITED', { 'Retry-After': '9' });
      return ++checks === 1 ? error(429, 'RATE_LIMITED', { 'Retry-After': '3' }) : json({ data: account });
    });
    const entry = controllerForTest(client(fetchImpl));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'rate_limited', retryAt: 10_000 });
    jest.advanceTimersByTime(8_999);
    await entry.retry();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await entry.retry();
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/children/register', visit: expect.any(Number), generation: 0 });
  });

  it('429의 잘못된 대기 헤더를 임의 지연으로 바꾸지 않는다', async () => {
    const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me')
      ? error(429, 'RATE_LIMITED', { 'Retry-After': '0.5' }) : csrf()));
    await entry.start();
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'rate_limited' });
  });

  it('이미 확인한 대기 기한을 401 로그인 전환 뒤의 재조회에도 적용한다', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    const pending = deferred<Response>();
    const fetchImpl = jest.fn<ApiFetch>(async (url) => url.endsWith('/auth/me')
      ? pending.promise : error(429, 'RATE_LIMITED', { 'Retry-After': '3' }));
    const entry = controllerForTest(client(fetchImpl));
    const changed = deferred<void>();
    entry.subscribe(() => { if (entry.getSnapshot().kind === 'error') changed.resolve(); });
    const checking = entry.start();
    await changed.promise;
    pending.resolve(error(401, 'AUTHENTICATION_REQUIRED'));
    await checking;
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/login', visit: expect.any(Number), generation: 0, loginRetryAt: 4_000 });
    await entry.start();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(entry.getSnapshot()).toEqual({ kind: 'error', reason: 'rate_limited', retryAt: 4_000 });
  }, 1_000);

  it('나중 보호 요청의 동시 401은 기존 홈을 지우고 로그인 이동을 한 번 발행한다', async () => {
    const api = client(async (url) => {
      if (url.endsWith('/auth/csrf')) return csrf();
      if (url.endsWith('/auth/me')) return json({ data: { ...account, childId } });
      return error(401, 'AUTHENTICATION_REQUIRED');
    });
    const entry = controllerForTest(api);
    await entry.start();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
    const listener = jest.fn();
    entry.subscribe(listener);
    const [first, second] = await Promise.all([
      api.request({ method: 'GET', path: '/children' }), api.request({ method: 'GET', path: '/children' }),
    ]);
    const results = await Promise.all([entry.receiveProtectedAuthResult(first), entry.receiveProtectedAuthResult(second)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(entry.getSnapshot()).toEqual({ kind: 'route', route: '/login', visit: expect.any(Number), generation: 0 });
    expect(listener).toHaveBeenCalledTimes(1);
    if (first.kind !== 'response') throw new Error('Expected protected response');
    expect(first.response.bodyUsed).toBe(false);
  });

  it('보호 요청의 401 본문을 읽는 사이 OS가 먼저 전환되면 이전 세션을 만료시키지 않는다', async () => {
    let generation = 1;
    const held = deferred<string>();
    const reading = deferred<void>();
    const denied = error(401, 'AUTHENTICATION_REQUIRED');
    const body = await denied.clone().text();
    const copy = denied.clone();
    jest.spyOn(denied, 'clone').mockReturnValue(copy);
    jest.spyOn(copy, 'text').mockImplementation(() => { reading.resolve(); return held.promise; });
    const api = client(async url => {
      if (url.endsWith('/auth/csrf')) return csrf();
      if (url.endsWith('/auth/me')) return json({ data: { ...account, childId } });
      return denied;
    });
    const entry = controllerForTest(api, () => generation);
    await entry.start();
    const context = api.captureCurrentContext()!;
    const receiving = entry.receiveProtectedAuthResult(await api.request({ method: 'GET', path: '/children' }));
    await reading.promise;
    generation = -1;
    held.resolve(body);
    expect(await receiving).toBe(false);
    expect(api.isCurrentContext(context)).toBe(true);
  });

  it('재로그인 전에 수신한 401 본문이 늦게 끝나도 새 사용자 홈을 유지한다', async () => {
    const pending = deferred<string>();
    const reading = deferred<void>();
    const denied = error(401, 'AUTHENTICATION_REQUIRED');
    const response = denied.clone();
    const expectedBody = await response.text();
    const copy = denied.clone();
    jest.spyOn(denied, 'clone').mockReturnValue(copy);
    jest.spyOn(copy, 'text').mockImplementation(() => { reading.resolve(); return pending.promise; });
    const api = client(async (url) => {
      if (url.endsWith('/auth/csrf')) return csrf();
      if (url.endsWith('/auth/me')) return json({ data: { ...account, childId } });
      if (url.endsWith('/auth/login')) return json({ data: account });
      return denied;
    });
    const entry = controllerForTest(api);
    await entry.start();
    const old = await api.request({ method: 'GET', path: '/children' });
    const receiving = entry.receiveProtectedAuthResult(old);
    await reading.promise;
    await api.authTransition({ method: 'POST', path: '/auth/login', body: '{}' }, () => 'changed');
    await entry.start();
    pending.resolve(expectedBody);
    expect(await receiving).toBe(false);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
  });

  it('종료된 조회의 본문이 새 진입 뒤 도착해도 최신 경로만 유지한다', async () => {
    const pending = deferred<string>();
    const reading = deferred<void>();
    const old = json({ data: account });
    jest.spyOn(old, 'text').mockImplementation(() => { reading.resolve(); return pending.promise; });
    let checks = 0;
    const entry = controllerForTest(client(async (url) => url.endsWith('/auth/me')
      ? (++checks === 1 ? old : json({ data: { ...account, childId } })) : csrf()));
    const first = entry.start();
    await reading.promise;
    entry.stop();
    await entry.start();
    pending.resolve(JSON.stringify({ data: account }));
    await first;
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
  });

  it('CSRF 오류 본문 대기 중 문맥이 바뀌면 이전 조회의 성공이나 오류를 표시하지 않는다', async () => {
    const pending = deferred<string>();
    const reading = deferred<void>();
    const throttled = error(429, 'RATE_LIMITED', { 'Retry-After': '3' });
    const body = await throttled.clone().text();
    jest.spyOn(throttled, 'text').mockImplementation(() => { reading.resolve(); return pending.promise; });
    let csrfRequests = 0;
    let accountRequests = 0;
    const api = client(async (url) => {
      if (url.endsWith('/auth/csrf')) return ++csrfRequests === 1 ? throttled : csrf();
      if (url.endsWith('/auth/me')) return json({ data: { ...account, childId: ++accountRequests === 1 ? null : childId } });
      return json({ data: account });
    });
    const entry = controllerForTest(api);
    const first = entry.start();
    await reading.promise;
    await api.authTransition({ method: 'POST', path: '/auth/login', body: '{}' }, () => 'changed');
    pending.resolve(body);
    await first;
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    await entry.start();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
  });

  it('이전 계정 본문 도착 시 앞서 표시한 임시 CSRF 오류도 새 문맥에 남지 않는다', async () => {
    const pending = deferred<string>();
    const old = json({ data: account });
    jest.spyOn(old, 'text').mockReturnValue(pending.promise);
    let csrfRequests = 0;
    const api = client(async (url) => {
      if (url.endsWith('/auth/csrf')) return ++csrfRequests === 1 ? error(503, 'AUTH_STATE_UNAVAILABLE') : csrf();
      return url.endsWith('/auth/me') ? old : json({ data: account });
    });
    const entry = controllerForTest(api);
    const shown = deferred<void>();
    entry.subscribe(() => { if (entry.getSnapshot().kind === 'error') shown.resolve(); });
    const first = entry.start();
    await shown.promise;
    await api.authTransition({ method: 'POST', path: '/auth/login', body: '{}' }, () => 'changed');
    pending.resolve(JSON.stringify({ data: account }));
    await first;
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
  });

  it('계정 응답 수신 전 문맥 전환을 시작하면 이전 CSRF 429로 새 재조회를 막지 않는다', async () => {
    const oldAccount = deferred<Response>();
    const oldCsrfBody = deferred<string>();
    const reading = deferred<void>();
    const rateError = error(429, 'RATE_LIMITED', { 'Retry-After': '300' });
    const body = await rateError.clone().text();
    jest.spyOn(rateError, 'text').mockImplementation(() => { reading.resolve(); return oldCsrfBody.promise; });
    let csrfRequests = 0;
    let accountRequests = 0;
    const api = client(async (url) => {
      if (url.endsWith('/auth/csrf')) return ++csrfRequests === 1 ? rateError : csrf();
      if (url.endsWith('/auth/me') && ++accountRequests === 1) return oldAccount.promise;
      return json({ data: { ...account, childId } });
    });
    const entry = controllerForTest(api);
    const first = entry.start();
    await reading.promise;
    const transition = api.authTransition({ method: 'POST', path: '/auth/login', body: '{}' }, () => 'changed');
    oldCsrfBody.resolve(body);
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    oldAccount.resolve(json({ data: account }));
    await Promise.all([first, transition]);
    await entry.start();
    expect(accountRequests).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId, visit: expect.any(Number), generation: 0 });
  });
});

it('가입에서 나갔다 다시 들어가도 서버가 지정한 재시도 시각까지 새 번호를 요청하지 않는다', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_900_000_000_000);
  try {
    const sent: string[] = [];
    const api = client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return error(401, 'AUTHENTICATION_REQUIRED');
      sent.push(url);
      return error(429, 'RATE_LIMITED', { 'Retry-After': '30' });
    });
    const entry = controllerForTest(api);
    await entry.start();
    function enterEmail() {
      entry.openSignup();
      const snapshot = entry.getSnapshot();
      if (snapshot.kind !== 'route' || !snapshot.signup) throw new Error('가입 진입 실패');
      snapshot.signup.setEmail('guardian@example.test');
      snapshot.signup.openEmail();
      return snapshot.signup;
    }
    const first = enterEmail();
    await first.issue();
    entry.closeSignup(first);
    const second = enterEmail();
    expect(second.getSnapshot().issueRetryAt).toBe(Date.now() + 30_000);
    await second.issue();
    expect(sent).toHaveLength(1);
    now.mockReturnValue(Date.now() + 30_000);
    await second.issue();
    expect(sent).toHaveLength(2);
  } finally {
    now.mockRestore();
  }
});

describe('SCRUM-204 공개 인증 화면 복구', () => {
  it('온보딩 완료 시 계정 조회가 느려도 로그인 폼을 열고 연결 실패 시 같은 방문을 유지한다', async () => {
    const me = deferred<Response>();
    const fetchImpl = jest.fn<ApiFetch>(async url => {
      if (url.endsWith('/auth/me')) await me.promise;
      throw new Error('offline');
    });
    const api = client(fetchImpl);
    const entry = controllerForTest(api);
    const checking = entry.start();
    const context = api.captureCurrentContext();
    entry.completeOnboarding();
    const form = entry.getSnapshot();
    expect(form).toMatchObject({ kind: 'route', route: '/login' });
    me.resolve(json({}));
    await checking;
    expect(entry.getSnapshot()).toBe(form);
    expect(api.isCurrentContext(context)).toBe(true);
    expect(await entry.submitLogin(account.email, 'pass')).toEqual({
      message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.', retryAt: undefined,
    });
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0);
  });

  it('온보딩보다 먼저 실패한 조회도 첫 완료 시에만 공개 로그인으로 대체한다', async () => {
    const entry = controllerForTest(client(async () => { throw new Error('offline'); }));
    await entry.start();
    expect(entry.getSnapshot().kind).toBe('error');
    entry.completeOnboarding();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  });

  it.each(['login', 'signup'])('온보딩 완료 후 %s 요청보다 늦은 계정 확인이 우선하며 CSRF가 준비돼야 홈을 연다', async action => {
    const me = deferred<Response>();
    const security = deferred<Response>();
    const requested = deferred<void>();
    const fetchImpl = jest.fn<ApiFetch>(async url => {
      if (url.endsWith('/csrf')) return security.promise;
      requested.resolve();
      return me.promise;
    });
    const entry = controllerForTest(client(fetchImpl));
    const checking = entry.start();
    await requested.promise;
    entry.completeOnboarding();
    async function issue() {
      entry.openSignup();
      const state = entry.getSnapshot();
      if (state.kind !== 'route' || !state.signup) throw new Error('missing signup');
      state.signup.setEmail(account.email);
      state.signup.openEmail();
      await state.signup.issue();
      expect(state.signup.getSnapshot().email).toBe('');
    }
    const submission = action === 'login' ? entry.submitLogin(account.email, 'pass') : issue();
    me.resolve(json({ data: { ...account, childId } }));
    await submission;
    expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
    security.resolve(csrf());
    await checking;
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home', childId });
    expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET']);
  });

  it('로그인 자체 CSRF 발급 중 화면을 떠나면 이전 비밀번호를 전송하지 않는다', async () => {
    const waiting = deferred<void>();
    const security = deferred<Response>();
    let csrfCount = 0;
    let generation = 0;
    const fetchImpl = jest.fn<ApiFetch>(async url => {
      if (url.endsWith('/me')) return error(401, 'AUTHENTICATION_REQUIRED');
      if (++csrfCount === 2) {
        waiting.resolve();
        return security.promise;
      }
      return csrf();
    });
    const entry = controllerForTest(client(fetchImpl), () => generation);
    await entry.start();
    const login = entry.submitLogin(account.email, 'pass');
    await waiting.promise;
    entry.suspend();
    generation++;
    await entry.resume();
    security.resolve(csrf());
    await login;
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login', generation });
  });

  it('로그인 POST 유실 뒤 조회 실패는 같은 입력 화면에서 알리고 사용자 재시도로만 다시 전송한다', async () => {
    let posts = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/login')) posts++;
      if (posts === 0) return error(401, 'AUTHENTICATION_REQUIRED');
      if (posts === 1) throw new Error('offline');
      return json({ data: account });
    }));
    await entry.start();
    const form = entry.getSnapshot();
    expect(await entry.submitLogin(account.email, 'pass')).toEqual({ message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.' });
    expect(entry.getSnapshot()).toBe(form);
    expect(posts).toBe(1);
    await entry.submitLogin(account.email, 'pass');
    expect(posts).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/children/register' });
  });

  it('인증번호 입력 중 메일 앱에서 오프라인 복귀한 뒤 계정이 확인되면 가입 정보를 지운다', async () => {
    let generation = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/email-verifications')) return json({ data: {
        challengeId: requestId, expiresAt: '2099-01-01T00:00:00+09:00',
      } });
      if (!generation) return error(401, 'AUTHENTICATION_REQUIRED');
      if (generation === 1) throw new Error('offline');
      return json({ data: account });
    }), () => generation);
    await entry.start();
    entry.openSignup();
    const state = entry.getSnapshot();
    if (state.kind !== 'route' || !state.signup) throw new Error('missing signup');
    const flow = state.signup;
    flow.setEmail(account.email);
    flow.openEmail();
    await flow.issue();
    flow.setCodeDraft('012');
    const draft = flow.getSnapshot();
    entry.suspend();
    generation++;
    await entry.resume();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login', generation, signup: flow });
    expect(flow.getSnapshot()).toEqual(draft);
    expect(draft.codeDraft).toBe('012');
    entry.suspend();
    generation++;
    await entry.resume();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/children/register', generation });
    expect(flow.getSnapshot()).toEqual({ step: 'form', busy: false, email: '' });
  });
});

describe('온보딩과 메일 인증 복귀 순서', () => {
  it.each(['저장 중 복귀', '백그라운드 저장 완료'])('오프라인 첫 조회 실패 후 %s 시 새 세대에서 로그인한다', async timing => {
    let generation = 0;
    const fetchImpl = jest.fn<ApiFetch>(async () => { throw new Error('offline'); });
    const entry = controllerForTest(client(fetchImpl), () => generation);
    await entry.start();
    expect(entry.getSnapshot().kind).toBe('error');
    entry.suspend();
    if (timing === '백그라운드 저장 완료') entry.completeOnboarding();
    generation++;
    await entry.resume();
    if (timing === '저장 중 복귀') entry.completeOnboarding();
    expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login', generation });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(await entry.submitLogin(account.email, 'pass')).toMatchObject({ message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.' });
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0);
  });

  it('보호 경로의 조회 실패는 복귀 후에도 자동 재시도 없이 오류를 유지한다', async () => {
    let generation = 0;
    const fetchImpl = jest.fn<ApiFetch>(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (generation) throw new Error('offline');
      return json({ data: account });
    });
    const entry = controllerForTest(client(fetchImpl), () => generation);
    await entry.start();
    entry.suspend();
    generation++;
    await entry.resume();
    const previous = entry.getSnapshot();
    expect(previous).toMatchObject({ kind: 'error', reason: 'request_failed' });
    entry.suspend();
    generation++;
    await entry.resume();
    expect(entry.getSnapshot()).toBe(previous);
    expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/me'))).toHaveLength(2);
  });

  it.each(['success', 'limited', 'expired', 'cancelled', 'native'])('복귀 401 뒤 늦은 이전 CSRF %s 결과를 기다리고 현재 요청만 보낸다', async outcome => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(Date.parse('2030-10-01T01:00:00Z'));
      const previous = deferred<Response>();
      let csrfRequests = 0;
      const token = (value: string) => json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: value });
      const fetchImpl = jest.fn<ApiFetch>(async url => {
        if (url.endsWith('/csrf')) return ++csrfRequests === 3 ? previous.promise : token('current');
        if (url.endsWith('/me')) return error(401, 'AUTHENTICATION_REQUIRED');
        if (url.endsWith('/verify')) return error(400, 'VERIFICATION_INVALID');
        return json({ data: { challengeId: requestId, expiresAt: '2030-10-01T10:01:00+09:00' } });
      });
      let generation = 0;
      const entry = controllerForTest(client(fetchImpl), () => generation);
      await entry.start();
      entry.openSignup();
      const state = entry.getSnapshot();
      if (state.kind !== 'route' || !state.signup) throw new Error('missing signup');
      const flow = state.signup;
      flow.setEmail(account.email);
      flow.openEmail();
      await flow.issue();
      flow.setCodeDraft('012345');
      // 첫 복귀의 401로 기존 캐시가 무효화되어 다음 복귀에서 CSRF GET과 /me가 병행된다.
      entry.suspend();
      await entry.resume();
      entry.suspend();
      await entry.resume();
      expect(csrfRequests).toBe(3);
      const checking = flow.verify('012345');
      const checks = () => fetchImpl.mock.calls.filter(([url]) => url.endsWith('/verify'));
      expect(checks()).toHaveLength(0);
      if (outcome === 'expired') jest.advanceTimersByTime(60_000);
      if (outcome === 'cancelled') entry.suspend();
      if (outcome === 'native') generation++;
      previous.resolve(outcome === 'limited' ? error(429, 'RATE_LIMITED', { 'Retry-After': '11' }) : token('old'));
      await checking;
      expect(csrfRequests).toBe(outcome === 'success' ? 4 : 3);
      expect(checks()).toHaveLength(outcome === 'success' ? 1 : 0);
      if (outcome === 'success') expect(new Headers(checks()[0][1].headers).get('X-XSRF-TOKEN')).toBe('current');
      if (outcome === 'limited') expect(flow.getSnapshot()).toMatchObject({
        issueRetryAt: Date.now() + 11_000, verifyRetryAt: Date.now() + 11_000, codeDraft: '012345',
      });
      if (outcome === 'expired') expect(flow.getSnapshot()).toMatchObject({ step: 'email', reissue: true });
      if (outcome === 'native') entry.suspend();
      if (outcome === 'cancelled' || outcome === 'native') {
        expect(flow.getSnapshot()).toMatchObject({ step: 'code', codeDraft: '012345' });
      }
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('가입 화면 종료 뒤 도착한 공통 CSRF 제한', () => {
  const now = 1_900_000_000_000;
  afterEach(() => { jest.restoreAllMocks(); });

  async function leaveSignup() {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const late = deferred<Response>();
    let csrfCount = 0;
    const send = jest.fn<ApiFetch>(async url => {
      if (url.endsWith('/csrf')) return ++csrfCount === 3 ? late.promise : csrf();
      if (url.endsWith('/me')) return error(401, 'AUTHENTICATION_REQUIRED');
      if (url.endsWith('/login')) return json({ data: account });
      return json({ data: { challengeId: requestId, expiresAt: '2099-01-01T00:00:00+09:00' } });
    });
    const api = client(send);
    const entry = controllerForTest(api);
    await entry.start();
    function enter(email: string) {
      entry.openSignup();
      const state = entry.getSnapshot();
      if (state.kind !== 'route' || !state.signup) throw new Error('missing signup');
      state.signup.setEmail(email);
      state.signup.openEmail();
      return state.signup;
    }
    const old = enter(account.email);
    await old.issue();
    const checking = old.verify('012345');
    expect(csrfCount).toBe(3);
    old.closeDialog();
    entry.closeSignup(old);
    await checking;
    async function release() {
      late.resolve(error(429, 'RATE_LIMITED', { 'Retry-After': '7' }));
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return { old, entry, api, enter, release, send, clock };
  }

  it.each(['이전', '이후'])('429 도착 %s에 재가입해도 기한 뒤 직접 누를 때만 새 번호를 발급한다', async timing => {
    const { old, entry, enter, release, send, clock } = await leaveSignup();
    const email = 'new@example.test';
    if (timing === '이후') await release();
    const next = enter(email);
    if (timing === '이전') await release();
    expect(old.getSnapshot()).toEqual({ step: 'form', email: '', busy: false });
    expect(entry.getSnapshot()).toMatchObject({ route: '/login', loginRetryAt: now + 7000 });
    expect(next.getSnapshot()).toMatchObject({
      step: 'email', email, issueRetryAt: now + 7000, verifyRetryAt: now + 7000, signupRetryAt: now + 7000,
    });
    expect(next.getSnapshot().challengeId).toBeUndefined();
    const before = send.mock.calls.length;
    clock.mockReturnValue(now + 6999);
    await next.issue();
    clock.mockReturnValue(now + 7000);
    next.syncTime();
    expect(send).toHaveBeenCalledTimes(before);
    await next.issue();
    expect(next.getSnapshot().step).toBe('code');
    expect(send.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(2);
    expect(send.mock.calls.some(([url]) => url.endsWith('/verify'))).toBe(false);
  });

  it.each(['expire', 'discard', 'transition', 'remount'])('%s 후 이전 제한을 로그인과 새 가입 흐름에 적용하지 않는다', async change => {
    const { old, entry, api, enter, release } = await leaveSignup();
    if (change === 'expire') api.expireIfCurrent(api.captureCurrentContext(), () => undefined);
    if (change === 'discard') api.discardRequestContexts();
    const login = change === 'transition' ? api.authTransition({ method: 'POST', path: '/auth/login' }, () => 'changed') : undefined;
    if (change === 'remount') entry.stop();
    await release();
    if (login) await login;
    if (change === 'remount') await entry.start();
    const next = enter('new@example.test');
    expect(entry.getSnapshot()).not.toHaveProperty('loginRetryAt');
    expect(next.getSnapshot().issueRetryAt).toBeUndefined();
    expect(next.getSnapshot().verifyRetryAt).toBeUndefined();
    expect(old.getSnapshot()).toEqual({ step: 'form', email: '', busy: false });
  });
});

describe('SCRUM-206 등록 결과 재확인', () => {
  const draft = {
    name: '가상', nickname: '별이', gender: 'FEMALE' as const, birthDate: '2020-02-29',
    interests: ['그림'], characterId: 'dodam-girl',
  };
  const child = { ...draft, childId, createdAt: '2026-11-04T10:00:00+09:00' };
  const other = { ...account, accountId: requestId };
  async function setup(response: 'lost' | 'conflict' | 'invalid201' | '503' = 'lost') {
    let current: Omit<typeof account, 'childId'> & { childId: string | null } = account;
    let list = () => json({ data: { items: [] } });
    const calls: string[] = [];
    const entry = createEntryController(client(async (url, init) => {
      if (url.endsWith('/csrf')) return csrf();
      calls.push(init.method + ' ' + url.slice(baseUrl.length));
      if (url.endsWith('/me')) return json({ data: current });
      if (init.method === 'GET') return list();
      if (response === 'conflict') return error(409, 'CHILD_LIMIT_REACHED');
      if (response === 'invalid201') return json({ data: child }, 201);
      if (response === '503') return error(503, 'AUTH_STATE_UNAVAILABLE');
      throw new Error('response lost');
    }), () => 0, CHILD_CHARACTERS);
    const visit = () => {
      const state = entry.getSnapshot();
      if (state.kind !== 'route') throw new Error('missing route');
      return state.visit;
    };
    await entry.start();
    await Promise.all([entry.submitChild(visit(), draft), entry.submitChild(visit(), draft)]);
    return { entry, visit, calls, setAccount(value: typeof current) { current = value; }, setList(value: () => Response) { list = value; } };
  }

  it.each(['lost', '503'] as const)('%s 후 빈 목록과 같은 계정의 미등록을 확인해야 확인 단계로 복귀한다', async response => {
    const { entry, visit, calls } = await setup(response);
    const initial = visit();
    expect(calls).toEqual(['GET /auth/me', 'POST /children']);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'uncertain' });
    await Promise.all([entry.checkChildRegistration(initial), entry.checkChildRegistration(initial)]);
    expect(calls.slice(2)).toEqual(['GET /children', 'GET /auth/me']);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'empty' });
    expect(entry.registration.readRegistrationDraft(initial)).toBeUndefined();
    expect(entry.registration.readRegistrationDraft(visit())).toEqual({ draft, confirmation: true });
    expect(JSON.stringify(entry.getSnapshot())).not.toContain(draft.nickname);
    entry.registration.continueRegistration(initial);
    await entry.submitChild(visit(), draft);
    expect(calls).toHaveLength(4);
    entry.registration.continueRegistration(visit());
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: undefined });
    expect(calls).toHaveLength(4);
    await entry.submitChild(visit(), draft);
    expect(calls.slice(4)).toEqual(['POST /children']);
  });

  it.each(['conflict', 'invalid201'] as const)('%s 뒤 빈 목록은 재제출을 허용하지 않는다', async response => {
    const { entry, visit, calls } = await setup(response);
    await entry.checkChildRegistration(visit());
    entry.registration.continueRegistration(visit());
    await entry.submitChild(visit(), draft);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    expect(calls.filter(call => call.startsWith('POST'))).toHaveLength(1);
  });

  it('503 뒤 빈 목록을 받았더라도 다른 계정의 미등록 응답으로는 초안을 복원하지 않는다', async () => {
    const { entry, visit, calls, setAccount } = await setup('503');
    const initial = visit();
    setAccount(other);
    await entry.checkChildRegistration(initial);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'error', reason: 'registration_account_changed' });
    expect(entry.registration.readRegistrationDraft(initial)).toBeUndefined();
    entry.registration.continueRegistration(initial);
    await entry.submitChild(initial, draft);
    expect(calls).toEqual(['GET /auth/me', 'POST /children', 'GET /children', 'GET /auth/me']);
  });

  it.each(['lost', '503'] as const)('%s 이후 목록 실패 뒤 다시 확인은 조회만 하고 같은 아이 홈으로 진입한다', async response => {
    const { entry, visit, calls, setList, setAccount } = await setup(response);
    setList(() => error(503, 'AUTH_STATE_UNAVAILABLE'));
    await entry.checkChildRegistration(visit());
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    setList(() => json({ data: { items: [child] } }));
    setAccount({ ...account, childId });
    await entry.checkChildRegistration(visit());
    expect(entry.getSnapshot()).toMatchObject({ route: '/home', childId });
    expect(calls.slice(2)).toEqual(['GET /children', 'GET /children', 'GET /auth/me']);
  });

  it('등록과 계정의 UUID 대소문자만 다를 때에도 같은 홈과 요청 제한을 유지한다', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    let registered = false;
    let lower = false;
    const entry = createEntryController(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return json({ data: { ...account, childId: registered ? (lower ? id : id.toUpperCase()) : null } });
      registered = true;
      return json({ data: { ...child, childId: id } }, 201, { Location: '/api/v1/children/' + id });
    }), () => 0, CHILD_CHARACTERS);
    await entry.start();
    const initial = entry.getSnapshot();
    if (initial.kind !== 'route') throw new Error('missing initial route');
    await entry.submitChild(initial.visit, draft);
    const home = entry.getSnapshot();
    expect(home).toMatchObject({ route: '/home', transition: 'registration-complete', childId: id });
    if (home.kind !== 'route') throw new Error('missing home');
    entry.rememberHomeRetry(home.visit, 123);
    lower = true;
    await entry.refresh();
    const next = entry.getSnapshot();
    if (next.kind !== 'route') throw new Error('missing refreshed home');
    expect(entry.getHomeRetryAt(next.visit)).toBe(123);
  });

  it('빈 목록과 계정 정보가 충돌하면 미등록으로 전환하지 않는다', async () => {
    const { entry, visit, calls, setAccount } = await setup();
    setAccount({ ...account, childId });
    await entry.checkChildRegistration(visit());
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    setAccount(account);
    await entry.checkChildRegistration(visit());
    entry.registration.continueRegistration(visit());
    await entry.submitChild(visit(), draft);
    expect(calls.filter(call => call.startsWith('POST'))).toHaveLength(1);
  });

  async function suspendedWrite(read = async () => json({ data: { items: [] } })) {
    let current = account;
    let posts = 0;
    const calls: string[] = [];
    const started = deferred<void>();
    const pending = deferred<Response>();
    const entry = createEntryController(client(async (url, init) => {
      if (url.endsWith('/csrf')) return csrf();
      calls.push(init.method + ' ' + url.slice(baseUrl.length));
      if (url.endsWith('/me')) return json({ data: current });
      if (init.method === 'GET') return read();
      if (++posts > 1) return error(400, 'VALIDATION_FAILED');
      started.resolve();
      return pending.promise;
    }), () => 0, CHILD_CHARACTERS);
    function visit() {
      const state = entry.getSnapshot();
      if (state.kind !== 'route') throw new Error('missing route');
      return state.visit;
    }
    await entry.start();
    const sending = entry.submitChild(visit(), draft);
    await started.promise;
    entry.suspend();
    return {
      entry, visit, calls, posts: () => posts, setAccount(value: typeof account) { current = value; },
      async finish(response: Response) { pending.resolve(response); await sending; },
    };
  }

  it.each(['background', 'resumed'])('%s에서 등록 400을 받으면 같은 초안의 필드 오류를 복구한다', async timing => {
    const { entry, visit, posts, finish } = await suspendedWrite();
    if (timing === 'resumed') {
      await entry.resume();
      await entry.checkChildRegistration(visit());
    }
    await finish(json({ error: { code: 'VALIDATION_FAILED', message: '합성 응답', requestId,
      fields: [{ field: 'nickname', reason: 'invalid' }] } }, 400));
    if (timing === 'background') {
      expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
      await entry.resume();
    }
    expect(entry.getSnapshot()).not.toHaveProperty('registrationCheck');
    expect(entry.registration.readRegistrationDraft(visit())).toMatchObject({
      draft, confirmation: false, rejection: { errors: { nickname: expect.any(String) } },
    });
    expect(posts()).toBe(1);
    await entry.submitChild(visit(), { ...draft, nickname: '달이' });
    expect(posts()).toBe(2);
  });

  it('백그라운드 등록 429는 응답 시각부터 기다리고 기한 뒤 직접 재시도한다', async () => {
    const { entry, visit, posts, finish } = await suspendedWrite();
    const now = jest.spyOn(Date, 'now').mockReturnValue(2_000_000_000_000);
    try {
      const deadline = Date.now() + 30_000;
      await finish(error(429, 'RATE_LIMITED', { 'Retry-After': '30' }));
      now.mockReturnValue(deadline - 1);
      await entry.resume();
      expect(entry.getSnapshot()).toMatchObject({ registrationRetryAt: deadline });
      expect(entry.registration.readRegistrationDraft(visit())).toMatchObject({
        draft, confirmation: true, rejection: { limited: true },
      });
      await entry.submitChild(visit(), draft);
      now.mockReturnValue(deadline);
      expect(posts()).toBe(1);
      await entry.submitChild(visit(), draft);
      expect(posts()).toBe(2);
    } finally {
      now.mockRestore();
    }
  });

  it('계정 전환 후 돌아와도 이전 등록 거절은 새 초안이나 제한에 반영되지 않는다', async () => {
    const { entry, visit, posts, finish, setAccount } = await suspendedWrite();
    setAccount(other);
    await entry.resume();
    setAccount(account);
    await entry.refresh();
    const next = { ...draft, nickname: '새이름' };
    entry.registration.saveRegistrationDraft(visit(), next, false);
    await finish(error(429, 'RATE_LIMITED', { 'Retry-After': '30' }));
    expect(entry.getSnapshot()).not.toHaveProperty('registrationRetryAt');
    expect(entry.registration.readRegistrationDraft(visit())).toEqual({ draft: next, confirmation: false });
    expect(posts()).toBe(1);
  });

  it.each([true, false])('복귀 후 목록 조회와 등록 거절이 겹치면 조회된 아이 유무(%s)를 먼저 대조한다', async found => {
    const list = deferred<Response>();
    const { entry, visit, posts, finish } = await suspendedWrite(() => list.promise);
    await entry.resume();
    const reading = entry.checkChildRegistration(visit());
    await finish(error(400, 'VALIDATION_FAILED'));
    await entry.submitChild(visit(), draft);
    expect(posts()).toBe(1);
    list.resolve(json({ data: { items: found ? [child] : [] } }));
    await reading;
    if (found) {
      expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    } else {
      expect(entry.registration.readRegistrationDraft(visit())).toMatchObject({ rejection: { message: expect.any(String) } });
    }
    await entry.submitChild(visit(), draft);
    expect(posts()).toBe(found ? 1 : 2);
  });

  it.each(['background', 'resumed'])('%s에서 503이 도착한 뒤 새로 조회한 빈 목록과 같은 계정만 재등록을 허용한다', async timing => {
    const { entry, visit, calls, finish } = await suspendedWrite();
    if (timing === 'resumed') await entry.resume();
    await finish(json({}, 503));
    if (timing === 'background') await entry.resume();
    const resumed = visit();
    await entry.submitChild(resumed, draft);
    const sent = ['GET /auth/me', 'POST /children', 'GET /auth/me'];
    expect(calls).toEqual(sent);
    await Promise.all([entry.checkChildRegistration(resumed), entry.checkChildRegistration(resumed)]);
    expect(calls).toEqual([...sent, 'GET /children', 'GET /auth/me']);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'empty' });
    expect(entry.registration.readRegistrationDraft(visit())).toEqual({ draft, confirmation: true });
    await entry.submitChild(visit(), draft);
    expect(calls).toHaveLength(5);
    entry.registration.continueRegistration(visit());
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: undefined });
    expect(calls).toHaveLength(5);
    await entry.submitChild(visit(), draft);
    expect(calls.slice(5)).toEqual(['POST /children']);
  });

  it('등록 POST 중 시작한 조회가 503 뒤 빈 목록을 돌려줘도 새 조회 전까지는 등록을 막는다', async () => {
    const started = deferred<void>();
    const list = deferred<Response>();
    const read = jest.fn<() => Promise<Response>>()
      .mockImplementationOnce(() => { started.resolve(); return list.promise; })
      .mockResolvedValueOnce(json({ data: { items: [] } }));
    const { entry, visit, calls, finish } = await suspendedWrite(read);
    await entry.resume();
    const checking = entry.checkChildRegistration(visit());
    await started.promise;
    await finish(error(503, 'AUTH_STATE_UNAVAILABLE'));
    list.resolve(json({ data: { items: [] } }));
    await checking;
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    entry.registration.continueRegistration(visit());
    await entry.submitChild(visit(), draft);
    expect(calls).toEqual(['GET /auth/me', 'POST /children', 'GET /auth/me', 'GET /children']);
    await entry.checkChildRegistration(visit());
    expect(calls.slice(4)).toEqual(['GET /children', 'GET /auth/me']);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'empty' });
  });

  it('503 이후 이전 방문에서 시작한 빈 목록 조회는 복귀한 화면의 재등록 근거가 되지 않는다', async () => {
    const started = deferred<void>();
    const list = deferred<Response>();
    const { entry, visit, calls, finish } = await suspendedWrite(() => { started.resolve(); return list.promise; });
    await finish(error(503, 'AUTH_STATE_UNAVAILABLE'));
    await entry.resume();
    const previous = visit();
    const checking = entry.checkChildRegistration(previous);
    await started.promise;
    entry.suspend();
    await entry.resume();
    expect(visit()).not.toBe(previous);
    const resumed = entry.getSnapshot();
    list.resolve(json({ data: { items: [] } }));
    await checking;
    expect(entry.getSnapshot()).toEqual(resumed);
    expect(resumed).not.toMatchObject({ registrationCheck: 'empty' });
    entry.registration.continueRegistration(visit());
    await entry.submitChild(visit(), draft);
    expect(calls).toEqual(['GET /auth/me', 'POST /children', 'GET /auth/me', 'GET /children', 'GET /auth/me']);
  });

  it.each([201, 409, 429])('백그라운드 %s의 미확인 성공·충돌·불명확한 거절에 중복 전송하지 않는다', async status => {
    const { entry, visit, posts, finish } = await suspendedWrite();
    await finish(status === 409 ? error(409, 'CHILD_LIMIT_REACHED') : json({}, status));
    await entry.resume();
    await entry.checkChildRegistration(visit());
    entry.registration.continueRegistration(visit());
    await entry.submitChild(visit(), draft);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    expect(posts()).toBe(1);
  });

  it.each(['lost', 'conflict'])('복귀 직후에는 아직 진행 중인 POST를 %s 확정 전까지 재시도하지 않는다', async outcome => {
    const started = deferred<void>();
    const pending = deferred<void>();
    let posts = 0;
    const entry = createEntryController(client(async (url, init) => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return json({ data: account });
      if (init.method === 'GET') return json({ data: { items: [] } });
      posts++;
      started.resolve();
      await pending.promise;
      if (outcome === 'lost') throw new Error('response lost');
      return error(409, 'CHILD_LIMIT_REACHED');
    }), () => 0, CHILD_CHARACTERS);
    await entry.start();
    const first = entry.getSnapshot();
    if (first.kind !== 'route') throw new Error('missing route');
    const sending = entry.submitChild(first.visit, draft);
    await started.promise;
    entry.suspend();
    await entry.resume();
    const resumed = entry.getSnapshot();
    if (resumed.kind !== 'route') throw new Error('missing resumed route');
    await entry.checkChildRegistration(resumed.visit);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    pending.resolve();
    await sending;
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: 'unresolved' });
    await entry.checkChildRegistration(resumed.visit);
    expect(entry.getSnapshot()).toMatchObject({ registrationCheck: outcome === 'lost' ? 'empty' : 'unresolved' });
    expect(posts).toBe(1);
  });

  it('복귀 시 다른 계정에 이전 초안이나 미등록 확인 결과를 전달하지 않는다', async () => {
    const { entry, visit, setAccount } = await setup();
    await entry.checkChildRegistration(visit());
    entry.suspend();
    setAccount(other);
    await entry.resume();
    expect(entry.getSnapshot()).not.toHaveProperty('registrationCheck');
    expect(entry.registration.readRegistrationDraft(visit())).toBeUndefined();
  });
});

describe('SCRUM-206 홈 재시도 문맥', () => {
  it('거절 안내만 닫고 같은 계정 복귀와 재시도에서 제한과 새 안내를 구분한다', async () => {
    let posts = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return json({ data: { ...account, childId } });
      posts++;
      return error(429, 'RATE_LIMITED', { 'Retry-After': '5' });
    }));
    const now = jest.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      await entry.start();
      await entry.submitLogout();
      const initial = entry.getSnapshot();
      if (initial.kind !== 'route') throw new Error('missing home');
      expect(initial).toMatchObject({ logoutFailure: 'limited', logoutRetryAt: 15_000 });
      entry.suspend();
      await entry.resume();
      const current = entry.getSnapshot();
      if (current.kind !== 'route') throw new Error('missing resumed home');
      entry.dismissLogoutFeedback(initial.visit);
      expect(entry.getSnapshot()).toMatchObject({ logoutFailure: 'limited' });
      entry.dismissLogoutFeedback(current.visit);
      expect(entry.getSnapshot()).toMatchObject({ logoutRetryAt: 15_000, visit: current.visit });
      expect(entry.getSnapshot()).not.toHaveProperty('logoutFailure');
      await entry.submitLogout();
      entry.suspend();
      await entry.resume();
      expect(entry.getSnapshot()).not.toHaveProperty('logoutFailure');
      expect(posts).toBe(1);
      now.mockReturnValue(15_000);
      await entry.submitLogout();
      expect(entry.getSnapshot()).toMatchObject({ logoutFailure: 'limited', logoutRetryAt: 20_000 });
      expect(posts).toBe(2);
    } finally {
      now.mockRestore();
    }
  });

  it('CSRF 거절 뒤 재발급과 다음 전송 전 조회가 실패하면 두 번째에만 연결 안내를 준다', async () => {
    let posts = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/me')) return json({ data: { ...account, childId } });
      if (url.endsWith('/csrf')) {
        if (posts > 0) throw new TypeError('offline');
        return csrf();
      }
      posts++;
      return error(403, 'CSRF_INVALID');
    }));
    await entry.start();
    await entry.submitLogout();
    const state = entry.getSnapshot();
    if (state.kind !== 'route') throw new Error('missing home');
    expect(state).toMatchObject({ logoutFailure: 'failed' });
    entry.dismissLogoutFeedback(state.visit);
    await entry.submitLogout();
    expect(entry.getSnapshot()).toMatchObject({ logoutFailure: 'connection', visit: state.visit });
    expect(posts).toBe(1);
  });

  it.each<[number, string, string]>([
    [400, 'VALIDATION_FAILED', '로그아웃 요청을 처리할 수 없어요.'],
    [429, 'RATE_LIMITED', '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.'],
  ])('제한 만료 후 로그아웃 %i 거절은 이전 기한 없이 새 안내를 전달한다', async (status, code, feedback) => {
    let posts = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return json({ data: { ...account, childId } });
      if (++posts === 1) return error(429, 'RATE_LIMITED', { 'Retry-After': '5' });
      return error(status, code);
    }));
    await entry.start();
    const now = jest.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      await entry.submitLogout();
      expect(entry.getSnapshot()).toMatchObject({ logoutRetryAt: 15_000 });
      now.mockReturnValue(14_999);
      await entry.submitLogout();
      expect(posts).toBe(1);
      now.mockReturnValue(15_000);
      const retry = entry.submitLogout();
      const pending = entry.getSnapshot();
      await retry;
      expect(posts).toBe(2);
      expect(entry.getSnapshot()).toMatchObject({
        route: '/home', logoutFeedback: feedback, logoutFailure: status === 429 ? 'limited' : 'failed',
      });
      expect(entry.getSnapshot()).not.toHaveProperty('logoutRetryAt');
      expect(pending).not.toHaveProperty('logoutRetryAt');
    } finally {
      now.mockRestore();
    }
  });

  it('로그아웃 거절과 제한은 같은 계정에서만 유지하고 자동으로 재전송하지 않는다', async () => {
    let current = { ...account, childId };
    let posts = 0;
    const entry = controllerForTest(client(async url => {
      if (url.endsWith('/csrf')) return csrf();
      if (url.endsWith('/me')) return json({ data: current });
      posts++;
      return error(429, 'RATE_LIMITED', { 'Retry-After': '60' });
    }));
    await entry.start();
    await entry.submitLogout();
    await entry.refresh();
    expect(entry.getSnapshot()).toMatchObject({ logoutRetryAt: expect.any(Number), logoutFeedback: expect.any(String) });
    await entry.submitLogout();
    expect(posts).toBe(1);
    current = { ...current, accountId: requestId };
    await entry.refresh();
    expect(entry.getSnapshot()).not.toHaveProperty('logoutRetryAt');
    expect(entry.getSnapshot()).not.toHaveProperty('logoutFeedback');
    expect(entry.getSnapshot()).not.toHaveProperty('logoutFailure');
    expect(posts).toBe(1);
  });

  it.each([null, 1, 5000])('429 기한 %s은 동일 계정·아이에만 남고 수동 재시도 시 해제된다', async deadline => {
    let current = { ...account, childId };
    const entry = controllerForTest(client(async url => url.endsWith('/csrf') ? csrf() : json({ data: current })));
    async function open() {
      await entry.refresh();
      const state = entry.getSnapshot();
      if (state.kind !== 'route') throw new Error('missing route');
      return state.visit;
    }
    await entry.start();
    const first = await open();
    entry.rememberHomeRetry(first, deadline);
    const next = await open();
    entry.rememberHomeRetry(first, undefined);
    expect(entry.getHomeRetryAt(next)).toBe(deadline);
    entry.rememberHomeRetry(next, undefined);
    expect(entry.getHomeRetryAt(next)).toBeUndefined();
    entry.rememberHomeRetry(next, deadline);
    current = { ...current, accountId: requestId };
    const changed = await open();
    expect(entry.getHomeRetryAt(changed)).toBeUndefined();
    entry.rememberHomeRetry(changed, deadline);
    current = { ...current, childId: requestId };
    expect(entry.getHomeRetryAt(await open())).toBeUndefined();
  });
});

describe('SCRUM-137 대화 방문과 세션', () => {
  it.each(['account', 'child', 'day'])('%s 변경 전까지 동일한 의도만 보존하고 이전 방문을 중단한다', async change => {
    let current = { ...account, childId };
    const entry = controllerForTest(client(async url => url.endsWith('/csrf') ? csrf() : json({ data: current })));
    const date = '2026-12-21';
    function visit() {
      const state = entry.getSnapshot();
      if (state.kind !== 'route') throw new Error('missing route');
      return state.visit;
    }
    await entry.start();
    const first = visit();
    expect(entry.getConversationScope(first, requestId, date)).toBeUndefined();
    const scope = entry.getConversationScope(first, childId, date);
    if (!scope) throw new Error('missing scope');
    const stop = jest.fn<() => void>(() => { scope.stop = undefined; });
    Object.assign(scope, { uncertain: true, startKey: requestId, stop });
    entry.suspend();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(entry.getConversationScope(first, childId, date)).toBeUndefined();
    await entry.resume();
    expect(entry.getConversationScope(visit(), childId, date)).toBe(scope);
    expect(entry.getConversationScope(first, childId, date)).toBeUndefined();
    if (change === 'account') current = { ...current, accountId: requestId };
    if (change === 'child') current = { ...current, childId: requestId };
    await entry.refresh();
    const next = entry.getConversationScope(visit(), current.childId, change === 'day' ? '2026-12-22' : date);
    expect(next).toBeDefined();
    expect(next?.uncertain).toBeUndefined();
    expect(next?.startKey).toBeUndefined();
    entry.stop();
  });
});

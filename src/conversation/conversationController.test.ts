import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { createHomeFixture } from '../home/homeFixture';
import { createEntryController } from '../navigation/entryController';
import { createConversationController, type ConversationScope } from './conversationController';
import { audioPath } from './reply/replyData';
import * as player from './reply/replyPlayer';

const startedAt = '2026-12-21T12:00:00+09:00';
const home = createHomeFixture({ serverTime: startedAt });
const { serviceDate, closesAt: scheduledEndAt } = home.availability;
const conversationId = '33333333-3333-4333-8333-333333333333';
const turnId = '44444444-4444-4444-8444-444444444444';
const requestId = '55555555-5555-4555-8555-555555555555';
const data = { serviceDate, startedAt, scheduledEndAt, conversationId, status: 'ACTIVE' };
const turn = { turnId, sequence: 2, status: 'PROCESSING' };
const resumed = { ...data, processingTurnId: turnId, turns: [turn] };
const csrf = { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' };

function json(value: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function error(status: number, code: string, extra = {}, headers = {}) {
  return json({ error: { code, message: 'fixture', requestId, fields: [], ...extra } }, status, headers);
}

function setup(handler: ApiFetch, activeConversationId: string | null = null, scope: ConversationScope = { serviceDate }) {
  const calls = jest.fn<ApiFetch>(handler);
  const fetchImpl: ApiFetch = async (url, init) => url.endsWith('/auth/csrf') ? json(csrf) : calls(url, init);
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!result.ok) throw new Error('configuration');
  const client = result.value;
  const options = {
    client, home: { ...home, activeConversationId }, scope, deadline: performance.now() + 60000,
    current: jest.fn(() => true), onHome: jest.fn(), rememberHomeRetry: jest.fn(),
    receiveProtectedAuthResult: jest.fn(async () => false),
  };
  return { flow: createConversationController(options), options, calls };
}

beforeEach(() => { jest.useFakeTimers({ now: Date.parse(startedAt) }); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it('확정 거절 뒤에도 같은 시작 키로만 재시도하며 성공 인사는 발화로 만들지 않는다', async () => {
  let failed = false;
  const { flow, calls } = setup(async () => {
    if (failed) return json({ data }, 201);
    failed = true;
    return error(400, 'VALIDATION_FAILED');
  });
  await Promise.all([flow.begin(), flow.begin(), flow.retry()]);
  expect(flow.getSnapshot().phase).toBe('startFailed');
  expect(calls).toHaveBeenCalledTimes(1);
  await Promise.all([flow.retry(), flow.retry()]);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls[0][1].body).toBe(calls.mock.calls[1][1].body);
  expect(flow.getSnapshot()).toMatchObject({ phase: 'active', status: 'ACTIVE', canInput: true,
    greeting: '별이야, 오늘 만나서 반가워!', turns: [] });
});

it('409는 지정한 ID만 복원하고 처리 중인 대화만 후속 결과를 받으며 자정에 모두 중단한다', async () => {
  const { flow, calls, options } = setup(async (url, init) => init.method === 'GET' ? new Promise<Response>(() => {})
    : url.endsWith('/resume') ? json({ data: resumed })
    : error(409, 'ACTIVE_CONVERSATION_EXISTS', { activeConversationId: conversationId }));
  await flow.begin();
  expect(calls.mock.calls[1][0]).toContain('/' + conversationId + '/resume');
  expect(flow.getSnapshot()).toMatchObject({ phase: 'active', canInput: false, greeting: undefined, processingTurnId: turnId });
  expect(flow.accepts(conversationId, turnId)).toBe(true);
  expect(flow.accepts(requestId, turnId)).toBe(false);
  expect(flow.accepts(conversationId, requestId)).toBe(false);
  const receivers = ['recording', 'polling', 'playback'].map(() => jest.fn());
  receivers.forEach(stop => flow.signal.addEventListener('abort', stop));
  jest.advanceTimersByTime(60000);
  expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
  expect(flow.end.getSnapshot().phase).toBe('midnight');
  expect(options.onHome).not.toHaveBeenCalled();
  flow.end.getSnapshot().onHome();
  expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: undefined });
  expect(flow.accepts(conversationId, turnId)).toBe(false);
  receivers.forEach(stop => expect(stop).toHaveBeenCalledTimes(1));
  expect(options.onHome).toHaveBeenCalledTimes(1);
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'POST', 'GET']);
  expect(calls.mock.calls[2][0]).toContain('/' + conversationId + '/turns/' + turnId);
  expect(calls.mock.calls[2][1].signal?.aborted).toBe(true);
});

it.each(['transport', 'server', 'invalid'])('시작 결과 불명 %s에서 빈 홈 확인만으로 재전송하지 않고 다시 방문해 당일 활성 ID만 복원한다', async reason => {
  let found = false;
  const { flow, calls, options } = setup(async url => {
    if (url.endsWith('/resume')) return json({ data: resumed });
    if (url.endsWith('/home')) return json({ data: { ...home, activeConversationId: found ? conversationId : null } });
    if (reason === 'transport') throw new TypeError('offline');
    return reason === 'server' ? error(503, 'AUTH_STATE_UNAVAILABLE') : json({ data: {} }, 201);
  });
  await flow.begin();
  expect(flow.getSnapshot().phase).toBe('uncertain');
  await Promise.all([flow.retry(), flow.retry()]);
  expect(flow.getSnapshot().phase).toBe('retryStart');
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
  flow.exit();
  const next = createConversationController(options);
  await next.begin();
  expect(calls).toHaveBeenCalledTimes(2);
  found = true;
  await next.retry();
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET', 'POST']);
  expect(next.getSnapshot()).toMatchObject({ phase: 'active', greeting: undefined, conversationId });
});

it('유실된 시작을 빈 홈 확인 뒤 재시도해 409 ENDED가 확정되면 다음 사용자 선택에만 새 키를 발급한다', async () => {
  let starts = 0;
  const { flow, options, calls } = setup(async url => {
    if (url.endsWith('/home')) return json({ data: home });
    starts++;
    if (starts === 1) throw new TypeError('offline');
    if (starts === 2) return error(409, 'CONVERSATION_ENDED');
    return json({ data }, 201);
  });
  await flow.begin();
  const key = options.scope.startKey;
  expect(key).toEqual(expect.any(String));
  expect(options.scope.uncertain).toBe(true);
  await flow.retry();
  expect(flow.getSnapshot().phase).toBe('retryStart');
  expect(options.scope.startKey).toBe(key);
  await flow.retry();
  expect(calls.mock.calls[2][1].body).toBe(calls.mock.calls[0][1].body);
  expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'ENDED' });
  expect(options.onHome).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(5000);
  await flow.retry();
  expect(starts).toBe(2);
  expect(options.scope.uncertain).toBe(false);
  expect(options.scope.startKey).toBeUndefined();
  const next = createConversationController(options);
  await next.begin();
  expect(next.getSnapshot().phase).toBe('active');
  expect(starts).toBe(3);
  const nextKey = JSON.parse(String(calls.mock.calls[3][1].body)).clientRequestId;
  expect(nextKey).toEqual(expect.any(String));
  expect(nextKey).not.toBe(key);
  next.stop();
});

it.each(['key', 'visit', 'auth', 'check'])('409 ENDED가 현재 시작의 응답이 아니면 시작 키를 보존한다 · %s', async reason => {
  const { promise, resolve } = pendingResponse();
  const scope: ConversationScope = { serviceDate, startKey: requestId, uncertain: reason === 'check' };
  const { flow, options, calls } = setup(async () => promise, null, scope);
  const work = reason === 'check' ? flow.begin().then(() => flow.retry()) : flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  expect(calls.mock.calls[0][1].method).toBe(reason === 'check' ? 'GET' : 'POST');
  if (reason === 'key') scope.startKey = turnId;
  if (reason === 'visit') flow.stop();
  if (reason === 'auth') options.client.discardRequestContexts();
  resolve(error(409, 'CONVERSATION_ENDED'));
  await work;
  expect(scope).toMatchObject({ startKey: reason === 'key' ? turnId : requestId, uncertain: true });
  expect(calls).toHaveBeenCalledTimes(1);
  if (reason !== 'check') expect(options.onHome).not.toHaveBeenCalled();
  flow.stop();
});

it('시작 429는 홈을 경유해도 기한 이후 직접 재시도해야 한다', async () => {
  const { flow, calls, options } = setup(async () => error(429, 'RATE_LIMITED', {}, { 'Retry-After': '3' }));
  await flow.begin();
  flow.exit();
  const next = createConversationController(options);
  await next.begin();
  jest.advanceTimersByTime(2999);
  await next.retry();
  expect(next.getSnapshot()).toMatchObject({ phase: 'startFailed', limited: true, retryAt: 3000 });
  jest.advanceTimersByTime(1);
  expect(calls).toHaveBeenCalledTimes(1);
  await next.retry();
  expect(calls).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls[0][1].body).toBe(calls.mock.calls[1][1].body);
});

it('결과 확인 GET 제한은 기한이 없어도 홈에 전달하고 자동 반복하지 않는다', async () => {
  const { flow, calls, options } = setup(async url => url.endsWith('/home') ? error(429, 'RATE_LIMITED')
    : error(503, 'AUTH_STATE_UNAVAILABLE'));
  await flow.begin();
  await flow.retry();
  expect(options.rememberHomeRetry).toHaveBeenLastCalledWith(null);
  expect(flow.getSnapshot()).toMatchObject({ phase: 'uncertain', limited: true });
  jest.advanceTimersByTime(20000);
  expect(calls).toHaveBeenCalledTimes(2);
});

it.each(['CONVERSATION_CLOSING', 'CONVERSATION_ENDED', 'SERVICE_HOURS_CLOSED', 'CHILD_SESSION_REQUIRED'])(
  '%s는 내용을 가리고 홈을 갱신한다', async code => {
    const { flow, options } = setup(async () => error(code.startsWith('CONVERSATION') ? 409 : 403, code), conversationId);
    await flow.begin();
    expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: code === 'CONVERSATION_ENDED' ? 'ENDED' : 'CLOSING' });
    expect(options.onHome).toHaveBeenCalledTimes(1);
  },
);

it.each(['visit', 'auth', 'exit'])('%s 변경 뒤 지연 응답이 대화를 다시 열지 않는다', async change => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const { flow, options, calls } = setup(async () => pending);
  const starting = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  expect(calls).toHaveBeenCalledTimes(1);
  if (change === 'auth') options.client.discardRequestContexts();
  if (change === 'visit') options.current.mockReturnValue(false);
  if (change === 'exit') {
    const signal = calls.mock.calls[0][1].signal;
    expect(signal?.aborted).toBe(false);
    flow.exit();
    expect(signal?.aborted).toBe(true);
  }
  release(json({ data }, 201));
  await starting;
  expect(flow.getSnapshot().phase).not.toBe('active');
  expect(flow.accepts(conversationId)).toBe(false);
  expect(options.scope.uncertain).toBe(true);
});

it.each(['start', 'resume'])('%s 요청의 세션 만료는 방문과 후속 수신자를 닫고 로그인으로 이동한다', async operation => {
  const send = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/auth/csrf')) return json(csrf);
    if (url.endsWith('/auth/me')) return json({ data: {
      accountId: requestId, childId: home.child.childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
    } });
    return error(401, 'AUTHENTICATION_REQUIRED');
  });
  const client = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  const entry = createEntryController(client.value, () => 0);
  await entry.start();
  const state = entry.getSnapshot();
  if (state.kind !== 'route') throw new Error('missing route');
  const scope = entry.getConversationScope(state.visit, home.child.childId, serviceDate);
  if (!scope) throw new Error('missing scope');
  const onHome = jest.fn();
  const flow = createConversationController({
    client: client.value, home: { ...home, activeConversationId: operation === 'resume' ? conversationId : null },
    scope, deadline: 60000, current: () => entry.isHomeVisitCurrent(state.visit), onHome,
    rememberHomeRetry: jest.fn(), receiveProtectedAuthResult: entry.receiveProtectedAuthResult,
  });
  const stopped = jest.fn();
  flow.signal.addEventListener('abort', stopped);
  await flow.begin();
  await flow.retry();
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(onHome).not.toHaveBeenCalled();
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  expect(send.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  entry.stop();
});

function delayedCsrf(first: boolean, activeConversationId: string | null) {
  let release!: (response: Response) => void;
  const held = new Promise<Response>(resolve => { release = resolve; });
  let issues = 0;
  const posts: BodyInit[] = [];
  const send = jest.fn<ApiFetch>(async (url, init) => {
    if (url.endsWith('/auth/csrf')) {
      issues += 1;
      if (issues === (first ? 1 : 2)) return held;
      return json(csrf);
    }
    if (init.body) posts.push(init.body);
    if (issues === 1 && !first) return error(403, 'CSRF_INVALID');
    return activeConversationId ? json({ data: resumed }) : json({ data }, 201);
  });
  const client = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl: send });
  if (!client.ok) throw new Error('configuration');
  const scope: ConversationScope = { serviceDate };
  const options = {
    client: client.value, home: { ...home, activeConversationId }, scope, deadline: 60000, current: () => true,
    onHome: jest.fn(), rememberHomeRetry: jest.fn(), receiveProtectedAuthResult: async () => false,
  };
  return { options, flow: createConversationController(options), send, posts, release };
}

it('시작 403 거절 후 CSRF 갱신 중 홈으로 나가도 같은 키로 다시 시작할 수 있다', async () => {
  const { options, flow, send, posts, release } = delayedCsrf(false, null);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(3);
  flow.exit();
  release(json(csrf));
  await pending;
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(posts).toHaveLength(1);
  const next = createConversationController(options);
  await next.begin();
  expect(next.getSnapshot().phase).toBe('active');
  expect(posts).toEqual([posts[0], posts[0]]);
});

it.each([true, false])('홈 이탈 뒤 CSRF 429 기한만 보존하고 수동 복원까지 재요청하지 않는다 · 최초 발급 %s', async first => {
  const { options, flow, send, release } = delayedCsrf(first, conversationId);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  const count = first ? 1 : 3;
  expect(send).toHaveBeenCalledTimes(count);
  flow.exit();
  await jest.advanceTimersByTimeAsync(100);
  release(error(429, 'RATE_LIMITED', {}, { 'Retry-After': '3' }));
  await pending;
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot().phase).toBe('stopped');
  const next = createConversationController(options);
  await next.begin();
  expect(next.getSnapshot()).toMatchObject({ phase: 'restoreFailed', limited: true, retryAt: 3100 });
  jest.advanceTimersByTime(2999);
  await next.retry();
  jest.advanceTimersByTime(1);
  expect(send).toHaveBeenCalledTimes(count);
  await next.retry();
  expect(next.getSnapshot().phase).toBe('active');
  expect(send).toHaveBeenCalledTimes(count + 2);
});

it.each([true, false])('인증 문맥이 교체된 뒤 CSRF 429는 남기지 않는다 · 최초 발급 %s', async first => {
  const { options, flow, release } = delayedCsrf(first, conversationId);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  flow.exit();
  options.client.discardRequestContexts();
  release(error(429, 'RATE_LIMITED', {}, { 'Retry-After': '4' }));
  await pending;
  await jest.advanceTimersByTimeAsync(0);
  expect(options.scope.limit).toBeUndefined();
  expect(flow.getSnapshot().phase).toBe('stopped');
});

it('시작 403 뒤 갱신 중 이미 거절을 확정하고 늦은 제한 해제 후 같은 키만 재사용한다', async () => {
  const { flow, options, release, posts } = delayedCsrf(false, null);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  expect(options.scope.uncertain).toBe(false);
  flow.exit();
  release(error(429, 'RATE_LIMITED', {}, { 'Retry-After': '2' }));
  await pending;
  const next = createConversationController(options);
  await next.begin();
  expect(next.getSnapshot()).toMatchObject({ phase: 'startFailed', limited: true, retryAt: 2000 });
  jest.advanceTimersByTime(2000);
  expect(posts).toHaveLength(1);
  await next.retry();
  expect(posts).toEqual([posts[0], posts[0]]);
});

it('이전 시작 키의 늦은 거절은 새 시작 의도의 결과 불명을 해제하지 않는다', async () => {
  let release!: (response: Response) => void;
  const held = new Promise<Response>(resolve => { release = resolve; });
  const { flow, options } = setup(async () => held);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  options.scope.startKey = requestId;
  release(error(403, 'CSRF_INVALID'));
  await pending;
  expect(options.scope).toMatchObject({ startKey: requestId, uncertain: true });
});

it.each(['invalid', 'expired', 'visit'])('이탈 뒤 적용할 수 없는 CSRF 기한은 버린다 · %s', async reason => {
  const { flow, options, release } = delayedCsrf(false, conversationId);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  flow.exit();
  if (reason === 'visit') options.current = () => false;
  if (reason === 'expired') jest.advanceTimersByTime(60000);
  release(error(429, 'RATE_LIMITED', {}, { 'Retry-After': reason === 'invalid' ? 'later' : '2' }));
  await pending;
  expect(options.scope.limit).toBeUndefined();
});

function accountResponse(accountId: string) {
  return json({ data: {
    accountId, childId: home.child.childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
  } });
}

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(accept => { resolve = accept; });
  return { promise, resolve };
}

async function limitedConversation(stage: 'first' | 'recovery' | 'business', header = '30', pending?: Promise<Response>) {
  let account: Response | Promise<Response> | undefined;
  let csrfCount = 0;
  const calls = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/auth/csrf')) {
      csrfCount++;
      if (stage !== 'business' && csrfCount === 2) return pending ?? error(429, 'RATE_LIMITED', {}, { 'Retry-After': header });
      return json(csrf);
    }
    if (url.endsWith('/auth/me')) return account ?? accountResponse(requestId);
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
    if (stage === 'business') return error(429, 'RATE_LIMITED', {}, { 'Retry-After': header });
    return error(403, 'CSRF_INVALID');
  });
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl: calls });
  if (!result.ok) throw new Error('configuration');
  const client = result.value;
  const entry = createEntryController(client, () => 0);
  await entry.start();
  const state = entry.getSnapshot();
  if (state.kind !== 'route') throw new Error('missing route');
  const scope = entry.getConversationScope(state.visit, home.child.childId, serviceDate);
  if (!scope) throw new Error('missing scope');
  // 최초 발급 경로는 토큰이 비어 있는 상태를 실제 클라이언트에서 재현한다.
  if (stage === 'first') {
    await client.authTransition({ method: 'POST', path: '/auth/logout' }, () => 'unknown');
    calls.mockClear();
  }
  const flow = createConversationController({
    client, home: { ...home, activeConversationId: conversationId }, scope, deadline: 60000,
    current: () => entry.isHomeVisitCurrent(state.visit), onHome: jest.fn(),
    rememberHomeRetry: jest.fn(), receiveProtectedAuthResult: entry.receiveProtectedAuthResult,
  });
  const operation = flow.begin();
  if (pending) {
    await jest.advanceTimersByTimeAsync(0);
    expect(csrfCount).toBe(2);
  } else {
    await operation;
    expect(flow.getSnapshot()).toMatchObject({ phase: 'restoreFailed', limited: true });
    flow.exit();
  }
  calls.mockClear();
  return { client, entry, flow, operation, setAccount: (response: Response | Promise<Response>) => { account = response; },
    count: (path: string) => calls.mock.calls.filter(([url]) => url.endsWith(path)).length };
}

it.each(['first', 'recovery'] as const)('대화 CSRF 제한을 앱 복귀가 우회하지 않고 정확한 기한에 수동 재시도한다 · %s', async stage => {
  const { entry, count } = await limitedConversation(stage);
  const retryAt = Date.now() + 30000;
  entry.suspend();
  jest.advanceTimersByTime(5000);
  await entry.resume();
  expect(count('/auth/csrf')).toBe(0);
  expect(entry.getSnapshot()).toMatchObject({ kind: 'error', reason: 'rate_limited', retryAt });
  jest.advanceTimersByTime(24999);
  await entry.retry();
  jest.advanceTimersByTime(1);
  expect(count('/auth/csrf')).toBe(0);
  await entry.retry();
  expect(count('/auth/csrf')).toBe(1);
  expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
  entry.stop();
});

it.each(['first', 'recovery'] as const)('대화 CSRF 제한이 홈 로그아웃의 발급과 전송을 기한 전 차단한다 · %s', async stage => {
  const { entry, count } = await limitedConversation(stage);
  const logoutRetryAt = Date.now() + 30000;
  jest.advanceTimersByTime(5000);
  await entry.submitLogout();
  expect(count('/auth/csrf')).toBe(0);
  expect(count('/auth/logout')).toBe(0);
  expect(entry.getSnapshot()).toMatchObject({ route: '/home', logoutFailure: 'limited', logoutRetryAt });
  jest.advanceTimersByTime(25000);
  expect(count('/auth/logout')).toBe(0);
  await entry.submitLogout();
  expect(count('/auth/logout')).toBe(1);
  expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
  entry.stop();
});

it('복귀 시 /me 만료가 먼저 확인되면 이전 대화 발급 제한을 익명 세션에 넘기지 않는다', async () => {
  const { entry, client, setAccount, count } = await limitedConversation('recovery');
  entry.suspend();
  setAccount(error(401, 'AUTHENTICATION_REQUIRED'));
  await entry.resume();
  expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
  expect(entry.getSnapshot()).not.toHaveProperty('loginRetryAt');
  expect(count('/auth/csrf')).toBe(0);
  expect(await client.prepareCsrf()).toEqual({ ok: true });
  expect(count('/auth/csrf')).toBe(1);
  entry.stop();
});

it('같은 아이여도 계정 교체가 확인되면 새 발급 후에만 새 홈으로 진입한다', async () => {
  const { entry, setAccount, count } = await limitedConversation('recovery');
  entry.suspend();
  setAccount(accountResponse(turnId));
  await entry.resume();
  expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
  expect(count('/auth/csrf')).toBe(1);
  expect(count('/auth/me')).toBe(1);
  entry.stop();
});

it('복원 업무 POST 자체의 429는 로그아웃을 제한하지 않는다', async () => {
  const { entry, count } = await limitedConversation('business');
  await entry.submitLogout();
  expect(count('/auth/logout')).toBe(1);
  expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
  entry.stop();
});

it.each(['0', 'later', '9007199254741'])('유효하지 않은 CSRF 기한 %s를 발급 제한으로 공유하지 않는다', async value => {
  const { entry, count } = await limitedConversation('recovery', value);
  entry.suspend();
  await entry.resume();
  expect(count('/auth/csrf')).toBe(1);
  expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
  entry.stop();
});

it.each([true, false])('대화에서 기다리던 발급과 동시에 로그아웃해도 429 뒤 발급을 반복하지 않는다 · 최초 발급 %s', async first => {
  const { flow, options, send, release } = delayedCsrf(first, conversationId);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  flow.exit();
  const logout = options.client.authTransition({ method: 'POST', path: '/auth/logout' }, () => 'changed');
  release(error(429, 'RATE_LIMITED', {}, { 'Retry-After': '4' }));
  await pending;
  expect(await logout).toMatchObject({ operation: { kind: 'not_sent', reason: 'csrf_unavailable',
    csrf: { reason: 'deferred', retryAt: 4000 } } });
  expect(send).toHaveBeenCalledTimes(first ? 1 : 3);
});

describe.each(['first', 'recovery'] as const)('복귀 중 이전 대화의 CSRF 429 · %s', stage => {
  it.each(['me', 'csrf'])('%s 응답이 먼저 올 때도 새 계정에 기한을 넘기지 않는다', async first => {
    const { entry, count } = await returnWithPendingLimit(stage, first, accountResponse(turnId));
    expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
    expect(count('/auth/csrf')).toBe(1);
    entry.stop();
  });

  it.each(['me', 'csrf'])('%s 응답이 먼저 올 때도 401 이후 로그인을 제한하지 않는다', async first => {
    const { entry, client, count } = await returnWithPendingLimit(stage, first, error(401, 'AUTHENTICATION_REQUIRED'));
    expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
    expect(entry.getSnapshot()).not.toHaveProperty('loginRetryAt');
    expect(count('/auth/csrf')).toBe(0);
    expect(await client.prepareCsrf()).toEqual({ ok: true });
    entry.stop();
  });

  it.each(['me', 'csrf'])('%s 응답이 먼저 올 때도 같은 계정에는 기한을 유지한다', async first => {
    const { entry, count } = await returnWithPendingLimit(stage, first, accountResponse(requestId));
    expect(entry.getSnapshot()).toMatchObject({ kind: 'error', reason: 'rate_limited', retryAt: Date.now() + 30000 });
    expect(count('/auth/csrf')).toBe(0);
    entry.stop();
  });
});

async function returnWithPendingLimit(
  stage: 'first' | 'recovery', first: string, response: Response, header = '30', delay = 0,
) {
  const csrfIssue = pendingResponse();
  const me = pendingResponse();
  const fixture = await limitedConversation(stage, '30', csrfIssue.promise);
  const { entry, operation, setAccount, count } = fixture;
  entry.suspend();
  setAccount(me.promise);
  const returning = entry.resume();
  await jest.advanceTimersByTimeAsync(0);
  expect(count('/auth/me')).toBe(1);
  const limited = delayedRateLimit(header, delay);
  if (first === 'me') me.resolve(response);
  else csrfIssue.resolve(limited);
  await jest.advanceTimersByTimeAsync(0);
  if (first === 'me') csrfIssue.resolve(limited);
  else me.resolve(response);
  await jest.advanceTimersByTimeAsync(delay);
  await Promise.all([operation, returning]);
  await jest.advanceTimersByTimeAsync(0);
  return fixture;
}

it.each(['10', '60'])('기존 발급 제한 30초와 /me 제한 %s초 중 늦은 시각을 표시한다', async seconds => {
  const { entry, setAccount, count } = await limitedConversation('recovery');
  entry.suspend();
  setAccount(error(429, 'RATE_LIMITED', {}, { 'Retry-After': seconds }));
  await entry.resume();
  expect(entry.getSnapshot()).toMatchObject({ reason: 'rate_limited', retryAt: Date.now() + Math.max(30, Number(seconds)) * 1000 });
  expect(count('/auth/csrf')).toBe(0);
  entry.stop();
});

function delayedRateLimit(header: string, delay: number) {
  const response = error(429, 'RATE_LIMITED', {}, { 'Retry-After': header });
  if (delay) {
    const read = response.text.bind(response);
    jest.spyOn(response, 'text').mockImplementation(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, delay));
      return read();
    });
  }
  return response;
}

describe.each<[string, number]>([
  ['1', 1000], ['9007199254741', 0], ['9007199254740', 0], ['invalid', 0],
])('공유 429 기한이 만료되거나 안전 범위를 벗어남 · %s', (header, delay) => {
  it.each(['csrf', 'me'])('%s가 먼저 와도 새 계정에 이전 429를 적용하지 않는다', async first => {
    const { entry, count } = await returnWithPendingLimit('recovery', first, accountResponse(turnId), header, delay);
    expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
    expect(count('/auth/csrf')).toBe(1);
    entry.stop();
  });

  it.each(['csrf', 'me'])('%s가 먼저 와도 401 로그인 전환에 이전 계정 기한이 없다', async first => {
    const expired = error(401, 'AUTHENTICATION_REQUIRED');
    const { entry, count } = await returnWithPendingLimit('first', first, expired, header, delay);
    expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
    expect(entry.getSnapshot()).not.toHaveProperty('loginRetryAt');
    expect(count('/auth/csrf')).toBe(0);
    entry.stop();
  });

  it('같은 계정은 새 기한 없이 직접 재시도할 수 있다', async () => {
    const fixture = await returnWithPendingLimit('recovery', 'me', accountResponse(requestId), header, delay);
    const { entry, count } = fixture;
    expect(entry.getSnapshot()).toMatchObject({ kind: 'error', reason: 'rate_limited' });
    expect(entry.getSnapshot()).not.toHaveProperty('retryAt');
    expect(count('/auth/csrf')).toBe(0);
    fixture.setAccount(accountResponse(requestId));
    await entry.retry();
    expect(count('/auth/csrf')).toBe(1);
    expect(entry.getSnapshot()).toMatchObject({ route: '/home' });
    entry.stop();
  });

  it('로그아웃이 대화 발급을 기다린 경우 기한을 연장하거나 바로 재발급하지 않는다', async () => {
    const held = pendingResponse();
    const { entry, flow, operation, count } = await limitedConversation('recovery', header, held.promise);
    flow.exit();
    const logout = entry.submitLogout();
    held.resolve(delayedRateLimit(header, delay));
    await jest.advanceTimersByTimeAsync(delay);
    await Promise.all([operation, logout]);
    expect(entry.getSnapshot()).toMatchObject({ route: '/home', logoutFailure: 'limited' });
    expect(entry.getSnapshot()).not.toHaveProperty('logoutRetryAt');
    expect(count('/auth/csrf')).toBe(0);
    expect(count('/auth/logout')).toBe(0);
    await entry.submitLogout();
    expect(count('/auth/logout')).toBe(1);
    entry.stop();
  });

  it('복원 요청에서 본문 해석 후 기한을 다시 계산하지 않는다', async () => {
    const { flow, release, send } = delayedCsrf(false, conversationId);
    const pending = flow.begin();
    await jest.advanceTimersByTimeAsync(0);
    release(delayedRateLimit(header, delay));
    await jest.advanceTimersByTimeAsync(delay);
    await pending;
    expect(flow.getSnapshot()).toMatchObject({ phase: 'restoreFailed', limited: true, retryAt: undefined });
    expect(send).toHaveBeenCalledTimes(3);
    await flow.retry();
    expect(flow.getSnapshot().phase).toBe('active');
  });
});

it('공유 발급 본문을 1초 동안 읽어도 로그아웃은 헤더 수신부터 정확히 3초만 제한한다', async () => {
  const held = pendingResponse();
  const { entry, operation, count } = await limitedConversation('recovery', '3', held.promise);
  const deadline = Date.now() + 3000;
  held.resolve(delayedRateLimit('3', 1000));
  await jest.advanceTimersByTimeAsync(1000);
  await operation;
  await entry.submitLogout();
  expect(entry.getSnapshot()).toMatchObject({ logoutFailure: 'limited', logoutRetryAt: deadline });
  jest.advanceTimersByTime(2000);
  expect(count('/auth/logout')).toBe(0);
  await entry.submitLogout();
  expect(count('/auth/logout')).toBe(1);
  entry.stop();
});

it('복원 제한은 본문 해석이 끝난 시각 대신 헤더 수신 시각부터 계산한다', async () => {
  const { flow, release } = delayedCsrf(false, conversationId);
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  release(delayedRateLimit('3', 1000));
  await jest.advanceTimersByTimeAsync(1000);
  await pending;
  expect(flow.getSnapshot()).toMatchObject({ phase: 'restoreFailed', limited: true, retryAt: 3000 });
});

it.each([200, 201])('홈에 활성 ID가 없을 때만 기존 시작 키로 수동 재시도하고 %i를 구분한다', async status => {
  let first = true;
  const { flow, calls } = setup(async url => {
    if (url.endsWith('/home')) return json({ data: { ...home, joinedAt: '2026-10-02T09:00:00.123456+09:00',
      availability: { ...home.availability, serverTime: '2026-12-21T12:00:02.123456+09:00' } } });
    if (url.endsWith('/resume')) return json({ data: resumed });
    if (first) { first = false; throw new TypeError('offline'); }
    return json({ data }, status);
  });
  await flow.begin();
  await Promise.all([flow.retry(), flow.retry()]);
  expect(flow.getSnapshot().phase).toBe('retryStart');
  jest.advanceTimersByTime(3000);
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
  await Promise.all([flow.retry(), flow.retry()]);
  expect(calls.mock.calls[0][1].body).toBe(calls.mock.calls[2][1].body);
  expect(calls).toHaveBeenCalledTimes(status === 200 ? 4 : 3);
  if (status === 200) {
    const [url, request] = calls.mock.calls[3];
    expect(url).toContain('/' + conversationId + '/resume');
    expect(request.method).toBe('POST');
    expect(request.body).toBeUndefined();
    expect(flow.getSnapshot()).toMatchObject({ phase: 'active', greeting: undefined, canInput: false, processingTurnId: turnId });
  } else {
    expect(flow.getSnapshot()).toMatchObject({ phase: 'active', greeting: '별이야, 오늘 만나서 반가워!' });
  }
});

it('시작 200 후 복원 실패 시 다시 불러오기만 허용하며 다른 대화 응답은 폐기한다', async () => {
  const { flow, calls } = setup(async url => url.endsWith('/resume')
    ? json({ data: { ...resumed, conversationId: requestId } }) : json({ data }));
  await flow.begin();
  expect(flow.getSnapshot().phase).toBe('restoreFailed');
  await flow.retry();
  expect(calls.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['conversations', 'resume', 'resume']);
  expect(flow.getSnapshot().phase).toBe('restoreFailed');
});

it.each(['offline', 'child', 'day', 'closing', 'invalid', 'key', 'auth', 'midnight'])(
  '확인 결과나 문맥이 유효하지 않으면 재시작을 열지 않는다 · %s', async reason => {
    const { flow, calls, options } = setup(async url => {
      if (!url.endsWith('/home') || reason === 'offline') throw new TypeError('offline');
      if (reason === 'child') return json({ data: createHomeFixture({ serverTime: startedAt, childId: turnId }) });
      if (reason === 'day') return json({ data: createHomeFixture({ serverTime: '2026-12-22T10:00:00+09:00' }) });
      if (reason === 'closing') return json({ data: createHomeFixture({ serverTime: startedAt, closing: true }) });
      if (reason === 'invalid') return json({ data: { ...home, activeConversationId: undefined } });
      if (reason === 'key') options.scope.startKey = requestId;
      if (reason === 'auth') options.client.discardRequestContexts();
      if (reason === 'midnight') return json({ data: createHomeFixture({ serverTime: '2026-12-21T23:59:58+09:00' }) });
      return json({ data: home });
    });
    await flow.begin();
    await flow.retry();
    if (reason === 'midnight') jest.advanceTimersByTime(2000);
    expect(flow.getSnapshot().phase).not.toBe('retryStart');
    await flow.retry();
    expect(calls.mock.calls.filter(([, request]) => request.method === 'POST')).toHaveLength(1);
  },
);

it.each(['start', 'resume', 'check'] as const)('%s 429 본문 대기 중 이탈하면 헤더 수신 시점의 제한만 넘긴다', async kind => {
  const response = delayedRateLimit('3', 1000);
  let first = true;
  const { flow, calls, options } = setup(async url => {
    if (first) { first = false; return response; }
    if (url.endsWith('/home')) return json({ data: home });
    if (url.endsWith('/resume')) return json({ data: resumed });
    return json({ data }, 201);
  }, kind === 'resume' ? conversationId : null, kind === 'check' ? { serviceDate, uncertain: true, startKey: requestId } : { serviceDate });
  if (kind === 'check') await flow.begin();
  const pending = kind === 'check' ? flow.retry() : flow.begin();
  await jest.advanceTimersByTimeAsync(500);
  expect(response.text).toHaveBeenCalledTimes(1);
  const key = options.scope.startKey;
  flow.exit();
  expect(calls.mock.calls[0][1].signal?.aborted).toBe(true);
  if (kind === 'check') {
    expect(options.rememberHomeRetry).toHaveBeenLastCalledWith(3000);
    expect(options.scope.limit).toBeUndefined();
  } else {
    expect(options.scope.limit).toBe(3000);
    expect(options.rememberHomeRetry).not.toHaveBeenCalled();
  }
  await jest.advanceTimersByTimeAsync(500);
  await pending;
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(options.scope.startKey).toBe(key);
  if (kind === 'check') return;
  const next = createConversationController(options);
  await next.begin();
  expect(next.getSnapshot()).toMatchObject({ phase: kind === 'start' ? 'uncertain' : 'restoreFailed', limited: true, retryAt: 3000 });
  jest.advanceTimersByTime(1999);
  await next.retry();
  jest.advanceTimersByTime(1);
  expect(calls).toHaveBeenCalledTimes(1);
  await next.retry();
  if (kind === 'start') {
    expect(next.getSnapshot().phase).toBe('retryStart');
    expect(calls.mock.calls[1][1].method).toBe('GET');
    await next.retry();
    expect(calls.mock.calls[2][1].body).toBe(calls.mock.calls[0][1].body);
  }
  expect(next.getSnapshot().phase).toBe('active');
  next.stop();
});

it.each(['missing', 'invalid', 'overflow', 'otherStatus', 'beforeHeaders', 'auth', 'visit', 'key'])(
  '응답이나 문맥이 유효하지 않으면 이탈 시 제한을 넘기지 않는다 · %s', async reason => {
    const response = delayedRateLimit('3', 1000);
    if (reason === 'missing') response.headers.delete('Retry-After');
    if (reason === 'invalid') response.headers.set('Retry-After', '1.5');
    if (reason === 'overflow') response.headers.set('Retry-After', '9007199254741');
    if (reason === 'otherStatus') Object.defineProperty(response, 'status', { value: 503 });
    const held = pendingResponse();
    const { flow, options } = setup(async () => reason === 'beforeHeaders' ? held.promise : response);
    const pending = flow.begin();
    await jest.advanceTimersByTimeAsync(500);
    if (reason === 'auth') options.client.discardRequestContexts();
    if (reason === 'visit') options.current.mockReturnValue(false);
    if (reason === 'key') options.scope.startKey = requestId;
    flow.exit();
    held.resolve(response);
    await jest.advanceTimersByTimeAsync(1000);
    await pending;
    expect(options.scope.limit).toBeUndefined();
    expect(options.rememberHomeRetry).not.toHaveBeenCalled();
    expect(flow.getSnapshot().phase).toBe('stopped');
  },
);

describe.each(['start', 'resume', 'check'] as const)('%s 429 본문 대기 중 앱 이탈', kind => {
  it.each(['background', 'task', 'account', 'child', 'key', 'logout', 'beforeHeaders', 'invalid', 'otherStatus', 'auth',
    'midnight', 'midnightAfterBody', 'midnightAccount', 'midnightChild', 'midnightKey', 'midnightAuth'])(
    '%s · 같은 세션과 아이의 유효한 요청 기한만 이어받는다', async reason => {
      let generation = 0;
      let accountId = requestId;
      let childId = home.child.childId;
      const held = pendingResponse();
      const midnight = reason.startsWith('midnight');
      const response = delayedRateLimit(reason === 'invalid' ? '1.5' : '3', 1000);
      if (reason === 'otherStatus') Object.defineProperty(response, 'status', { value: 503 });
      const calls = jest.fn<ApiFetch>(async url => {
        if (url.endsWith('/auth/csrf')) return json(csrf);
        if (url.endsWith('/auth/me')) return json({ data: {
          accountId, childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
        } });
        if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 });
        return reason === 'beforeHeaders' ? held.promise : response;
      });
      const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl: calls });
      if (!result.ok) throw new Error('configuration');
      const client = result.value;
      const entry = createEntryController(client, () => generation);
      await entry.start();
      const state = entry.getSnapshot();
      if (state.kind !== 'route') throw new Error('missing route');
      const scope = entry.getConversationScope(state.visit, home.child.childId, serviceDate);
      if (!scope) throw new Error('missing scope');
      if (kind === 'check') Object.assign(scope, { uncertain: true, startKey: requestId });
      const flow = createConversationController({
        client, home: { ...home, activeConversationId: kind === 'resume' ? conversationId : null }, scope,
        deadline: midnight ? 750 : 60000,
        current: () => entry.isHomeVisitCurrent(state.visit), onHome: jest.fn(),
        rememberHomeRetry: until => entry.rememberHomeRetry(state.visit, until), receiveProtectedAuthResult: entry.receiveProtectedAuthResult,
      });
      if (kind === 'check') await flow.begin();
      const pending = kind === 'check' ? flow.retry() : flow.begin();
      await jest.advanceTimersByTimeAsync(500);
      expect(response.text).toHaveBeenCalledTimes(reason === 'beforeHeaders' ? 0 : 1);
      if (reason === 'account') accountId = conversationId;
      if (reason === 'child') childId = turnId;
      if (reason === 'key') scope.startKey = turnId;
      if (reason === 'auth') client.discardRequestContexts();
      generation++;
      if (reason === 'task' || midnight) {
        // 새 전경 세대에서 자정 타이머와 본문 처리가 JS 최근 앱 이벤트를 앞지르는 경우를 포함한다.
        await jest.advanceTimersByTimeAsync(midnight && reason !== 'midnightAfterBody' ? 250 : 500);
        if (midnight) {
          expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'CLOSING' });
          expect(entry.isHomeVisitCurrent(state.visit)).toBe(false);
        }
        if (reason === 'midnightAccount') accountId = conversationId;
        if (reason === 'midnightChild') childId = turnId;
        if (reason === 'midnightKey') scope.startKey = turnId;
        if (reason === 'midnightAuth') client.discardRequestContexts();
        entry.reenterTask(generation);
        await jest.advanceTimersByTimeAsync(0);
      } else {
        entry.suspend();
        expect(entry.getSnapshot().kind).toBe('loading');
        await entry.resume();
      }
      expect(flow.signal.aborted).toBe(true);
      if (reason === 'logout') {
        await entry.submitLogout();
        expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
        await entry.refresh();
      }
      held.resolve(response);
      await jest.advanceTimersByTimeAsync(1000);
      await pending;
      const back = entry.getSnapshot();
      if (back.kind !== 'route') throw new Error('missing route');
      const next = entry.getConversationScope(back.visit, childId, serviceDate);
      expect(next).toBeDefined();
      const same = ['background', 'task', 'midnight', 'midnightAfterBody'].includes(reason);
      expect(entry.getHomeRetryAt(back.visit)).toBe(same && kind === 'check' ? 3000 : undefined);
      expect(next?.limit).toBe(same && !midnight && kind !== 'check' ? 3000 : undefined);
      expect(flow.getSnapshot().phase).toBe('stopped');
      entry.stop();
    },
  );
});

it.each(['check', 'start', 'resume'] as const)('대화 이용시간이 끝나도 %s 본문 대기 중 홈 조회 제한만 먼저 인계한다', async kind => {
  const response = delayedRateLimit('3', 1000);
  const scope: ConversationScope = kind === 'check' ? { serviceDate, uncertain: true, startKey: requestId } : { serviceDate };
  const { flow, calls, options } = setup(async () => response, kind === 'resume' ? conversationId : null, scope);
  let retryAtOnReturn: unknown;
  options.onHome.mockImplementation(() => {
    retryAtOnReturn = options.rememberHomeRetry.mock.lastCall?.[0];
  });
  jest.advanceTimersByTime(59500);
  if (kind === 'check') await flow.begin();
  const pending = kind === 'check' ? flow.retry() : flow.begin();
  await jest.advanceTimersByTimeAsync(500);
  expect(response.text).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'CLOSING' });
  expect(calls.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(options.onHome).toHaveBeenCalledTimes(1);
  expect(retryAtOnReturn).toBe(kind === 'check' ? 62500 : undefined);
  expect(scope.limit).toBeUndefined();
  await jest.advanceTimersByTimeAsync(2500);
  await pending;
  await flow.retry();
  expect(options.onHome).toHaveBeenCalledTimes(1);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot().phase).toBe('stopped');
});

it.each(['auth', 'visit', 'key', 'invalid'])('이용시간 종료 시 %s 변경으로 무효인 홈 제한은 넘기지 않는다', async reason => {
  const response = delayedRateLimit(reason === 'invalid' ? 'bad' : '3', 1000);
  const { flow, options } = setup(async () => response, null, { serviceDate, uncertain: true, startKey: requestId });
  jest.advanceTimersByTime(59500);
  await flow.begin();
  const pending = flow.retry();
  await jest.advanceTimersByTimeAsync(100);
  if (reason === 'auth') options.client.discardRequestContexts();
  if (reason === 'visit') options.current.mockReturnValue(false);
  if (reason === 'key') options.scope.startKey = turnId;
  await jest.advanceTimersByTimeAsync(900);
  await pending;
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(options.rememberHomeRetry.mock.calls).toEqual([[undefined]]);
});

it('시작 429 이탈 후 수동 확인으로 복원하면 다음 이어하기에 만료된 제한을 다시 표시하지 않는다', async () => {
  const activeHome = { ...home, activeConversationId: conversationId };
  const { flow, options, calls } = setup(async url => {
    if (url.endsWith('/home')) return json({ data: activeHome });
    if (url.endsWith('/resume')) return json({ data: resumed });
    return delayedRateLimit('3', 1000);
  });
  const pending = flow.begin();
  await jest.advanceTimersByTimeAsync(500);
  flow.exit();
  const check = createConversationController(options);
  await check.begin();
  expect(check.getSnapshot()).toMatchObject({ phase: 'uncertain', limited: true, retryAt: 3000 });
  await jest.advanceTimersByTimeAsync(2500);
  await pending;
  expect(calls).toHaveBeenCalledTimes(1);
  await check.retry();
  expect(check.getSnapshot().phase).toBe('active');
  check.exit();
  const next = createConversationController({ ...options, home: activeHome });
  await next.begin();
  expect(next.getSnapshot().phase).toBe('active');
  expect(calls.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['conversations', 'home', 'resume', 'resume']);
  next.stop();
});

it('결과 확인 429 이후 기한에 맞춰 GET만 열고 재시도 응답도 유실되면 다시 확인부터 한다', async () => {
  let limited = true;
  const { flow, calls, options } = setup(async url => {
    if (!url.endsWith('/home')) throw new TypeError('offline');
    if (!limited) return json({ data: home });
    limited = false;
    return error(429, 'RATE_LIMITED', {}, { 'Retry-After': '3' });
  });
  await flow.begin();
  await flow.retry();
  expect(options.rememberHomeRetry).toHaveBeenLastCalledWith(3000);
  jest.advanceTimersByTime(2999);
  await flow.retry();
  jest.advanceTimersByTime(1);
  expect(calls).toHaveBeenCalledTimes(2);
  await flow.retry();
  expect(flow.getSnapshot().phase).toBe('retryStart');
  expect(options.rememberHomeRetry).toHaveBeenLastCalledWith(undefined);
  await flow.retry();
  expect(flow.getSnapshot().phase).toBe('uncertain');
  await flow.retry();
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET', 'POST', 'GET']);
  expect(calls.mock.calls[3][1].body).toBe(calls.mock.calls[0][1].body);
});

it.each(['key', 'session', 'deadline'])('다시 시도 팝업이 열린 뒤 %s 변경 시 시작을 반복하지 않는다', async reason => {
  const { flow, calls, options } = setup(async url => {
    if (url.endsWith('/home')) return json({ data: home });
    throw new TypeError('offline');
  });
  await flow.begin();
  await flow.retry();
  expect(flow.getSnapshot().phase).toBe('retryStart');
  if (reason === 'key') options.scope.startKey = requestId;
  if (reason === 'session') options.client.discardRequestContexts();
  if (reason === 'deadline') jest.advanceTimersByTime(60000);
  await flow.retry();
  expect(calls).toHaveBeenCalledTimes(2);
});

function finalAudio() {
  return { url: audioPath({ childId: home.child.childId, conversationId }, turnId),
    contentType: 'audio/wav', expiresAt: new Date(Date.now() + 10000).toISOString() };
}

function audioResponse() {
  return new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/wav' } });
}

function manualScope(): ConversationScope {
  const target = { childId: home.child.childId, conversationId, turnId, sequence: turn.sequence };
  return { serviceDate, voice: { conversationId, recovery: { target, dialog: 'unknown' } } };
}

it.each([0, 250, 700, 2000])('수동 확인 팝업을 닫고 아이 문장을 실제로 %ims 표시한 만큼만 답변 대기에서 뺀다', async elapsed => {
  const play = jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  const child = { ...turn, childTextVisibility: 'VISIBLE', childText: '이전 문장' };
  const { flow, calls } = setup(async url => url.endsWith('/resume') ? json({ data: resumed })
    : url.endsWith('/audio') ? audioResponse() : json({ data: { turn: child } }), conversationId, manualScope());
  await flow.begin();
  flow.panelReady();
  function check() {
    const state = flow.getSnapshot();
    if (state.phase !== 'active' || !state.recovery?.dialog) throw Error('missing manual recovery');
    expect(state.transcribing).toBeFalsy();
    state.recovery.onCheck();
  }
  check();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()).toMatchObject({ recovery: { dialog: 'unknown' },
    turns: [{ messages: [{ role: 'child', text: '이전 문장' }] }] });
  await jest.advanceTimersByTimeAsync(1500);
  const held = pendingResponse();
  calls.mockImplementationOnce(() => held.promise);
  check();
  await jest.advanceTimersByTimeAsync(elapsed);
  held.resolve(json({ data: { audio: finalAudio(), turn: { ...child, status: 'SUCCEEDED',
    childTextVisibility: 'REDACTED', childText: '대체문', replyTextVisibility: 'VISIBLE', replyText: '답변' } } }));
  await jest.advanceTimersByTimeAsync(0);
  expect(JSON.stringify(flow.getSnapshot())).not.toContain('이전 문장');
  if (elapsed < 700) {
    await jest.advanceTimersByTimeAsync(699 - elapsed);
    expect(play).not.toHaveBeenCalled();
    expect(calls).toHaveBeenCalledTimes(3);
    expect(flow.getSnapshot()).toMatchObject({ awaitingReply: true, canInput: false,
      turns: [{ messages: [{ role: 'child', text: '대체문' }] }] });
    await jest.advanceTimersByTimeAsync(1);
  }
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, processingTurnId: null,
    turns: [{ messages: [{ role: 'child', text: '대체문' }, { role: 'dodam', text: '답변' }] }] });
  expect(calls).toHaveBeenCalledTimes(4);
  expect(play).toHaveBeenCalledTimes(1);
  flow.stop();
});

it.each(['전환 중', '전환 뒤', '비활성', '이탈'])('이어하기의 첫 아이 문장은 패널을 실제로 본 동안만 인정하고 진입 전에 음성을 요청하지 않는다 · %s', async mode => {
  const play = jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  const child = { ...turn, childTextVisibility: 'VISIBLE', childText: '첫 문장' };
  const final = { ...child, status: 'SUCCEEDED', replyTextVisibility: 'VISIBLE', replyText: '답변' };
  const target = { childId: home.child.childId, conversationId, turnId, sequence: turn.sequence };
  const nextAt = mode === '비활성' || mode === '전환 뒤' ? 250 : 0;
  const { options, calls } = setup(async url => {
    if (url.endsWith('/resume')) return json({ data: { ...resumed, turns: [child] } });
    if (url.endsWith('/audio')) return audioResponse();
    return json({ data: { turn: final, audio: finalAudio() } });
  }, conversationId, { serviceDate, voice: { conversationId, recovery: { target, nextAt } } });
  const flow = createConversationController(options);
  await flow.begin();
  await jest.advanceTimersByTimeAsync(0);
  if (nextAt === 0) {
    await jest.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveBeenCalledTimes(2);
    if (mode === '이탈') flow.exit();
    flow.panelReady();
  } else {
    flow.panelReady();
    if (mode === '비활성') {
      await jest.advanceTimersByTimeAsync(100);
      flow.setInactive(true);
      await jest.advanceTimersByTimeAsync(1000);
      flow.setInactive(false);
    }
  }
  await jest.advanceTimersByTimeAsync(mode === '비활성' ? 599 : 699);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(play).not.toHaveBeenCalled();
  if (mode === '이탈') {
    await jest.advanceTimersByTimeAsync(1000);
    expect(flow.getSnapshot().phase).toBe('stopped');
    expect(calls).toHaveBeenCalledTimes(2);
    return;
  }
  expect(flow.getSnapshot()).toMatchObject({ awaitingReply: true, canInput: false,
    turns: [{ messages: [{ role: 'child', text: '첫 문장' }] }] });
  await jest.advanceTimersByTimeAsync(1);
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, turns: [{ messages: [{ role: 'child' }, { role: 'dodam' }] }] });
  expect(calls).toHaveBeenCalledTimes(3);
  expect(play).toHaveBeenCalledTimes(1);
  flow.stop();
});

it('복원 발화는 진행 중 아이 대체문만 표시하고 같은 ID·순서에서 최종 결과로 교체한다', async () => {
  const { options, calls } = setup(async url => {
    if (url.endsWith('/resume')) return json({ data: resumed });
    return json({ data: { turn: { ...turn, childTextVisibility: 'REDACTED', childText: '대체문',
      replyTextVisibility: 'VISIBLE', replyText: '미완성' } } });
  }, conversationId);
  const flow = createConversationController(options);
  await flow.begin();
  await jest.advanceTimersByTimeAsync(1000);
  expect(flow.getSnapshot()).toMatchObject({ recovery: { phase: 'resuming' }, canInput: false,
    turns: [{ messages: [{ role: 'child', text: '대체문' }] }] });
  calls.mockResolvedValueOnce(json({ data: { turn: { ...turn, status: 'FAILED', errorCode: 'AI_UPSTREAM_FAILED',
    childTextVisibility: 'OMITTED', childText: null, replyTextVisibility: 'VISIBLE', replyText: '허용된 답변' }, audio: null } }));
  await jest.advanceTimersByTimeAsync(2000);
  expect(flow.getSnapshot()).toMatchObject({ processingTurnId: null, canInput: true, voice: { phase: 'idle' },
    turns: [{ messages: [{ role: 'dodam', text: '허용된 답변' }] }],
    reply: { phase: 'done', notice: '목소리 대신 글로 읽어 줘.' } });
  await jest.advanceTimersByTimeAsync(31000);
  expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET']);
  flow.stop();
});

it.each(['지연', '잘못된 본문'])('상태 조회 409 %s에서 대화를 즉시 가리고 복귀할 때도 보호 후 세션을 확인한다', async mode => {
  const blocked = json({}, 409);
  if (mode === '지연') jest.spyOn(blocked, 'text').mockImplementation(() => new Promise<string>(() => {}));
  const refreshEntry = jest.fn(async () => {});
  const { options, calls } = setup(async url => url.endsWith('/resume') ? json({ data: resumed }) : blocked, conversationId);
  const flow = createConversationController({ ...options, refreshEntry });
  await flow.begin();
  flow.panelReady();
  expect(options.scope.presented).toBeDefined();
  await jest.advanceTimersByTimeAsync(1000);
  expect(flow.getSnapshot().phase).toBe(mode === '지연' ? 'checking' : 'stopped');
  expect(options.scope.presented).toBeUndefined();
  flow.setInactive(true);
  flow.setInactive(false);
  await jest.advanceTimersByTimeAsync(30000);
  expect(refreshEntry).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(calls).toHaveBeenCalledTimes(2);
});

it('409 헤더 뒤 보호 화면에서 본문을 기다리던 시간은 아이 문장의 표시 시간에 넣지 않는다', async () => {
  const child = { ...turn, childTextVisibility: 'VISIBLE', childText: '아이 문장' };
  const blocked = error(409, 'TURN_IN_PROGRESS');
  const body = await blocked.clone().text();
  let release!: () => void;
  jest.spyOn(blocked, 'text').mockImplementation(() => new Promise<string>(resolve => { release = () => resolve(body); }));
  const { flow, calls } = setup(async url => url.endsWith('/resume')
    ? json({ data: { ...resumed, turns: [child] } }) : blocked, conversationId, manualScope());
  await flow.begin();
  flow.panelReady();
  function check() {
    const state = flow.getSnapshot();
    if (state.phase !== 'active' || !state.recovery?.dialog) throw Error('missing manual recovery');
    state.recovery.onCheck();
  }
  check();
  await jest.advanceTimersByTimeAsync(1500);
  expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
  release();
  await jest.advanceTimersByTimeAsync(0);
  calls.mockResolvedValueOnce(json({ data: { audio: null, turn: { ...child, status: 'SUCCEEDED',
    replyTextVisibility: 'VISIBLE', replyText: '답변' } } }));
  check();
  await jest.advanceTimersByTimeAsync(699);
  expect(flow.getSnapshot()).toMatchObject({ awaitingReply: true, turns: [{ messages: [{ role: 'child' }] }] });
  await jest.advanceTimersByTimeAsync(1);
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, turns: [{ messages: [{ role: 'child' }, { role: 'dodam' }] }] });
  flow.stop();
});

it.each(['IDEMPOTENCY_CONFLICT', 'TURN_IN_PROGRESS'])('409 %s는 종료로 단정하지 않고 같은 발화의 수동 확인만 허용한다', async code => {
  const { options, calls } = setup(async url => url.endsWith('/resume') ? json({ data: resumed }) : error(409, code), conversationId);
  const flow = createConversationController(options);
  await flow.begin();
  await jest.advanceTimersByTimeAsync(31000);
  const state = flow.getSnapshot();
  expect(state).toMatchObject({ canInput: false, recovery: { dialog: 'unknown' } });
  expect(calls).toHaveBeenCalledTimes(2);
  if (state.phase !== 'active') throw Error('not active');
  calls.mockResolvedValueOnce(json({ data: { turn: { ...turn, status: 'SUCCEEDED' }, audio: null } }));
  state.recovery?.onCheck();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, voice: { phase: 'idle' } });
  expect(calls).toHaveBeenCalledTimes(3);
  expect(options.onHome).not.toHaveBeenCalled();
  flow.stop();
});

it('처리 중 아이 문구의 허용 범위가 바뀌면 이전 원문과 도담이 미완성 문구를 모두 제거한다', async () => {
  const { options, calls } = setup(async () => json({ data: { ...resumed, turns: [{ ...turn,
    childTextVisibility: 'VISIBLE', childText: '첫 문장', replyTextVisibility: 'VISIBLE', replyText: '미완성' }] } }), conversationId);
  const flow = createConversationController(options);
  await flow.begin();
  expect(flow.getSnapshot()).toMatchObject({ turns: [{ messages: [{ text: '첫 문장' }] }] });
  calls.mockResolvedValueOnce(json({ data: { turn: { ...turn, childTextVisibility: 'REDACTED', childText: '대체' } } }));
  await jest.advanceTimersByTimeAsync(1000);
  expect(flow.getSnapshot()).toMatchObject({ turns: [{ messages: [{ text: '대체' }] }] });
  calls.mockResolvedValueOnce(json({ data: { turn: { turnId, status: 'PROCESSING', childTextVisibility: 'OMITTED', childText: null } } }));
  await jest.advanceTimersByTimeAsync(2000);
  expect(flow.getSnapshot()).toMatchObject({ turns: [{ messages: [] }], canInput: false });
  calls.mockResolvedValueOnce(json({ data: { turn: { ...turn, status: 'SUCCEEDED', childTextVisibility: 'OMITTED',
    replyTextVisibility: 'REDACTED', replyText: '최종 대체' }, audio: null } }));
  await jest.advanceTimersByTimeAsync(2000);
  expect(flow.getSnapshot()).toMatchObject({ turns: [{ messages: [{ role: 'dodam', text: '최종 대체' }] }], canInput: true });
  flow.stop();
});

it.each(['일치', '기한', '다른 키', '다른 순번'])('두 번째 복원에서만 키가 생기면 같은 처리 중 발화에만 보완하고 기존 제한을 유지한다 · %s', async mode => {
  let visits = 0;
  let reads = 0;
  const { options } = setup(async url => {
    if (url.endsWith('/resume')) {
      const first = ++visits === 1;
      const value = { ...turn, sequence: !first && mode === '다른 순번' ? 3 : turn.sequence,
        clientRequestId: first ? (mode === '다른 키' ? conversationId : undefined) : requestId };
      return json({ data: { ...resumed, turns: [value] } });
    }
    if (++reads === 1 && mode !== '기한') return error(429, 'RATE_LIMITED', {}, { 'Retry-After': '5' });
    if (mode === '기한') return json({ data: { turn } });
    return json({ data: { turn: { ...turn, status: 'SUCCEEDED' }, audio: null } });
  }, conversationId);
  const first = createConversationController(options);
  await first.begin();
  await jest.advanceTimersByTimeAsync(1000);
  first.stop();
  const next = createConversationController(options);
  await next.begin();
  const ticket = options.scope.voice?.recovery;
  expect(ticket?.until).toBe(30000);
  expect(ticket?.target.clientRequestId).toBe(mode === '다른 키' ? conversationId : mode === '다른 순번' ? undefined : requestId);
  const state = next.getSnapshot();
  if (state.phase !== 'active') throw Error('not active');
  if (mode === '기한') {
    await jest.advanceTimersByTimeAsync(29000);
    expect(next.getSnapshot()).toMatchObject({ recovery: { dialog: 'unknown' }, canInput: false });
  } else {
    expect(state.recovery).toMatchObject({ dialog: 'limited', retryAt: 6000 });
    state.recovery?.onCheck();
    await jest.advanceTimersByTimeAsync(8000);
    expect(reads).toBe(1);
    state.recovery?.onCheck();
    await jest.advanceTimersByTimeAsync(0);
    expect(reads).toBe(2);
    expect(next.getSnapshot()).toMatchObject(mode === '일치'
      ? { canInput: true, processingTurnId: null, voice: { phase: 'idle' } }
      : { canInput: false, recovery: { dialog: 'unknown' } });
  }
  next.stop();
});

describe('SCRUM-141 사용자 종료와 대화 보호', () => {
  const closing = { conversationId, status: 'CLOSING' };
  const ended = { conversationId, status: 'ENDED', endedAt: startedAt, summaryStatus: 'EMPTY' };
  type Flow = ReturnType<typeof createConversationController>;
  function confirm(flow: Flow) {
    flow.end.getSnapshot().onOpen();
    const question = flow.end.getSnapshot();
    expect(question.phase).toBe('confirm');
    question.onConfirm();
    question.onConfirm();
  }

  it.each(['작별', '응답'])('%s 먼저 끝나도 종료 성공과 작별을 모두 확인한 뒤 홈에 한 번만 간다', async first => {
    const held = pendingResponse();
    const { flow, options, calls } = setup(async url => url.endsWith('/end') ? held.promise : json({ data }, 201));
    flow.end.setMotionEnabled(true);
    await flow.begin();
    confirm(flow);
    const complete = flow.end.getSnapshot().onFarewellEnd!;
    expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
    expect(flow.signal.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(calls).toHaveBeenCalledTimes(2);
    if (first === '작별') complete();
    else held.resolve(json({ data: ended }));
    await jest.advanceTimersByTimeAsync(100);
    expect(options.onHome).not.toHaveBeenCalled();
    expect(flow.end.back()).toBe(true);
    if (first === '작별') held.resolve(json({ data: ended }));
    else complete();
    complete();
    await jest.advanceTimersByTimeAsync(9000);
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.onHome).toHaveBeenCalledWith(true);
    expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'ENDED' });
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('작별 중 동작 줄이기를 켜면 최신 복귀 콜백으로 즉시 한 번만 이동한다', async () => {
    const { flow, options } = setup(async url => url.endsWith('/end') ? json({ data: ended }) : json({ data }, 201));
    flow.end.setMotionEnabled(true);
    await flow.begin();
    confirm(flow);
    const complete = flow.end.getSnapshot().onFarewellEnd!;
    await jest.advanceTimersByTimeAsync(0);
    const latest = jest.fn();
    flow.setHomeHandler(latest);
    flow.end.setMotionEnabled(false);
    expect(latest).toHaveBeenCalledWith(false);
    complete();
    expect(latest).toHaveBeenCalledTimes(1);
    expect(options.onHome).not.toHaveBeenCalled();
  });

  it.each(['누락', '이미지 오류', '비활성', '동작 줄이기', '방문 교체', '자정'])('성공 후 작별 %s 때 지연된 완료가 보호 화면을 덮지 않는다', async reason => {
    const { options } = setup(async url => url.endsWith('/end') ? json({ data: ended }) : json({ data }, 201));
    const flow = createConversationController({ ...options, deadline: reason === '자정' ? 500 : options.deadline });
    flow.end.setMotionEnabled(true);
    await flow.begin();
    confirm(flow);
    const complete = flow.end.getSnapshot().onFarewellEnd!;
    await jest.advanceTimersByTimeAsync(100);
    expect(options.scope.ending).toBeUndefined();
    expect(options.onHome).not.toHaveBeenCalled();
    if (reason === '이미지 오류') complete(false);
    if (reason === '비활성') flow.setInactive(true);
    if (reason === '동작 줄이기') flow.end.setMotionEnabled(false);
    if (reason === '방문 교체') { options.current.mockReturnValue(false); flow.stop(); }
    await jest.advanceTimersByTimeAsync(9000);
    complete();
    if (reason === '자정') expect(flow.end.getSnapshot().phase).toBe('midnight');
    expect(options.onHome).toHaveBeenCalledTimes(reason === '자정' || reason === '방문 교체' ? 0 : 1);
    expect(options.onHome).not.toHaveBeenCalledWith(true);
  });

  it.each(['정상', '비활성', '동작 줄이기', '유실'])('작별 후 202 재확인 중 %s이면 정상 경로에서만 복귀 전환을 요청한다', async reason => {
    let requests = 0;
    const { flow, options } = setup(async url => {
      if (!url.endsWith('/end')) return json({ data }, 201);
      if (++requests === 1) return json({ data: closing }, 202, { 'Retry-After': '1' });
      if (requests === 2 && reason === '유실') throw Error();
      return json({ data: ended });
    });
    flow.end.setMotionEnabled(true);
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(100);
    flow.end.getSnapshot().onFarewellEnd!();
    if (reason === '비활성') { flow.setInactive(true); flow.setInactive(false); }
    if (reason === '동작 줄이기') { flow.end.setMotionEnabled(false); flow.end.setMotionEnabled(true); }
    expect(options.onHome).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(900);
    if (reason === '유실') {
      expect(options.onHome).not.toHaveBeenCalled();
      flow.end.getSnapshot().onCheck();
      await jest.advanceTimersByTimeAsync(0);
    }
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.onHome).toHaveBeenCalledWith(reason === '정상');
    expect(requests).toBe(reason === '유실' ? 3 : 2);
  });

  it('작별 대기 중에도 202 기한에 재확인하고 유실 뒤 수동 확인에서는 작별을 반복하지 않는다', async () => {
    let requests = 0;
    const { flow, options } = setup(async url => {
      if (!url.endsWith('/end')) return json({ data }, 201);
      if (++requests === 1) return json({ data: closing }, 202, { 'Retry-After': '1' });
      if (requests === 2) throw Error();
      return json({ data: ended });
    });
    flow.end.setMotionEnabled(true);
    await flow.begin();
    confirm(flow);
    const complete = flow.end.getSnapshot().onFarewellEnd!;
    await jest.advanceTimersByTimeAsync(999);
    expect(requests).toBe(1);
    expect(flow.end.getSnapshot().onFarewellEnd).toBe(complete);
    await jest.advanceTimersByTimeAsync(1);
    expect(requests).toBe(2);
    expect(flow.end.getSnapshot().phase).toBe('unavailable');
    complete();
    expect(options.onHome).not.toHaveBeenCalled();
    flow.end.getSnapshot().onCheck();
    expect(flow.end.getSnapshot().onFarewellEnd).toBeUndefined();
    await jest.advanceTimersByTimeAsync(0);
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.onHome).not.toHaveBeenCalledWith(true);
  });

  it('뒤로는 확인과 취소만 처리하고 이전 확인창의 콜백은 새 창에서 동작하지 않는다', async () => {
    const { flow, options, calls } = setup(async () => json({ data }, 201));
    expect(flow.end.back()).toBe(false);
    await flow.begin();
    expect(options.scope.back?.()).toBe(true);
    expect(flow.end.getSnapshot().phase).toBe('idle');
    flow.panelReady();
    const active = flow.getSnapshot();
    expect(options.scope.back?.()).toBe(true);
    const old = flow.end.getSnapshot();
    expect(old.phase).toBe('confirm');
    expect(options.scope.back?.()).toBe(true);
    expect(flow.end.getSnapshot().phase).toBe('idle');
    expect(flow.getSnapshot()).toBe(active);
    options.scope.back?.();
    old.onConfirm();
    old.onCancel();
    expect(flow.end.getSnapshot().phase).toBe('confirm');
    flow.stop();
    flow.end.getSnapshot().onConfirm();
    expect(options.scope.back).toBeUndefined();
    expect(options.scope.ending).toBeUndefined();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('확정 순간에 발화와 조회를 폐기한다. 202 재확인은 같은 ID에 한 번씩만 전송한다', async () => {
    let count = 0;
    const { options, calls } = setup(async url => {
      if (url.endsWith('/resume')) return json({ data: resumed });
      if (++count === 1) return json({ data: closing }, 202, { 'Retry-After': '2' });
      return json({ data: ended });
    }, conversationId);
    const flow = createConversationController(options);
    await flow.begin();
    flow.panelReady();
    expect(options.scope.presented).toBeDefined();
    confirm(flow);
    expect(flow.signal.aborted).toBe(true);
    expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
    expect(flow.accepts(conversationId)).toBe(false);
    expect(options.scope.presented).toBeUndefined();
    expect(options.scope.voice).toBeUndefined();
    expect(options.scope.back?.()).toBe(true);
    await jest.advanceTimersByTimeAsync(1999);
    expect(flow.end.getSnapshot()).toMatchObject({ phase: 'closing', retryAt: 2000 });
    expect(calls).toHaveBeenCalledTimes(2);
    flow.setInactive(true);
    await jest.advanceTimersByTimeAsync(1);
    expect(calls).toHaveBeenCalledTimes(2);
    flow.setInactive(false);
    flow.setInactive(false);
    await jest.advanceTimersByTimeAsync(0);
    expect(calls.mock.calls.slice(1).map(([url, init]) => [url.endsWith('/' + conversationId + '/end'), init.method, init.body]))
      .toEqual([[true, 'POST', undefined], [true, 'POST', undefined]]);
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.scope.ending).toBeUndefined();
    expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'ENDED' });
  });

  it.each(['lost', 'invalid', 'limited', 'missing'])('%s에는 자동 반복하지 않고 수동 1회만 허용한다', async reason => {
    let count = 0;
    const { flow, options, calls } = setup(async url => {
      if (!url.endsWith('/end')) return json({ data }, 201);
      if (++count > 1) return json({ data: ended });
      if (reason === 'lost') throw Error('offline');
      if (reason === 'invalid') return json({ data: closing }, 202);
      return error(429, 'RATE_LIMITED', {}, reason === 'limited' ? { 'Retry-After': '2' } : {});
    });
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    const retry = flow.end.getSnapshot();
    expect(retry.phase).toBe(['lost', 'invalid'].includes(reason) ? 'unavailable' : 'limited');
    if (reason === 'limited') {
      await jest.advanceTimersByTimeAsync(1999);
      retry.onCheck();
      expect(calls).toHaveBeenCalledTimes(2);
    } else expect(retry.retryAt).toBeUndefined();
    await jest.advanceTimersByTimeAsync(10000);
    expect(calls).toHaveBeenCalledTimes(2);
    retry.onCheck();
    retry.onCheck();
    expect(flow.end.getSnapshot().phase).toBe('lost');
    await jest.advanceTimersByTimeAsync(0);
    expect(calls).toHaveBeenCalledTimes(3);
    expect(options.onHome).toHaveBeenCalledTimes(1);
  });

  it('종료 응답 전 이탈하면 이전 결과를 버리고 같은 대화에서 직접 확인할 때까지 재전송하지 않는다', async () => {
    const { promise, resolve } = pendingResponse();
    const { flow, options, calls } = setup(async url => url.endsWith('/end') ? promise : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    flow.stop();
    expect(calls.mock.calls[1][1].signal?.aborted).toBe(true);
    const next = createConversationController({ ...options, home: { ...home, activeConversationId: conversationId } });
    await next.begin();
    resolve(json({ data: ended }));
    await jest.advanceTimersByTimeAsync(3000);
    expect(next.end.getSnapshot().phase).toBe('unavailable');
    expect(next.getSnapshot()).toEqual({ phase: 'checking' });
    expect(options.onHome).not.toHaveBeenCalled();
    expect(calls).toHaveBeenCalledTimes(2);
    next.end.getSnapshot().onCheck();
    await jest.advanceTimersByTimeAsync(0);
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(calls.mock.calls[2][0]).toBe(calls.mock.calls[1][0]);
  });

  it.each(['same', 'newId', 'anotherDay', 'expired'])('종료 예약 복귀 %s에서 이전 대화 복원과 다른 대상 종료를 막는다', async reason => {
    const { flow, options, calls } = setup(async url => url.endsWith('/end')
      ? json({ data: closing }, 202, { 'Retry-After': '3' }) : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(500);
    flow.stop();
    if (reason === 'anotherDay') options.scope.serviceDate = '2026-12-22';
    const next = createConversationController({ ...options, deadline: reason === 'expired' ? 500 : 60000,
      home: { ...home, activeConversationId: reason === 'newId' ? requestId : null } });
    await next.begin();
    await jest.advanceTimersByTimeAsync(2499);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(next.getSnapshot().phase).not.toBe('active');
    await jest.advanceTimersByTimeAsync(1);
    expect(calls).toHaveBeenCalledTimes(reason === 'same' ? 3 : 2);
    if (reason === 'same') expect(calls.mock.calls[2][0]).toBe(calls.mock.calls[1][0]);
    if (reason === 'expired') expect(next.end.getSnapshot().phase).toBe('midnight');
    next.stop();
  });

  it.each(['본문 유실', '다른 ID', '판독 중 이탈', '정상 본문'])('202 헤더 수신 뒤 %s에도 최초 기한을 지킨다', async reason => {
    const response = json({ data: reason === '다른 ID' ? { ...closing, conversationId: turnId } : closing },
      202, { 'Retry-After': '3' });
    const read = response.text.bind(response);
    jest.spyOn(response, 'text').mockImplementation(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 500));
      if (reason === '본문 유실') throw Error('offline');
      return read();
    });
    let posts = 0;
    const { flow, options, calls } = setup(async url => !url.endsWith('/end') ? json({ data }, 201)
      : ++posts === 1 ? response : json({ data: ended }));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(100);
    expect(response.text).toHaveBeenCalledTimes(1);
    let visible = flow;
    if (reason === '판독 중 이탈') {
      flow.stop();
      visible = createConversationController(options);
      await visible.begin();
    }
    await jest.advanceTimersByTimeAsync(400);
    const view = visible.end.getSnapshot();
    expect(view).toMatchObject({ phase: reason === '정상 본문' ? 'closing' : 'unavailable', retryAt: 3000 });
    await jest.advanceTimersByTimeAsync(2499);
    view.onCheck();
    expect(posts).toBe(1);
    await jest.advanceTimersByTimeAsync(1);
    if (reason !== '정상 본문') {
      expect(posts).toBe(1);
      view.onCheck();
      view.onCheck();
      await jest.advanceTimersByTimeAsync(0);
    }
    expect(posts).toBe(2);
    expect(calls.mock.calls[2][0]).toBe(calls.mock.calls[1][0]);
    expect(options.onHome).toHaveBeenCalledTimes(1);
  });

  it.each<[number, string, string]>([
    [404, 'RESOURCE_NOT_FOUND', 'notFound'], [404, 'OTHER', 'unconfirmed'], [403, 'OTHER', 'unconfirmed'],
  ])('종료 %i %s 안내는 재요청 없이 복귀하고 현재 화면의 홈 버튼만 허용한다', async (status, code, phase) => {
    let count = 0;
    const { options, calls, flow } = setup(async url => {
      if (!url.endsWith('/end')) return json({ data }, 201);
      if (++count === 1) return json({ data: closing }, 202, { 'Retry-After': '1' });
      return error(status, code, {}, { 'Retry-After': '1' });
    });
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(1000);
    expect(options.onHome).not.toHaveBeenCalled();
    expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
    const old = flow.end.getSnapshot();
    expect(old).toMatchObject({ phase, retryAt: undefined });
    flow.stop();
    const next = createConversationController(options);
    await next.begin();
    old.onHome();
    const view = next.end.getSnapshot();
    expect(view.phase).toBe(phase);
    expect(next.getSnapshot()).toEqual({ phase: 'checking' });
    expect(next.end.back()).toBe(true);
    next.setInactive(true);
    view.onHome();
    next.setInactive(false);
    view.onCancel();
    view.onCheck();
    view.onConfirm();
    view.onLogin();
    await jest.advanceTimersByTimeAsync(5000);
    expect(options.onHome).not.toHaveBeenCalled();
    expect(calls).toHaveBeenCalledTimes(3);
    view.onHome();
    view.onHome();
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.scope.ending).toBeUndefined();
    expect(next.getSnapshot()).toEqual({ phase: 'stopped' });
    expect(calls).toHaveBeenCalledTimes(3);
  });

  it.each([403, 404])('종료 %i 본문 대기 중 이탈해도 복귀 뒤 수동 재전송과 늦은 결과를 막는다', async status => {
    const response = error(status, status === 403 ? 'CHILD_SESSION_REQUIRED' : 'RESOURCE_NOT_FOUND');
    const read = response.text.bind(response);
    jest.spyOn(response, 'text').mockImplementation(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 1000));
      return read();
    });
    const { options, calls, flow } = setup(async url => url.endsWith('/end') ? response : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(100);
    expect(response.text).toHaveBeenCalledTimes(1);
    flow.stop();
    const next = createConversationController(options);
    await next.begin();
    const view = next.end.getSnapshot();
    expect(view.phase).toBe('unconfirmed');
    view.onCheck();
    await jest.advanceTimersByTimeAsync(2000);
    expect(next.end.getSnapshot()).toBe(view);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(options.onHome).not.toHaveBeenCalled();
    view.onHome();
    expect(options.onHome).toHaveBeenCalledTimes(1);
  });

  it.each(['CHILD_SESSION_REQUIRED', 'SERVICE_HOURS_CLOSED'])('종료 거절 %s에서는 재확인 대신 보호 경로만 연다', async code => {
    const { flow, options, calls } = setup(async url => url.endsWith('/end') ? error(403, code) : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    if (code === 'SERVICE_HOURS_CLOSED') {
      expect(flow.end.getSnapshot().phase).toBe('midnight');
      expect(options.onHome).not.toHaveBeenCalled();
      flow.end.getSnapshot().onHome();
    }
    flow.end.getSnapshot().onCheck();
    expect(options.onHome).toHaveBeenCalledTimes(1);
    expect(options.scope.ending).toBeUndefined();
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it.each(['만료', '다른 계정', '다른 아이', '같은 계정'])('종료 중 %s 확인 뒤에 기존 인증과 대화에만 종료 의사를 귀속한다', async mode => {
    let accountId = requestId;
    let childId = home.child.childId;
    const { options, calls } = setup(async url => {
      if (url.endsWith('/me')) return json({ data: { accountId, childId, email: 'fixture@example.com',
        guardianUnlockedUntil: null, hasPin: false } });
      if (url.endsWith('/end')) return mode === '만료' ? error(401, 'AUTHENTICATION_REQUIRED')
        : error(429, 'RATE_LIMITED', {}, { 'Retry-After': '4' });
      return json({ data }, 201);
    });
    const entry = createEntryController(options.client, () => 0);
    await entry.start();
    const state = entry.getSnapshot();
    if (state.kind !== 'route') throw Error('home');
    const scope = entry.getConversationScope(state.visit, childId, serviceDate);
    if (!scope) throw Error('scope');
    const flow = createConversationController({ ...options, scope, current: () => entry.isHomeVisitCurrent(state.visit) });
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    const old = flow.end.getSnapshot();
    if (mode === '만료') {
      expect(old.phase).toBe('expired');
      old.onLogin();
      expect(entry.getSnapshot()).toMatchObject({ route: '/login' });
    } else {
      expect(old.phase).toBe('limited');
      entry.suspend();
      if (mode === '다른 계정') accountId = turnId;
      if (mode === '다른 아이') childId = turnId;
      await entry.resume();
      const back = entry.getSnapshot();
      if (back.kind !== 'route') throw Error('home');
      const returning = entry.takeConversationReturn(back.visit);
      if (mode === '같은 계정') {
        expect(returning?.scope).toBe(scope);
        expect(returning?.returnIntent).toBeUndefined();
        expect(returning?.scope.ending).toMatchObject({ phase: 'limited', retryAt: 4000, conversationId });
      } else expect(returning).toBeUndefined();
      await jest.advanceTimersByTimeAsync(4000);
      old.onCheck();
    }
    expect(calls.mock.calls.filter(([url]) => url.endsWith('/end'))).toHaveLength(1);
    expect(options.onHome).not.toHaveBeenCalled();
    entry.stop();
  });

  it('종료 재확인을 기다리던 대화는 자정이 지나면 자동·수동 요청을 모두 막는다', async () => {
    const { flow, calls } = setup(async url => url.endsWith('/end')
      ? json({ data: closing }, 202, { 'Retry-After': '60' }) : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(60000);
    expect(flow.end.getSnapshot().phase).toBe('midnight');
    flow.end.getSnapshot().onCheck();
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it.each(['HTML', '다른 코드'])('종료 401 %s은 세션만 다시 확인하고 동일 계정으로 돌아와도 자동 전송하지 않는다', async reason => {
    const { options, calls } = setup(async url => {
      if (url.endsWith('/me')) return accountResponse(requestId);
      if (url.endsWith('/end')) return reason === 'HTML' ? new Response('<html/>', { status: 401 })
        : error(401, 'OTHER_ERROR');
      return json({ data }, 201);
    });
    const entry = createEntryController(options.client, () => 0);
    await entry.start();
    const first = entry.getSnapshot();
    if (first.kind !== 'route') throw Error('home');
    const scope = entry.getConversationScope(first.visit, home.child.childId, serviceDate);
    if (!scope) throw Error('scope');
    const flow = createConversationController({ ...options, scope, refreshEntry: entry.refresh,
      current: () => entry.isHomeVisitCurrent(first.visit) });
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    expect(flow.getSnapshot().phase).toBe('stopped');
    expect(calls.mock.calls.filter(([url]) => url.endsWith('/me'))).toHaveLength(2);
    const back = entry.getSnapshot();
    if (back.kind !== 'route') throw Error('home');
    expect(back.route).toBe('/home');
    const returning = entry.takeConversationReturn(back.visit);
    expect(returning?.scope).toBe(scope);
    const next = createConversationController({ ...options, scope, current: () => entry.isHomeVisitCurrent(back.visit) });
    await next.begin();
    await jest.advanceTimersByTimeAsync(30000);
    expect(next.end.getSnapshot().phase).toBe('unavailable');
    expect(next.getSnapshot()).toEqual({ phase: 'checking' });
    expect(calls.mock.calls.filter(([url]) => url.endsWith('/end'))).toHaveLength(1);
    entry.stop();
  });

  it('발화 복구 안내에서 마치기를 취소하면 원래 기한과 직접 확인 동작을 유지한다', async () => {
    const { options, calls } = setup(async url => url.endsWith('/resume') ? json({ data: resumed })
      : error(429, 'RATE_LIMITED', {}, { 'Retry-After': '4' }), conversationId);
    const flow = createConversationController(options);
    await flow.begin();
    await jest.advanceTimersByTimeAsync(1000);
    const active = flow.getSnapshot();
    if (active.phase !== 'active') throw Error('active');
    expect(active.recovery).toMatchObject({ dialog: 'limited', retryAt: 5000 });
    flow.end.getSnapshot().onOpen();
    await jest.advanceTimersByTimeAsync(4000);
    active.recovery?.onCheck();
    expect(calls).toHaveBeenCalledTimes(2);
    flow.end.getSnapshot().onCancel();
    const restored = flow.getSnapshot();
    if (restored.phase !== 'active') throw Error('active');
    expect(restored.recovery).toMatchObject({ dialog: 'limited', retryAt: 5000 });
    restored.recovery?.onCheck();
    await jest.advanceTimersByTimeAsync(0);
    expect(calls.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET']);
    flow.stop();
  });

  it('확정 종료 뒤 본문 대기 중 자정이 오면 늦은 종료 응답과 이전 확인 버튼을 무시한다', async () => {
    const { promise, resolve } = pendingResponse();
    const { flow, options, calls } = setup(async url => url.endsWith('/end') ? promise : json({ data }, 201));
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(60000);
    expect(calls.mock.calls[1][1].signal?.aborted).toBe(true);
    resolve(json({ data: ended }));
    await jest.advanceTimersByTimeAsync(0);
    expect(options.onHome).not.toHaveBeenCalled();
    expect(flow.end.getSnapshot().phase).toBe('midnight');
    flow.end.getSnapshot().onHome();
    expect(options.onHome).toHaveBeenCalledTimes(1);
  });

  it.each(['같은 계정', '자정', '다른 계정'])('401 안내 후 %s 복귀 시 이전 로그인 버튼이 새 문맥을 폐기하지 않는다', async mode => {
    let accountId = requestId;
    const { options, calls } = setup(async url => {
      if (url.endsWith('/me')) return accountResponse(accountId);
      if (url.endsWith('/end')) return error(401, 'AUTHENTICATION_REQUIRED');
      return json({ data }, 201);
    });
    const entry = createEntryController(options.client, () => 0);
    await entry.start();
    const first = entry.getSnapshot();
    if (first.kind !== 'route') throw Error('home');
    const scope = entry.getConversationScope(first.visit, home.child.childId, serviceDate);
    if (!scope) throw Error('scope');
    const flow = createConversationController({ ...options, scope, current: () => entry.isHomeVisitCurrent(first.visit) });
    await flow.begin();
    confirm(flow);
    await jest.advanceTimersByTimeAsync(0);
    const previous = flow.end.getSnapshot();
    expect(previous.phase).toBe('expired');
    entry.suspend();
    if (mode === '다른 계정') accountId = turnId;
    if (mode === '자정') await jest.advanceTimersByTimeAsync(60000);
    await entry.resume();
    const back = entry.getSnapshot();
    if (back.kind !== 'route') throw Error('home');
    const returning = entry.takeConversationReturn(back.visit);
    const context = options.client.captureCurrentContext();
    if (mode === '다른 계정') expect(returning).toBeUndefined();
    else {
      expect(returning?.scope).toBe(scope);
      const next = createConversationController({ ...options, scope, current: () => entry.isHomeVisitCurrent(back.visit) });
      await next.begin();
      expect(next.getSnapshot()).toEqual({ phase: 'checking' });
      expect(next.end.getSnapshot().phase).toBe(mode === '자정' ? 'midnight' : 'unavailable');
      next.end.getSnapshot().onLogin();
    }
    previous.onLogin();
    await jest.advanceTimersByTimeAsync(1000);
    expect(options.client.isCurrentContext(context)).toBe(true);
    expect(entry.getSnapshot()).toMatchObject({ route: '/home', visit: back.visit });
    expect(calls.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(2);
    entry.stop();
  });

  it('확인창에서 자정이 되면 대화와 확인 권한을 모두 제거한다', async () => {
    const { flow, calls } = setup(async () => json({ data }, 201));
    await flow.begin();
    flow.end.getSnapshot().onOpen();
    const old = flow.end.getSnapshot();
    jest.advanceTimersByTime(60000);
    old.onConfirm();
    old.onCancel();
    expect(flow.end.getSnapshot().phase).toBe('midnight');
    expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
    expect(calls).toHaveBeenCalledTimes(1);
  });
});

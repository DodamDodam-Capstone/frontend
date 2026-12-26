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
  const { flow, calls, options } = setup(async url => url.endsWith('/resume') ? json({ data: resumed })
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
  expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: 'CLOSING' });
  expect(flow.accepts(conversationId, turnId)).toBe(false);
  receivers.forEach(stop => expect(stop).toHaveBeenCalledTimes(1));
  expect(options.onHome).toHaveBeenCalledTimes(1);
  expect(calls).toHaveBeenCalledTimes(2);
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

it.each([0, 250, 700, 2000])('수동 확인 팝업을 닫고 아이 문장을 실제로 %ims 표시한 만큼만 답변 대기에서 뺀다', async elapsed => {
  const play = jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  const child = { ...turn, childTextVisibility: 'VISIBLE', childText: '이전 문장' };
  const { flow, calls } = setup(async url => url.endsWith('/resume') ? json({ data: resumed })
    : url.endsWith('/audio') ? audioResponse() : json({ data: { turn: child } }), conversationId);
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
  const flow = createConversationController({ ...options, devMock: true });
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
  const flow = createConversationController({ ...options, devMock: true });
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
  const flow = createConversationController({ ...options, devMock: true, refreshEntry });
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
    ? json({ data: { ...resumed, turns: [child] } }) : blocked, conversationId);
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
  const flow = createConversationController({ ...options, devMock: true });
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
  const flow = createConversationController({ ...options, devMock: true });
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
  const first = createConversationController({ ...options, devMock: true });
  await first.begin();
  await jest.advanceTimersByTimeAsync(1000);
  first.stop();
  const next = createConversationController({ ...options, devMock: true });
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

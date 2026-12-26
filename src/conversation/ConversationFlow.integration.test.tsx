import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, AppState, BackHandler, Platform, StyleSheet, type AppStateStatus } from 'react-native';

import App from '../../App';
import type { ExampleRequest, ExampleTransport } from '../api/exampleTransport';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import * as player from './reply/replyPlayer';

jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: async () => 'true' },
}));

jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});

const originalAppState = AppState.currentState;
const greeting = '별이야, 오늘 만나서 반가워!';
const resumeHint = '우리 이야기 이어서 해볼까?';
const now = '2026-12-21T12:00:00+09:00';
const home = `/children/${MOCK_CHILD_ID}/home`;
const start = `/children/${MOCK_CHILD_ID}/conversations`;
const conversationId = '33333333-3333-4333-8333-333333333333';
const resume = `${start}/${conversationId}/resume`;
const requestId = '55555555-5555-4555-8555-555555555555';
const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL', 'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);

beforeEach(() => {
  Object.assign(AppState, { currentState: 'active' });
  jest.useFakeTimers({ now: Date.parse(now) });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
});

afterEach(() => {
  Object.assign(AppState, { currentState: originalAppState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers,
  } });
}

function error(status: number, code: string, extra = {}, headers = {}) {
  return json(status, { error: { code, message: 'fixture', requestId, fields: [], ...extra } }, headers);
}

function started(status: 200 | 201) {
  return json(status, { data: {
    conversationId, status: 'ACTIVE', startedAt: now, serviceDate: now.slice(0, 10), scheduledEndAt: '2026-12-22T00:00:00+09:00',
  } }, status === 201 ? { Location: '/api/v1' + start + '/' + conversationId } : {});
}

function pending() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

// 실제 App과 공통 client를 통과한다. 지정한 응답만 바꾸고 나머지는 DEV Mock에 맡긴다.
function server(reply?: (request: ExampleRequest, handle: ExampleTransport) => Response | Promise<Response> | undefined) {
  const handler = mockApi.registerExampleHandlers('childRegistered');
  const requests: ExampleRequest[] = [];
  const transport: ExampleTransport = async request => {
    requests.push(request);
    return reply?.(request, handler) ?? handler(request);
  };
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(transport);
  return {
    calls: (path: string) => requests.filter(request => request.path === path),
    conversationCalls: () => requests.filter(request => request.path.includes('/conversations')),
    posts: () => requests.filter(request => request.method === 'POST').map(request => request.path),
  };
}

function expectResumeGreeting(text = greeting) {
  const history = within(screen.getByTestId('conversation-history'));
  const first = history.getAllByLabelText(/^(도담이|아이), /)[0];
  expect(first).toBe(history.getByLabelText('도담이, ' + text));
  expect(screen.getAllByText(text, { includeHiddenElements: true })).toHaveLength(1);
}

async function enter() {
  await render(<App />);
  await userEvent.setup().press(screen.getByRole('button', { name: '진입' }));
}

async function tap(name: string | RegExp) {
  await userEvent.setup().press(await screen.findByRole('button', { name }));
}

test.each(['development', 'test', 'production'])('%s real에서는 대화 화면 대신 기존 목적지만 열고 대화 API를 호출하지 않는다', async env => {
  process.env.EXPO_PUBLIC_APP_ENV = env;
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'walkthrough';
  const handlers = jest.spyOn(mockApi, 'registerExampleHandlers');
  const fetch = jest.mocked(globalThis.fetch).mockImplementation(async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/v1/auth/csrf') return json(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' });
    if (path === '/api/v1/auth/me') return json(200, { data: {
      accountId: '11111111-1111-4111-8111-111111111111', childId: MOCK_CHILD_ID,
      email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
    } });
    if (path === '/api/v1' + home) return json(200, { data: createHomeFixture({ serverTime: now }) });
    throw new Error('Unexpected request');
  });
  await enter();
  await tap('대화하기');
  expect(screen.getByText('대화 화면을 준비하고 있어요.')).toBeVisible();
  expect(handlers).not.toHaveBeenCalled();
  expect(fetch.mock.calls.map(([url, init]) => [init?.method, new URL(String(url)).pathname]))
    .toEqual([['GET', '/api/v1/auth/csrf'], ['GET', '/api/v1/auth/me'], ['GET', '/api/v1' + home]]);
});

test('test mock에서도 이어하기는 기존 임시 목적지를 유지한다', async () => {
  process.env.EXPO_PUBLIC_APP_ENV = 'test';
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'delayed';
  const api = server(({ path }) => path === home
    ? json(200, { data: createHomeFixture({ activeConversationId: conversationId }) }) : undefined);
  await enter();
  await tap('이어하기');
  expect(screen.getByText('대화 화면을 준비하고 있어요.')).toBeVisible();
  expect(api.posts()).toEqual([]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('DEV Mock에서 대화하기 연타는 한 번만 시작하고 홈 복귀 후 같은 대화를 본문 없이 이어간다', async () => {
  let createdId: string | undefined;
  const api = server(async (request, standard) => {
    const response = await standard(request);
    if (request.path === start) createdId = (await response.clone().json()).data.conversationId;
    return response;
  });
  await enter();
  const button = await screen.findByRole('button', { name: '대화하기' });
  // 이동 직전의 같은 버튼에 연속으로 도착한 이벤트를 재현한다.
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(api.posts()).toEqual([start]);
  const body = JSON.parse(String(api.calls(start)[0].body));
  expect(body).toEqual({ clientRequestId: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i) });
  expect(await screen.findAllByText('별이야, 오늘 만나서 반가워!', { includeHiddenElements: true })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '이야기 마치기' })).toBeDisabled();
  expect(screen.queryByTestId('conversation-closing-panel', { includeHiddenElements: true })).toBeNull();
  await tap('홈으로');
  expect(screen.queryByTestId('conversation-closing-panel', { includeHiddenElements: true })).toBeNull();
  await tap('이어하기');
  expect(api.calls(home)).toHaveLength(2);
  expect(createdId).toBeDefined();
  const continued = `${start}/${createdId}/resume`;
  expect(api.posts()).toEqual([start, continued]);
  expect(api.calls(continued)[0]).not.toHaveProperty('body');
  expect(await screen.findByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '홈으로' })).toBeEnabled();
  expectResumeGreeting();
  expect(screen.getByText(resumeHint)).toBeVisible();
  expect(screen.getByTestId('conversation-tail')).toBeOnTheScreen();
  expect(within(screen.getByTestId('conversation-panel')).queryByText(resumeHint, { includeHiddenElements: true })).toBeNull();
  await tap('홈으로');
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.calls(home)).toHaveLength(3);
  expect(api.posts()).toEqual([start, continued]);
  await tap('이어하기');
  expectResumeGreeting();
  expect(screen.getByText(resumeHint)).toBeVisible();
  expect(api.posts()).toEqual([start, continued, continued]);
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('응답 유실 후 빈 홈을 확인하고 별도로 다시 시도할 때만 같은 키를 전송한다', async () => {
  let attempts = 0;
  const api = server(({ path }) => {
    if (path === start && ++attempts === 1) return Promise.reject(new TypeError('offline'));
  });
  await enter();
  await tap('대화하기');
  expect(api.posts()).toEqual([start]);
  expect(api.calls(home)).toHaveLength(1);
  await tap('다시 확인');
  expect(api.calls(home)).toHaveLength(2);
  expect(api.calls(home)[1].method).toBe('GET');
  expect(screen.getByRole('header', { name: '지금은 이어갈 이야기가 없어요' })).toBeVisible();
  expect(screen.getByRole('button', { name: '홈으로' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(5000); });
  expect(api.posts()).toEqual([start]);
  expect(api.calls(home)).toHaveLength(2);
  await tap('다시 시도');
  expect(api.posts()).toEqual([start, start]);
  expect(api.calls(start)[1].body).toBe(api.calls(start)[0].body);
  expect(await screen.findByLabelText('도담이, 별이야, 오늘 만나서 반가워!')).toBeVisible();
  expect(screen.queryByText(resumeHint)).toBeNull();
});

test('Android 뒤로 가기 후 홈에서 로그아웃하면 늦은 시작 성공이 대화를 되살리지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const held = pending();
  const api = server(({ path }) => path === start ? held.promise : undefined);
  await enter();
  await tap('대화하기');
  expect(api.posts()).toEqual([start]);
  expect(back.mock.lastCall?.[0]).toBe('hardwareBackPress');
  await act(() => { expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
  await tap('로그아웃');
  expect(api.calls(home)).toHaveLength(2);
  expect(api.posts()).toEqual([start]);
  await act(() => held.resolve(started(201)));
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText(/별이/)).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([start, '/auth/logout']);
});

function restored() {
  const first = {
    turnId: '66666666-6666-4666-8666-666666666666', status: 'SUCCEEDED', sequence: 1,
    childText: '첫 질문', childTextVisibility: 'VISIBLE', replyText: '숨긴 답변', replyTextVisibility: 'OMITTED',
  };
  const second = {
    turnId: '77777777-7777-4777-8777-777777777777', status: 'SUCCEEDED', sequence: 2,
    childText: '서버 대체문', childTextVisibility: 'REDACTED', replyText: '둘째 답변', replyTextVisibility: 'VISIBLE',
  };
  return json(200, { data: {
    conversationId, serviceDate: now.slice(0, 10), status: 'ACTIVE', processingTurnId: null, turns: [second, first],
  } });
}

test('시작 409는 충돌한 ID로 복원하고, 복원 실패 후 직접 재시도해도 시작을 반복하지 않는다', async () => {
  let failed = false;
  const api = server(({ path }) => {
    if (path === start) return error(409, 'ACTIVE_CONVERSATION_EXISTS', { activeConversationId: conversationId });
    if (path !== resume) return;
    if (failed) return restored();
    failed = true;
    return Promise.reject(new TypeError('offline'));
  });
  await enter();
  await tap('대화하기');
  expect(api.posts()).toEqual([start, resume]);
  expect(screen.queryByText(/별이/)).not.toBeOnTheScreen();
  await tap('다시 불러오기');
  expect(api.posts()).toEqual([start, resume, resume]);
  expect(player.playGreeting).not.toHaveBeenCalled();
  for (const request of api.calls(resume)) expect(request).not.toHaveProperty('body');
  const messages = await screen.findAllByText(/첫 질문|서버 대체문|둘째 답변/);
  expect(messages).toHaveLength(3);
  expect(messages[0]).toHaveTextContent('첫 질문');
  expect(messages[1]).toHaveTextContent('서버 대체문');
  expect(messages[2]).toHaveTextContent('둘째 답변');
  expect(screen.getByLabelText('아이, 서버 대체문')).toBeVisible();
  expectResumeGreeting();
  expect(screen.queryByText(/숨긴/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText(/숨긴/, { includeHiddenElements: true })).not.toBeOnTheScreen();
});

test('이어하기에서 생략된 아이 원문은 숨기고 도담이의 서버 대체문만 표시한다', async () => {
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: null,
      turns: [{
        turnId: '66666666-6666-4666-8666-666666666666', status: 'SUCCEEDED', sequence: 1,
        childText: '숨긴 원문', childTextVisibility: 'OMITTED',
        replyText: '서버 대체문', replyTextVisibility: 'REDACTED',
      }],
    } });
  });
  await enter();
  await tap('이어하기');
  expect(await screen.findByLabelText('도담이, 서버 대체문')).toBeVisible();
  expect(screen.getByText('서버 대체문')).toBeVisible();
  expect(screen.queryByText(/숨긴 원문/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText(/숨긴 원문/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([resume]);
});

function observeAppState() {
  const listeners = new Set<(value: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (status: AppStateStatus) => act(() => {
    Object.assign(AppState, { currentState: status });
    for (const listener of [...listeners]) listener(status);
  });
}

test.each(['계정', '아이', '대화', '날짜', '이용 종료', '활성 없음', '기존 기한 경과', '401'])(
  '복귀 시 %s 조건이 달라지면 이전 대화를 복원하거나 새로 시작하지 않는다', async reason => {
    const change = observeAppState();
    let returning = false;
    const api = server(({ path }) => {
      if (path === start) return started(201);
      if (!returning) return;
      const childId = reason === '아이' ? requestId : MOCK_CHILD_ID;
      if (path === '/auth/me' && reason === '401') return error(401, 'AUTHENTICATION_REQUIRED');
      if (path === '/auth/me') return json(200, { data: {
        accountId: reason === '계정' ? requestId : '11111111-1111-4111-8111-111111111111',
        childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
      } });
      if (path.endsWith('/home')) return json(200, { data: createHomeFixture({
        childId, serverTime: reason === '날짜' ? '2026-12-22T12:00:00+09:00' : now,
        activeConversationId: reason === '활성 없음' ? null : reason === '대화' ? requestId : conversationId,
        closing: reason === '이용 종료',
      }) });
    });
    await enter();
    await tap('대화하기');
    expect(screen.getByText(greeting)).toBeVisible();
    await change('background');
    returning = true;
    if (reason === '기존 기한 경과') jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 12 * 3600_000);
    await change('active');
    if (reason === '401') expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
    else expect(await screen.findByRole('button', { name: '보호자 모드' })).toBeEnabled();
    expect(screen.queryByTestId('conversation-panel', { includeHiddenElements: true })).toBeNull();
    expect(api.posts()).toEqual([start]);
  },
);

test.each(['조회 오류', '조회 제한', '복원 오류'])('%s 뒤 홈 재시도나 재진입에 자동 복원을 반복하지 않는다', async failure => {
  const change = observeAppState();
  let reads = 0;
  let resumes = 0;
  const api = server(({ path }) => {
    if (path === home) {
      if (++reads === 2 && failure === '조회 오류') throw new TypeError('offline');
      if (reads === 2 && failure === '조회 제한') return error(429, 'RATE_LIMITED', {}, { 'Retry-After': '3' });
      return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    }
    if (path === resume) return ++resumes === 1 ? restored() : error(503, 'SERVICE_UNAVAILABLE');
  });
  await enter();
  expect(api.posts()).toEqual([]);
  await tap('이어하기');
  expect(screen.getByText('첫 질문')).toBeVisible();
  await change('background');
  await change('active');
  expect(screen.queryByText('첫 질문', { includeHiddenElements: true })).toBeNull();
  if (failure === '복원 오류') {
    expect(await screen.findByRole('button', { name: '다시 불러오기' })).toBeEnabled();
  } else {
    await act(() => { jest.advanceTimersByTime(4000); });
    expect(api.calls(home)).toHaveLength(2);
    await tap('다시 시도하기');
  }
  await change('background');
  await change('active');
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.posts()).toEqual(failure === '복원 오류' ? [resume, resume] : [resume]);
});

test('이미 발화한 대화에 복귀하면 최신 기록만 사용하고 처리 중에는 입력을 잠근다', async () => {
  const change = observeAppState();
  let returning = false;
  const lookup = start + '/' + conversationId + '/turns/' + requestId;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === lookup) return json(200, { data: { turn: {
      turnId: requestId, sequence: 1, status: 'SUCCEEDED', childTextVisibility: 'OMITTED', childText: null,
      replyTextVisibility: 'VISIBLE', replyText: '복원 뒤 완성된 답변',
    }, audio: null } });
    if (path === resume) return returning ? json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: requestId,
      turns: [{ turnId: requestId, sequence: 1, status: 'PROCESSING' }],
    } }) : restored();
  });
  await enter();
  await change('background');
  await change('active');
  expect(api.conversationCalls()).toEqual([]);
  await tap('이어하기');
  expect(screen.getByText('첫 질문')).toBeVisible();
  returning = true;
  await change('background');
  expect(screen.queryByText('첫 질문', { includeHiddenElements: true })).toBeNull();
  await change('active');
  expect(await screen.findByRole('button', { name: '생각하는 중' })).toBeDisabled();
  expectResumeGreeting();
  expect(screen.queryByText(/첫 질문|둘째 답변/, { includeHiddenElements: true })).toBeNull();
  expect(api.conversationCalls()).toEqual([{ method: 'POST', path: resume }, { method: 'POST', path: resume }]);
  // 로컬 녹음이나 요청 키가 없어도 복원한 processingTurnId로만 상태를 확인한다.
  await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
  expect(screen.getAllByLabelText('도담이, 복원 뒤 완성된 답변')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
  expect(api.conversationCalls()).toEqual([
    { method: 'POST', path: resume }, { method: 'POST', path: resume }, { method: 'GET', path: lookup },
  ]);
});

test('새 홈에서 이용 시간이 늘어나도 원래 기한을 넘긴 복원 응답은 표시하지 않는다', async () => {
  const change = observeAppState();
  const held = pending();
  let returning = false;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({
      activeConversationId: conversationId, serverTime: returning ? now : '2026-12-21T23:59:56+09:00',
    }) });
    if (path === resume) return returning ? held.promise : restored();
  });
  await enter();
  await tap('이어하기');
  expect(screen.getByText('첫 질문')).toBeVisible();
  returning = true;
  await change('background');
  await change('active');
  expect(api.posts()).toEqual([resume, resume]);
  await act(async () => { await jest.advanceTimersByTimeAsync(4000); });
  await act(() => held.resolve(restored()));
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(screen.queryByText('첫 질문', { includeHiddenElements: true })).toBeNull();
  expect(api.posts()).toEqual([resume, resume]);
});

test('복원 중 앱을 떠나고 인증이 만료되면 이전 대화의 지연 응답을 표시하지 않는다', async () => {
  const change = observeAppState();
  const held = pending();
  let expired = false;
  const api = server(({ path }) => {
    if (path === '/auth/me' && expired) return error(401, 'AUTHENTICATION_REQUIRED');
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return held.promise;
  });
  await enter();
  await tap('이어하기');
  expect(api.posts()).toEqual([resume]);
  await change('background');
  expired = true;
  await change('active');
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  await act(() => held.resolve(restored()));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText(/첫 질문|서버 대체문|둘째 답변|숨긴|오늘 만나서 반가워/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([resume]);
});

test('제한이 풀린 뒤 직접 다시 시도하면 같은 시작 키로 200을 받고 자동으로 요청하지 않는다', async () => {
  let limited = true;
  const api = server(({ path }) => {
    if (path === resume) return restored();
    if (path !== start) return;
    if (!limited) return started(200);
    limited = false;
    return error(429, 'RATE_LIMITED', {}, { 'Retry-After': '7' });
  });
  await enter();
  await tap('대화하기');
  expect(await screen.findByRole('button', { name: /초 후 다시 확인/ })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(8000); });
  expect(api.posts()).toEqual([start]);
  await tap('다시 확인');
  expect(api.posts()).toEqual([start, start, resume]);
  expect(api.calls(resume)[0]).not.toHaveProperty('body');
  expect(api.calls(start)[0].body).toBeDefined();
  expect(api.calls(start)[1].body).toBe(api.calls(start)[0].body);
  expect(await screen.findByLabelText('도담이, 둘째 답변')).toBeVisible();
  expect(screen.getByText('첫 질문')).toBeVisible();
  expectResumeGreeting();
  expect(screen.queryByText(resumeHint, { includeHiddenElements: true })).toBeNull();
});

test('계정 확인 대기 중에는 홈과 대화 내용을 노출하지 않고 시작하지 않는다', async () => {
  const held = pending();
  const api = server(({ path }) => path === '/auth/me' ? held.promise : undefined);
  await enter();
  expect(api.calls('/auth/me')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /대화하기|이어하기/ })).not.toBeOnTheScreen();
  expect(screen.queryByText(/별이|함께한 시간/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(api.calls(home)).toHaveLength(0);
  await act(() => held.resolve(error(401, 'AUTHENTICATION_REQUIRED')));
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(api.posts()).toEqual([]);
});

test('진행 중 발화를 복원하면 해당 ID만 조회하고 홈 이탈 후에는 조회·재생·종료를 호출하지 않는다', async () => {
  const turnId = '88888888-8888-4888-8888-888888888888';
  const lookup = start + '/' + conversationId + '/turns/' + turnId;
  const api = server(({ path }) => {
    if (path === lookup) return json(200, { data: { turn: { turnId, sequence: 1, status: 'PROCESSING' } } });
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: turnId,
      turns: [{ turnId, sequence: 1, status: 'PROCESSING' }],
    } });
  });
  await enter();
  await tap('도담이 캐릭터로 이어하기');
  expect(await screen.findByRole('button', { name: '생각하는 중' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '눌러서 말하기' })).not.toBeOnTheScreen();
  expect(screen.queryByText(resumeHint)).toBeNull();
  expect(screen.getByRole('button', { name: '이야기 마치기' })).toBeDisabled();
  expectResumeGreeting();
  await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
  expect(api.calls(lookup)).toHaveLength(5);
  expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
  await tap('홈으로');
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
  expect(api.conversationCalls()).toEqual([
    { method: 'POST', path: resume }, ...Array(5).fill({ method: 'GET', path: lookup }),
  ]);
  expect(player.playGreeting).not.toHaveBeenCalled();
  expect(api.calls(home)).toHaveLength(2);
});

test('시작 결과를 잃은 뒤 직접 확인하면 홈에 남은 ACTIVE 하나만 복원한다', async () => {
  let activeId: string | undefined;
  const api = server(async (request, standard) => {
    const response = await standard(request);
    if (request.path !== start) return response;
    activeId = (await response.json()).data.conversationId;
    throw new TypeError('Response lost');
  });
  await enter();
  await tap('대화하기');
  expect(await screen.findByRole('header', { name: '시작했는지 확인하지 못했어요' })).toBeVisible();
  expect(activeId).toBeDefined();
  expect(api.posts()).toEqual([start]);
  expect(api.calls(home)).toHaveLength(1);
  await tap('다시 확인');
  expect(await screen.findByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  expect(api.calls(home)).toHaveLength(2);
  expect(api.posts()).toEqual([start, `${start}/${activeId}/resume`]);
  expectResumeGreeting();
});

test('복원 요청의 401은 이전 내용을 가리고 재전송 없이 로그인으로 이동한다', async () => {
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return error(401, 'AUTHENTICATION_REQUIRED');
  });
  await enter();
  await tap('이어하기');
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText(/오늘의 이야기|함께한 시간|다시 불러오기|오늘 만나서 반가워/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([resume]);
});

test('복원 중 종료 처리 응답은 홈을 갱신하고 이어하기와 새 대화를 모두 막는다', async () => {
  const motion = holdEntrance();
  let closing = false;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId, closing }) });
    if (path === resume) {
      closing = true;
      return error(409, 'CONVERSATION_CLOSING');
    }
  });
  await enter();
  await tap('이어하기');
  expect(await screen.findByText('대화를 마무리하고 있어요.')).toBeVisible();
  expect(motion.directions).not.toContain(0);
  expect(screen.queryByRole('button', { name: /^(대화하기|이어하기)$/ })).not.toBeOnTheScreen();
  expect(api.calls(home)).toHaveLength(2);
  expect(api.posts()).toEqual([resume]);
});

test('다른 계정의 아이로 복귀한 뒤 이전 복원의 401이 새 세션을 만료시키지 않는다', async () => {
  const change = observeAppState();
  const held = pending();
  const childId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let switched = false;
  const api = server(({ path }) => {
    if (path === '/auth/me' && switched) return json(200, { data: {
      accountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', childId,
      email: 'second@example.com', guardianUnlockedUntil: null, hasPin: false,
    } });
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return held.promise;
    if (path === `/children/${childId}/home`) return json(200, { data: createHomeFixture({ childId }) });
  });
  await enter();
  await tap('이어하기');
  expect(api.posts()).toEqual([resume]);
  await change('background');
  switched = true;
  await change('active');
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(api.calls(`/children/${childId}/home`)).toHaveLength(1);
  await act(() => held.resolve(error(401, 'AUTHENTICATION_REQUIRED')));
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([resume]);
});

test('마지막 발화 양쪽이 OMITTED이면 이전 답변은 오른쪽 내역에만 남고 왼쪽 말풍선에 복제되지 않는다', async () => {
  const reply = '앞선 차례의 답변';
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: null,
      turns: [
        {
          turnId: '66666666-6666-4666-8666-666666666666', status: 'SUCCEEDED', sequence: 1,
          childText: null, childTextVisibility: 'OMITTED', replyText: reply, replyTextVisibility: 'VISIBLE',
        },
        {
          turnId: '77777777-7777-4777-8777-777777777777', status: 'SUCCEEDED', sequence: 2,
          childText: null, childTextVisibility: 'OMITTED', replyText: null, replyTextVisibility: 'OMITTED',
        },
      ],
    } });
  });
  await enter();
  await tap('이어하기');
  const historyReply = await screen.findByLabelText('도담이, ' + reply);
  expect(screen.getByTestId('conversation-history')).toContainElement(historyReply);
  expect(historyReply).toHaveTextContent(reply);
  expectResumeGreeting();
  // 왼쪽 말풍선은 접근성 트리에서 숨겨져 있어 숨긴 요소까지 포함해 중복 표시를 검사한다.
  expect(screen.getAllByText(reply, { includeHiddenElements: true })).toHaveLength(1);
  expect(api.posts()).toEqual([resume]);
});

// 네이티브 드라이버의 완료 시점만 정지한다. 서버 요청과 화면 전환은 실제 App에서 실행한다.
function holdEntrance() {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const timing = Animated.timing;
  const stop = jest.fn();
  const finish: (() => void)[] = [];
  const directions: unknown[] = [];
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    if (config.duration !== 350) return timing(value, config);
    expect(config.useNativeDriver).toBe(true);
    directions.push(config.toValue);
    return {
      start: callback => finish.push(() => callback?.({ finished: true })),
      stop, reset: jest.fn(),
    };
  });
  return { finish, stop, directions };
}

test('진입 전환 중 바로 완료된 발화는 패널이 열린 뒤부터 아이 문장을 700ms 먼저 보여 주고 완료 기록은 즉시 복원한다', async () => {
  const motion = holdEntrance();
  const play = jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  const previous = {
    turnId: '77777777-7777-4777-8777-777777777777', sequence: 1, status: 'SUCCEEDED',
    childText: '먼저 한 이야기', childTextVisibility: 'VISIBLE', replyText: '이전 답변', replyTextVisibility: 'VISIBLE',
  };
  const turnId = '88888888-8888-4888-8888-888888888888';
  const lookup = start + '/' + conversationId + '/turns/' + turnId;
  const childText = '구름이 보여.';
  const replyText = '하얀 구름이구나!';
  const child = { turnId, sequence: 2, status: 'PROCESSING', childTextVisibility: 'VISIBLE', childText };
  const final = { ...child, status: 'SUCCEEDED', replyTextVisibility: 'VISIBLE', replyText };
  const hidden = { includeHiddenElements: true };
  let visits = 0;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) {
      visits++;
      const turn = visits === 1 ? { turnId, sequence: 2, status: 'PROCESSING' } : visits === 2 ? child : final;
      return json(200, { data: {
        conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: visits < 3 ? turnId : null,
        turns: [previous, turn],
      } });
    }
    if (path === lookup) return json(200, { data: { turn: final, audio: {
      url: '/api/v1' + lookup + '/audio', contentType: 'audio/mp4', expiresAt: new Date(Date.now() + 60000).toISOString(),
    } } });
    if (path === lookup + '/audio') return new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/mp4' } });
  });
  const advance = async (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  await enter();
  await tap('이어하기');
  await act(() => motion.finish[0]());
  expect(screen.getByLabelText('도담이, ' + previous.replyText)).toBeVisible();
  // 홈에서 첫 자동 조회 시각이 지난다. 다시 들어가면 같은 발화의 상태를 즉시 확인한다.
  await tap('홈으로');
  await act(() => motion.finish[1]());
  await advance(1500);
  expect(api.calls(lookup)).toHaveLength(0);
  await tap('이어하기');
  await advance(350);
  expect(screen.queryByText(childText, hidden)).not.toBeOnTheScreen();
  expect(screen.queryByText(replyText, hidden)).not.toBeOnTheScreen();
  expect(api.calls(lookup + '/audio')).toHaveLength(0);
  await act(() => motion.finish[2]());
  expect(api.calls(lookup)).toHaveLength(1);
  expect(screen.getByLabelText('아이, ' + childText)).toBeVisible();
  expect(screen.getByLabelText('도담이, ' + previous.replyText)).toBeVisible();
  expect(screen.queryByText(replyText, hidden)).not.toBeOnTheScreen();
  await advance(699);
  expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
  expect(screen.queryByText(replyText, hidden)).not.toBeOnTheScreen();
  expect(api.calls(lookup + '/audio')).toHaveLength(0);
  expect(play).not.toHaveBeenCalled();
  await advance(1);
  expect(screen.getAllByText(replyText, hidden)).toHaveLength(2);
  expect(api.calls(lookup + '/audio')).toHaveLength(1);
  expect(play).toHaveBeenCalledTimes(1);
  await tap('홈으로');
  await act(() => motion.finish[3]());
  await tap('이어하기');
  await act(() => motion.finish[4]());
  expect(screen.getByLabelText('아이, ' + childText)).toBeVisible();
  expect(screen.getByLabelText('도담이, ' + replyText)).toBeVisible();
  expect(screen.getByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  await advance(3000);
  expect(api.conversationCalls().map(request => request.path)).toEqual([resume, resume, lookup, lookup + '/audio', resume]);
  expect(play).toHaveBeenCalledTimes(1);
  expect(player.playGreeting).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test.each<[string, boolean]>([
  ['첫 마운트 전 비활성', false], ['시작 응답 전 비활성', false], ['전환 중 비활성', false],
  ['전환 후 비활성', true], ['비활성 중 준비 후 다시 표시', true],
])('iPad %s 상태에서 보호막 밖에 표시한 대화만 복원한다', async (step, seen) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const change = observeAppState();
  const motion = holdEntrance();
  const held = pending();
  let returning = false;
  const api = server(({ path }) => {
    if (path === start) return held.promise;
    if (path === home && returning) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return restored();
  });
  await enter();
  if (step === '첫 마운트 전 비활성') await change('inactive');
  await tap('대화하기');
  if (step === '시작 응답 전 비활성') {
    await act(() => motion.finish[0]());
    await change('inactive');
  }
  await act(() => held.resolve(started(201)));
  if (step === '전환 중 비활성' || step === '비활성 중 준비 후 다시 표시') await change('inactive');
  if (step !== '시작 응답 전 비활성') await act(() => motion.finish[0]());
  if (step === '비활성 중 준비 후 다시 표시') await change('active');
  if (seen) {
    expect(screen.getByText(greeting)).toBeVisible();
    await change('inactive');
  }
  expect(api.posts()).toEqual([start]);
  returning = true;
  await change('background');
  await change('active');
  expect(api.calls(home)).toHaveLength(2);
  expect(api.posts()).toEqual(seen ? [start, resume] : [start]);
  expect(player.playGreeting).toHaveBeenCalledTimes(step === '전환 후 비활성' ? 1 : 0);
  if (!seen) expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
});

test.each(['진입 중', '홈으로', 'Android 뒤로'])('%s 전환 중 앱을 떠나면 홈만 복구한다', async exit => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const change = observeAppState();
  const motion = holdEntrance();
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const api = server();
  await enter();
  await tap('대화하기');
  if (exit !== '진입 중') {
    await act(() => motion.finish[0]());
    expect(screen.getByText(greeting)).toBeVisible();
    if (exit === '홈으로') await tap('홈으로');
    else await act(() => { expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
    expect(motion.directions).toEqual([1, 0]);
  }
  await change('background');
  await act(() => motion.finish[motion.finish.length - 1]());
  await change('active');
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.posts()).toEqual([start]);
});

test('홈 버튼 연타 중에도 시작은 즉시 한 번만 요청하고 빠른 응답은 350ms 후 대기 없이 표시한다', async () => {
  const motion = holdEntrance();
  const api = server(({ path }) => path === start ? started(201) : undefined);
  await enter();
  const button = await screen.findByRole('button', { name: '대화하기' });
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(api.posts()).toEqual([start]);
  expect(motion.finish).toHaveLength(1);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
  expect(screen.queryByText(/별이야/, { includeHiddenElements: true })).toBeNull();
  await act(() => motion.finish[0]());
  expect(screen.getByText('별이야, 오늘 만나서 반가워!')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test('느린 시작은 전환 후에만 홈으로 돌아가고 연타와 늦은 201에도 한 번만 갱신한다', async () => {
  const motion = holdEntrance();
  const held = pending();
  const api = server(({ path }) => path === start ? held.promise : undefined);
  await enter();
  await tap('대화하기');
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  await act(() => motion.finish[0]());
  expect(screen.getByRole('progressbar', { name: '이야기를 준비하고 있어요' })).toBeBusy();
  const button = screen.getByRole('button', { name: '홈으로' });
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(motion.directions).toEqual([1, 0]);
  expect(screen.queryByRole('button')).toBeNull();
  await act(() => held.resolve(started(201)));
  await act(() => motion.finish[1]());
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(screen.queryByText(greeting, { includeHiddenElements: true })).toBeNull();
  expect(api.calls(home)).toHaveLength(2);
  expect(api.posts()).toEqual([start]);
});

test('Android 시작 재시도 대기에서 홈으로 돌아오면 대화 패널과 복귀 패널을 차례로 제거한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const motion = holdEntrance();
  const held = pending();
  let attempts = 0;
  const api = server(({ path }) => {
    if (path !== start) return;
    if (++attempts === 1) throw new TypeError('offline');
    return held.promise;
  });
  await enter();
  await tap('대화하기');
  await act(() => motion.finish[0]());
  const hidden = { includeHiddenElements: true };
  const panel = screen.getByTestId('conversation-panel', hidden);
  const parent = panel.parent;
  expect(parent).toHaveProp('collapsable', false);
  await tap('다시 확인');
  await tap('다시 시도');
  expect(screen.getByRole('progressbar', { name: '이야기를 준비하고 있어요' })).toBeBusy();
  expect(screen.getByTestId('conversation-panel').parent).toBe(parent);
  expect(parent).toHaveProp('collapsable', false);
  await tap('홈으로');
  expect(motion.directions).toEqual([1, 0]);
  expect(screen.queryByTestId('conversation-panel', hidden)).not.toBeOnTheScreen();
  expect(screen.getByTestId('conversation-closing-panel', hidden)).toBeOnTheScreen();
  await act(() => motion.finish[1]());
  await act(() => held.resolve(started(201)));
  expect(screen.queryByTestId('conversation-closing-panel', hidden)).not.toBeOnTheScreen();
  expect(screen.queryByTestId('conversation-panel', hidden)).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '보호자 모드' })).toBeEnabled();
  expect(api.calls(home)).toHaveLength(3);
  expect(api.posts()).toEqual([start, start]);
});

test.each(['home', 'background'])('결과 확인 429 본문 대기 중 %s 이탈 시 기한 이후 직접 홈을 조회한다', async exit => {
  const change = observeAppState();
  const response = error(429, 'RATE_LIMITED', {}, { 'Retry-After': '5' });
  const read = response.text.bind(response);
  const held = pending();
  jest.spyOn(response, 'text').mockImplementation(async () => { await held.promise; return read(); });
  let reads = 0;
  const api = server(({ path }) => {
    if (path === start) throw new TypeError('offline');
    if (path === home && ++reads === 2) return response;
  });
  await enter();
  await tap('대화하기');
  await tap('다시 확인');
  expect(response.text).toHaveBeenCalledTimes(1);
  if (exit === 'home') await tap('홈으로');
  else {
    await change('background');
    await change('active');
    expect(api.calls('/auth/me')).toHaveLength(2);
  }
  expect(api.calls(home)).toHaveLength(2);
  expect(screen.getByRole('button', { name: /초 후 다시 시도 가능/ })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(2000); held.resolve(response); });
  await act(() => { jest.advanceTimersByTime(3000); });
  expect(api.calls(home)).toHaveLength(2);
  await tap('다시 시도하기');
  expect(api.calls(home)).toHaveLength(3);
  await tap('대화하기');
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(api.posts()).toEqual([start]);
});

test('복원 429 본문을 읽다가 앱에 복귀해도 기한 경과 후 직접 눌러야 다시 복원한다', async () => {
  const change = observeAppState();
  const response = error(429, 'RATE_LIMITED', {}, { 'Retry-After': '5' });
  const read = response.text.bind(response);
  const held = pending();
  jest.spyOn(response, 'text').mockImplementation(async () => { await held.promise; return read(); });
  let attempts = 0;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return ++attempts === 1 ? response : restored();
  });
  await enter();
  await tap('이어하기');
  expect(response.text).toHaveBeenCalledTimes(1);
  await change('background');
  await change('active');
  expect(api.calls('/auth/me')).toHaveLength(2);
  await tap('이어하기');
  expect(screen.getByRole('button', { name: /초 후 다시 확인/ })).toBeDisabled();
  await act(() => { held.resolve(response); jest.advanceTimersByTime(5000); });
  expect(api.posts()).toEqual([resume]);
  await tap('다시 확인');
  expect(api.posts()).toEqual([resume, resume]);
  expectResumeGreeting();
});

test('시작 확인 중 홈 복귀 후 늦은 활성 ID는 폐기하고 직접 재확인·재시도할 때만 같은 키로 시작한다', async () => {
  const held = pending();
  let reads = 0;
  let attempts = 0;
  const api = server(({ path }) => {
    if (path === home && ++reads === 2) return held.promise;
    if (path === start && ++attempts === 1) throw new TypeError('offline');
  });
  await enter();
  await tap('대화하기');
  await tap('다시 확인');
  expect(screen.getByRole('progressbar', { name: '이야기가 시작됐는지 확인하고 있어요' })).toBeBusy();
  await tap('홈으로');
  await tap('대화하기');
  expect(api.calls(home)).toHaveLength(3);
  await act(() => held.resolve(json(200, { data: createHomeFixture({ activeConversationId: conversationId }) })));
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(api.posts()).toEqual([start]);
  await tap('다시 확인');
  expect(api.calls(home)).toHaveLength(4);
  expect(api.posts()).toEqual([start]);
  await tap('다시 시도');
  expect(api.posts()).toEqual([start, start]);
  expect(api.calls(start)[1].body).toBe(api.calls(start)[0].body);
  expect(screen.getByLabelText('도담이, ' + greeting)).toBeVisible();
});

test.each([false, true])('이어하기 대기 중 홈으로 나가면 지연 응답을 폐기하고 다음 복원만 표시한다 · 재시도 %s', async retry => {
  const held = pending();
  let attempts = 0;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path !== resume) return;
    attempts++;
    if (retry && attempts === 1) return error(503, 'SERVICE_UNAVAILABLE');
    return attempts === (retry ? 2 : 1) ? held.promise : restored();
  });
  await enter();
  await tap('이어하기');
  if (retry) await tap('다시 불러오기');
  expect(screen.getByRole('progressbar', { name: '이전 이야기를 불러오고 있어요' })).toBeBusy();
  await tap('홈으로');
  expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.calls(home)).toHaveLength(2);
  await tap('이어하기');
  await act(() => held.resolve(error(401, 'AUTHENTICATION_REQUIRED')));
  expectResumeGreeting();
  expect(screen.getByText('첫 질문')).toBeVisible();
  expect(api.posts()).toEqual(retry ? [resume, resume, resume] : [resume, resume]);
});

test('캐릭터로 이어하기 진입이 느리면 전환 뒤에만 대기하고 복원 재시도는 연출을 반복하지 않는다', async () => {
  const motion = holdEntrance();
  const held = pending();
  let again = false;
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return again ? restored() : held.promise;
  });
  await enter();
  await tap('도담이 캐릭터로 이어하기');
  expect(api.posts()).toEqual([resume]);
  expect(screen.queryByRole('progressbar')).toBeNull();
  await act(() => motion.finish[0]());
  expect(screen.getByRole('progressbar', { name: '이전 이야기를 불러오고 있어요' })).toBeBusy();
  await act(() => held.resolve(error(503, 'SERVICE_UNAVAILABLE')));
  again = true;
  await tap('다시 불러오기');
  expect(api.posts()).toEqual([resume, resume]);
  expect(motion.finish).toHaveLength(1);
  expect(screen.getByRole('button', { name: '홈으로' })).toBeEnabled();
});

test('전환 중 이탈하면 즉시 가리고 늦은 애니메이션 완료와 응답을 무시한다', async () => {
  const change = observeAppState();
  const motion = holdEntrance();
  const held = pending();
  server(({ path }) => path === start ? held.promise : undefined);
  await enter();
  await tap('대화하기');
  await change('background');
  expect(motion.stop).toHaveBeenCalled();
  await act(() => motion.finish[0]());
  await act(() => held.resolve(started(201)));
  expect(screen.queryByText(/함께한 시간|별이야|오늘의 이야기/, { includeHiddenElements: true })).toBeNull();
});

test('홈으로 누르는 즉시 내용을 지우고 같은 350ms 전환을 되감은 뒤 갱신한 메뉴만 연다', async () => {
  const motion = holdEntrance();
  const api = server();
  await enter();
  const actor = () => screen.getByTestId('character-motion-home', { includeHiddenElements: true });
  // 홈 캐릭터는 평소에도 접근성에서 숨긴다. 시각적으로 가렸는지는 실제 레이어의 투명도로 구분한다.
  const transparent = () => {
    for (let node = actor().parent; node; node = node.parent) {
      if (StyleSheet.flatten(node.props.style)?.opacity === 0) return true;
    }
    return false;
  };
  const homeImage = actor();
  const closingPanel = () => screen.queryByTestId('conversation-closing-panel', { includeHiddenElements: true });
  const closingWave = () => within(closingPanel()!).getByTestId('conversation-wave', { includeHiddenElements: true });
  expect(closingPanel()).toBeNull();
  expect(transparent()).toBe(false);
  await tap('대화하기');
  const wave = closingWave();
  await act(() => motion.finish[0]());
  expect(closingPanel()!.parent).toHaveStyle({ opacity: 0 });
  expect(closingWave()).toBe(wave);
  expect(screen.getByText(/별이야/)).toBeVisible();
  expect(actor()).toBe(homeImage);
  expect(transparent()).toBe(true);
  await tap('홈으로');
  expect(actor()).toBe(homeImage);
  expect(transparent()).toBe(false);
  expect(motion.directions).toEqual([1, 0]);
  expect(api.calls(home)).toHaveLength(2);
  expect(screen.queryByText(/별이야|오늘의 이야기/, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByTestId('conversation-pose', { includeHiddenElements: true })).toBeNull();
  expect(closingWave()).toBe(wave);
  expect(screen.queryByRole('button')).toBeNull();
  await act(() => motion.finish[1]());
  expect(closingPanel()).toBeNull();
  expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.posts()).toEqual([start]);
  expect(api.calls(home)).toHaveLength(2);
});

test('복원 오류에서 홈으로 돌아갈 때 갱신이 늦으면 이전 메뉴 없이 도담이와 대기 표시만 유지한다', async () => {
  const motion = holdEntrance();
  const held = pending();
  let entering = true;
  const api = server(({ path }) => {
    if (path === home) return entering ? json(200, { data: createHomeFixture({ activeConversationId: conversationId }) }) : held.promise;
    if (path === resume) return error(503, 'SERVICE_UNAVAILABLE');
  });
  await enter();
  await tap('이어하기');
  await act(() => motion.finish[0]());
  expect(screen.getByText('이야기를 불러오지 못했어요')).toBeVisible();
  entering = false;
  await tap('홈으로');
  expect(motion.directions).toEqual([1, 0]);
  expect(screen.queryByText(/불러오지 못했어요/, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  await act(() => motion.finish[1]());
  expect(screen.getByRole('progressbar', { name: '홈 정보 확인 중' })).toBeBusy();
  expect(screen.queryByTestId('home-top-controls', { includeHiddenElements: true })).toBeNull();
  await act(() => held.resolve(json(200, { data: createHomeFixture({ serverTime: now }) })));
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(api.posts()).toEqual([resume]);
  expect(api.calls(home)).toHaveLength(2);
});

test('Android 진입 중 뒤로 연타하면 한 번만 되감고 이탈 후 완료·응답을 무시한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const change = observeAppState();
  const motion = holdEntrance();
  const held = pending();
  const api = server(({ path }) => path === start ? held.promise : undefined);
  await enter();
  await tap('대화하기');
  const press = () => act(() => { expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
  await press();
  await press();
  await act(() => motion.finish[0]());
  expect(motion.directions).toEqual([1, 0]);
  expect(api.calls(home)).toHaveLength(2);
  await change('background');
  await act(() => motion.finish[1]());
  await act(() => held.resolve(started(201)));
  expect(screen.queryByTestId('conversation-closing-panel', { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(/함께한 시간|별이야|오늘의 이야기/, { includeHiddenElements: true })).toBeNull();
  expect(api.posts()).toEqual([start]);
});

test('시작 200 후 모든 발화를 생략해도 오른쪽 인사만 유지하고 왼쪽 말풍선은 숨긴다', async () => {
  const api = server(({ path }) => {
    if (path === start) return json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10),
      startedAt: '2026-12-21T12:00:00.123456+09:00', scheduledEndAt: '2026-12-22T00:00:00.000+09:00',
    } });
    if (path === resume) return json(200, { data: {
      conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10),
      turns: [{
        turnId: '66666666-6666-4666-8666-666666666666', status: 'SUCCEEDED', sequence: 1,
        childText: null, childTextVisibility: 'OMITTED', replyText: null, replyTextVisibility: 'OMITTED',
      }],
    } });
  });
  await enter();
  await tap('대화하기');
  expect(await screen.findByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  expect(screen.queryByTestId('conversation-tail', { includeHiddenElements: true })).toBeNull();
  expectResumeGreeting();
  expect(screen.queryByText(resumeHint, { includeHiddenElements: true })).toBeNull();
  expect(api.posts()).toEqual([start, resume]);
  expect(player.playGreeting).not.toHaveBeenCalled();
});

test('0턴 복원 안내는 전환이 끝난 뒤 한 번 읽히고 홈 복귀 시 대화 말풍선을 즉시 제거한다', async () => {
  const motion = holdEntrance();
  const api = server(({ path }) => {
    if (path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId, nickname: '미연' }) });
    if (path === resume) return json(200, { data: {
      conversationId, serviceDate: now.slice(0, 10), status: 'ACTIVE', turns: [],
    } });
  });
  await enter();
  await tap('이어하기');
  expect(screen.queryByTestId('conversation-tail', { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(/오늘 만나서 반가워/, { includeHiddenElements: true })).toBeNull();
  await act(() => motion.finish[0]());
  expectResumeGreeting('미연아, 오늘 만나서 반가워!');
  expect(screen.getAllByText(resumeHint)).toHaveLength(1);
  expect(screen.getByTestId('conversation-tail')).toBeOnTheScreen();
  await tap('홈으로');
  expect(screen.queryByTestId('conversation-tail', { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(/오늘 만나서 반가워/, { includeHiddenElements: true })).toBeNull();
  await act(() => motion.finish[1]());
  expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(api.posts()).toEqual([resume]);
});

function holdGreeting() {
  let controls!: Parameters<typeof player.playGreeting>[0];
  let finish!: (value: 'finished' | 'failed') => void;
  jest.mocked(player.playGreeting).mockImplementation(listener => {
    controls = listener;
    return new Promise(resolve => {
      finish = resolve;
      listener.signal.addEventListener('abort', () => resolve('cancelled'));
    });
  });
  return { status: (playing: boolean) => controls.playing(playing), end: (ok: boolean) => finish(ok ? 'finished' : 'failed'),
    aborted: () => controls.signal.aborted };
}

test.each(['201 먼저', '진입 완료 먼저'])('공통 인사 · %s여도 두 조건이 갖춰져야 한 번만 재생한다', async order => {
  const audio = holdGreeting();
  const motion = holdEntrance();
  const held = pending();
  const api = server(({ path }) => path === start ? held.promise : undefined);
  await enter();
  await tap('대화하기');
  const created = () => act(() => held.resolve(started(201)));
  const opened = () => act(() => motion.finish[0]());
  if (order === '201 먼저') await created();
  else await opened();
  expect(player.playGreeting).not.toHaveBeenCalled();
  if (order === '201 먼저') await opened();
  else await created();
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(2);
  expect(screen.getByRole('button', { name: '준비 중', busy: true })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '눌러서 말하기' })).not.toBeOnTheScreen();
  await act(() => audio.status(true));
  expect(screen.getByRole('button', { name: '도담이가 말해요', busy: true })).toBeDisabled();
  expect(screen.getByTestId('reply-playing', { includeHiddenElements: true })).toBeOnTheScreen();
  await screen.rerender(<App />);
  await act(() => audio.status(false));
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  await act(() => audio.status(true));
  await act(() => audio.end(order === '201 먼저'));
  expect(screen.getByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  expect(screen.queryByText(/글로 읽어 줘/)).not.toBeOnTheScreen();
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(2);
  expect(within(screen.getByTestId('conversation-history')).getAllByLabelText(/^(아이|도담이), /)).toHaveLength(1);
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  expect(api.conversationCalls().map(r => r.path)).toEqual([start]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test.each(['홈', '비활성', '백그라운드', '기한'])('공통 인사 도중 %s 이탈은 즉시 중단하고 지연된 재생·복귀로 반복하지 않는다', async reason => {
  if (reason === '기한') jest.setSystemTime(Date.parse('2026-12-21T23:59:55+09:00'));
  const change = observeAppState();
  const audio = holdGreeting();
  const api = server();
  await enter();
  await tap('대화하기');
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  if (reason !== '비활성') await act(() => audio.status(true));
  if (reason === '홈') await tap('홈으로');
  else if (reason === '기한') await act(async () => { await jest.advanceTimersByTimeAsync(6000); });
  else await change(reason === '비활성' ? 'inactive' : 'background');
  expect(audio.aborted()).toBe(true);
  await act(() => audio.status(true));
  if (reason === '홈') await tap('이어하기');
  else if (reason !== '기한') await change('active');
  if (reason !== '기한') expect(await screen.findByRole('button', { name: '눌러서 말하기' })).toBeEnabled();
  else expect(screen.queryByText(greeting, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByRole('button', { name: '도담이가 말해요' })).toBeNull();
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  expect(api.calls(start)).toHaveLength(1);
  expect(api.conversationCalls().filter(r => r.path.includes('/turns'))).toHaveLength(0);
});

test('응답 유실 뒤 활성 대화를 복원하면 첫 행만 유지하고 공통 인사를 다시 틀지 않는다', async () => {
  let created = false;
  const api = server(({ path }) => {
    if (path === start) { created = true; throw new TypeError('offline'); }
    if (created && path === home) return json(200, { data: createHomeFixture({ activeConversationId: conversationId }) });
    if (path === resume) return restored();
  });
  await enter();
  await tap('대화하기');
  await tap('다시 확인');
  expectResumeGreeting();
  expect(player.playGreeting).not.toHaveBeenCalled();
  expect(api.posts()).toEqual([start, resume]);
});

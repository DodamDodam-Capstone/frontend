import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { PermissionStatus } from 'expo';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { AccessibilityInfo, AppState, BackHandler, Linking, PermissionsAndroid, Platform, type AppStateStatus } from 'react-native';

import App from './App';
import type { ExampleRequest } from './src/api/exampleTransport';
import * as mockApi from './src/api/mockAuthMe';
import { createHomeFixture } from './src/home/homeFixture';
import * as entry from './src/navigation/entryController';
import { readForegroundGeneration, subscribeToTaskReentry } from './src/navigation/entryPrivacy';

jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: jest.fn(),
  requestRecordingPermissionsAsync: jest.fn(),
}));

jest.mock('./src/navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: jest.fn(() => 0),
  subscribeToTaskReentry: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

jest.mock('./src/components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>스플래시 마치기</Text></Pressable>
    ),
  };
});

jest.mock('./src/navigation/EntryDestination', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  const { EntryDestination } = jest.requireActual<typeof import('./src/navigation/EntryDestination')>('./src/navigation/EntryDestination');
  const { useEntrySession } = jest.requireActual<typeof import('./src/navigation/entrySession')>('./src/navigation/entrySession');
  const { parseApiResponse } = jest.requireActual<typeof import('./src/api/response')>('./src/api/response');
  return {
    EntryDestination: function TestDestination(props: Parameters<typeof EntryDestination>[0]) {
      const { client, receiveProtectedAuthResult } = useEntrySession();
      const [accountLabel, setAccountLabel] = useState(() => mockAccountLabel);
      async function openChildren() {
        const result = await client.request({ method: 'GET', path: '/children' });
        if (result.kind !== 'response' || result.response.status !== 200) return receiveProtectedAuthResult(result);
        const parsed = await parseApiResponse(result.response, { kind: 'json', statuses: [200] });
        if (parsed.kind !== 'json' || typeof parsed.data !== 'string') throw new Error('Invalid test receiver value');
        const value = parsed.data;
        await mockAfterChildrenParse?.(value);
        return client.commitIfCurrent(result.context, () => {
          setAccountLabel(value);
          // 방문이 끝난 화면에서는 setState가 표시되지 않아도 쓰기 시도 자체를 관찰한다.
          mockAccountWrites.push(value);
        });
      }
      return <>
        <EntryDestination {...props} />
        {props.route === '/home' && (
          <>
            {accountLabel && <Text>{accountLabel}</Text>}
            <Pressable accessibilityRole="button" onPress={() => { mockChildrenReads.push(openChildren()); }}><Text>아이 목록 확인</Text></Pressable>
          </>
        )}
      </>;
    },
  };
});

const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL', 'EXPO_PUBLIC_OAUTH_REDIRECT_URI'] as const;
const saved = keys.map(key => process.env[key]);
const originalAppState = AppState.currentState;
const markers = new Map<string, string>();
const marker = '@dodamdodam/onboarding-complete-v1';
let mockAccountLabel: string | undefined;
let mockAfterChildrenParse: ((value: string) => Promise<void>) | undefined;
const mockAccountWrites: string[] = [];
const mockChildrenReads: Promise<boolean>[] = [];
const account = {
  accountId: '11111111-1111-4111-8111-111111111111',
  email: 'guardian@example.com',
  childId: '22222222-2222-4222-8222-222222222222',
  hasPin: false,
  guardianUnlockedUntil: null,
};

function microphoneStatus(status: PermissionStatus, canAskAgain = true): Awaited<ReturnType<typeof getRecordingPermissionsAsync>> {
  return { status, granted: status === PermissionStatus.GRANTED, canAskAgain, expires: 'never' };
}

beforeEach(() => {
  jest.mocked(getRecordingPermissionsAsync).mockReset().mockResolvedValue(microphoneStatus(PermissionStatus.UNDETERMINED));
  jest.mocked(requestRecordingPermissionsAsync).mockReset();
  jest.mocked(readForegroundGeneration).mockReset().mockReturnValue(0);
  jest.mocked(subscribeToTaskReentry).mockReset();
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  delete process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URI;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
  markers.clear();
  mockAccountLabel = undefined;
  mockAfterChildrenParse = undefined;
  mockAccountWrites.length = 0;
  mockChildrenReads.length = 0;
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(async key => markers.get(key) ?? null);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(async (key, value) => { markers.set(key, value); });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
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

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Request-ID': '33333333-3333-4333-8333-333333333333', ...headers,
    },
  });
}

function authError(status: number, code: string, headers?: Record<string, string>) {
  return response(status, { error: { code, message: 'fixture', fields: [], requestId: '33333333-3333-4333-8333-333333333333' } }, headers);
}

function realFetch(...accounts: (Response | Promise<Response>)[]) {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (init?.method !== 'GET' || init.credentials !== 'include') throw new Error('Unexpected request');
    switch (String(input)) {
      case 'https://api.example.invalid/api/v1/auth/csrf':
        return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'public-test-fixture' });
      case 'https://api.example.invalid/api/v1/auth/me': {
        const next = accounts.shift();
        if (next) return next;
        break;
      }
      case `https://api.example.invalid${homePath}`:
        return response(200, { data: homeAtNoon });
      case 'https://api.example.invalid/api/v1/children':
        return authError(401, 'AUTHENTICATION_REQUIRED');
    }
    throw new Error('Unexpected endpoint or duplicate request');
  });
}

function expectHomeHidden() {
  // 정상 홈의 표시와 오류·로딩 중에도 홈 경로에만 있는 테스트 수신자를 모두 확인한다.
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '아이 목록 확인' })).not.toBeOnTheScreen();
}

function observeAppState() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (status: AppStateStatus) => act(() => {
    for (const listener of [...listeners]) listener(status);
  });
}

function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

function loginFetch(post: () => Response | Promise<Response>, accountAfterLogin: Response, csrfAfterLogin?: Response) {
  let posted = false;
  let refreshedCsrf = false;
  let accountChecks = 0;
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/login') && init?.method === 'POST') {
      posted = true;
      return post();
    }
    if (path.endsWith('/auth/me')) {
      return accountChecks++ === 0 ? authError(401, 'AUTHENTICATION_REQUIRED') : accountAfterLogin.clone();
    }
    if (path.endsWith('/auth/csrf')) {
      if (posted && !refreshedCsrf) {
        refreshedCsrf = true;
        if (csrfAfterLogin) return csrfAfterLogin;
      }
      return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic-csrf' });
    }
    if (path === homePath && init?.method === 'GET' && init.credentials === 'include') return response(200, { data: homeAtNoon });
    throw new Error('Unexpected login fixture request');
  });
}

async function fillLoginForm(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('이메일'), email);
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), password);
}

async function openLoginForm(email = 'guardian@example.test', password = ' x ') {
  markers.set(marker, 'true');
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  await fillLoginForm(email, password);
}

function pause() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { wait: jest.fn(() => pending), release };
}

function pauseBody(body: Response) {
  const gate = pause();
  const read = body.text.bind(body);
  jest.spyOn(body, 'text').mockImplementation(async () => {
    await gate.wait();
    return read();
  });
  return gate;
}

const accountA = { ...account, email: 'guardian@example.test' };
const accountB = { ...account, accountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'second@example.test' };

function authFlowFetch(gates: {
  failedLogin?: () => Promise<void>;
  logout?: () => Promise<void>;
  home?: (session: typeof account) => Response;
} = {}) {
  let session: typeof account | undefined;
  let visit = 0;
  const children = jest.fn((value: string) => response(200, { data: value }));
  const expired = () => authError(401, 'AUTHENTICATION_REQUIRED');
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    switch (`${init?.method} ${path}`) {
      case 'GET /api/v1/auth/csrf':
        return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic-csrf' });
      case 'GET /api/v1/auth/me':
        return session ? response(200, { data: session }) : expired();
      case 'POST /api/v1/auth/login': {
        const { email, password } = JSON.parse(String(init?.body));
        const next = [accountA, accountB].find(candidate => candidate.email === email);
        if (!next || password !== ' x ') {
          await gates.failedLogin?.();
          return authError(401, 'LOGIN_FAILED');
        }
        session = next;
        visit += 1;
        return response(200, { data: session });
      }
      case 'POST /api/v1/auth/logout':
        await gates.logout?.();
        session = undefined;
        return new Response(null, { status: 204 });
      case 'GET /api/v1/children':
        return session ? children(`${session.email} · 방문 ${visit}`) : expired();
      case `GET /api/v1/children/${account.childId}/home`:
        if (session) return gates.home?.(session) ?? response(200, { data: homeAtNoon });
        break;
    }
    throw new Error('Unexpected auth flow request');
  });
  return {
    children, expire() { session = undefined; },
    calls: (path: string) => fetchCall.mock.calls.filter(([url]) => String(url).endsWith(path)),
  };
}

function signupFixture(createAccount = () => Promise.resolve(response(201, { data: { accountId: account.accountId } }))) {
  const challengeId = '12345678-abcd-4abc-8abc-123456789012';
  const futureKst = () => new Date(Date.now() + (9 * 60 + 5) * 60_000).toISOString().replace('Z', '000+09:00');
  const csrf = jest.fn(async () => response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'signup-test-csrf' }));
  const session = jest.fn(async () => authError(401, 'AUTHENTICATION_REQUIRED'));
  const issue = jest.fn(async () => response(200, { data: { challengeId, expiresAt: futureKst() } }));
  const grant = () => response(200, { data: { verificationToken: challengeId + '.' + 'a'.repeat(43), tokenExpiresAt: futureKst() } });
  const verify = jest.fn(async () => grant());
  const requests: { path: string; body: unknown }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (init?.method === 'GET' && path.endsWith('/auth/csrf')) return csrf();
    if (init?.method === 'GET' && path.endsWith('/auth/me')) return session();
    if (init?.method === 'GET' && path === homePath) {
      return response(200, { data: homeAtNoon });
    }
    if (init?.method !== 'POST' || !new Headers(init.headers).has('X-XSRF-TOKEN') || init.credentials !== 'include') {
      throw new Error('Invalid signup request');
    }
    requests.push({ path, body: JSON.parse(String(init.body)) });
    if (path === '/api/v1/auth/email-verifications') return issue();
    if (path === '/api/v1/auth/email-verifications/verify') return verify();
    if (path === '/api/v1/auth/signup') return createAccount();
    throw new Error('Unexpected signup endpoint');
  });
  return { requests, challengeId, session, csrf, issue, verify, grant };
}

async function verifySignupEmail() {
  await openCodeEntry();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  await fireEvent.press(await screen.findByRole('button', { name: '비밀번호 설정하기' }));
}

async function openSignupForm() {
  markers.set(marker, 'true');
  await render(<App />);
  await finishSplash();
  const signup = await screen.findByRole('button', { name: '이메일로 회원 가입' });
  await fireEvent.press(signup);
  expect(await screen.findByRole('header', { name: '보호자 계정 만들기' })).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'guardian@example.test');
  await fireEvent.press(screen.getByRole('button', { name: '인증하기' }));
}

async function openCodeEntry(code = '012345') {
  await openSignupForm();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  await fireEvent.changeText(await screen.findByLabelText('인증번호 6자리'), code);
}

test('메일 앱에서 오프라인으로 복귀해도 입력 중인 번호와 원래 만료 시각을 유지한다', async () => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openCodeEntry('012');
  await changeAppState('background');
  expect(screen.queryByLabelText('인증번호 6자리')).not.toBeOnTheScreen();
  jest.setSystemTime(Date.now() + 73_000);
  server.session.mockRejectedValueOnce(new TypeError('offline'));
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('012');
  expect(screen.getByText(/03:47/)).toBeVisible();
  expect(server.session).toHaveBeenCalledTimes(2);
  expect(server.requests).toHaveLength(1);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('인증번호 6자리'), '012345');
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
  expect(server.requests[1].body).toEqual({ challengeId: server.challengeId, code: '012345' });
});

test('메일 앱에서 만료 시각에 오프라인 복귀하면 이메일만 유지하고 새 번호를 직접 받는다', async () => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openCodeEntry();
  await changeAppState('background');
  jest.setSystemTime(Date.now() + 300_000);
  server.session.mockRejectedValueOnce(new TypeError('offline'));
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(screen.getByRole('alert')).toHaveTextContent('새 인증번호를 받아주세요.');
  expect(screen.getByText('guardian@example.test')).toBeVisible();
  expect(screen.queryByLabelText('인증번호 6자리')).not.toBeOnTheScreen();
  expect(server.requests).toHaveLength(1);
  server.issue.mockRejectedValueOnce(new TypeError('offline'));
  await fireEvent.press(screen.getByRole('button', { name: '새 인증번호 받기' }));
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
  expect(server.requests).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: '새 인증번호 받기' }));
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
  expect(server.requests).toHaveLength(3);
  expect(server.requests[2]).toEqual(server.requests[0]);
  expect(server.verify).not.toHaveBeenCalled();
});

test.each([
  { name: '인증번호 확인', resume: false },
  { name: '인증번호 재전송', resume: false },
  { name: '인증번호 확인', resume: true },
  { name: '인증번호 재전송', resume: true },
])('$name 전 보안 요청이 끊기면 번호를 보존하고 수동 재시도만 전송한다 (복귀 $resume)', async ({ name, resume }) => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openCodeEntry();
  if (resume) {
    // 401로 토큰이 폐기된 경우와 최초 발급 직후 토큰이 남은 경우를 모두 확인한다.
    await changeAppState('background');
    jest.mocked(readForegroundGeneration).mockReturnValue(1);
    await changeAppState('active');
  }
  await act(() => { jest.advanceTimersByTime(12_000); });
  const reads = server.csrf.mock.calls.length;
  server.csrf.mockRejectedValueOnce(new TypeError('offline'));
  await fireEvent.press(screen.getByRole('button', { name }));
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('012345');
  expect(screen.getByText('남은 시간 04:48')).toBeVisible();
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  expect(server.requests).toHaveLength(1);
  await act(() => { jest.advanceTimersByTime(3_000); });
  expect(screen.getByText('남은 시간 04:45')).toBeVisible();
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  expect(server.requests).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name }));
  expect(server.csrf).toHaveBeenCalledTimes(reads + 2);
  expect(server.requests).toHaveLength(2);
  if (name === '인증번호 확인') {
    expect(server.requests[1].body).toEqual({ challengeId: server.challengeId, code: '012345' });
    expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
  } else {
    expect(server.requests[1]).toEqual(server.requests[0]);
    expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
  }
});

test.each(['인증번호 확인', '인증번호 재전송'])('%s 연타 중 새 보안 조회는 한 번뿐이며 만료 뒤 응답으로 전송하지 않는다', async name => {
  jest.useFakeTimers();
  const server = signupFixture();
  await openCodeEntry();
  const held = pendingResponse();
  const reads = server.csrf.mock.calls.length;
  server.csrf.mockReturnValueOnce(held.promise);
  const button = screen.getByRole('button', { name });
  await act(async () => {
    await fireEvent.press(button);
    await fireEvent.press(button);
  });
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  expect(server.requests).toHaveLength(1);
  jest.setSystemTime(Date.now() + 300_000);
  await act(() => held.resolve(response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fresh-fixture' })));
  expect(screen.getByRole('alert')).toHaveTextContent('새 인증번호를 받아주세요.');
  expect(screen.getByRole('button', { name: '새 인증번호 받기' })).toBeEnabled();
  expect(server.requests).toHaveLength(1);
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
});

test('보안 조회 중 메일 앱을 다녀오면 이전 확인을 취소하고 진행 중인 조회를 공유한다', async () => {
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openCodeEntry();
  const held = pendingResponse();
  const reads = server.csrf.mock.calls.length;
  server.csrf.mockReturnValueOnce(held.promise);
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  await changeAppState('background');
  server.session.mockRejectedValueOnce(new TypeError('offline'));
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await act(() => held.resolve(response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fresh-fixture' })));
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  expect(server.requests).toHaveLength(1);
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('012345');
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(server.verify).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
});

test('확인 전 공통 보안 조회의 429는 두 동작 모두 막고 기한 후에도 번호를 자동 제출하지 않는다', async () => {
  jest.useFakeTimers();
  const server = signupFixture();
  await openCodeEntry();
  const reads = server.csrf.mock.calls.length;
  server.csrf.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '4' }));
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  await act(() => { jest.advanceTimersByTime(3_999); });
  expect(screen.getByRole('button', { name: '1초 후 확인 가능' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeEnabled();
  expect(server.csrf).toHaveBeenCalledTimes(reads + 1);
  expect(server.requests).toHaveLength(1);
});

test.each(['인증번호 확인', '인증번호 재전송'])('%s 요청 뒤 응답 유실 시 같은 팝업에서 새 번호만 직접 받는다', async name => {
  const server = signupFixture();
  await openCodeEntry();
  const action = name === '인증번호 확인' ? server.verify : server.issue;
  action.mockRejectedValueOnce(new TypeError('offline'));
  await fireEvent.press(screen.getByRole('button', { name }));
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
  expect(screen.getByText('guardian@example.test')).toBeVisible();
  expect(screen.queryByLabelText('인증번호 6자리')).not.toBeOnTheScreen();
  expect(server.requests).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: '새 인증번호 받기' }));
  expect(server.requests).toHaveLength(3);
  expect(server.requests[2]).toEqual(server.requests[0]);
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
});

test('최초 발급이 실패하면 새 번호 안내 없이 이메일 확인에서 다시 시도한다', async () => {
  const server = signupFixture();
  server.issue.mockRejectedValueOnce(new TypeError('offline'));
  await openSignupForm();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
  expect(screen.queryByRole('button', { name: '새 인증번호 받기' })).not.toBeOnTheScreen();
  expect(server.requests).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
  expect(server.issue).toHaveBeenCalledTimes(2);
});

test('재전송과 확인의 429 기한은 독립적이며 만료 시 자동 전송하지 않는다', async () => {
  jest.useFakeTimers();
  const server = signupFixture();
  await openCodeEntry();
  server.issue.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '3' }));
  server.verify.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '7' }));
  const resend = () => screen.getByRole('button', { name: '인증번호 재전송' });
  await fireEvent.press(resend());
  expect(resend()).toBeDisabled();
  expect(screen.getByText('3초 후 재전송')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(screen.getByRole('button', { name: '7초 후 확인 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(2_999); });
  expect(resend()).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(resend()).toBeEnabled();
  expect(screen.getByRole('button', { name: '4초 후 확인 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(3_999); });
  expect(screen.getByRole('button', { name: '1초 후 확인 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
  expect(server.requests).toHaveLength(3);
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
  expect(server.verify).toHaveBeenCalledTimes(2);
});

test('유효하지 않은 Retry-After는 확인과 재전송에 임의 대기 시간을 만들지 않는다', async () => {
  const server = signupFixture();
  await openCodeEntry();
  server.verify.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '1.5' }));
  server.issue.mockResolvedValueOnce(authError(429, 'RATE_LIMITED'));
  for (const name of ['인증번호 확인', '인증번호 재전송']) {
    await fireEvent.press(screen.getByRole('button', { name }));
    expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeEnabled();
  }
  expect(server.requests).toHaveLength(3);
});

test.each([undefined, '0', '1.5', '9007199254740991'])(
  '재전송 429의 Retry-After가 %s이면 경고·카운트다운·자동 요청 없이 수동 재시도만 허용한다',
  async header => {
    jest.useFakeTimers();
    const server = signupFixture();
    await openCodeEntry();
    server.issue.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', header ? { 'Retry-After': header } : {}));
    const resend = () => screen.getByRole('button', { name: '인증번호 재전송' });
    await fireEvent.press(resend());
    const reads = server.csrf.mock.calls.length;
    function expectManualRetry() {
      expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
      expect(screen.queryByText(/초 후 재전송/)).not.toBeOnTheScreen();
      expect(resend()).toHaveTextContent('인증번호 재전송');
      expect(resend()).toBeEnabled();
      expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
      expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('012345');
      expect(server.csrf).toHaveBeenCalledTimes(reads);
      expect(server.requests).toHaveLength(2);
    }
    expectManualRetry();
    await act(() => { jest.advanceTimersByTime(60_000); });
    expectManualRetry();
    await fireEvent.press(resend());
    expect(server.issue).toHaveBeenCalledTimes(3);
    expect(server.verify).not.toHaveBeenCalled();
    expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
  },
);

test('실제 가입 진입 후 메일 앱에서 돌아와 발급받은 번호를 확인하고 인증 완료 폼으로 돌아온다', async () => {
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openSignupForm();
  expect(server.requests).toHaveLength(0);
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  expect(await screen.findByLabelText('인증번호 6자리')).toBeVisible();
  await changeAppState('background');
  expect(screen.queryByLabelText('인증번호 6자리')).not.toBeOnTheScreen();
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await fireEvent.changeText(await screen.findByLabelText('인증번호 6자리'), '012345');
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(await screen.findByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 설정하기' }));
  expect(screen.getByText('이메일 인증이 완료되었어요.')).toBeVisible();
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  expect(server.requests).toEqual([
    { path: '/api/v1/auth/email-verifications', body: { email: 'guardian@example.test', purpose: 'SIGNUP' } },
    { path: '/api/v1/auth/email-verifications/verify', body: { challengeId: server.challengeId, code: '012345' } },
  ]);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test.each([
  { childId: null, destination: '아이 프로필' },
  { childId: account.childId, destination: '홈' },
])('복귀 조회에서 로그인한 계정이 확인되면 가입 진행을 폐기하고 $destination 화면을 연다', async ({ childId, destination }) => {
  const changeAppState = observeAppState();
  const server = signupFixture();
  await openCodeEntry();
  await changeAppState('background');
  server.session.mockResolvedValueOnce(response(200, { data: { ...account, childId } }));
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  if (childId) {
    expect(await screen.findByText('함께한 시간')).toBeVisible();
    expect(screen.getByText(`${homeAtNoon.daysTogether}일째`)).toBeVisible();
  } else {
    expect(await screen.findByRole('header', { name: destination })).toBeVisible();
  }
  expect(screen.queryByLabelText('인증번호 6자리')).not.toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: '보호자 계정 만들기' })).not.toBeOnTheScreen();
  expect(server.requests).toHaveLength(1);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test('확인 연타와 키보드 제출을 한 번만 전송하고 계정 전환 뒤 도착한 이전 인증 성공을 무시한다', async () => {
  const changeAppState = observeAppState();
  const server = signupFixture();
  const held = pendingResponse();
  server.verify.mockReturnValueOnce(held.promise);
  await openCodeEntry();
  const confirm = screen.getByRole('button', { name: '인증번호 확인' });
  const code = screen.getByLabelText('인증번호 6자리');
  await act(async () => {
    await fireEvent.press(confirm);
    await fireEvent(code, 'submitEditing');
    await fireEvent.press(confirm);
  });
  expect(server.verify).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeDisabled();
  await changeAppState('background');
  server.session.mockResolvedValueOnce(response(200, { data: account }));
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  await act(() => held.resolve(server.grant()));
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(screen.queryByRole('header', { name: '이메일 인증 완료' })).not.toBeOnTheScreen();
  expect(server.requests).toHaveLength(2);
});

test('인증번호 오류는 수정하면 사라지고 변경한 번호만 다시 확인한다', async () => {
  const server = signupFixture();
  server.verify.mockResolvedValueOnce(authError(400, 'VERIFICATION_INVALID'));
  await openCodeEntry();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(screen.getByRole('alert')).toHaveTextContent('인증번호 6자리를 다시 확인해 주세요.');
  await fireEvent.changeText(screen.getByLabelText('인증번호 6자리'), '012346');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(server.verify).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(server.requests[2].body).toEqual({ challengeId: server.challengeId, code: '012346' });
  expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
});

test('일반 앱에서 인증과 가입을 분리하고 가입 완료 뒤 기존 로그인으로 이동한다', async () => {
  const held = pendingResponse();
  const server = signupFixture(() => held.promise);
  await verifySignupEmail();
  const original = ' 한🙂' + 'a'.repeat(11) + ' ';
  expect(server.requests).toHaveLength(2);
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), original);
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), original);
  await fireEvent.press(screen.getByRole('button', { name: '계정 만들기' }));
  const pending = screen.getByRole('button', { name: '계정 만드는 중' });
  expect(pending).toBeBusy();
  await fireEvent.press(pending);
  expect(server.requests.slice(2)).toEqual([{ path: '/api/v1/auth/signup', body: {
    verificationToken: server.challengeId + '.' + 'a'.repeat(43), password: original,
  } }]);
  await act(() => held.resolve(response(201, { data: { accountId: account.accountId } })));
  expect(await screen.findByRole('header', { name: '보호자 계정이 만들어졌어요!' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '로그인하기' }));
  expect(screen.getByRole('button', { name: '로그인' })).toBeVisible();
  expect(server.requests.map(({ path }) => path)).toHaveLength(3);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

async function submitSignupForm() {
  await verifySignupEmail();
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'a'.repeat(15));
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), 'a'.repeat(15));
  await fireEvent.press(screen.getByRole('button', { name: '계정 만들기' }));
}

test('가입 이메일이 중복되면 로그인과 다른 이메일 사용을 제공하고 새 인증 없이 다시 제출할 수 없다', async () => {
  const server = signupFixture(async () => authError(409, 'ACCOUNT_ALREADY_EXISTS'));
  await submitSignupForm();
  expect(screen.getByRole('alert')).toHaveTextContent('이미 가입한 이메일이에요.');
  expect(screen.getByRole('button', { name: '로그인하기' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: '다른 이메일 사용' }));
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  expect(server.requests).toHaveLength(3);
});

test('가입 응답을 기다리는 중 앱을 떠나면 이전 성공을 무시하고 비밀번호를 지운 뒤 로그인만 허용한다', async () => {
  const changeAppState = observeAppState();
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const held = pendingResponse();
  const server = signupFixture(() => held.promise);
  await submitSignupForm();
  expect(server.requests).toHaveLength(3);
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await act(() => held.resolve(response(201, { data: { accountId: account.accountId } })));
  expect(screen.queryByRole('header', { name: '보호자 계정이 만들어졌어요!' })).not.toBeOnTheScreen();
  const hidden = { includeHiddenElements: true };
  for (const field of ['비밀번호', '비밀번호 확인']) {
    expect(screen.queryByLabelText(field)).not.toBeOnTheScreen();
    expect(screen.getByLabelText(field, hidden)).toHaveDisplayValue('');
  }
  expect(screen.getByRole('button', { name: '계정 만들기', ...hidden })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('회원가입 결과를 확인할 수 없어요');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '닫기' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('alert'));
  expect(back.mock.lastCall?.[0]).toBe('hardwareBackPress');
  await act(() => { expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '로그인하기' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expect(server.requests).toHaveLength(3);
});

test.each(['누르기 전', '누른 뒤'])('초기 계정 401 뒤 가입 발송을 %s 도착한 CSRF 제한도 반영한다', async timing => {
  const held = pendingResponse();
  const calls: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(init?.method + ' ' + path);
    if (path.endsWith('/me')) return authError(401, 'AUTHENTICATION_REQUIRED');
    if (calls.filter(call => call.endsWith('/csrf')).length === 1) return held.promise;
    throw new Error('Unexpected second security or verification request');
  });
  await openSignupForm();
  if (timing === '누른 뒤') await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  await act(() => held.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': '30' })));
  expect(await screen.findByRole('alert')).toHaveTextContent(/요청이 많아요/);
  expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeDisabled();
  expect(calls).toEqual(['GET /api/v1/auth/csrf', 'GET /api/v1/auth/me']);
});

test.each(['준비', '복구'])('가입에서 CSRF %s 조회가 제한되면 로그인으로 돌아가도 기한을 지킨다', async timing => {
  let csrfReads = 0;
  const posts: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/me')) return authError(401, 'AUTHENTICATION_REQUIRED');
    if (path.endsWith('/csrf')) {
      if (++csrfReads >= (timing === '준비' ? 2 : 3)) return authError(429, 'RATE_LIMITED', { 'Retry-After': '90' });
      return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'signup-test-csrf' });
    }
    if (init?.method === 'POST') posts.push(path);
    return authError(403, 'CSRF_INVALID');
  });
  await openSignupForm();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/요청이 많아요/);
  await fireEvent.press(screen.getByRole('button', { name: '닫기' }));
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByRole('button', { name: '로그인' })).toBeDisabled();
  expect(posts).toHaveLength(timing === '준비' ? 0 : 1);
  expect(csrfReads).toBe(timing === '준비' ? 2 : 3);
});

async function requestChildren() {
  const start = mockChildrenReads.length;
  await fireEvent.press(screen.getByRole('button', { name: '아이 목록 확인' }));
  expect(mockChildrenReads).toHaveLength(start + 1);
  return { finished: mockChildrenReads[start] };
}

async function expectCurrentValue(value: string) {
  const { finished } = await requestChildren();
  expect(await finished).toBe(true);
  expect(await screen.findByText(value)).toBeVisible();
}

async function expectBlankLogin() {
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expectHomeHidden();
}

test('로그인 실패 후 같은 계정에 다시 로그인하면 로그아웃 전의 늦은 본문과 만료를 무시한다', async () => {
  const failedLogin = pause();
  const logout = pause();
  const server = authFlowFetch({ failedLogin: failedLogin.wait, logout: logout.wait });
  await openLoginForm(accountA.email, 'z');
  const login = screen.getByRole('button', { name: '로그인' });
  await fireEvent.press(login);
  await fireEvent(screen.getByLabelText('비밀번호'), 'submitEditing');
  await fireEvent.press(login);
  await waitFor(() => expect(failedLogin.wait).toHaveBeenCalledTimes(1));
  expect(login).toBeBusy();
  await act(() => { failedLogin.release(); });
  expect(await screen.findByRole('alert')).toHaveTextContent('입력한 이메일과 비밀번호를 확인해 주세요.');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue(accountA.email);
  expectHomeHidden();
  expect(server.calls('/auth/login')).toHaveLength(1);
  expect(server.calls('/auth/me')).toHaveLength(1); // 최초 미인증 확인만 수행했다.

  await fireEvent.changeText(screen.getByLabelText('비밀번호'), ' x ');
  await fireEvent.press(login);
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  const first = `${accountA.email} · 방문 1`;
  const second = `${accountA.email} · 방문 2`;
  await expectCurrentValue(first);

  const oldValue = response(200, { data: '이전 방문의 늦은 값' });
  const successBody = pauseBody(oldValue);
  server.children.mockReturnValueOnce(oldValue);
  const oldSuccess = await requestChildren();
  await waitFor(() => expect(successBody.wait).toHaveBeenCalledTimes(1));
  const oldExpiry = authError(401, 'AUTHENTICATION_REQUIRED');
  const copy = oldExpiry.clone();
  const expiryBody = pauseBody(copy);
  jest.spyOn(oldExpiry, 'clone').mockReturnValueOnce(copy);
  server.children.mockReturnValueOnce(oldExpiry);
  const oldFailure = await requestChildren();
  await waitFor(() => expect(expiryBody.wait).toHaveBeenCalledTimes(1));

  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  await waitFor(() => expect(logout.wait).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('progressbar', { name: '로그아웃 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  expect(screen.queryByText(first)).not.toBeOnTheScreen();
  await act(() => { logout.release(); });
  await expectBlankLogin();
  await fillLoginForm(accountA.email, ' x ');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(screen.queryByText(first)).not.toBeOnTheScreen();
  await expectCurrentValue(second);

  await act(async () => {
    successBody.release();
    expiryBody.release();
    expect(await Promise.all([oldSuccess.finished, oldFailure.finished])).toEqual([false, false]);
  });
  expect(mockAccountWrites).toEqual([first, second]);
  expect(screen.getByText(second)).toBeVisible();
  expect(server.calls('/auth/login')).toHaveLength(3);
  expect(server.calls('/auth/logout').map(([, init]) => init?.body)).toEqual([undefined]);
});

test('사용 중 세션이 만료되어 다른 계정으로 로그인하면 본문 해석을 마친 이전 작업도 반영되지 않는다', async () => {
  const server = authFlowFetch();
  await openLoginForm(accountA.email);
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  const first = `${accountA.email} · 방문 1`;
  const second = `${accountB.email} · 방문 2`;
  await expectCurrentValue(first);

  const afterParse = pause();
  mockAfterChildrenParse = afterParse.wait;
  const old = await requestChildren();
  await waitFor(() => expect(afterParse.wait).toHaveBeenCalledWith(first));
  mockAfterChildrenParse = undefined;
  server.expire();
  const expiry = await requestChildren();
  expect(await expiry.finished).toBe(true);
  await expectBlankLogin();
  expect(screen.queryByText(first)).not.toBeOnTheScreen();

  await fillLoginForm(accountB.email, ' x ');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(screen.queryByText(first)).not.toBeOnTheScreen();
  await expectCurrentValue(second);
  await act(async () => {
    afterParse.release();
    expect(await old.finished).toBe(false);
  });
  expect(mockAccountWrites).toEqual([first, second]);
  expect(screen.getByText(second)).toBeVisible();
  expect(server.calls('/auth/login')).toHaveLength(2);
  expect(server.calls('/auth/logout')).toHaveLength(0);
});

test('앱에서 로그아웃하면 갱신을 기다리는 동안에도 기존 계정 내용을 숨긴다', async () => {
  markers.set(marker, 'true');
  mockAccountLabel = '이전 계정 표시';
  const logout = pendingResponse();
  const refresh = pendingResponse();
  let posted = false;
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return response(200, { data: account });
    if (path.endsWith('/auth/logout') && init?.method === 'POST') {
      posted = true;
      return logout.promise;
    }
    if (path.endsWith('/auth/csrf')) {
      return posted ? refresh.promise : response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'before' });
    }
    throw new Error('Unexpected logout fixture request');
  });
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('이전 계정 표시')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(screen.queryByText('이전 계정 표시')).not.toBeOnTheScreen();
  expect(screen.getByRole('progressbar', { name: '로그아웃 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  await act(() => { logout.resolve(new Response(null, { status: 204 })); });
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.getByRole('button', { name: '로그인' })).toBeDisabled();
  expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
  await act(() => { refresh.resolve(authError(503, 'AUTH_STATE_UNAVAILABLE')); });
  expect(await screen.findByRole('button', { name: '보안 확인 다시 시도' })).toBeEnabled();
  expect(fetchCall.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test.each(['복귀 전', '복귀 후'])('로그인 응답이 %s 도착해도 현재 앱만 계정을 한 번 확인한다', async (when) => {
  const changeAppState = observeAppState();
  const login = pendingResponse();
  const fetchCall = loginFetch(() => login.promise, response(200, { data: { ...account, childId: null } }));
  await openLoginForm();
  const password = screen.getByLabelText('비밀번호');
  const submit = screen.getByRole('button', { name: '로그인' });
  await act(async () => {
    await fireEvent.press(submit);
    await fireEvent(password, 'submitEditing');
  });
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  if (when === '복귀 후') await changeAppState('active');
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  await act(() => { login.resolve(response(200, { data: account })); });
  await changeAppState('active');
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(screen.queryByLabelText('비밀번호')).not.toBeOnTheScreen();
  const posts = fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'));
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0][1]?.body))).toEqual({ email: 'guardian@example.test', password: ' x ' });
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

test('로그인 200 뒤 토큰 갱신이 429이면 기한 후 수동 확인에서만 토큰과 계정을 조회한다', async () => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const fetchCall = loginFetch(
    () => response(200, { data: account }),
    response(200, { data: account }),
    authError(429, 'RATE_LIMITED', { 'Retry-After': '3' }),
  );
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  const retry = await screen.findByRole('button', { name: '다시 시도' });
  expect(retry).toBeDisabled();
  const callsBefore = fetchCall.mock.calls.length;
  await changeAppState('background');
  await changeAppState('active');
  await act(() => { jest.advanceTimersByTime(3000); });
  expect(fetchCall).toHaveBeenCalledTimes(callsBefore);
  expect(retry).toBeEnabled();
  await fireEvent.press(retry);
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))).toHaveLength(1);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

test('로그인 보안 오류를 같은 화면에 표시하고 토큰 복구 후 사용자가 재시도해야 다시 전송한다', async () => {
  const post = jest.fn(() => response(200, { data: account }));
  post.mockReturnValueOnce(authError(403, 'CSRF_INVALID'));
  loginFetch(post, response(200, { data: { ...account, childId: null } }));
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(screen.getByRole('alert')).toHaveTextContent('보안 확인을 다시 마쳤어요. 다시 로그인해 주세요.');
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'retry-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(post).toHaveBeenCalledTimes(2);
});

test('로그인 응답 유실 뒤 세션도 조회할 수 없으면 로그인 폼에서 안내하고 자동 재제출하지 않는다', async () => {
  const fetchCall = loginFetch(() => Promise.reject(new TypeError('offline')), authError(503, 'AUTH_STATE_UNAVAILABLE'));
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('guardian@example.test');
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))).toHaveLength(1);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

test('전송 뒤 로그인 응답이 유실되면 현재 계정으로 확인하고 비밀번호를 재전송하지 않는다', async () => {
  const fetchCall = loginFetch(() => Promise.reject(new Error('fixture transport failure')), response(200, { data: account }));
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))).toHaveLength(1);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

test('최근 앱 카드 복귀 중 로그인 POST에 온 429는 새 폼의 재제출도 막는다', async () => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const login = pendingResponse();
  let posts = 0;
  const fetchCall = loginFetch(
    () => ++posts === 1 ? login.promise : authError(401, 'LOGIN_FAILED'),
    authError(401, 'AUTHENTICATION_REQUIRED'),
  );
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  const taskReturn = jest.mocked(subscribeToTaskReentry).mock.calls[0][0];
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await act(() => taskReturn(1));
  await changeAppState('active');
  await act(() => login.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': '3' })));
  const submit = await screen.findByRole('button', { name: '로그인' });
  expect(submit).toBeDisabled();
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expect(posts).toBe(1);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
  await act(() => { jest.advanceTimersByTime(3000); });
  expect(submit).toBeEnabled();
  expect(posts).toBe(1);
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'guardian@example.test');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), ' ');
  await fireEvent.press(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('입력한 이메일과 비밀번호를 확인해 주세요.');
  expect(posts).toBe(2);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

test.each(['CSRF 먼저', '계정 먼저'])('첫 토큰 확인 429와 계정 401이 %s 도착해도 기한을 지킨다', async (order) => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const accountCheck = pendingResponse();
  const csrfCheck = pendingResponse();
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    if (String(input).endsWith('/auth/me')) return accountCheck.promise;
    return csrfCheck.promise;
  });
  await render(<App />);
  await finishSplash();
  if (order === 'CSRF 먼저') {
    await act(() => csrfCheck.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': '3' })));
    expect(await screen.findByRole('button', { name: '다시 시도' })).toBeDisabled();
  }
  await act(() => accountCheck.resolve(authError(401, 'AUTHENTICATION_REQUIRED')));
  const submit = await screen.findByRole('button', { name: '로그인' });
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'guardian@example.test');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'x');
  await fireEvent(screen.getByLabelText('비밀번호'), 'submitEditing');
  expect(fetchCall).toHaveBeenCalledTimes(2);
  if (order === '계정 먼저') {
    await act(() => csrfCheck.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': '3' })));
  }
  expect(submit).toBeDisabled();
  expect(fetchCall.mock.calls.map(([url, init]) => [new URL(String(url)).pathname, init?.method])).toEqual([
    ['/api/v1/auth/csrf', 'GET'], ['/api/v1/auth/me', 'GET'],
  ]);
  await act(() => { jest.advanceTimersByTime(3000); });
  expect(submit).toBeEnabled();
  expect(fetchCall).toHaveBeenCalledTimes(2);
});

test('열려 있는 폼에서 로그인 429의 대기시간이 지나면 대기 안내도 사라진다', async () => {
  jest.useFakeTimers();
  const fetchCall = loginFetch(() => authError(429, 'RATE_LIMITED', { 'Retry-After': '3' }), authError(401, 'AUTHENTICATION_REQUIRED'));
  await openLoginForm();
  const submit = screen.getByRole('button', { name: '로그인' });
  await fireEvent.press(submit);
  expect(submit).toBeDisabled();
  expect(screen.getByRole('alert')).toBeVisible();
  await act(() => { jest.advanceTimersByTime(3000); });
  expect(submit).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))).toHaveLength(1);
});

test('토큰을 기다리던 폼을 떠나면 이전 429로 새 세션 확인을 막거나 비밀번호를 보내지 않는다', async () => {
  const changeAppState = observeAppState();
  const oldCsrf = pendingResponse();
  let csrfRequests = 0;
  let accountChecks = 0;
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = String(input);
    if (path.endsWith('/auth/me')) {
      return ++accountChecks === 1 ? authError(401, 'AUTHENTICATION_REQUIRED') : response(200, { data: account });
    }
    if (path.endsWith('/auth/csrf')) {
      return ++csrfRequests === 1 ? oldCsrf.promise
        : response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic-csrf' });
    }
    if (path === `https://api.example.invalid${homePath}`) return response(200, { data: homeAtNoon });
    throw new Error('Retired form sent credentials');
  });
  await openLoginForm();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await act(() => oldCsrf.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': '30' })));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/login'))).toHaveLength(0);
  expect(accountChecks).toBe(2);
});

test('홈에서 백그라운드에 다녀오면 새 조회 중 홈을 숨기고 세션 만료를 로그인에 반영한다', async () => {
  const changeAppState = observeAppState();
  const expired = pendingResponse();
  markers.set(marker, 'true');
  const fetchCall = realFetch(response(200, { data: account }), expired.promise);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  await changeAppState('inactive');
  await changeAppState('active');
  expect(screen.getByText('함께한 시간')).toBeVisible();

  await changeAppState('background');
  expectHomeHidden();
  await changeAppState('active');
  await changeAppState('active');
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  expectHomeHidden();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/csrf'))).toHaveLength(1);

  await act(() => { expired.resolve(authError(401, 'AUTHENTICATION_REQUIRED')); });
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expectHomeHidden();
});

test('최근 앱 카드를 탭해 Android가 pause 없이 복귀해도 한 번 재조회하고 만료 전까지 이전 홈을 숨긴다', async () => {
  const held = pendingResponse();
  markers.set(marker, 'true');
  const fetchCall = realFetch(response(200, { data: account }), held.promise);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('함께한 시간')).toBeVisible();

  const onReturn = jest.mocked(subscribeToTaskReentry).mock.calls[0][0];
  jest.mocked(readForegroundGeneration).mockReturnValue(2);
  await act(() => { onReturn(1); });
  expect(screen.getByText('함께한 시간')).toBeVisible();
  await act(() => { onReturn(2); onReturn(2); });
  expectHomeHidden();
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
  await act(() => { held.resolve(authError(401, 'AUTHENTICATION_REQUIRED')); });
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
});

test('복귀 전 보호 요청의 늦은 401은 같은 경로로 들어온 새 사용자를 만료시키지 않는다', async () => {
  const changeAppState = observeAppState();
  const previous = pendingResponse();
  const next = pendingResponse();
  const fetchCall = realFetch(response(200, { data: account }), next.promise);
  const fetchFixture = fetchCall.getMockImplementation()!;
  fetchCall.mockImplementation((url, init) => String(url).endsWith('/children') ? previous.promise : fetchFixture(url, init));
  mockAccountLabel = '시험 사용자 A';
  markers.set(marker, 'true');
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('시험 사용자 A')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '아이 목록 확인' }));
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/children'))).toHaveLength(1);

  await changeAppState('background');
  await changeAppState('active');
  expect(screen.queryByText('시험 사용자 A')).not.toBeOnTheScreen();
  mockAccountLabel = '시험 사용자 B';
  await act(() => { next.resolve(response(200, { data: {
    ...account, accountId: '44444444-4444-4444-8444-444444444444', childId: '55555555-5555-4555-8555-555555555555',
  } })); });
  expect(await screen.findByText('시험 사용자 B')).toBeVisible();

  await act(() => { previous.resolve(authError(401, 'AUTHENTICATION_REQUIRED')); });
  expect(screen.getByText('시험 사용자 B')).toBeVisible();
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();
});

test('복귀 뒤 React가 최종 홈만 렌더해도 이전 사용자의 수신자를 새로 마운트한다', async () => {
  const createController = entry.createEntryController;
  let holdNotifications = false;
  let notify: (() => void) | undefined;
  jest.spyOn(entry, 'createEntryController').mockImplementation((client, readGeneration) => {
    const controller = createController(client, readGeneration);
    return {
      ...controller,
      subscribe: listener => controller.subscribe(() => {
        if (holdNotifications) notify = listener;
        else listener();
      }),
    };
  });
  const changeAppState = observeAppState();
  markers.set(marker, 'true');
  mockAccountLabel = '시험 사용자 A';
  const nextAccount = { ...account, accountId: '44444444-4444-4444-8444-444444444444' };
  realFetch(response(200, { data: account }), response(200, { data: nextAccount }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('시험 사용자 A')).toBeVisible();

  holdNotifications = true;
  await changeAppState('background');
  mockAccountLabel = '시험 사용자 B';
  await changeAppState('active');
  await act(() => { notify?.(); });

  expect(await screen.findByText('시험 사용자 B')).toBeVisible();
  expect(screen.queryByText('시험 사용자 A')).not.toBeOnTheScreen();
});

test('첫 조회의 늦은 성공은 복귀 후 확인된 로그인 화면을 되돌리지 않는다', async () => {
  const changeAppState = observeAppState();
  const previous = pendingResponse();
  markers.set(marker, 'true');
  realFetch(previous.promise, authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();

  await changeAppState('background');
  await changeAppState('active');
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  await act(() => { previous.resolve(response(200, { data: account })); });
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expectHomeHidden();
});

test('복귀 조회가 503이면 이전 아이 등록 화면을 가린 채 재시도를 안내한다', async () => {
  const changeAppState = observeAppState();
  markers.set(marker, 'true');
  realFetch(response(200, { data: { ...account, childId: null } }), authError(503, 'AUTH_STATE_UNAVAILABLE'));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();

  await changeAppState('background');
  await changeAppState('active');
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByRole('header', { name: '연결이 원활하지 않아요' })).toBeVisible();
  expect(screen.queryByRole('header', { name: /^(아이 프로필|홈|보호자 로그인)$/ })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
});

async function finishSplash() {
  await fireEvent.press(screen.getByRole('button', { name: '스플래시 마치기' }));
}

test.each(['missing-url', 'production-mock'])('유효하지 않은 설정 %s는 요청이나 목적지 표시 없이 안내한다', async problem => {
  if (problem === 'missing-url') delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else {
    process.env.EXPO_PUBLIC_APP_ENV = 'production';
    process.env.EXPO_PUBLIC_API_MODE = 'mock';
  }
  markers.set(marker, 'true');
  const fetchCall = realFetch();
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('앱 설정을 확인할 수 없어요.')).toBeVisible();
  expect(fetchCall).not.toHaveBeenCalled();
  expect(screen.queryByRole('header')).not.toBeOnTheScreen();
});

async function openOnboardingPermissions() {
  expect(await screen.findByRole('header', { name: '아이의 하루를 들어주는 마음 친구, 도담이' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '다음' }));
  await fireEvent.press(screen.getByRole('button', { name: '다음' }));
  expect(getRecordingPermissionsAsync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
}

async function skipOnboardingPermissions() {
  await openOnboardingPermissions();
  await fireEvent.press(screen.getByRole('button', { name: '다음에 할래요' }));
}

function observePermissionActions() {
  const check = jest.spyOn(PermissionsAndroid, 'check');
  const single = jest.spyOn(PermissionsAndroid, 'request');
  const multiple = jest.spyOn(PermissionsAndroid, 'requestMultiple');
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  const url = jest.spyOn(Linking, 'openURL');
  const intent = jest.spyOn(Linking, 'sendIntent');
  return () => {
    expect(check).not.toHaveBeenCalled();
    expect(single).not.toHaveBeenCalled();
    expect(multiple).not.toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
    expect(url).not.toHaveBeenCalled();
    expect(intent).not.toHaveBeenCalled();
  };
}

function expectCheckImage(card: ReturnType<typeof screen.getByRole>, checked: boolean) {
  expect(card).toBeVisible();
  const sources = card.queryAll(node => node.props.source !== undefined).map(node => node.props.source);
  expect(sources).toContainEqual(expect.objectContaining({
    testUri: expect.stringContaining(checked ? 'check-active.png' : 'check-empty.png'),
  }));
}

function expectMicrophoneCheck(checked: boolean) {
  expectCheckImage(screen.getByRole('checkbox', { name: '마이크 권한', checked }), checked);
}

function expectFixedPermissionCards() {
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /카메라|알림|다음 권한 설정하기/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: /카메라|알림/ })).not.toBeOnTheScreen();
  for (const name of ['카메라/사진', '알림']) {
    const card = screen.getByRole('text', { name });
    expect(card).not.toHaveProp('accessibilityState');
    expect(card).not.toHaveProp('onPress');
    expectCheckImage(card, true);
  }
}

test('이미 허용된 마이크는 권한 화면에 들어오면 바로 체크되고 시작하기로 로그인까지 이동한다', async () => {
  const expectNoNativeAction = observePermissionActions();
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValue(microphoneStatus(PermissionStatus.GRANTED));
  realFetch(authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  expectMicrophoneCheck(true);
  expectFixedPermissionCards();
  expect(screen.queryByRole('header', { name: /마이크 권한|카메라|알림/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '권한 설정 시작하기' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expectNoNativeAction();
});

test.each([
  { state: '미결정', status: PermissionStatus.UNDETERMINED },
  { state: '기존 거부', status: PermissionStatus.DENIED },
])('$state 상태에서는 권한 화면을 열어도 자동 체크·진행·권한 요청이 없다', async ({ status }) => {
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValue(microphoneStatus(status, status !== PermissionStatus.DENIED));
  realFetch(authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  expectMicrophoneCheck(false);
  expectFixedPermissionCards();
  expect(screen.getByRole('button', { name: '다음에 할래요' })).toBeEnabled();
  expect(screen.queryByRole('header', { name: /마이크 권한|카메라|알림/ })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '권한 설정 시작하기' })).toBeEnabled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
});

test.each(['미결정', '개별 생략'])('%s 후 복귀할 때 마이크 허용과 철회가 자동 반영되고 다른 두 체크는 고정된다', async state => {
  const changeAppState = observeAppState();
  const expectNoNativeAction = observePermissionActions();
  const read = jest.mocked(getRecordingPermissionsAsync);
  realFetch(...Array.from({ length: 3 }, () => authError(401, 'AUTHENTICATION_REQUIRED')));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  if (state === '개별 생략') {
    await fireEvent.press(screen.getByRole('checkbox', { name: '마이크 권한' }));
    await fireEvent.press(screen.getByRole('button', { name: '건너뛰기' }));
  }
  expectMicrophoneCheck(false);
  expectFixedPermissionCards();
  const before = read.mock.calls.length;
  for (const [index, status] of [PermissionStatus.GRANTED, PermissionStatus.DENIED].entries()) {
    await changeAppState('background');
    read.mockResolvedValue(microphoneStatus(status, false));
    jest.mocked(readForegroundGeneration).mockReturnValue(index + 1);
    await changeAppState('active');
    await changeAppState('active');
    expect(read).toHaveBeenCalledTimes(before + index + 1);
    expectMicrophoneCheck(status === PermissionStatus.GRANTED);
    expect(screen.getByRole('button', {
      name: status === PermissionStatus.GRANTED ? '시작하기' : '권한 설정 시작하기',
    })).toBeEnabled();
    expectFixedPermissionCards();
  }
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expectNoNativeAction();
});

test('처음 조회가 늦어도 전체 생략할 수 있고 뒤늦은 허용은 로그인을 방해하지 않는다', async () => {
  const initial = pause();
  jest.mocked(getRecordingPermissionsAsync).mockImplementationOnce(async () => {
    await initial.wait();
    return microphoneStatus(PermissionStatus.GRANTED);
  });
  const expectNoNativeAction = observePermissionActions();
  realFetch(authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  await fireEvent.press(screen.getByRole('button', { name: '다음에 할래요' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  await act(() => { initial.release(); });
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expectNoNativeAction();
});

test('복귀 후 조회한 마이크 허용을 이전의 늦은 거부 결과가 덮지 않는다', async () => {
  const changeAppState = observeAppState();
  const initial = pause();
  jest.mocked(getRecordingPermissionsAsync).mockImplementationOnce(async () => {
    await initial.wait();
    return microphoneStatus(PermissionStatus.DENIED, false);
  }).mockResolvedValue(microphoneStatus(PermissionStatus.GRANTED));
  realFetch(authError(401, 'AUTHENTICATION_REQUIRED'), authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expectMicrophoneCheck(true);
  await act(() => { initial.release(); });
  expectMicrophoneCheck(true);
  expectFixedPermissionCards();
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
});

test('마이크 요청 중 앱이 복귀해도 권한을 중복 조회·요청하지 않고 허용 응답으로 자동 체크한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const changeAppState = observeAppState();
  const prompt = pause();
  jest.mocked(requestRecordingPermissionsAsync).mockImplementationOnce(async () => {
    await prompt.wait();
    return microphoneStatus(PermissionStatus.GRANTED);
  });
  realFetch(authError(401, 'AUTHENTICATION_REQUIRED'), authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  await fireEvent.press(screen.getByRole('checkbox', { name: '마이크 권한' }));
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '계속' }));
  await waitFor(() => expect(requestRecordingPermissionsAsync).toHaveBeenCalledTimes(1));
  const before = jest.mocked(getRecordingPermissionsAsync).mock.calls.length;
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(before);
  await act(() => { prompt.release(); });
  expectMicrophoneCheck(true);
  expect(requestRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
});

test('iPad에서 마이크를 건너뛰면 OS 요청과 다음 팝업 없이 시작하기로 로그인까지 이동한다', async () => {
  if (Platform.OS !== 'ios') throw new Error('iOS 테스트 환경이 필요합니다.');
  jest.spyOn(Platform, 'isPad', 'get').mockReturnValue(true);
  const expectNoNativeAction = observePermissionActions();
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  await fireEvent.press(screen.getByRole('button', { name: '권한 설정 시작하기' }));
  expect(screen.getByRole('header', { name: '마이크 권한' })).toBeVisible();
  expect(screen.getByRole('button', { name: '계속' })).toBeEnabled();
  const [modal] = screen.container.queryAll(node => node.type === 'Modal');
  const dismiss = modal.props.onDismiss as () => void;
  await fireEvent.press(screen.getByRole('button', { name: '건너뛰기' }));
  await act(() => { dismiss(); });
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expectMicrophoneCheck(false);
  expectFixedPermissionCards();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expectNoNativeAction();
  expect([...markers]).toEqual([[marker, 'true']]);
});

test('카메라/사진과 알림은 처음부터 고정 체크이며 터치해도 권한·외부 앱을 열거나 상태를 저장하지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const expectNoNativeAction = observePermissionActions();
  const fetchCall = realFetch(authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  const before = fetchCall.mock.calls.length;
  const labels = ['마이크 권한', '카메라/사진', '알림'];
  expect(screen.container.queryAll(node => labels.includes(node.props.accessibilityLabel))
    .map(node => node.props.accessibilityLabel)).toEqual(labels);
  expectFixedPermissionCards();
  for (const name of ['알림', '카메라/사진']) {
    await fireEvent.press(screen.getByRole('text', { name }));
    expectFixedPermissionCards();
    expectMicrophoneCheck(false);
    expect(screen.getByRole('button', { name: '권한 설정 시작하기' })).toBeEnabled();
    expectNoNativeAction();
  }
  expect(fetchCall).toHaveBeenCalledTimes(before);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '다음에 할래요' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect([...markers]).toEqual([[marker, 'true']]);
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expectNoNativeAction();
});

test.each([true, false])('마이크 허용 여부(%s)와 무관하게 시작하기로 오프라인 로그인 화면을 연다', async granted => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const expectNoNativeAction = observePermissionActions();
  jest.mocked(requestRecordingPermissionsAsync).mockResolvedValue({
    status: granted ? PermissionStatus.GRANTED : PermissionStatus.DENIED, granted, canAskAgain: true, expires: 'never',
  });
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();
  await fireEvent.press(screen.getByRole('button', { name: '권한 설정 시작하기' }));
  expect(screen.getByRole('header', { name: '마이크 권한' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '계속' }));
  expect(await screen.findByRole('checkbox', { name: '마이크 권한', checked: granted, disabled: false })).toBeVisible();
  expectMicrophoneCheck(granted);
  expectFixedPermissionCards();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(requestRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expectNoNativeAction();
  expect([...markers]).toEqual([[marker, 'true']]);
});

test('첫 실행에서 서버에 연결할 수 없어도 전체 생략 후 입력하고 로그인할 때만 연결 오류를 본다', async () => {
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
  await render(<App />);
  await finishSplash();
  await skipOnboardingPermissions();
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  await fillLoginForm('guardian@example.test', 'fixture-password');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('guardian@example.test');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('fixture-password');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  const before = fetchCall.mock.calls.length;
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(screen.getByText('인터넷 연결을 확인한 뒤 다시 시도해 주세요.')).toBeVisible();
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(fetchCall.mock.calls.length).toBeGreaterThan(before);
  expect(fetchCall.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});

test('첫 실행의 계정 조회가 늦어도 입력할 수 있고 뒤늦은 401이 입력을 지우지 않는다', async () => {
  const held = pendingResponse();
  const fetchCall = realFetch(held.promise);
  await render(<App />);
  await finishSplash();
  await skipOnboardingPermissions();
  await fillLoginForm('guardian@example.test', 'fixture-password');
  await act(() => held.resolve(authError(401, 'AUTHENTICATION_REQUIRED')));
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('guardian@example.test');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('fixture-password');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(fetchCall.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});

test('첫 실행에서 입력 중 확인된 로그인 세션이 우선하고 입력한 비밀번호를 전송하지 않는다', async () => {
  const held = pendingResponse();
  const fetchCall = realFetch(held.promise);
  await render(<App />);
  await finishSplash();
  await skipOnboardingPermissions();
  await fillLoginForm('guardian@example.test', 'fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(fetchCall.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  await act(() => held.resolve(response(200, { data: { ...account, childId: null } })));
  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(screen.queryByLabelText('비밀번호')).not.toBeOnTheScreen();
  expect(fetchCall.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});

test('첫 실행 중 먼저 도착한 401은 온보딩 완료 뒤 로그인으로 이어지고 재실행 때 안내를 건너뛴다', async () => {
  const fetchCall = realFetch(authError(401, 'AUTHENTICATION_REQUIRED'), authError(401, 'AUTHENTICATION_REQUIRED'));
  await render(<App />);
  expect(fetchCall.mock.calls.map(([url]) => url)).toEqual([
    'https://api.example.invalid/api/v1/auth/csrf', 'https://api.example.invalid/api/v1/auth/me',
  ]);
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();

  await finishSplash();
  await skipOnboardingPermissions();
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect([...markers]).toEqual([[marker, 'true']]);

  await screen.unmount();
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByRole('header', { name: '아이의 하루를 들어주는 마음 친구, 도담이' })).not.toBeOnTheScreen();
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect(getRecordingPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
});

test('저장소 오류가 있어도 안내를 볼 수 있고 쓰기가 실패한 뒤 이번 실행의 목적지로 이동한다', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('Storage unavailable'));
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Storage unavailable'));
  realFetch(response(200, { data: account }), response(200, { data: account }));
  await render(<App />);
  await finishSplash();
  await skipOnboardingPermissions();
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(markers.size).toBe(0);

  await screen.unmount();
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: '아이의 하루를 들어주는 마음 친구, 도담이' })).toBeVisible();
});

test('권한 안내 중 앱 상태가 바뀌어도 같은 안내를 유지하고 복귀 조회는 한 번만 한다', async () => {
  const changeAppState = observeAppState();
  const fetchCall = realFetch(response(200, { data: account }), response(200, { data: account }));
  await render(<App />);
  await finishSplash();
  await openOnboardingPermissions();

  await changeAppState('inactive');
  await changeAppState('active');
  expect(screen.getByRole('button', { name: '다음에 할래요' })).toBeVisible();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(1);

  await changeAppState('background');
  await changeAppState('active');
  await changeAppState('active');
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
  await fireEvent.press(screen.getByRole('button', { name: '다음에 할래요' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
});

test('mock 모드는 실제 fetch에 닿지 않고 Google 로그인 후 미등록 계정을 아이 등록으로 분기한다', async () => {
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  markers.set(marker, 'true');
  const fetchCall = realFetch();
  await render(<App />);
  await finishSplash();
  await fireEvent.press(await screen.findByRole('button', { name: 'Google로 로그인' }));
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(fetchCall).not.toHaveBeenCalled();
});

test('real 모드의 조회 실패 동안 목적지를 숨기고 명시적 재시도 뒤 목적지를 렌더링한다', async () => {
  markers.set(marker, 'true');
  const fetchCall = realFetch(authError(503, 'AUTH_STATE_UNAVAILABLE'), response(200, { data: account }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();
  expectHomeHidden();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(1);

  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
});

test('공통 세션을 쓰는 보호 목적지가 현재 401을 전달하면 홈을 내리고 로그인으로 전환한다', async () => {
  markers.set(marker, 'true');
  realFetch(response(200, { data: account }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '아이 목록 확인' }));
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expectHomeHidden();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test.each(['앱 사용 중', '백그라운드 복귀'])('429 %s: 기한이 지나도 사용자가 눌러야 다시 조회한다', async (scenario) => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  markers.set(marker, 'true');
  const fetchCall = realFetch(authError(429, 'RATE_LIMITED', { 'Retry-After': '3' }), response(200, { data: account }));
  await render(<App />);
  await finishSplash();
  const retry = await screen.findByRole('button', { name: '다시 시도' });
  expect(retry).toBeDisabled();

  if (scenario === '백그라운드 복귀') {
    await changeAppState('background');
    jest.setSystemTime(Date.now() + 3_000);
    await changeAppState('active');
  } else {
    await act(async () => { await jest.advanceTimersByTimeAsync(3_000); });
  }
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
});

test('네이티브 예약 한도를 넘는 Retry-After 값에서도 실제 마감까지 재시도를 잠근다', async () => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const fetchCall = realFetch(authError(429, 'RATE_LIMITED', { 'Retry-After': '2147485' }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '다시 시도' })).toBeDisabled();

  await act(async () => { await jest.advanceTimersByTimeAsync(2_147_483_648); });
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeDisabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(1_352); });
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
  expect(fetchCall.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(1);
});

const homePath = `/api/v1/children/${account.childId}/home`;
const homeAtNoon = createHomeFixture({ serverTime: '2026-11-24T12:00:00+09:00' });

function homeServer(readHome: () => Response | Promise<Response>, getAccount: () => Response | Promise<Response> = () => response(200, { data: account })) {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/auth/csrf')) {
      return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'public-test-fixture' });
    }
    if (path.endsWith('/auth/me')) return getAccount();
    if (path === homePath && init?.method === 'GET' && init.credentials === 'include') return readHome();
    throw new Error('Unexpected home fixture request');
  });
}

test('등록된 아이의 ID로 일반 앱 진입에서 홈을 한 번만 조회한다', async () => {
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(screen.getByText(`${homeAtNoon.daysTogether}일째`)).toBeVisible();
  expect(server.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/api/v1/auth/csrf', '/api/v1/auth/me', homePath,
  ]);
  expect(screen.queryByRole('header', { name: /^아이 (프로필|등록)$/ })).not.toBeOnTheScreen();
});

test.each([
  [response(200, { data: { ...account, childId: null } }), '아이 프로필'],
  [authError(401, 'AUTHENTICATION_REQUIRED'), '보호자 로그인'],
])('%# 홈 진입 대상이 아니면 홈 요청을 보내지 않는다', async (accountResponse, heading) => {
  markers.set(marker, 'true');
  const home = jest.fn(() => response(200, { data: homeAtNoon }));
  homeServer(home, () => accountResponse);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: heading })).toBeVisible();
  expect(home).not.toHaveBeenCalled();
});

test.each<[string, string | null]>([
  ['대화하기', null],
  ['도담이 캐릭터로 대화하기', null],
  ['이어하기', '33333333-3333-4333-8333-333333333333'],
  ['도담이 캐릭터로 이어하기', '33333333-3333-4333-8333-333333333333'],
])('%s 연타로 인증한 아이의 대화를 한 번만 요청하고 실패 후 돌아오면 홈만 다시 조회한다', async (label, activeConversationId) => {
  Object.assign(AppState, { currentState: 'active' });
  markers.set(marker, 'true');
  const data = { ...homeAtNoon, activeConversationId };
  const home = jest.fn(() => response(200, { data }));
  const server = homeServer(home);
  await render(<App />);
  await finishSplash();
  const button = await screen.findByRole('button', { name: label });
  server.mockResolvedValueOnce(authError(400, 'VALIDATION_FAILED'));
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(screen.queryByText('대화 화면을 준비하고 있어요.', { includeHiddenElements: true })).toBeNull();
  const path = '/api/v1/children/' + account.childId + '/conversations' + (activeConversationId ? '/' + activeConversationId + '/resume' : '');
  expect(await screen.findByRole('header', {
    name: activeConversationId ? '이야기를 불러오지 못했어요' : '이야기를 시작하지 못했어요',
  })).toBeVisible();
  expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '홈으로' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.mock.calls.map(([url, init]) => [init?.method, new URL(String(url)).pathname])).toEqual([
    ['GET', '/api/v1/auth/csrf'], ['GET', '/api/v1/auth/me'], ['GET', homePath], ['POST', path], ['GET', homePath],
  ]);
});

test('이용 시간 밖에도 보호자 모드를 열 수 있고 인증번호를 요청하기 전에 닫으면 메일을 보내지 않는다', async () => {
  markers.set(marker, 'true');
  const data = createHomeFixture({ serverTime: '2026-11-24T02:00:00+09:00' });
  const home = jest.fn(() => response(200, { data }));
  const server = homeServer(home);
  await render(<App />);
  await finishSplash();
  const button = await screen.findByRole('button', { name: '보호자 모드' });
  await fireEvent.press(button);
  await fireEvent.press(button);
  expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeEnabled();
  expect(screen.queryByText('보호자 모드를 준비하고 있어요.')).toBeNull();
  expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
  expect(screen.queryByText(account.email, { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /닫기/ }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(home).toHaveBeenCalledTimes(2);
  expect(server.mock.calls.filter(([, init]) => init?.method !== 'GET')).toHaveLength(0);
  expect(server.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(1);
});

test('홈 429는 기한이 지나 복귀해도 직접 요청할 때만 홈을 다시 조회한다', async () => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const changeAppState = observeAppState();
  const home = jest.fn(() => authError(429, 'RATE_LIMITED', { 'Retry-After': '8' }))
    .mockImplementationOnce(() => authError(429, 'RATE_LIMITED', { 'Retry-After': '8' }))
    .mockImplementationOnce(() => response(200, { data: homeAtNoon }));
  const server = homeServer(home);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '8초 후 다시 시도 가능' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  jest.setSystemTime(Date.now() + 86_400_000);
  await changeAppState('background');
  await changeAppState('active');
  expect(await screen.findByRole('button', { name: '8초 후 다시 시도 가능' })).toBeDisabled();
  expect(home).toHaveBeenCalledTimes(1);
  await act(() => { jest.advanceTimersByTime(7_999); });
  expect(screen.getByRole('button', { name: '1초 후 다시 시도 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeEnabled();
  expect(home).toHaveBeenCalledTimes(1);
  await changeAppState('background');
  await changeAppState('active');
  const retry = await screen.findByRole('button', { name: '다시 시도하기', disabled: false });
  expect(home).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header', { name: '다시 시도할 수 있어요' })).toBeVisible();
  const beforeRetry = server.mock.calls.length;
  await fireEvent.press(retry);
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(home).toHaveBeenCalledTimes(2);
  expect(server.mock.calls.slice(beforeRetry).map(([url, init]) => [init?.method, new URL(String(url)).pathname]))
    .toEqual([['GET', homePath]]);
});

test.each([
  [authError(404, 'RESOURCE_NOT_FOUND'), '아이의 홈 정보를 확인할 수 없어요'],
  [authError(401, 'AUTHENTICATION_REQUIRED'), '보호자 로그인'],
])('%# 홈 응답의 오류는 아이 등록으로 보내지 않는다', async (homeResponse, heading) => {
  markers.set(marker, 'true');
  homeServer(() => homeResponse);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: heading })).toBeVisible();
  if (heading === '아이의 홈 정보를 확인할 수 없어요') expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('header', { name: /^아이 (프로필|등록)$/ })).not.toBeOnTheScreen();
});

test('홈 429는 다른 계정으로 복귀하면 이전 제한과 아이 정보를 넘기지 않는다', async () => {
  markers.set(marker, 'true');
  const changeAppState = observeAppState();
  const nextPath = `/api/v1/children/${registeredChildId}/home`;
  let changed = false;
  const server = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (init?.method !== 'GET' || init.credentials !== 'include') throw new Error('Unexpected request');
    if (path.endsWith('/auth/csrf')) {
      return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'public-test-fixture' });
    }
    if (path.endsWith('/auth/me')) return response(200, { data: changed ? { ...accountB, childId: registeredChildId } : account });
    if (path === homePath) return authError(429, 'RATE_LIMITED', { 'Retry-After': '60' });
    if (path === nextPath) return response(200, { data: createHomeFixture({ childId: registeredChildId }) });
    throw new Error('Unexpected endpoint');
  });
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '60초 후 다시 시도 가능' })).toBeDisabled();
  await changeAppState('background');
  expect(screen.queryByRole('button', { name: /다시 시도/ })).not.toBeOnTheScreen();
  changed = true;
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/api/v1/auth/csrf', '/api/v1/auth/me', homePath, '/api/v1/auth/me', nextPath,
  ]);
});

const logoutDialogCopy = {
  failed: ['로그아웃하지 못했어요', '잠시 후 다시 시도해 주세요.'],
  connection: ['로그아웃하지 못했어요', '인터넷 연결을 확인해 주세요.'],
  limited: ['요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.'],
} as const;

async function expectLogoutDialog(kind: keyof typeof logoutDialogCopy) {
  const [title, description] = logoutDialogCopy[kind];
  const confirm = await screen.findByRole('button', { name: '확인' });
  expect(screen.getByRole('alert')).toHaveTextContent(title);
  expect(screen.getByText(title)).toBeVisible();
  expect(screen.getByText(description)).toBeVisible();
  expect(screen.queryByRole('button', {
    name: /로그아웃|보호자 모드|대화하기|홈으로 돌아가기|다시 시도하기/,
  })).not.toBeOnTheScreen();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  return confirm;
}

async function closeGuardianSetup() {
  await fireEvent.press(await screen.findByRole('button', { name: '보호자 모드' }));
  expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /닫기/ }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
}

test.each(['홈', '홈 조회 실패', '보호자 인증 취소 후 홈', '대화 실패 후 홈'])('%s에서 로그아웃 거절을 닫으면 재조회 없이 같은 화면을 유지한다', async origin => {
  markers.set(marker, 'true');
  if (origin === '대화 실패 후 홈') Object.assign(AppState, { currentState: 'active' });
  const failedHome = origin === '홈 조회 실패';
  const server = homeServer(() => failedHome ? authError(404, 'RESOURCE_NOT_FOUND') : response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  if (origin === '보호자 인증 취소 후 홈') {
    await closeGuardianSetup();
  } else if (origin === '대화 실패 후 홈') {
    const talk = await screen.findByRole('button', { name: '대화하기' });
    server.mockResolvedValueOnce(authError(400, 'VALIDATION_FAILED'));
    await fireEvent.press(talk);
    await fireEvent.press(await screen.findByRole('button', { name: '홈으로' }));
  }
  const previous = failedHome ? '아이의 홈 정보를 확인할 수 없어요' : '함께한 시간';
  expect(await screen.findByText(previous)).toBeVisible();
  const before = server.mock.calls.length;
  for (let attempt = 1; attempt <= 2; attempt++) {
    server.mockResolvedValueOnce(authError(400, 'VALIDATION_FAILED'));
    await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
    const confirm = await expectLogoutDialog('failed');
    expect(screen.queryByText(previous)).not.toBeOnTheScreen();
    await fireEvent.press(confirm);
    expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
    expect(screen.getByText(previous)).toBeVisible();
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
    expect(server.mock.calls.slice(before).map(([url, init]) => [init?.method, new URL(String(url)).pathname, init?.body]))
      .toEqual(Array(attempt).fill(['POST', '/api/v1/auth/logout', undefined]));
  }
});

test('홈에서 로그아웃만 제한되면 다른 동작을 허용하고 기한이 지나도 자동 전송하지 않는다', async () => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  server.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '4' }));
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  const confirm = await expectLogoutDialog('limited');
  await act(() => { jest.advanceTimersByTime(1_000); });
  await fireEvent.press(confirm);
  expect(screen.getByRole('button', { name: '3초 후 로그아웃 가능' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '보호자 모드' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(2_999); });
  expect(screen.getByRole('button', { name: '1초 후 로그아웃 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  expect(server.mock.calls).toHaveLength(4);
  const posts = server.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts.map(([url, init]) => [new URL(String(url)).pathname, init?.body])).toEqual([['/api/v1/auth/logout', undefined]]);
  expect(posts[0][1]?.credentials).toBe('include');
  expect(new Headers(posts[0][1]?.headers).has('X-XSRF-TOKEN')).toBe(true);
});

test.each(['홈 조회 실패', '보호자 인증 취소 후 홈'])('%s 로그아웃 제한은 닫은 뒤 해당 버튼에만 남고 만료돼도 팝업을 다시 열지 않는다', async origin => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const failedHome = origin === '홈 조회 실패';
  const server = homeServer(() => failedHome ? authError(404, 'RESOURCE_NOT_FOUND') : response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  if (!failedHome) await closeGuardianSetup();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  server.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '2' }));
  await fireEvent.press(logout);
  await fireEvent.press(await expectLogoutDialog('limited'));
  const blocked = screen.getByRole('button', { name: '2초 후 로그아웃 가능' });
  expect(blocked).toBeDisabled();
  await fireEvent.press(blocked);
  expect(screen.getByRole('button', { name: failedHome ? '다시 시도하기' : '보호자 모드' })).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(2_000); });
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  expect(server.mock.calls.map(([url, init]) => [init?.method, new URL(String(url)).pathname])).toEqual([
    ['GET', '/api/v1/auth/csrf'], ['GET', '/api/v1/auth/me'], ['GET', homePath],
    ...(failedHome ? [] : [['GET', homePath]]), ['POST', '/api/v1/auth/logout'],
  ]);
});

test('로그아웃 제한이 팝업에서 끝나도 직접 닫고 같은 계정으로 복귀하면 안내가 반복되지 않는다', async () => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const changeAppState = observeAppState();
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  server.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '2' }));
  await fireEvent.press(logout);
  const confirm = await expectLogoutDialog('limited');
  await act(() => { jest.advanceTimersByTime(2_000); });
  expect(confirm).toBeVisible();
  expect(screen.getByText('요청이 많아요')).toBeVisible();
  expect(server.mock.calls).toHaveLength(4);
  await fireEvent.press(confirm);
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(server.mock.calls.slice(3).map(([url, init]) => [init?.method, new URL(String(url)).pathname])).toEqual([
    ['POST', '/api/v1/auth/logout'], ['GET', '/api/v1/auth/me'], ['GET', homePath],
  ]);
});

test.each([undefined, '1.5'])('로그아웃 제한 시간이 %s이면 팝업을 닫은 뒤 임의 대기 없이 수동으로 재시도한다', async header => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  server.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', header ? { 'Retry-After': header } : undefined));
  await fireEvent.press(logout);
  await fireEvent.press(await expectLogoutDialog('limited'));
  expect(screen.queryByText(/초 후 로그아웃 가능/)).not.toBeOnTheScreen();
  const retry = screen.getByRole('button', { name: '로그아웃' });
  expect(retry).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(60_000); });
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  expect(server.mock.calls).toHaveLength(4);
  server.mockResolvedValueOnce(authError(400, 'VALIDATION_FAILED'));
  await fireEvent.press(retry);
  await fireEvent.press(await expectLogoutDialog('failed'));
  expect(server.mock.calls.slice(3).map(([url, init]) => [init?.method, new URL(String(url)).pathname]))
    .toEqual([['POST', '/api/v1/auth/logout'], ['POST', '/api/v1/auth/logout']]);
});

test('로그아웃 전송 전 CSRF 연결 실패는 연결 팝업만 열고 POST를 추가로 보내지 않는다', async () => {
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  // 첫 요청은 보안 거절로 끝난다. 토큰 갱신도 실패시켜 다음 수동 시도에서 발급이 필요하게 한다.
  server.mockResolvedValueOnce(authError(403, 'CSRF_INVALID')).mockRejectedValueOnce(new TypeError('Offline'));
  await fireEvent.press(logout);
  await fireEvent.press(await expectLogoutDialog('failed'));
  server.mockRejectedValueOnce(new TypeError('Offline'));
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  await fireEvent.press(await expectLogoutDialog('connection'));
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(server.mock.calls.slice(3).map(([url, init]) => [init?.method, new URL(String(url)).pathname])).toEqual([
    ['POST', '/api/v1/auth/logout'], ['GET', '/api/v1/auth/csrf'], ['GET', '/api/v1/auth/csrf'],
  ]);
});

test('로그아웃 제한 팝업에서 복귀할 때 세션 확인이 우선이며 다른 계정에 이전 제한을 노출하지 않는다', async () => {
  markers.set(marker, 'true');
  const changeAppState = observeAppState();
  const next = pendingResponse();
  const me = jest.fn<() => Response | Promise<Response>>().mockReturnValueOnce(response(200, { data: account }))
    .mockReturnValueOnce(next.promise);
  const server = homeServer(() => response(200, { data: homeAtNoon }), me);
  await render(<App />);
  await finishSplash();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  server.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '60' }));
  await fireEvent.press(logout);
  await expectLogoutDialog('limited');
  await changeAppState('background');
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await waitFor(() => expect(me).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('progressbar')).toBeBusy();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  await act(() => { next.resolve(response(200, { data: { ...accountB, childId: null } })); });
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.queryByText('요청이 많아요')).not.toBeOnTheScreen();
  expect(server.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

test('로그아웃 401 만료는 거절 팝업 없이 홈을 가리고 로그인으로 이동한다', async () => {
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  const logout = await screen.findByRole('button', { name: '로그아웃' });
  server.mockResolvedValueOnce(authError(401, 'AUTHENTICATION_REQUIRED'));
  await fireEvent.press(logout);
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
  expect(server.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

test('홈 오류에서 로그아웃 응답이 유실되면 화면을 가리고 계정 확인 후 로그인으로 이동한다', async () => {
  markers.set(marker, 'true');
  const held = pendingResponse();
  const me = jest.fn<() => Response | Promise<Response>>().mockReturnValueOnce(response(200, { data: account }))
    .mockReturnValueOnce(held.promise);
  const server = homeServer(() => authError(404, 'RESOURCE_NOT_FOUND'), me);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '다시 시도하기' })).toBeEnabled();
  server.mockRejectedValueOnce(new TypeError('Response lost'));
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  await waitFor(() => expect(me).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('progressbar')).toBeBusy();
  expect(screen.queryByRole('button', { name: '다시 시도하기' })).not.toBeOnTheScreen();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
  expect(screen.queryByText('인터넷 연결을 확인해 주세요.')).not.toBeOnTheScreen();
  await act(() => { held.resolve(authError(401, 'AUTHENTICATION_REQUIRED')); });
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
  expect(server.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => new URL(String(url)).pathname))
    .toEqual(['/api/v1/auth/logout']);
  expect(server.mock.calls.filter(([url]) => String(url).endsWith('/home'))).toHaveLength(1);
});

test('홈 재확인에서 401 본문을 기다리는 중에는 이전 아이의 홈을 숨긴다', async () => {
  markers.set(marker, 'true');
  const data = createHomeFixture({ serverTime: homeAtNoon.availability.serverTime, closing: true });
  const expired = authError(401, 'AUTHENTICATION_REQUIRED');
  const copy = expired.clone();
  const body = pauseBody(copy);
  jest.spyOn(expired, 'clone').mockReturnValueOnce(copy);
  const home = jest.fn(() => expired).mockReturnValueOnce(response(200, { data }));
  homeServer(home);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByText(`${data.daysTogether}일째`)).toBeVisible();

  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  await waitFor(() => expect(body.wait).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(`${data.daysTogether}일째`)).not.toBeOnTheScreen();

  await act(() => { body.release(); });
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
});

test.each([200, 401])('로그아웃 전 홈 %s 본문이 늦어도 새 계정 홈만 표시한다', async status => {
  const changeAppState = observeAppState();
  const createController = jest.spyOn(entry, 'createEntryController');
  const serverTime = homeAtNoon.availability.serverTime;
  const first = createHomeFixture({ nickname: '이전아이', serverTime, joinedAt: '2026-11-21T09:00:00+09:00' });
  const next = createHomeFixture({ nickname: '새아이', serverTime, joinedAt: '2026-11-04T09:00:00+09:00' });
  const firstDays = `${first.daysTogether}일째`;
  const nextDays = `${next.daysTogether}일째`;
  const late = status === 200 ? response(200, { data: first }) : authError(401, 'AUTHENTICATION_REQUIRED');
  const copy = status === 401 ? late.clone() : late;
  const body = pauseBody(copy);
  if (status === 401) jest.spyOn(late, 'clone').mockReturnValueOnce(copy);
  const logout = pause();
  const home = jest.fn((session: typeof account) => response(200, { data: session === accountA ? first : next }))
    .mockReturnValueOnce(response(200, { data: first })).mockReturnValueOnce(late);
  const server = authFlowFetch({ home, logout: logout.wait });

  await openLoginForm(accountA.email);
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText(firstDays)).toBeVisible();
  await changeAppState('background');
  await changeAppState('active');
  await waitFor(() => expect(body.wait).toHaveBeenCalledTimes(1));

  // 새 로딩 화면에는 버튼이 없다. 같은 컨트롤러에 로그아웃이 들어오는 경합을 재현한다.
  expect(screen.getByRole('progressbar', { name: '홈 정보 확인 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeOnTheScreen();
  const controller = createController.mock.results[0];
  if (controller?.type !== 'return') throw new Error('Expected entry controller');
  await act(() => { void controller.value.submitLogout(); });
  expect(await screen.findByRole('progressbar', { name: '로그아웃 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  expect(screen.queryByText(firstDays)).not.toBeOnTheScreen();
  await act(() => { logout.release(); });
  await expectBlankLogin();
  await fillLoginForm(accountB.email, ' x ');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText(nextDays)).toBeVisible();
  await act(() => { body.release(); });

  expect(screen.getByText(nextDays)).toBeVisible();
  expect(screen.queryByText(firstDays)).not.toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();
  expect(server.calls('/home')).toHaveLength(3);
});

test('서버 자정과 08시 경계에서 새로 조회하며 08시 오류가 대화를 허용하지 않는다', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-23T12:00:00-05:00'));
  markers.set(marker, 'true');
  const open = createHomeFixture({ serverTime: '2026-11-24T23:59:58+09:00' });
  const closed = createHomeFixture({ serverTime: '2026-11-25T07:59:58+09:00' });
  const home = jest.fn(() => authError(503, 'AUTH_STATE_UNAVAILABLE'))
    .mockReturnValueOnce(response(200, { data: open }))
    .mockReturnValueOnce(response(200, { data: closed }))
    .mockReturnValueOnce(authError(503, 'AUTH_STATE_UNAVAILABLE'))
    .mockReturnValueOnce(response(200, { data: homeAtNoon }));
  homeServer(home);
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(1_500); });
  expect(screen.getByRole('progressbar', { name: '이용시간 확인 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' })).toBeDisabled();
  expect(home).toHaveBeenCalledTimes(1);
  await act(() => { jest.advanceTimersByTime(500); });
  expect(await screen.findByText('오전 8시에 만나요')).toBeVisible();
  expect(screen.queryByText(/안녕 오늘은/)).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '대화하기' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(2_000); });
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(home).toHaveBeenCalledTimes(3);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도하기' }));
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
});

test('08시 홈 갱신은 준비 중 화면을 유지하고 조회 중 닫아도 새 홈에서 포커스를 복원한다', async () => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const beforeOpening = createHomeFixture({ serverTime: '2026-11-25T07:59:58+09:00' });
  const boundary = pendingResponse();
  const home = jest.fn<() => Response | Promise<Response>>()
    .mockReturnValueOnce(response(200, { data: beforeOpening }))
    .mockReturnValueOnce(boundary.promise);
  homeServer(home);
  await render(<App />);
  await finishSplash();
  const menu = '같이 놀기 · 준비 중';
  await fireEvent.press(await screen.findByRole('button', { name: menu }));

  await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
  expect(home).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('header', { name: '같이 놀기' })).toBeVisible();
  expect(screen.queryByText('홈 정보 확인 중')).not.toBeOnTheScreen();
  focus.mockClear();

  await fireEvent.press(screen.getByRole('button', { name: '홈으로 돌아가기' }));
  expect(screen.getByText('이용시간을 확인하고 있어요.')).toBeVisible();
  expect(screen.getByRole('progressbar', { name: '이용시간 확인 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' })).toBeDisabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(20); });
  expect(focus).not.toHaveBeenCalled();

  await act(async () => { boundary.resolve(response(200, { data: homeAtNoon })); });
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(20); });
  expect(focus).toHaveBeenCalledTimes(1);
  const target = focus.mock.lastCall?.[0] as unknown as { props?: { accessibilityLabel?: string } };
  expect(target?.props?.accessibilityLabel).toBe(menu);
  expect(focus.mock.lastCall?.[1]).toBe('focus');
  expect(home).toHaveBeenCalledTimes(2);
});

test.each<[number, string]>([
  [503, 'AUTH_STATE_UNAVAILABLE'],
  [401, 'AUTHENTICATION_REQUIRED'],
])('자정 출석 안내가 열렸을 때 %s 홈 갱신 결과를 반영한다', async (status, code) => {
  jest.useFakeTimers();
  markers.set(marker, 'true');
  const beforeMidnight = createHomeFixture({ serverTime: '2026-11-24T23:59:58+09:00' });
  const boundary = pendingResponse();
  const home = jest.fn<() => Response | Promise<Response>>()
    .mockReturnValueOnce(response(200, { data: beforeMidnight }))
    .mockReturnValueOnce(boundary.promise);
  homeServer(home);
  await render(<App />);
  await finishSplash();
  await fireEvent.press(await screen.findByRole('button', { name: '출석 · 준비 중' }));

  await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
  expect(screen.getByRole('header', { name: '출석 보상은 준비 중이에요!' })).toBeVisible();
  expect(screen.queryByText('홈 정보 확인 중')).not.toBeOnTheScreen();
  await act(async () => { boundary.resolve(authError(status, code)); });

  if (status === 401) {
    expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
    expect(screen.queryByRole('header', { name: '출석 보상은 준비 중이에요!' })).not.toBeOnTheScreen();
  } else {
    expect(screen.getByRole('header', { name: '출석 보상은 준비 중이에요!' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '다시 시도하기' })).not.toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: '확인' }));
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeEnabled();
  }
  expect(home).toHaveBeenCalledTimes(2);
});

test('출석 안내 열기·닫기는 네트워크를 사용하지 않고 앱을 다녀오면 안내가 닫힌 홈을 갱신한다', async () => {
  markers.set(marker, 'true');
  const changeAppState = observeAppState();
  const home = jest.fn(() => response(200, { data: homeAtNoon }));
  const server = homeServer(home);
  await render(<App />);
  await finishSplash();
  await fireEvent.press(await screen.findByRole('button', { name: '출석 · 준비 중' }));
  expect(screen.getByRole('header', { name: '출석 보상은 준비 중이에요!' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(server.mock.calls).toHaveLength(3);

  await fireEvent.press(screen.getByRole('button', { name: '출석 · 준비 중' }));
  await changeAppState('background');
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(screen.queryByRole('header', { name: '출석 보상은 준비 중이에요!' })).not.toBeOnTheScreen();
  expect(home).toHaveBeenCalledTimes(2);
});

test.each(['도담이 꾸미기', '추억 다시보기', '같이 놀기'])('%s 그림과 라벨은 같은 준비 중 화면을 열고 홈으로 돌아올 때 추가 요청이 없다', async label => {
  markers.set(marker, 'true');
  const server = homeServer(() => response(200, { data: homeAtNoon }));
  await render(<App />);
  await finishSplash();
  await fireEvent.press(await screen.findByRole('button', { name: `${label} · 준비 중` }));
  expect(screen.getByRole('header', { name: label })).toBeVisible();
  expect(screen.getByText('준비 중이에요.')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '홈으로 돌아가기' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/api/v1/auth/csrf', '/api/v1/auth/me', homePath,
  ]);
});

test('첫 실행에서 임시 보호자 계정으로 로그인에 성공한 뒤 등록된 별이의 홈을 연다', async () => {
  const server = authFlowFetch({
    home: () => response(200, { data: homeAtNoon }),
  });
  await render(<App />);
  await finishSplash();
  await skipOnboardingPermissions();
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(server.calls('/home')).toHaveLength(0);

  await fillLoginForm(accountA.email, 'incorrect-fixture-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('입력한 이메일과 비밀번호를 확인해 주세요.');
  expect(server.calls('/home')).toHaveLength(0);

  await fireEvent.changeText(screen.getByLabelText('비밀번호'), ' x ');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.calls('/auth/login')).toHaveLength(2);
  expect(server.calls('/auth/me')).toHaveLength(2);
  expect(server.calls('/home')).toHaveLength(1);
  expect(server.calls('/children')).toHaveLength(0);
  expect(screen.queryByRole('header', { name: /^아이 (프로필|등록)$/ })).not.toBeOnTheScreen();
});

const registeredChildId = '44444444-4444-4444-8444-444444444444';
const newHomePath = `/children/${registeredChildId}/home`;

function registrationServer(reply?: (request: ExampleRequest, handle: () => Promise<Response>) => Promise<Response>) {
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  markers.set(marker, 'true');
  const network = realFetch();
  const handlers = jest.spyOn(mockApi, 'registerExampleHandlers');
  const original = handlers.getMockImplementation()!;
  const requests: ExampleRequest[] = [];
  handlers.mockImplementation(() => {
    const handler = original('signedIn');
    return request => {
      requests.push(request);
      return reply ? reply(request, () => handler(request)) : handler(request);
    };
  });
  const trace = () => requests.map(({ method, path }) => `${method} ${path}`);
  return { requests, trace, network };
}

async function openRegistrationProfile() {
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
}

async function fillRegistrationProfile() {
  await fireEvent.changeText(screen.getByLabelText('아이 이름'), '가상');
  await fireEvent.changeText(screen.getByLabelText('아이 애칭'), '새싹');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2020-02-29T03:00:00Z'));
  await fireEvent.press(screen.getByRole('button', { name: '생년월일 선택' }));
  await fireEvent.press(screen.getByRole('button', { name: '선택 완료' }));
  clock.mockRestore();
  await fireEvent.press(screen.getByRole('button', { name: '성별' }));
  await fireEvent.press(screen.getByRole('button', { name: '남자' }));
  const interestInput = screen.getByLabelText('직접 입력');
  await fireEvent.changeText(interestInput, ' 그림 ');
  await fireEvent(interestInput, 'submitEditing');
}

async function previewUpcomingCharacter() {
  await fireEvent.press(screen.getByRole('button', { name: '남자 도담이' }));
  expect(screen.getByRole('button', { name: '남자 도담이', expanded: true })).toBeVisible();
  expect(screen.getByText('준비 중이에요')).toBeVisible();
  expect(screen.getByTestId('child-upcoming-lock')).toBeVisible();
}

async function openRegistrationConfirmation(previewUpcoming = false) {
  await openRegistrationProfile();
  await fillRegistrationProfile();
  if (previewUpcoming) await previewUpcomingCharacter();
  await fireEvent.press(screen.getByRole('button', { name: previewUpcoming ? '여자 도담이로 계속' : '다음으로' }));
  expect(await screen.findByRole('header', { name: '등록 확인' })).toBeVisible();
}

async function pressRegister() {
  await fireEvent.press(screen.getByRole('button', { name: '등록하고 시작' }));
}

const registrationStart = ['GET /auth/csrf', 'GET /auth/me'];

const expectedRegistration = {
  name: '가상', nickname: '새싹', birthDate: '2020-02-29', gender: 'MALE',
  interests: ['그림'], characterId: 'dodam-girl',
};

function realRegistrationServer() {
  const list = jest.fn<() => Promise<Response>>();
  const readAccount = jest.fn<() => Promise<Response>>();
  markers.set(marker, 'true');
  const handlers = jest.spyOn(mockApi, 'registerExampleHandlers');
  const registration = pendingResponse();
  let childId: string | null = null;
  readAccount.mockImplementation(async () => response(200, { data: { ...account, childId } }));
  const fetchCall = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (init?.credentials !== 'include') throw new Error('Missing credentials');
    switch (`${init.method} ${path}`) {
      case 'GET /api/v1/auth/csrf':
        return response(200, { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'registration-fixture' });
      case 'GET /api/v1/auth/me':
        return readAccount();
      case 'GET /api/v1/children':
        return list();
      case 'POST /api/v1/children': {
        const result = await registration.promise;
        if (result.status === 201) childId = registeredChildId;
        return result;
      }
      case `GET /api/v1${newHomePath}`:
        return response(200, { data: createHomeFixture({ ...expectedRegistration, childId: registeredChildId }) });
      default:
        throw new Error('Unexpected registration request');
    }
  });
  const trace = () => fetchCall.mock.calls.map(([url, init]) =>
    `${init?.method} ${new URL(String(url)).pathname.replace(/^\/api\/v1/, '')}`);
  return { handlers, registration, fetchCall, trace, list, readAccount };
}

test('real 모드에서 남자 도담이를 미리 봐도 최종 등록에만 여자 도담이를 한 번 보내고 같은 아이의 홈을 연다', async () => {
  const server = realRegistrationServer();
  await openRegistrationProfile();
  expect(screen.getByRole('button', { name: '여자 도담이', selected: true })).toBeVisible();
  expect(screen.getByRole('button', { name: '남자 도담이', expanded: false })).toBeVisible();
  await fillRegistrationProfile();
  await previewUpcomingCharacter();
  expect(screen.getByRole('button', { name: '여자 도담이' })).toBeSelected();
  expect(server.trace()).toEqual(registrationStart);

  await fireEvent.press(screen.getByRole('button', { name: '여자 도담이로 계속' }));
  expect(await screen.findByRole('header', { name: '등록 확인' })).toBeVisible();
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(server.trace()).toEqual(registrationStart);

  const register = screen.getByRole('button', { name: '등록하고 시작' });
  await fireEvent.press(register);
  await waitFor(() => expect(server.trace()).toEqual([...registrationStart, 'POST /children']));
  expect(register).toBeDisabled();
  await fireEvent.press(register);
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  const [, init] = server.fetchCall.mock.calls[2];
  expect(new Headers(init?.headers).get('X-XSRF-TOKEN')).toBe('registration-fixture');
  expect(JSON.parse(String(init?.body))).toEqual(expectedRegistration);

  await act(() => {
    server.registration.resolve(response(201, {
      data: { ...expectedRegistration, childId: registeredChildId, createdAt: '2026-12-01T12:00:00+09:00' },
    }, { Location: `/api/v1/children/${registeredChildId}` }));
  });
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /auth/me', `GET ${newHomePath}`]);
  expect(server.handlers).not.toHaveBeenCalled();
});

test.each(['전경', '백그라운드'])('%s 등록 400에서 캐릭터 오류와 입력을 유지하고 수동 수정만 허용한다', async state => {
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  await openRegistrationConfirmation();
  expect(server.trace()).toEqual(registrationStart);
  await pressRegister();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  if (state === '백그라운드') await changeAppState('background');
  await act(() => {
    server.registration.resolve(response(400, { error: {
      code: 'VALIDATION_FAILED', message: 'fixture', requestId: '33333333-3333-4333-8333-333333333333',
      fields: [{ field: 'characterId', reason: 'unsupported' }],
    } }));
  });
  if (state === '백그라운드') {
    expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
    jest.mocked(readForegroundGeneration).mockReturnValue(1);
    await changeAppState('active');
  }
  expect(await screen.findByText('여자 도담이를 다시 선택해 주세요.')).toBeVisible();
  expect(screen.getByRole('button', { name: '다음으로' })).toBeDisabled();
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  expect(screen.getByLabelText('아이 애칭')).toHaveDisplayValue('새싹');
  expect(screen.getByRole('button', { name: '생년월일 선택' })).toHaveTextContent('2020.02.29');
  expect(screen.getByRole('button', { name: '성별' })).toHaveAccessibilityValue({ text: '남자' });
  expect(screen.getByRole('button', { name: '그림 관심사 제거' })).toBeVisible();
  expect(screen.getByRole('button', { name: '여자 도담이' })).toBeSelected();
  await fireEvent.press(screen.getByRole('button', { name: '여자 도담이' }));
  expect(screen.queryByText('여자 도담이를 다시 선택해 주세요.')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '다음으로' })).toBeEnabled();
  expectHomeHidden();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', ...(state === '백그라운드' ? ['GET /auth/me'] : [])]);
  expect(JSON.parse(String(server.fetchCall.mock.calls[2][1]?.body))).toEqual(expectedRegistration);
  expect(server.handlers).not.toHaveBeenCalled();
});

const registrationFailures = ['502 HTML', '503 AUTH_STATE_UNAVAILABLE'] as const;
type RegistrationFailure = typeof registrationFailures[number] | '응답 유실';

async function openUncertainRegistration(failure: RegistrationFailure = '응답 유실') {
  const server = realRegistrationServer();
  await openRegistrationConfirmation();
  if (failure === '502 HTML') {
    server.fetchCall.mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', {
      status: 502, headers: { 'Content-Type': 'text/html' },
    }));
  } else if (failure === '503 AUTH_STATE_UNAVAILABLE') {
    server.fetchCall.mockResolvedValueOnce(authError(503, 'AUTH_STATE_UNAVAILABLE'));
  } else {
    server.fetchCall.mockRejectedValueOnce(new TypeError('Response lost'));
  }
  await pressRegister();
  expect(await screen.findByRole('button', { name: '등록 결과 확인하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  expect(JSON.parse(String(server.fetchCall.mock.calls[2][1]?.body))).toEqual(expectedRegistration);
  expect(server.handlers).not.toHaveBeenCalled();
  return server;
}

test.each(['응답 유실', ...registrationFailures] as const)('등록 %s 후 빈 목록과 같은 계정의 미등록을 모두 확인해야 입력을 유지한 채 등록 확인으로 돌아간다', async failure => {
  const user = userEvent.setup();
  const server = await openUncertainRegistration(failure);
  const held = pendingResponse();
  server.list.mockResolvedValueOnce(response(200, { data: { items: [] } }));
  server.readAccount.mockReturnValueOnce(held.promise);
  await user.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  const checked = [...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me'];
  await waitFor(() => expect(server.trace()).toEqual(checked));
  expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  await act(() => { held.resolve(response(200, { data: { ...account, childId: null } })); });
  await user.press(await screen.findByRole('button', { name: '아이 등록 계속하기' }));
  expect(screen.getByRole('header', { name: '등록 확인' })).toBeVisible();
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(screen.getByText('관심사 그림')).toBeVisible();
  expect(server.trace()).toEqual(checked);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await pressRegister();
  expect(server.trace()).toEqual([...checked, 'POST /children']);
  expect(JSON.parse(String(server.fetchCall.mock.calls.at(-1)?.[1]?.body))).toEqual(expectedRegistration);
  await act(() => {
    server.registration.resolve(response(201, {
      data: { ...expectedRegistration, childId: registeredChildId, createdAt: '2026-12-01T12:00:00+09:00' },
    }, { Location: `/api/v1/children/${registeredChildId}` }));
  });
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([...checked, 'POST /children', 'GET /auth/me', `GET ${newHomePath}`]);
});

test('복귀 후 503 도착 전에 시작한 조회는 늦게 빈 목록을 받아도 재등록을 열지 않는다', async () => {
  const user = userEvent.setup();
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  const first = pendingResponse();
  server.list.mockReturnValueOnce(first.promise).mockResolvedValueOnce(response(200, { data: { items: [] } }));
  await openRegistrationConfirmation();
  await user.press(screen.getByRole('button', { name: '등록하고 시작' }));
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  await user.press(await screen.findByRole('button', { name: '등록 결과 확인하기' }));
  const pending = [...registrationStart, 'POST /children', 'GET /auth/me', 'GET /children'];
  expect(server.trace()).toEqual(pending);
  await act(() => { server.registration.resolve(authError(503, 'AUTH_STATE_UNAVAILABLE')); });
  expect(screen.getByRole('progressbar', { name: '아이 등록 정보를 확인하고 있어요' })).toBeBusy();
  await act(() => { first.resolve(response(200, { data: { items: [] } })); });
  const retry = await screen.findByRole('button', { name: '다시 확인' });
  expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작/ })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual(pending);
  await user.press(retry);
  await user.press(await screen.findByRole('button', { name: '아이 등록 계속하기' }));
  expect(screen.getByRole('header', { name: '등록 확인' })).toBeVisible();
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(server.trace()).toEqual([...pending, 'GET /children', 'GET /auth/me']);
  expect(server.handlers).not.toHaveBeenCalled();
});

test('등록 502 HTML 뒤 이전 세대의 늦은 계정 응답은 새 방문의 미등록 근거가 되지 않는다', async () => {
  const user = userEvent.setup();
  const changeAppState = observeAppState();
  const server = await openUncertainRegistration('502 HTML');
  const held = pendingResponse();
  server.list.mockImplementation(async () => response(200, { data: { items: [] } }));
  server.readAccount.mockReturnValueOnce(held.promise);
  await user.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  const started = [...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me'];
  expect(server.trace()).toEqual(started);
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  const retry = await screen.findByRole('button', { name: '다시 확인' });
  await act(() => { held.resolve(response(200, { data: { ...account, childId: null } })); });
  expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작/ })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual([...started, 'GET /auth/me']);
  await user.press(retry);
  expect(await screen.findByRole('button', { name: '아이 등록 계속하기' })).toBeEnabled();
  expect(server.trace()).toEqual([...started, 'GET /auth/me', 'GET /children', 'GET /auth/me']);
});

test.each(registrationFailures)('등록 %s 뒤 저장된 아이는 사용자가 조회하고 계정의 ID가 일치한 뒤에만 홈으로 이동한다', async failure => {
  const user = userEvent.setup();
  const server = await openUncertainRegistration(failure);
  const held = pendingResponse();
  server.list.mockResolvedValueOnce(response(200, { data: { items: [{
    ...expectedRegistration, childId: registeredChildId, createdAt: '2026-12-01T12:00:00+09:00',
  }] } }));
  server.readAccount.mockReturnValueOnce(held.promise);
  await user.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  const checked = [...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me'];
  await waitFor(() => expect(server.trace()).toEqual(checked));
  expectHomeHidden();
  expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
  await act(() => { held.resolve(response(200, { data: { ...account, childId: registeredChildId } })); });
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([...checked, `GET ${newHomePath}`]);
});

test.each(['응답 유실', '502 HTML'] as const)('%s 뒤 빈 목록과 계정의 아이 정보가 모순되면 다시 확인해도 등록을 허용하지 않는다', async failure => {
  const server = await openUncertainRegistration(failure);
  server.list.mockImplementation(async () => response(200, { data: { items: [] } }));
  server.readAccount.mockResolvedValueOnce(response(200, { data: account }));
  await fireEvent.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  const retry = await screen.findByRole('button', { name: '다시 확인' });
  expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
  await fireEvent.press(retry);
  expect(await screen.findByRole('button', { name: '다시 확인', disabled: false })).toBeVisible();
  expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me', 'GET /children']);
});

test.each(['응답 유실', '503 AUTH_STATE_UNAVAILABLE'] as const)('%s 뒤 등록 결과 조회가 제한되면 기한 후에도 사용자가 눌러야 조회하고 등록은 재전송하지 않는다', async failure => {
  jest.useFakeTimers();
  const server = await openUncertainRegistration(failure);
  server.list.mockResolvedValueOnce(authError(429, 'RATE_LIMITED', { 'Retry-After': '2' }))
    .mockResolvedValueOnce(response(200, { data: { items: [] } }));
  await fireEvent.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  expect(await screen.findByRole('button', { name: '2초 후 확인 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1_999); });
  expect(screen.getByRole('button', { name: '1초 후 확인 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /children']);
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  expect(await screen.findByRole('button', { name: '아이 등록 계속하기' })).toBeEnabled();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /children', 'GET /children', 'GET /auth/me']);
});

test.each(['응답 유실', '502 HTML'] as const)('%s 뒤 등록 상태 조회 실패와 잘못된 목록은 미등록으로 처리하지 않고 사용자가 요청한 조회만 반복한다', async failure => {
  const server = await openUncertainRegistration(failure);
  server.list.mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(response(200, { data: { items: [{}] } }))
    .mockResolvedValueOnce(response(200, { data: { items: [{
      ...expectedRegistration, childId: registeredChildId, createdAt: '2026-12-01T12:00:00+09:00',
    }] } }));
  await fireEvent.press(await screen.findByRole('button', { name: '등록 결과 확인하기' }));
  server.readAccount.mockResolvedValueOnce(response(200, { data: { ...account, childId: registeredChildId } }));
  for (const count of [1, 2]) {
    const retry = await screen.findByRole('button', { name: '다시 확인', disabled: false });
    expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
    expect(server.trace()).toEqual([...registrationStart, 'POST /children', ...Array(count).fill('GET /children')]);
    await fireEvent.press(retry);
  }
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([
    ...registrationStart, 'POST /children', 'GET /children', 'GET /children', 'GET /children', 'GET /auth/me', `GET ${newHomePath}`,
  ]);
});

test.each(['전경', '백그라운드'])('%s 등록 429에서 원래 기한을 유지하고 만료 뒤에도 자동 등록하지 않는다', async state => {
  jest.useFakeTimers();
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  await openRegistrationConfirmation();
  await pressRegister();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  if (state === '백그라운드') await changeAppState('background');
  const seconds = state === '백그라운드' ? '5' : '3';
  await act(() => { server.registration.resolve(authError(429, 'RATE_LIMITED', { 'Retry-After': seconds })); });
  if (state === '백그라운드') {
    await act(() => { jest.advanceTimersByTime(2_000); });
    expect(screen.queryByText('아이 이름 가상 · 여자 도담이')).not.toBeOnTheScreen();
    jest.mocked(readForegroundGeneration).mockReturnValue(1);
    await changeAppState('active');
  }
  expect(await screen.findByRole('header', { name: '요청이 많아요' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(screen.getByRole('button', { name: '3초 후 등록 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(2_999); });
  expect(screen.getByRole('button', { name: '1초 후 등록 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: '등록하고 시작' })).toBeEnabled();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', ...(state === '백그라운드' ? ['GET /auth/me'] : [])]);
  expect(server.handlers).not.toHaveBeenCalled();
});

test('등록 요청 거절 안내를 닫으면 확인 내용을 유지하고 직접 누르기 전까지 전송하지 않는다', async () => {
  const server = registrationServer(async ({ method, path }, handle) =>
    method === 'POST' && path === '/children' ? authError(413, 'REQUEST_TOO_LARGE') : handle());
  await openRegistrationConfirmation();
  await pressRegister();
  expect(await screen.findByRole('header', { name: '아이 프로필을 등록하지 못했어요' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(screen.getByRole('button', { name: '등록하고 시작' })).toBeEnabled();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  expect(server.network).not.toHaveBeenCalled();
});

test('미등록 계정끼리 바뀌어도 이전 계정의 프로필 초안은 복원하지 않는다', async () => {
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  await openRegistrationProfile();
  await fillRegistrationProfile();
  for (const [current, retained] of [[account, true], [accountB, false], [account, false]] as const) {
    await changeAppState('background');
    expect(screen.queryByDisplayValue('가상')).not.toBeOnTheScreen();
    server.readAccount.mockResolvedValueOnce(response(200, { data: { ...current, childId: null } }));
    await changeAppState('active');
    expect(await screen.findByLabelText('아이 이름')).toHaveDisplayValue(retained ? '가상' : '');
    expect(screen.getByLabelText('아이 애칭')).toHaveDisplayValue(retained ? '새싹' : '');
    expect(screen.getByRole('button', { name: '생년월일 선택' })).toHaveAccessibilityValue({
      text: retained ? '2020.02.29' : '선택하지 않음',
    });
    expect(screen.getByRole('button', { name: '성별' })).toHaveAccessibilityValue({ text: retained ? '남자' : '선택하지 않음' });
    if (retained) expect(screen.getByRole('button', { name: '그림 관심사 제거' })).toBeVisible();
    else expect(screen.queryByRole('button', { name: '그림 관심사 제거' })).not.toBeOnTheScreen();
  }
  expect(server.trace()).toEqual([...registrationStart, 'GET /auth/me', 'GET /auth/me', 'GET /auth/me']);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(server.handlers).not.toHaveBeenCalled();
});

test.each(['등록', '로그아웃'])('백그라운드에서 %s 거절 후 다른 계정에는 이전 안내와 초안을 노출하지 않는다', async operation => {
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  const isRegistration = operation === '등록';
  if (isRegistration) {
    await openRegistrationConfirmation();
    await pressRegister();
  } else {
    await openRegistrationProfile();
    await fillRegistrationProfile();
    await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
    server.fetchCall.mockReturnValueOnce(server.registration.promise);
    await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  }
  const sent = [...registrationStart, isRegistration ? 'POST /children' : 'POST /auth/logout'];
  expect(server.trace()).toEqual(sent);
  await changeAppState('background');
  await act(() => {
    server.registration.resolve(isRegistration
      ? authError(429, 'RATE_LIMITED', { 'Retry-After': '60' })
      : authError(400, 'VALIDATION_FAILED'));
  });
  const accountCheck = pendingResponse();
  server.readAccount.mockReturnValueOnce(accountCheck.promise);
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.queryByText('아이 이름 가상 · 여자 도담이')).not.toBeOnTheScreen();
  await act(() => { accountCheck.resolve(response(200, { data: { ...accountB, childId: null } })); });
  expect(await screen.findByLabelText('아이 이름')).toHaveDisplayValue('');
  expect(screen.getByLabelText('아이 애칭')).toHaveDisplayValue('');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  await fillRegistrationProfile();
  await fireEvent.press(screen.getByRole('button', { name: '다음으로' }));
  expect(screen.getByRole('button', { name: '등록하고 시작' })).toBeEnabled();
  expect(server.trace()).toEqual([...sent, 'GET /auth/me']);
  expect(server.handlers).not.toHaveBeenCalled();
});

test('등록 중단 팝업에서 요청한 로그아웃이 백그라운드에서 거절되면 같은 계정에 한 번만 안내한다', async () => {
  const changeAppState = observeAppState();
  const server = realRegistrationServer();
  const logout = pendingResponse();
  await openRegistrationProfile();
  await fillRegistrationProfile();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  server.fetchCall.mockReturnValueOnce(logout.promise);
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(server.trace()).toEqual([...registrationStart, 'POST /auth/logout']);
  await changeAppState('background');
  await act(() => { logout.resolve(authError(400, 'VALIDATION_FAILED')); });
  expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByRole('header', { name: '아이 등록을 중단할까요?' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('로그아웃하지 못했어요. 다시 시도해 주세요.');
  expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(2);
  await changeAppState('active');
  expect(await screen.findByLabelText('아이 애칭')).toHaveDisplayValue('새싹');
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByRole('button', { name: '계속 등록하기' })).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(server.trace()).toEqual([...registrationStart, 'POST /auth/logout', 'GET /auth/me', 'GET /auth/me']);
  expect(server.handlers).not.toHaveBeenCalled();
});

test('등록 중단 팝업에서 로그아웃이 거절되면 같은 팝업에서 안내하고 프로필을 보존한다', async () => {
  const server = registrationServer(async ({ path }, handle) =>
    path === '/auth/logout' ? authError(400, 'VALIDATION_FAILED') : handle());
  await openRegistrationProfile();
  await fillRegistrationProfile();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('로그아웃하지 못했어요. 다시 시도해 주세요.');
  expect(screen.getByRole('header', { name: '아이 등록을 중단할까요?' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '확인' })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  expect(server.trace()).toEqual([...registrationStart, 'POST /auth/logout']);
  expect(server.network).not.toHaveBeenCalled();
});

test('새 프로필에서 여자 도담이가 기본으로 선택된다', async () => {
  registrationServer();
  await render(<App />);
  await finishSplash();
  expect(await screen.findByRole('button', { name: '여자 도담이' })).toBeSelected();
  expect(screen.getByRole('button', { name: '남자 도담이' })).not.toBeSelected();
});

test('프로필 입력 중 이탈 경고에서 계속 등록하면 세션과 초안이 유지되고 요청이 없다', async () => {
  const server = registrationServer();
  await openRegistrationProfile();
  await fillRegistrationProfile();
  await fireEvent.changeText(screen.getByLabelText('직접 입력'), '종이접기');
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeVisible();
  expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  expect(screen.getByLabelText('아이 애칭')).toHaveDisplayValue('새싹');
  expect(screen.getByRole('button', { name: '생년월일 선택' })).toHaveTextContent('2020.02.29');
  expect(screen.getByRole('button', { name: '성별' })).toHaveAccessibilityValue({ text: '남자' });
  expect(screen.getByRole('button', { name: '그림 관심사 제거' })).toBeVisible();
  expect(screen.getByLabelText('직접 입력')).toHaveDisplayValue('종이접기');
  expect(screen.getByRole('button', { name: '다음으로' })).toBeDisabled();
  expect(server.trace()).toEqual(registrationStart);
  expect(server.network).not.toHaveBeenCalled();
});

test('등록 중단 팝업에서 명시적으로 로그아웃하면 기존 로그인 양식을 연다', async () => {
  const server = registrationServer();
  await render(<App />);
  await finishSplash();
  await fireEvent.press(await screen.findByRole('button', { name: '뒤로 가기' }));
  expect(server.trace()).toEqual(registrationStart);
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(await screen.findByLabelText('이메일')).toBeVisible();
  expect(server.trace()).toEqual([...registrationStart, 'POST /auth/logout', 'GET /auth/csrf']);
  expect(server.network).not.toHaveBeenCalled();
});

test('확인에서 돌아와도 입력을 유지하고 등록 연타에도 한 번만 제출해 같은 아이의 홈을 연다', async () => {
  const changeAppState = observeAppState();
  const createController = jest.spyOn(entry, 'createEntryController');
  const pending = pause();
  const checkAccount = pause();
  let created = false;
  const server = registrationServer(async ({ method, path }, handle) => {
    if (method === 'POST' && path === '/children') {
      await pending.wait();
      const result = await handle();
      created = true;
      return result;
    }
    if (created && path === '/auth/me') await checkAccount.wait();
    return handle();
  });
  await openRegistrationConfirmation(true);
  expect(screen.getByText('아이 이름 가상 · 여자 도담이')).toBeVisible();
  expect(server.trace()).toEqual(registrationStart);
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  expect(screen.getByLabelText('아이 애칭')).toHaveDisplayValue('새싹');
  expect(screen.getByRole('button', { name: '생년월일 선택' })).toHaveTextContent('2020.02.29');
  expect(screen.queryByText('준비 중이에요')).not.toBeOnTheScreen();
  expect(screen.queryByPlaceholderText('YYYY-MM-DD')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '다음으로' }));
  expect(server.trace()).toEqual(registrationStart);

  const register = screen.getByRole('button', { name: '등록하고 시작' });
  await fireEvent.press(register);
  await waitFor(() => expect(pending.wait).toHaveBeenCalledTimes(1));
  expect(register).toBeDisabled();
  await fireEvent.press(register);
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  expect(JSON.parse(String(server.requests[2].body))).toEqual(expectedRegistration);
  await act(() => { pending.release(); });
  await waitFor(() => expect(checkAccount.wait).toHaveBeenCalledTimes(1));
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /auth/me']);
  expectHomeHidden();
  await act(() => { checkAccount.release(); });

  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /auth/me', `GET ${newHomePath}`]);
  expect(server.network).not.toHaveBeenCalled();
  const result = createController.mock.results[0];
  if (result?.type !== 'return') throw new Error('Expected entry controller');
  expect(result.value.getSnapshot()).toMatchObject({ route: '/home', transition: 'registration-complete' });
  await changeAppState('background');
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(result.value.getSnapshot()).not.toHaveProperty('transition');
});

test('이미 아이가 등록된 경우 목록과 계정의 아이 ID를 확인하고 다시 제출하지 않는다', async () => {
  const server = registrationServer(async (request, handle) => {
    const result = await handle();
    return request.method === 'POST' && request.path === '/children'
      ? authError(409, 'CHILD_LIMIT_REACHED') : result;
  });
  await openRegistrationConfirmation();
  await pressRegister();

  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([
    ...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me', `GET ${newHomePath}`,
  ]);
  expect(server.network).not.toHaveBeenCalled();
});

test('등록 응답 유실 뒤 사용자가 상태를 확인하면 저장된 아이의 홈을 열고 POST를 반복하지 않는다', async () => {
  const server = registrationServer(async (request, handle) => {
    const result = await handle();
    if (request.method === 'POST' && request.path === '/children') throw new Error('Response lost after storage');
    return result;
  });
  await openRegistrationConfirmation();
  await pressRegister();

  const retry = await screen.findByRole('button', { name: '등록 결과 확인하기' });
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children']);
  await fireEvent.press(retry);
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([
    ...registrationStart, 'POST /children', 'GET /children', 'GET /auth/me', `GET ${newHomePath}`,
  ]);
  expect(server.network).not.toHaveBeenCalled();
});

test('이미 등록 응답 뒤 아이 목록이 비어 있으면 읽기만 다시 시도한다', async () => {
  const server = registrationServer(async ({ method, path }, handle) => {
    if (method === 'POST' && path === '/children') return authError(409, 'CHILD_LIMIT_REACHED');
    return handle();
  });
  await openRegistrationConfirmation();
  await pressRegister();

  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '아이 등록 계속하기' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '등록하고 시작' })).not.toBeOnTheScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '다시 확인', disabled: false }));
  expect(await screen.findByRole('button', { name: '다시 확인', disabled: false })).toBeVisible();
  expectHomeHidden();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /children', 'GET /children']);
  expect(server.network).not.toHaveBeenCalled();
});

test.each([null, account.childId])('등록 201 뒤 계정 아이 ID가 %s이면 홈을 열거나 다시 제출하지 않는다', async childId => {
  let submitted = false;
  const server = registrationServer(async (request, handle) => {
    if (request.method === 'POST' && request.path === '/children') submitted = true;
    if (submitted && request.path === '/auth/me') return response(200, { data: { ...account, childId } });
    return handle();
  });
  await openRegistrationConfirmation();
  await pressRegister();

  await fireEvent.press(await screen.findByRole('button', { name: '다시 확인' }));
  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeVisible();
  expectHomeHidden();
  expect(server.trace().filter(request => request.startsWith('POST '))).toEqual(['POST /children']);
  expect(server.trace().filter(request => request.endsWith('/home'))).toEqual([]);
  expect(server.network).not.toHaveBeenCalled();
});

test('등록 직후 조회가 다른 계정의 아이를 반환해도 홈을 열지 않는다', async () => {
  const changeAppState = observeAppState();
  let submitted = false;
  let returned = false;
  const otherChildId = '55555555-5555-4555-8555-555555555555';
  const otherHomePath = `/children/${otherChildId}/home`;
  const server = registrationServer(async ({ method, path }, handle) => {
    if (method === 'POST' && path === '/children') submitted = true;
    if (returned && path === '/auth/me') return response(200, { data: { ...accountB, childId: otherChildId } });
    if (returned && path === otherHomePath) {
      return response(200, { data: createHomeFixture({ childId: otherChildId, nickname: '다른아이' }) });
    }
    if (submitted && path === '/auth/me') return response(200, { data: { ...accountB, childId: registeredChildId } });
    return handle();
  });
  await openRegistrationConfirmation();
  await pressRegister();

  const retry = await screen.findByRole('button', { name: '다시 시도' });
  await fireEvent.press(retry);
  expect(await screen.findByRole('button', { name: '다시 시도' })).toBeVisible();
  expect(server.trace()).toEqual([...registrationStart, 'POST /children', 'GET /auth/me', 'GET /auth/me']);

  await changeAppState('background');
  returned = true;
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace().slice(-2)).toEqual(['GET /auth/me', `GET ${otherHomePath}`]);
});

test.each([503, 429])('등록 직후 계정 조회 %i 뒤 복귀하면 첫 수동 재시도에서 현재 계정을 연다', async status => {
  if (status === 429) jest.useFakeTimers();
  const changeAppState = observeAppState();
  const otherChildId = '55555555-5555-4555-8555-555555555555';
  const otherHomePath = `/children/${otherChildId}/home`;
  let submitted = false;
  let returned = false;
  const server = registrationServer(async ({ method, path }, handle) => {
    if (method === 'POST' && path === '/children') submitted = true;
    if (returned && path === '/auth/me') return response(200, { data: { ...accountB, childId: otherChildId } });
    if (returned && path === otherHomePath) {
      return response(200, { data: createHomeFixture({ childId: otherChildId, nickname: '다른아이' }) });
    }
    if (submitted && path === '/auth/me') {
      return status === 429
        ? authError(429, 'RATE_LIMITED', { 'Retry-After': '3' }) : authError(503, 'AUTH_STATE_UNAVAILABLE');
    }
    return handle();
  });
  await openRegistrationConfirmation();
  await pressRegister();
  expect(await screen.findByRole('button', { name: '다시 시도' })).toBeVisible();
  const failed = [...registrationStart, 'POST /children', 'GET /auth/me'];
  expect(server.trace()).toEqual(failed);

  await changeAppState('background');
  returned = true;
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  if (status === 429) {
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeDisabled();
    await act(async () => { await jest.advanceTimersByTimeAsync(3_000); });
  }
  expect(server.trace()).toEqual(failed);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도', disabled: false }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(server.trace()).toEqual([...failed, 'GET /auth/me', `GET ${otherHomePath}`]);
  expect(server.network).not.toHaveBeenCalled();
});

test.each([201, 401, 503])('백그라운드 전 등록 응답 %i이 뒤늦게 도착해도 새 계정을 바꾸지 않는다', async status => {
  const changeAppState = observeAppState();
  const pending = pause();
  let switchedAccount = false;
  const server = registrationServer(async (request, handle) => {
    if (switchedAccount && request.path === '/auth/me') return response(200, { data: { ...accountB, childId: null } });
    const result = await handle();
    if (request.method === 'POST' && request.path === '/children') {
      await pending.wait();
      if (status === 503) return authError(503, 'AUTH_STATE_UNAVAILABLE');
      return status === 401 ? authError(401, 'AUTHENTICATION_REQUIRED') : result;
    }
    return result;
  });
  await openRegistrationConfirmation();
  await pressRegister();
  await waitFor(() => expect(pending.wait).toHaveBeenCalledTimes(1));

  await changeAppState('background');
  switchedAccount = true;
  jest.mocked(readForegroundGeneration).mockReturnValue(1);
  await changeAppState('active');
  expect(await screen.findByRole('header', { name: '아이 프로필' })).toBeVisible();
  const resumed = server.trace();
  await act(() => { pending.release(); });

  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('');
  expectHomeHidden();
  expect(screen.queryByRole('header', { name: '보호자 로그인' })).not.toBeOnTheScreen();
  expect(server.trace()).toEqual(resumed);
  expect(server.network).not.toHaveBeenCalled();
});

test.each(['OAUTH_CANCELLED', 'OAUTH_LOGIN_FAILED'])('브라우저 닫기 직후 새 시도는 이전 %s 링크보다 현재 복귀를 우선한다', async reason => {
  jest.useFakeTimers();
  const redirect = 'dev.dodamdodamcapstone.dodamdodam://oauth/callback';
  process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URI = redirect;
  markers.set(marker, 'true');
  const state = observeAppState();
  const fetch = realFetch(authError(401, 'AUTHENTICATION_REQUIRED'), response(200, { data: account }));
  const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  jest.spyOn(Linking, 'getInitialURL').mockReset().mockResolvedValue(null);
  let receive!: (event: { url: string }) => void;
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_event, handle) => {
    receive = handle;
    return { remove: () => {} } as ReturnType<typeof Linking.addEventListener>;
  });
  const link = (url: string) => act(() => { receive({ url }); });
  const start = () => fireEvent.press(screen.getByRole('button', { name: 'Google로 로그인' }));
  await render(<App />);
  await finishSplash();
  await start();
  await state('background');
  await state('active');
  await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
  await start();
  await link(redirect + '?reason=' + reason);
  expect(screen.getByRole('button', { name: 'Google로 로그인' })).toBeBusy();
  await state('background');
  await link(redirect + '?reason=' + reason);
  await state('active');
  await link(redirect);
  await link(redirect);
  await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(open).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))).toHaveLength(2);
});

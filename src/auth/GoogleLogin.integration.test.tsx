import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, AppState, Linking, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';

jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { EntrySplash: ({ onComplete }: { onComplete: () => void }) =>
    <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable> };
});

const origin = 'https://api.example.invalid';
const base = origin + '/api/v1';
const start = origin + '/oauth2/authorization/google';
const redirect = 'dev.dodamdodamcapstone.dodamdodam://oauth/callback';
const csrf = '/auth/csrf';
const me = '/auth/me';
const logout = '/auth/logout';
const home = `/children/${MOCK_CHILD_ID}/home`;
const requestId = '22222222-2222-4222-8222-222222222222';
const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_OAUTH_REDIRECT_URI', 'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);
const original = AppState.currentState;
const links = new Set<(event: { url: string }) => void>();
const google = () => screen.getByRole('button', { name: 'Google로 로그인' });
const tap = (label: string) => fireEvent.press(screen.getByRole('button', { name: label }));

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-30T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'test';
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  process.env.EXPO_PUBLIC_API_BASE_URL = base;
  process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URI = redirect;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.mocked(Linking.getInitialURL).mockReset().mockResolvedValue(null);
  jest.mocked(Linking.openURL).mockReset().mockResolvedValue(true);
  links.clear();
  jest.mocked(Linking.addEventListener).mockImplementation((_event, listener) => {
    links.add(listener);
    return { remove: () => { links.delete(listener); } } as ReturnType<typeof Linking.addEventListener>;
  });
  jest.mocked(AsyncStorage.getItem).mockImplementation(async key =>
    key === '@dodamdodam/onboarding-complete-v1' ? 'true' : null);
  jest.mocked(AsyncStorage.setItem).mockClear();
});

afterEach(() => {
  Object.assign(AppState, { currentState: original });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
  expect(jest.mocked(AsyncStorage.setItem).mock.calls.length).toBe(0);
});

function json(body: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers,
  } });
}

const failure = (status: number, code: string, headers = {}) =>
  json({ error: { code, message: 'private-fixture', fields: [], requestId } }, status, headers);
const signedOut = () => failure(401, 'AUTHENTICATION_REQUIRED');
const session = (childId: string | null = MOCK_CHILD_ID) => json({ data: {
  accountId: '11111111-1111-4111-8111-111111111111', email: 'parent@example.test',
  hasPin: false, guardianUnlockedUntil: null, childId,
} });
const security = (version: number) => json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture-' + version });

function pending() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { read: () => promise, send: (value: Response) => act(() => resolve(value)) };
}

function observeAppState() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (state: AppStateStatus) => act(() => {
    Object.assign(AppState, { currentState: state });
    for (const listener of [...listeners]) listener(state);
  });
}

const receiveLink = (url: string) => act(() => {
  for (const listener of [...links]) listener({ url });
});
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

// 첫 진입은 미인증이다. 다음 조회부터는 각 요청의 도착 시점과 결과를 독립적으로 제어한다.
type Read = () => Promise<Response> | Response;
function server(options: { account?: Read; security?: Read; readHome?: Read; logoutResponse?: Read } = {}) {
  const register = jest.spyOn(mockApi, 'registerExampleHandlers');
  const requests: string[] = [];
  let issued = 0;
  let checked = 0;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (init?.credentials !== 'include' || init.body != null || init.redirect !== 'error') {
      throw new Error('Unexpected Google login request');
    }
    if (options.logoutResponse && String(input) === base + logout && init.method === 'POST'
      && new Headers(init.headers).get('X-XSRF-TOKEN') === 'fixture-2') {
      requests.push(logout);
      return options.logoutResponse();
    }
    if (init.method !== 'GET') throw new Error('Unexpected mutation');
    switch (String(input)) {
      case base + csrf:
        requests.push(csrf);
        if (++issued > 1 && options.security) return options.security();
        return security(issued);
      case base + me:
        requests.push(me);
        return ++checked === 1 ? signedOut() : options.account?.() ?? session();
      case base + home:
        requests.push(home);
        return options.readHome?.() ?? json({ data: createHomeFixture({ serverTime: '2026-12-30T12:00:00+09:00' }) });
      default: throw new Error('Unexpected endpoint');
    }
  });
  return (expected: string[]) => {
    expect(register).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(expected.length);
    expect([...requests].sort()).toEqual([...expected].sort());
  };
}

async function openLogin() {
  await render(<App />);
  await tap('진입');
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(google()).toBeEnabled();
}

function expectProtected() {
  expect(screen.queryByText('함께한 시간', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByText('아이 프로필', { includeHiddenElements: true })).not.toBeOnTheScreen();
}

test('Google로 로그인은 서버 시작 주소만 한 번 열고 브라우저가 열려도 세션을 확정하지 않는다', async () => {
  const verify = server();
  await openLogin();
  const button = google();
  await act(async () => {
    await fireEvent.press(button);
    await fireEvent.press(button);
  });
  expect(google()).toBeBusy();
  expect(google()).toBeDisabled();
  expect(screen.getByRole('button', { name: '로그인' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '이메일로 회원 가입' })).toBeDisabled();
  expect(Linking.openURL).toHaveBeenCalledWith(start);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expectProtected();
  verify([csrf, me]);
});

test.each(['CSRF', '계정'])('복귀 후 %s 응답이 늦으면 두 확인이 모두 끝날 때까지 홈을 열지 않는다', async last => {
  const wait = pending();
  const verify = server(last === 'CSRF' ? { security: wait.read } : { account: wait.read });
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await state('background');
  await receiveLink(redirect);
  expectProtected();
  await state('active');
  await state('active');
  await receiveLink(redirect);
  expectProtected();
  await wait.send(last === 'CSRF' ? security(2) : session());
  expect(screen.getByText('함께한 시간')).toBeVisible();
  await receiveLink(redirect);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  verify([csrf, me, csrf, me, home]);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
});

test('복귀 후 확인한 계정에 아이가 없으면 아이 프로필만 열고 추가 가입이나 연결 요청을 보내지 않는다', async () => {
  const verify = server({ account: () => session(null) });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  verify([csrf, me, csrf, me]);
});

test('첫 로그아웃은 복귀 후 발급받은 CSRF로 본문 없이 한 번 전송하고 이전 복귀 신호는 폐기한다', async () => {
  const verify = server({ logoutResponse: () =>
    new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId } }) });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  verify([csrf, me, csrf, me, home]);
  await tap('로그아웃');
  await receiveLink(redirect);
  expect(google()).toBeEnabled();
  expectProtected();
  verify([csrf, me, csrf, me, home, logout, csrf]);
});

test('브라우저 복귀가 성공이어도 앱 세션이 401이면 로그인으로 돌아가고 뒤늦은 복귀를 무시한다', async () => {
  const verify = server({ account: signedOut });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  await receiveLink(redirect);
  expectProtected();
  expect(screen.getByRole('alert')).toHaveTextContent('로그인이 완료되지 않았어요. 다시 로그인해 주세요.');
  expect(google()).toBeEnabled();
  verify([csrf, me, csrf, me]);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
});

test('앱 세션 조회가 실패하면 보호 화면을 가리고 다시 확인은 브라우저 재실행 없이 조회만 한다', async () => {
  const account = jest.fn<() => Response>().mockReturnValueOnce(failure(503, 'AUTH_STATE_UNAVAILABLE'))
    .mockImplementation(() => session());
  const verify = server({ account });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  expectProtected();
  expect(screen.queryByText(/private-fixture/)).not.toBeOnTheScreen();
  verify([csrf, me, csrf, me]);
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByText('잠시 후 다시 확인해 주세요.')).toBeVisible();
  await tap('다시 확인');
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  verify([csrf, me, csrf, me, me, home]);
});

test.each(['CSRF', '계정'])('HTTP 200이라도 %s 본문이 유효하지 않으면 성공으로 처리하지 않는다', async missing => {
  const invalid = () => json({ data: {} });
  const verify = server(missing === 'CSRF' ? { security: invalid } : { account: invalid });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  expectProtected();
  expect(screen.getByRole('header', { name: '로그인 상태를 확인하지 못했어요' })).toBeVisible();
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  verify([csrf, me, csrf, me]);
});

test('새 CSRF 발급이 끊기면 계정 성공만으로 진입하지 않고 사용자가 확인할 때만 복구한다', async () => {
  const issue = jest.fn<() => Promise<Response>>().mockRejectedValueOnce(new TypeError('private-fixture'))
    .mockResolvedValueOnce(security(3));
  const verify = server({ security: issue });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  expectProtected();
  expect(screen.getByText('인터넷 연결을 확인해 주세요.')).toBeVisible();
  expect(screen.queryByText(/private-fixture/)).not.toBeOnTheScreen();
  await advance(5000);
  expect(issue).toHaveBeenCalledTimes(1);
  const retry = screen.getByRole('button', { name: '다시 확인' });
  await act(async () => {
    await fireEvent.press(retry);
    await fireEvent.press(retry);
  });
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  verify([csrf, me, csrf, me, csrf, me, home]);
});

test('계정 조회 429는 앱 전환에도 기한을 유지하고 만료 후 직접 다시 확인할 때만 조회한다', async () => {
  const account = jest.fn<Read>().mockReturnValueOnce(failure(429, 'RATE_LIMITED', { 'Retry-After': '3' }))
    .mockImplementation(() => session());
  const verify = server({ account });
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  const button = screen.getByRole('button', { name: '다시 확인 (3초)' });
  expect(button).toBeDisabled();
  await fireEvent.press(button);
  await state('background');
  await advance(2000);
  await state('active');
  expect(screen.getByRole('button', { name: '다시 확인 (1초)' })).toBeDisabled();
  await advance(1500);
  expectProtected();
  verify([csrf, me, csrf, me]);
  await tap('다시 확인');
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  verify([csrf, me, csrf, me, me, home]);
});

test('OAuth 확인 중 다시 이탈하면 새 조회의 401 뒤에 이전 계정 성공이 도착해도 홈을 열지 않는다', async () => {
  const old = pending();
  const account = jest.fn<Read>().mockImplementationOnce(old.read).mockImplementation(signedOut);
  const verify = server({ account });
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  verify([csrf, me, csrf, me]);
  await state('background');
  await state('active');
  expect(google()).toBeEnabled();
  await old.send(session());
  expectProtected();
  expect(screen.getByRole('alert')).toHaveTextContent('로그인이 완료되지 않았어요. 다시 로그인해 주세요.');
  verify([csrf, me, csrf, me, me]);
});

test('브라우저를 열지 못하면 외부 오류 원문을 숨기고 이메일 로그인과 가입을 다시 허용한다', async () => {
  const verify = server();
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('private-fixture'));
  await openLogin();
  await fireEvent.press(google());
  expectProtected();
  expect(screen.getByRole('alert')).toHaveTextContent('Google 로그인 화면을 열지 못했어요. 다시 시도해 주세요.');
  expect(google()).toBeEnabled();
  expect(screen.getByRole('button', { name: '로그인' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '이메일로 회원 가입' })).toBeEnabled();
  expect(screen.queryByText(/private-fixture/)).not.toBeOnTheScreen();
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  verify([csrf, me]);
});

test.each([
  ['OAUTH_PROFILE_INCOMPLETE', '이메일이 인증된 Google 계정으로 로그인해 주세요.'],
  ['ACCOUNT_LINK_REQUIRED', '이미 가입한 이메일이에요. 기존 방법으로 로그인해 주세요.'],
  ['OAUTH_LOGIN_FAILED', 'Google 로그인에 실패했어요. 다시 시도해 주세요.'],
  ['access_denied', 'Google 로그인에 실패했어요. 다시 시도해 주세요.'],
  ['private-fixture', 'Google 로그인에 실패했어요. 다시 시도해 주세요.'],
  ['OAUTH_CANCELLED&code=private-fixture', 'Google 로그인에 실패했어요. 다시 시도해 주세요.'],
])('실패 복귀 %s는 해당 안내 한 건만 표시하고 뒤늦은 성공을 무시한다', async (reason, message) => {
  const verify = server();
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await state('background');
  await receiveLink(redirect + '?reason=' + reason);
  await state('active');
  await receiveLink(redirect);
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText(/private-fixture/)).not.toBeOnTheScreen();
  expect(google()).toBeEnabled();
  expectProtected();
  verify([csrf, me]);
});

test.each(['OAUTH_CANCELLED', '브라우저 닫기', 'inactive'])('%s 취소는 입력 화면을 복원하고 지연 복귀로 로그인하지 않는다', async reason => {
  const verify = server();
  const state = observeAppState();
  await openLogin();
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'draft@example.test');
  await fireEvent.press(google());
  await state(reason === 'inactive' ? 'inactive' : 'background');
  await state('active');
  if (reason === 'OAUTH_CANCELLED') await receiveLink(redirect + '?reason=OAUTH_CANCELLED');
  else await advance(800);
  expect(google()).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('draft@example.test');
  await receiveLink(redirect);
  expectProtected();
  verify([csrf, me]);
});

test.each([100, 349, 351, 450, 799])('활성화 후 %ims에 도착한 복귀만 한 번 처리한다', async delay => {
  const verify = server();
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await state('background');
  await state('active');
  await receiveLink(redirect + '/other');
  await receiveLink(origin + '/login/oauth2/code/google?code=private-fixture');
  await advance(delay);
  verify([csrf, me]);
  expectProtected();
  await receiveLink(redirect);
  await receiveLink(redirect + '?reason=ACCOUNT_LINK_REQUIRED');
  await advance(1000);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  verify([csrf, me, csrf, me, home]);
});

test('늦은 실패 복귀도 단순 닫기와 구분해 해당 안내를 표시한다', async () => {
  const verify = server();
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await state('background');
  await state('active');
  await advance(450);
  await receiveLink(redirect + '?reason=ACCOUNT_LINK_REQUIRED');
  await advance(800);
  expect(screen.getByRole('alert')).toHaveTextContent('이미 가입한 이메일이에요. 기존 방법으로 로그인해 주세요.');
  verify([csrf, me]);
});

test.each(['inactive', 'background'] as const)('닫고 다시 누르면 새 %s 전의 이전 성공·실패 링크를 무시한다', async departure => {
  const verify = server();
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await state('background');
  await state('active');
  await advance(800);
  expect(google()).toBeEnabled();
  await fireEvent.press(google());
  await receiveLink(redirect + '?reason=OAUTH_LOGIN_FAILED');
  await receiveLink(redirect);
  verify([csrf, me]);
  expectProtected();
  expect(google()).toBeDisabled();
  await state(departure);
  await receiveLink(redirect);
  await state('active');
  await advance(1000);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
  verify([csrf, me, csrf, me, home]);
});

test('앱을 새로 열 때 성공 복귀가 있어도 첫 세션 확인 401이면 홈을 열지 않는다', async () => {
  const verify = server();
  jest.mocked(Linking.getInitialURL).mockResolvedValueOnce(redirect);
  await openLogin();
  expect(screen.getByRole('alert')).toHaveTextContent('로그인이 완료되지 않았어요. 다시 로그인해 주세요.');
  expectProtected();
  expect(Linking.openURL).not.toHaveBeenCalled();
  verify([csrf, me]);
});

test('로그인 시도 전에 받은 앱 링크와 공급자 콜백으로 세션이나 추가 요청을 만들지 않는다', async () => {
  const verify = server();
  await openLogin();
  await receiveLink(redirect);
  await receiveLink(origin + '/login/oauth2/code/google?code=private-fixture');
  expect(google()).toBeEnabled();
  expectProtected();
  expect(Linking.openURL).not.toHaveBeenCalled();
  verify([csrf, me]);
});

function mockSession() {
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'));
  const originalRegister = mockApi.registerExampleHandlers;
  const requests: string[] = [];
  const register = jest.spyOn(mockApi, 'registerExampleHandlers').mockImplementation((...args) => {
    const handle = originalRegister(...args);
    const observe: typeof handle = request => {
      requests.push(request.method + ' ' + request.path);
      return handle(request);
    };
    return Object.assign(observe, handle);
  });
  return { fetch, register, requests };
}

// 로딩과 구별해 목적지가 준비되는 순간부터 네이티브 전환 완료 신호만 보류한다.
function observeEntrance() {
  const start = jest.fn<Animated.CompositeAnimation['start']>();
  const timing = jest.spyOn(Animated, 'timing').mockClear().mockReturnValue({ start, stop: jest.fn(), reset: jest.fn() });
  return async (reduced: boolean, label: string) => {
    expect(start).toHaveBeenCalledTimes(reduced ? 0 : 1);
    if (!reduced) {
      const [, config] = timing.mock.calls[0];
      expect(config).toMatchObject({ toValue: 1, useNativeDriver: true });
      expect(config.duration).toBeGreaterThanOrEqual(150);
      expect(config.duration).toBeLessThanOrEqual(400);
      expect(screen.queryByText(label)).not.toBeOnTheScreen();
      const content = screen.getByText(label, { includeHiddenElements: true });
      let layer = content.parent;
      while (layer && layer.props.pointerEvents !== 'none') layer = layer.parent;
      expect(layer).toHaveProp('importantForAccessibility', 'no-hide-descendants');
      expect(layer).not.toHaveStyle({ opacity: 1 });
      await act(() => { start.mock.calls[0][0]?.({ finished: true }); });
    }
    expect(screen.getByText(label)).toBeVisible();
  };
}

test.each([false, true])('아이 프로필 제목은 접근 가능한 시점에 한 번만 초점을 받는다 (동작 줄이기 %s)', async reduced => {
  mockSession();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reduced);
  await openLogin();
  await fireEvent.press(google());
  await advance(800);
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  const checkEntrance = observeEntrance();
  await advance(350);
  if (!reduced) {
    expect(screen.queryByRole('header', { name: '아이 프로필' })).not.toBeOnTheScreen();
    expect(focus).not.toHaveBeenCalled();
  }
  await checkEntrance(reduced, '아이 프로필');
  await advance(100);
  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(focus).toHaveBeenCalledWith(expect.objectContaining({
    props: expect.objectContaining({ accessibilityRole: 'header', children: '아이 프로필' }),
  }), 'focus');
  await fireEvent.changeText(screen.getByLabelText('아이 이름'), '별이');
  await advance(500);
  expect(focus).toHaveBeenCalledTimes(1);
});

test('Google 로그인 후 로그아웃 거절을 닫을 때 홈을 다시 불러오거나 페이드를 반복하지 않는다', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const delayed = pending();
  const rejected = pending();
  const verify = server({ readHome: delayed.read, logoutResponse: rejected.read });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  const checkEntrance = observeEntrance();
  await delayed.send(json({ data: createHomeFixture() }));
  await checkEntrance(false, '함께한 시간');
  const controlled = jest.mocked(Animated.timing);
  const entrance = controlled.mock.calls[0][1];
  controlled.mockRestore();
  // 로그아웃 중 세 점은 원래 방식대로 실행하고 최초 진입과 같은 전환만 센다.
  const timing = jest.spyOn(Animated, 'timing');
  await tap('로그아웃');
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  await rejected.send(failure(400, 'VALIDATION_FAILED'));
  expect(screen.getByText('로그아웃하지 못했어요')).toBeVisible();
  await tap('확인');
  await advance(500);
  expect(timing.mock.calls.filter(([, config]) =>
    config.duration === entrance.duration && config.toValue === entrance.toValue)).toHaveLength(0);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  verify([csrf, me, csrf, me, home, logout]);
});

test.each([false, true])('Google 인증 후 홈이 준비되면 한 번만 전환한다 (동작 줄이기 %s)', async reduced => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reduced);
  const delayed = pending();
  const verify = server({ readHome: delayed.read });
  await openLogin();
  await fireEvent.press(google());
  await receiveLink(redirect);
  await advance(1300);
  expect(screen.getByLabelText('홈 정보 확인 중')).toBeVisible();
  expectProtected();
  const checkEntrance = observeEntrance();
  await delayed.send(json({ data: createHomeFixture() }));
  await checkEntrance(reduced, '함께한 시간');
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  await receiveLink(redirect);
  expect(screen.getByText('함께한 시간')).toBeVisible();
  verify([csrf, me, csrf, me, home]);
});

test.each([false, true])('DEV + Mock은 대기 중 입력을 잠그고 합성 세션 한 번만 연다 (동작 줄이기 %s)', async reduced => {
  const { fetch, register, requests } = mockSession();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reduced);
  await openLogin();
  expectProtected();
  expect(requests).toEqual(['GET ' + csrf, 'GET ' + me]);
  const loop = jest.spyOn(Animated, 'loop');
  const button = google();
  await act(async () => {
    await fireEvent.press(button);
    await fireEvent.press(button);
  });
  expect(google()).toBeBusy();
  expect(google()).toBeDisabled();
  expect(screen.getByLabelText('이메일')).toBeDisabled();
  expect(screen.getByLabelText('비밀번호')).toBeDisabled();
  expect(screen.getByRole('button', { name: '로그인' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '이메일로 회원 가입' })).toBeDisabled();
  expect(loop).toHaveBeenCalledTimes(reduced ? 0 : 1);
  await advance(800);
  expect(google()).toBeBusy();
  await fireEvent.press(google());
  expectProtected();
  expect(requests).toEqual(['GET ' + csrf, 'GET ' + me]);
  const checkEntrance = observeEntrance();
  await advance(300);
  await checkEntrance(reduced, '아이 프로필');
  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(register).toHaveBeenCalledTimes(1);
  expect(register.mock.calls[0][0]).toBe('signedOut');
  expect(requests).toEqual(['GET ' + csrf, 'GET ' + me, 'GET ' + csrf, 'GET ' + me]);
  expect(fetch).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('Mock 대기 중 inactive에서 돌아와 새로 누르면 이전 시각에는 세션이 생기지 않는다', async () => {
  const { fetch, requests } = mockSession();
  const state = observeAppState();
  await openLogin();
  await fireEvent.press(google());
  await advance(400);
  await state('inactive');
  await state('active');
  expect(google()).toBeEnabled();
  await fireEvent.press(google());
  await advance(650);
  expect(google()).toBeBusy();
  expectProtected();
  expect(requests).toEqual(['GET ' + csrf, 'GET ' + me]);
  await advance(450);
  expect(screen.getByRole('header', { name: '아이 프로필' })).toBeVisible();
  expect(requests).toEqual(['GET ' + csrf, 'GET ' + me, 'GET ' + csrf, 'GET ' + me]);
  expect(fetch).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

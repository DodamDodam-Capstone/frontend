import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture } from '../home/homeFixture';

jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: async () => 'true', setItem: jest.fn() },
}));
jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});

const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);
const originalState = AppState.currentState;
const base = 'https://api.example.invalid/api/v1';
const account = {
  accountId: '11111111-1111-4111-8111-111111111111', email: 'pin.fixture@example.test',
  childId: '22222222-2222-4222-8222-222222222222', hasPin: false, guardianUnlockedUntil: null,
};
const challengeId = '33333333-3333-4333-8333-333333333333';
const verificationToken = challengeId + '.' + 'a'.repeat(43);
const requestId = '44444444-4444-4444-8444-444444444444';
const issue = '/auth/email-verifications';
const verify = issue + '/verify';
const save = '/guardian/pin';
const logout = '/auth/logout';
const success = '보호자 PIN을 설정했어요';
const checkPin = '보호자 PIN을 입력해 주세요';
const alreadySet = '보호자 PIN이 이미 설정되어 있어요';
const inboxHint = /스팸함/;
const reissueHint = /인증번호 재전송.*눌러/;
const hidden = { includeHiddenElements: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tap = (name: string | RegExp) => fireEvent.press(button(name));
const input = () => screen.getByLabelText('인증번호 6자리');
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const expireAt = (ms: number) => new Date(Date.now() + ms + 9 * 3600000).toISOString().replace('Z', '+09:00');

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-30T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'test';
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  process.env.EXPO_PUBLIC_API_BASE_URL = base;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.mocked(AsyncStorage.setItem).mockClear();
});

afterEach(() => {
  Object.assign(AppState, { currentState: originalState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
});

function json(value: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers,
  } });
}

function error(status: number, code: string, headers = {}) {
  return json({ error: { code, message: 'internal-fixture-message', fields: [], requestId } }, status, headers);
}

function pending() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, finish: (value: Response) => act(() => resolve(value)) };
}

function observeState() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (state: AppStateStatus) => act(() => {
    Object.assign(AppState, { currentState: state });
    for (const listener of [...listeners]) listener(state);
  });
}

async function open() {
  await render(<App />);
  await tap('진입');
  await tap('보호자 모드');
}

// 실제 앱과 공통 클라이언트를 그대로 사용한다. 전송 경계에서만 합성 응답을 제공한다.
async function enter(secondVerification?: { challengeId: string; code: string }) {
  const change = observeState();
  const register = jest.spyOn(mockApi, 'registerExampleHandlers');
  const csrf = jest.fn(async () => json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' }));
  const me = jest.fn(async () => json({ data: account }));
  const sendCode = jest.fn(async () => json({ data: { challengeId, expiresAt: expireAt(60000) } }));
  const checkCode = jest.fn(async () => json({ data: { verificationToken, tokenExpiresAt: expireAt(30000) } }));
  const store = jest.fn(async () => new Response(null, { status: 204 }));
  const signOut = jest.fn<() => Promise<Response>>();
  const home = jest.fn(async () => json({ data: createHomeFixture() }));
  const requests: { path: string; init: RequestInit }[] = [];
  const unexpected: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init: RequestInit = {}) => {
    const path = String(url).startsWith(base + '/') ? String(url).slice(base.length) : 'invalid';
    requests.push({ path, init });
    if (init.method === 'GET') {
      if (path === '/auth/csrf') return csrf();
      if (path === '/auth/me') return me();
      if (path === '/children/' + account.childId + '/home') return home();
    }
    if (init.method === 'POST') {
      if (path === issue) return sendCode();
      if (path === verify) return checkCode();
      if (path === save) return store();
      if (path === logout) return signOut();
    }
    unexpected.push(path);
    throw new Error('Unexpected route');
  });
  const posts = () => requests.filter(r => r.init.method === 'POST');
  await open();
  expect(posts()).toHaveLength(0);
  expect(button('인증번호 받기')).toBeEnabled();
  expect(screen.getByText('pi•••••••••@example.test')).toBeVisible();
  expect(screen.queryByText(account.email, hidden)).toBeNull();
  expect(screen.queryByLabelText(/pin\.fixture@example\.test/, hidden)).toBeNull();
  return {
    change, csrf, me, sendCode, checkCode, store, signOut, home,
    expectRequests(...paths: string[]) {
      expect(register).not.toHaveBeenCalled();
      expect(unexpected).toEqual([]);
      expect(posts().map(r => r.path)).toEqual(paths);
      let verifications = 0;
      for (const { path, init } of requests) {
        expect(init.credentials).toBe('include');
        expect(init.cache).toBe('no-store');
        if (init.method !== 'POST') continue;
        expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe('fixture');
        if (path === logout) {
          expect(init.body).toBeUndefined();
          continue;
        }
        const body = JSON.parse(String(init.body));
        if (path === issue) expect(body).toEqual({ purpose: 'PIN_SETUP' });
        if (path === verify) {
          verifications++;
          expect(body).toEqual(verifications === 2 && secondVerification ? secondVerification : { challengeId, code: '012345' });
        }
        if (path === save) {
          expect(Object.keys(body).sort()).toEqual(['pin', 'verificationToken']);
          expect(body.pin === '0123' && body.verificationToken === verificationToken).toBe(true);
        }
      }
      expect(AsyncStorage.setItem).not.toHaveBeenCalled();
      expect(screen.queryByText(/internal-fixture-message|0123/, hidden)).toBeNull();
      expect(screen.queryByLabelText(/internal-fixture-message|0123/, hidden)).toBeNull();
    },
  };
}

async function digits(value: string) {
  for (const digit of value) await tap(digit);
}

async function authenticate() {
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  await tap('인증번호 확인');
}

test('메일 앱 복귀 후 같은 세션에서 선행 0을 보존하고 불일치한 재확인만 다시 입력해 한 번 저장한다', async () => {
  const api = await enter();
  const session = pending();
  const writing = pending();
  const issueButton = button('인증번호 받기');
  await fireEvent.press(issueButton);
  await fireEvent.press(issueButton);
  expect(api.sendCode).toHaveBeenCalledTimes(1);
  api.me.mockReturnValueOnce(session.promise);
  await api.change('background');
  await advance(15000);
  await api.change('active');
  expect(screen.queryByLabelText('인증번호 6자리', hidden)).toBeNull();
  await session.finish(json({ data: account }));
  expect(input()).toBeVisible();
  await fireEvent.changeText(input(), '012345');
  await tap('인증번호 확인');
  await digits('01230124');
  expect(screen.getByText('PIN이 일치하지 않아요. 다시 입력해 주세요.')).toBeVisible();
  expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
  api.expectRequests(issue, verify);
  await digits('012');
  expect(api.store).not.toHaveBeenCalled();
  api.store.mockReturnValueOnce(writing.promise);
  const last = button('3');
  await fireEvent.press(last);
  await fireEvent.press(last);
  expect(api.store).toHaveBeenCalledTimes(1);
  expect(screen.getByText('보호자 PIN을 저장하고 있어요.')).toBeVisible();
  expect(screen.queryByRole('button', { name: '0' })).toBeNull();
  api.me.mockImplementation(async () => json({ data: { ...account, hasPin: true } }));
  await writing.finish(new Response(null, { status: 204 }));
  expect(screen.getByText(success)).toBeVisible();
  expect(screen.getByText('보호자 모드에 들어가려면 PIN을 다시 입력해 주세요.')).toBeVisible();
  await tap('확인');
  expect(screen.getByText('함께한 시간')).toBeVisible();
  await tap('보호자 모드');
  expect(screen.getByText(checkPin)).toBeVisible();
  expect(screen.queryByRole('button', { name: '인증번호 받기', ...hidden })).toBeNull();
  expect(button('0')).toBeEnabled();
  expect(screen.queryByText('대화 기록', hidden)).toBeNull();
  api.expectRequests(issue, verify, save);
});

test('메일 앱에서 돌아와도 원래 번호 만료 시각을 늘리지 않고 새 인증번호를 직접 요청한다', async () => {
  const api = await enter();
  await tap('인증번호 받기');
  await api.change('background');
  await advance(59999);
  await api.change('active');
  expect(input()).toBeVisible();
  await advance(1);
  expect(screen.queryByLabelText('인증번호 6자리', hidden)).toBeNull();
  expect(button('새 인증번호 받기')).toBeEnabled();
  api.expectRequests(issue);
  await tap('새 인증번호 받기');
  expect(input()).toHaveDisplayValue('');
  api.expectRequests(issue, issue);
});

test.each(['인증번호 확인', '인증번호 재전송'])('%s 전 연결이 끊기면 기존 번호를 보존하고 직접 눌러야 재시도한다', async action => {
  const api = await enter();
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  api.csrf.mockRejectedValueOnce(new TypeError('offline'));
  await tap(action);
  expect(screen.getByText('인터넷 연결을 확인해 주세요.')).toBeVisible();
  expect(input()).toHaveDisplayValue('012345');
  await advance(5000);
  api.expectRequests(issue);
  await tap(action);
  if (action === '인증번호 확인') {
    expect(screen.getByText('보호자 PIN을 만들어 주세요')).toBeVisible();
    api.expectRequests(issue, verify);
  } else {
    expect(input()).toHaveDisplayValue('');
    api.expectRequests(issue, issue);
  }
});

test('확인 POST 429의 새 번호 안내는 기한 뒤에도 유지하고 직접 재발급하면 스팸함 안내로 복원한다', async () => {
  const replacement = { challengeId: '55555555-5555-4555-8555-555555555555', code: '054321' };
  const api = await enter(replacement);
  await tap('인증번호 받기');
  expect(screen.getByText(inboxHint)).toBeVisible();
  await fireEvent.changeText(input(), '012345');
  api.checkCode.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '4' }));
  await tap('인증번호 확인');
  expect(button('4초 후 확인 가능')).toBeDisabled();
  expect(button('인증번호 재전송')).toBeEnabled();
  expect(screen.getByText(reissueHint)).toBeVisible();
  expect(screen.queryByText(inboxHint, hidden)).toBeNull();
  const csrfCount = api.csrf.mock.calls.length;
  await advance(5000);
  expect(api.csrf).toHaveBeenCalledTimes(csrfCount);
  expect(button('인증번호 확인')).toBeEnabled();
  expect(input()).toHaveDisplayValue('012345');
  expect(screen.getByText(reissueHint)).toBeVisible();
  api.expectRequests(issue, verify);
  api.sendCode.mockResolvedValueOnce(json({ data: { challengeId: replacement.challengeId, expiresAt: expireAt(60000) } }));
  await tap('인증번호 재전송');
  expect(input()).toHaveDisplayValue('');
  expect(screen.queryByText(reissueHint, hidden)).toBeNull();
  expect(screen.getByText(inboxHint)).toBeVisible();
  api.checkCode.mockResolvedValueOnce(json({ data: {
    verificationToken: replacement.challengeId + '.' + 'b'.repeat(43), tokenExpiresAt: expireAt(30000),
  } }));
  await fireEvent.changeText(input(), replacement.code);
  await tap('인증번호 확인');
  expect(screen.getByText('보호자 PIN을 만들어 주세요')).toBeVisible();
  api.expectRequests(issue, verify, issue, verify);
});

test.each(['재전송', 'CSRF'])('%s 429에는 새 번호 안내 없이 기존 번호를 직접 확인한다', async source => {
  const api = await enter();
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  const beforeVerify = source === 'CSRF';
  const request = beforeVerify ? api.csrf : api.sendCode;
  request.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '3' }));
  await tap(beforeVerify ? '인증번호 확인' : '인증번호 재전송');
  expect(button('인증번호 재전송')).toBeDisabled();
  if (beforeVerify) expect(button('3초 후 확인 가능')).toBeDisabled();
  else expect(button('인증번호 확인')).toBeEnabled();
  expect(screen.getByText(inboxHint)).toBeVisible();
  expect(screen.queryByText(reissueHint, hidden)).toBeNull();
  const csrfCount = api.csrf.mock.calls.length;
  await advance(4000);
  expect(api.csrf).toHaveBeenCalledTimes(csrfCount);
  expect(input()).toHaveDisplayValue('012345');
  expect(screen.getByText(inboxHint)).toBeVisible();
  expect(screen.queryByText(reissueHint, hidden)).toBeNull();
  const sent = beforeVerify ? [issue] : [issue, issue];
  api.expectRequests(...sent);
  await tap('인증번호 확인');
  expect(button('0')).toBeEnabled();
  api.expectRequests(...sent, verify);
});

test('확인과 재전송의 대기 기한을 분리하고 만료 시 자동으로 재요청하지 않는다', async () => {
  const api = await enter();
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  api.sendCode.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '2' }));
  await tap('인증번호 재전송');
  expect(button('인증번호 재전송')).toBeDisabled();
  expect(button('인증번호 확인')).toBeEnabled();
  api.checkCode.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '4' }));
  await tap('인증번호 확인');
  await advance(2000);
  expect(button('인증번호 재전송')).toBeEnabled();
  expect(button('2초 후 확인 가능')).toBeDisabled();
  await advance(2000);
  expect(button('인증번호 확인')).toBeEnabled();
  expect(screen.getByText(reissueHint)).toBeVisible();
  expect(input()).toHaveDisplayValue('012345');
  api.expectRequests(issue, issue, verify);
  await tap('인증번호 확인');
  expect(button('0')).toBeEnabled();
  api.expectRequests(issue, issue, verify, verify);
});

test.each(['재전송', '확인', '저장'])('%s 429 헤더 직후 이탈하면 본문이 늦어도 원래 기한 전에는 다시 시도할 수 없다', async action => {
  const api = await enter();
  const limited = error(429, 'RATE_LIMITED', { 'Retry-After': '6' });
  const delayed = pending();
  const read = jest.spyOn(limited, 'text').mockImplementation(async () => (await delayed.promise).text());
  if (action === '저장') {
    await authenticate();
    api.store.mockResolvedValueOnce(limited);
    await digits('01230123');
  } else {
    await tap('인증번호 받기');
    await fireEvent.changeText(input(), '012345');
    const request = action === '확인' ? api.checkCode : api.sendCode;
    request.mockResolvedValueOnce(limited);
    await tap('인증번호 ' + action);
  }
  expect(read).toHaveBeenCalledTimes(1);
  if (action === '확인') await tap(/닫기/);
  else await api.change('background');
  await advance(2000);
  if (action !== '확인') await api.change('active');
  await tap('보호자 모드');
  if (action === '확인') {
    await tap('인증번호 받기');
    await fireEvent.changeText(input(), '012345');
    expect(button('4초 후 확인 가능')).toBeDisabled();
    expect(button('인증번호 재전송')).toBeEnabled();
  } else if (action === '재전송') {
    expect(button('4초 후 인증번호 받기')).toBeDisabled();
  } else {
    expect(screen.getByText('요청이 많아요')).toBeVisible();
    await tap('확인');
  }
  await delayed.finish(error(429, 'RATE_LIMITED'));
  await advance(3999);
  if (action === '저장') {
    await tap('보호자 모드');
    expect(screen.getByText('요청이 많아요')).toBeVisible();
    await tap('확인');
  } else {
    expect(button(action === '확인' ? '1초 후 확인 가능' : '1초 후 인증번호 받기')).toBeDisabled();
  }
  await advance(1);
  if (action === '저장') await tap('보호자 모드');
  expect(button(action === '확인' ? '인증번호 확인' : '인증번호 받기')).toBeEnabled();
  if (action === '저장') api.expectRequests(issue, verify, save);
  else if (action === '확인') api.expectRequests(issue, verify, issue);
  else api.expectRequests(issue, issue);
});

test('로그아웃 요청 중 앱 전환 후 거절되면 같은 계정의 발급 제한을 원래 기한까지 유지한다', async () => {
  const api = await enter();
  api.sendCode.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '8' }));
  await tap('인증번호 받기');
  expect(button('8초 후 인증번호 받기')).toBeDisabled();
  expect(screen.queryByText(reissueHint, hidden)).toBeNull();
  await tap(/닫기/);
  const leaving = pending();
  api.signOut.mockReturnValueOnce(leaving.promise);
  await tap('로그아웃');
  expect(api.signOut).toHaveBeenCalledTimes(1);
  await api.change('background');
  await advance(3000);
  await api.change('active');
  await leaving.finish(error(400, 'VALIDATION_FAILED'));
  expect(screen.getByText('로그아웃하지 못했어요')).toBeVisible();
  await tap('확인');
  await tap('보호자 모드');
  expect(button('5초 후 인증번호 받기')).toBeDisabled();
  await advance(5000);
  expect(button('인증번호 받기')).toBeEnabled();
  api.expectRequests(issue, logout);
  await tap('인증번호 받기');
  expect(input()).toBeVisible();
  api.expectRequests(issue, logout, issue);
});

test.each([undefined, 'wrong'])('재전송 429의 기한이 %s이면 기존 번호를 유지하고 임의의 대기 없이 확인한다', async header => {
  const api = await enter();
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  api.sendCode.mockResolvedValueOnce(error(429, 'RATE_LIMITED', header ? { 'Retry-After': header } : {}));
  await tap('인증번호 재전송');
  expect(input()).toHaveDisplayValue('012345');
  expect(screen.getByRole('alert')).toHaveTextContent(/요청이 많|잠시 기다|잠시 후/);
  expect(screen.getByText(inboxHint)).toBeVisible();
  expect(screen.queryByText(reissueHint, hidden)).toBeNull();
  expect(button('인증번호 재전송')).toBeEnabled();
  expect(button('인증번호 확인')).toBeEnabled();
  expect(screen.queryByText(/초 후/)).toBeNull();
  await tap('인증번호 확인');
  expect(button('0')).toBeEnabled();
  api.expectRequests(issue, issue, verify);
});

test('유효한 번호 재전송 503은 시간 만료로 표시하지 않고 직접 새 번호를 받는다', async () => {
  const api = await enter();
  await tap('인증번호 받기');
  api.sendCode.mockResolvedValueOnce(error(503, 'EMAIL_DELIVERY_UNAVAILABLE'));
  await tap('인증번호 재전송');
  expect(screen.getByRole('alert')).toHaveTextContent(/메일을 보내지 못했어요/);
  expect(screen.queryByText(/시간이 지났|만료/)).toBeNull();
  api.expectRequests(issue, issue);
  await tap('새 인증번호 받기');
  expect(input()).toHaveDisplayValue('');
  api.expectRequests(issue, issue, issue);
});

test.each(['인증번호 확인', '인증번호 재전송'])('%s 전 CSRF 대기 중 이탈하면 미전송 번호의 원래 기한만 복원한다', async action => {
  const api = await enter();
  const waiting = pending();
  await tap('인증번호 받기');
  await fireEvent.changeText(input(), '012345');
  api.csrf.mockReturnValueOnce(waiting.promise);
  await tap(action);
  expect(api.csrf).toHaveBeenCalledTimes(2);
  api.expectRequests(issue);
  await api.change('background');
  await advance(15000);
  await waiting.finish(json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' }));
  await api.change('active');
  expect(input()).toHaveDisplayValue('');
  expect(screen.getByText('00:45')).toBeVisible();
  api.expectRequests(issue);
  await fireEvent.changeText(input(), '012345');
  await tap('인증번호 확인');
  expect(button('0')).toBeEnabled();
  api.expectRequests(issue, verify);
});

test.each(['닫기', '저장 완료'])('%s 후 홈 재조회가 끝났을 때 보호자 모드로 한 번만 접근성 초점을 돌린다', async mode => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const api = await enter();
  if (mode === '저장 완료') {
    await authenticate();
    await digits('01230123');
    expect(screen.getByText(success)).toBeVisible();
  }
  await advance(32);
  focus.mockClear();
  const loading = pending();
  api.home.mockReturnValueOnce(loading.promise);
  await tap(mode === '닫기' ? /닫기/ : '확인');
  await advance(100);
  expect(screen.queryByRole('button', { name: '보호자 모드' })).toBeNull();
  const guardianButton = expect.objectContaining({ props: expect.objectContaining({ accessibilityLabel: '보호자 모드' }) });
  expect(focus).not.toHaveBeenCalledWith(guardianButton, 'focus');
  focus.mockClear();
  await loading.finish(json({ data: createHomeFixture() }));
  expect(button('보호자 모드')).toBeEnabled();
  await advance(100);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith(guardianButton, 'focus');
  expect(api.home).toHaveBeenCalledTimes(2);
  api.expectRequests(...(mode === '닫기' ? [] : [issue, verify, save]));
});

test.each(['계정 교체', '로그인 만료', '이미 설정됨'])('메일 앱 복귀 시 %s이면 기존 인증번호를 확인할 수 없다', async mode => {
  const api = await enter();
  await tap('인증번호 받기');
  await api.change('background');
  api.me.mockResolvedValueOnce(mode === '로그인 만료' ? error(401, 'AUTHENTICATION_REQUIRED') : json({ data: {
    ...account, ...(mode === '이미 설정됨' ? { hasPin: true } : { accountId: requestId, email: 'next@example.test' }),
  } }));
  await api.change('active');
  expect(screen.queryByLabelText('인증번호 6자리', hidden)).toBeNull();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  if (mode === '로그인 만료') expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  else {
    await tap('보호자 모드');
    if (mode === '이미 설정됨') expect(screen.getByText(checkPin)).toBeVisible();
    else expect(button('인증번호 받기')).toBeEnabled();
  }
  api.expectRequests(issue);
});

test.each(['닫기', '백그라운드', '만료'])('PIN 재확인 도중 %s 시 새 이메일 인증 없이 저장할 수 없다', async mode => {
  const api = await enter();
  await authenticate();
  await digits('0123012');
  expect(screen.getByLabelText('PIN 4자리 중 3자리 입력')).toBeVisible();
  if (mode === '만료') {
    await advance(30000);
    expect(screen.getByText('이메일 인증이 만료됐어요')).toBeVisible();
    await tap('다시 인증하기');
  } else if (mode === '닫기') await tap(/닫기/);
  else {
    await api.change('background');
    await api.change('active');
  }
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  if (mode !== '만료') await tap('보호자 모드');
  expect(button('인증번호 받기')).toBeEnabled();
  await authenticate();
  expect(screen.getByText('보호자 PIN을 만들어 주세요')).toBeVisible();
  expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
  await digits('0123');
  expect(screen.getByText('한 번 더 입력해 주세요')).toBeVisible();
  api.expectRequests(issue, verify, issue, verify);
});

test.each<[number, string, string]>([
  [400, 'PIN_INVALID', 'PIN을 저장하지 못했어요'],
  [403, 'PIN_SETUP_AUTHORIZATION_REQUIRED', 'PIN을 설정할 수 없어요'],
  [400, 'VERIFICATION_INVALID', '이메일 인증이 만료됐어요'],
  [429, 'RATE_LIMITED', '요청이 많아요'],
  [503, 'AUTH_STATE_UNAVAILABLE', '저장 결과를 확인할 수 없어요'],
])('PIN 저장 %s %s는 성공으로 처리하거나 자동 재저장하지 않는다', async (status, code, title) => {
  const api = await enter();
  api.store.mockResolvedValueOnce(error(status, code, status === 429 ? { 'Retry-After': '4' } : {}));
  await authenticate();
  await digits('01230123');
  expect(screen.getByText(title)).toBeVisible();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  expect(screen.queryByText(success, hidden)).toBeNull();
  await advance(31000);
  api.expectRequests(issue, verify, save);
});

test('저장 응답 유실 후 홈에서 다시 확인한 설정 상태를 따르고 기존 PIN을 덮어쓰지 않는다', async () => {
  const api = await enter();
  api.store.mockRejectedValueOnce(new TypeError('offline'));
  await authenticate();
  await digits('01230123');
  expect(screen.getByText('저장 결과를 확인할 수 없어요')).toBeVisible();
  expect(screen.queryByText(success, hidden)).toBeNull();
  expect(api.me).toHaveBeenCalledTimes(1);
  api.me.mockResolvedValueOnce(json({ data: { ...account, hasPin: true } }));
  await tap('홈으로');
  expect(api.me).toHaveBeenCalledTimes(2);
  await tap('보호자 모드');
  expect(screen.getByText(checkPin)).toBeVisible();
  expect(screen.queryByRole('button', { name: '인증번호 받기', ...hidden })).toBeNull();
  expect(button('0')).toBeEnabled();
  expect(screen.queryByText('대화 기록', hidden)).toBeNull();
  api.expectRequests(issue, verify, save);
});

test.each([401, 409])('저장 시 %s 응답은 PIN 입력을 폐기하고 잠금을 해제하지 않는다', async status => {
  const api = await enter();
  api.store.mockResolvedValueOnce(error(status, status === 401 ? 'AUTHENTICATION_REQUIRED' : 'PIN_ALREADY_SET'));
  await authenticate();
  await digits('01230123');
  expect(screen.queryByText(success, hidden)).toBeNull();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  if (status === 401) expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  else {
    expect(screen.getByText(alreadySet)).toBeVisible();
    api.me.mockResolvedValueOnce(json({ data: { ...account, hasPin: true } }));
    await tap('확인');
    await tap('보호자 모드');
    expect(screen.getByText(checkPin)).toBeVisible();
  }
  api.expectRequests(issue, verify, save);
});

test('계정 전환 뒤 도착한 저장 성공은 새 계정의 설정 상태를 바꾸지 않는다', async () => {
  const api = await enter();
  const old = pending();
  api.store.mockReturnValueOnce(old.promise);
  await authenticate();
  await digits('01230123');
  expect(api.store).toHaveBeenCalledTimes(1);
  await api.change('background');
  api.me.mockResolvedValueOnce(json({ data: { ...account, accountId: requestId, email: 'next@example.test' } }));
  await api.change('active');
  await tap('보호자 모드');
  await old.finish(new Response(null, { status: 204 }));
  expect(screen.queryByText(success, hidden)).toBeNull();
  expect(button('인증번호 받기')).toBeEnabled();
  api.expectRequests(issue, verify, save);
});

test('DEV Mock의 합성 메일 번호로 설정한 후 홈과 앱에 다시 진입해도 잠금은 그대로다', async () => {
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  const change = observeState();
  const handler = mockApi.registerExampleHandlers('childRegistered');
  const posts: string[] = [];
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(async request => {
    if (request.method === 'POST') posts.push(request.path);
    return handler(request);
  });
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'));
  await open();
  await authenticate();
  await digits('04560456');
  expect(screen.getByText(success)).toBeVisible();
  await tap('확인');
  await change('background');
  await change('active');
  await tap('보호자 모드');
  expect(screen.getByText(checkPin)).toBeVisible();
  expect(screen.queryByRole('button', { name: '인증번호 받기', ...hidden })).toBeNull();
  expect(button('0')).toBeEnabled();
  expect(screen.queryByText('대화 기록', hidden)).toBeNull();
  expect(posts).toEqual([issue, verify, save]);
  expect(fetch).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

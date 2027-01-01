import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import * as destination from '../navigation/EntryDestination';
import { HOME_DESTINATIONS, ROUTES } from '../navigation/routes';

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

const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);
const original = AppState.currentState;
const markers = new Map<string, string>();
const lockPending = 'guardian.lockPending';
const base = 'https://api.example.invalid/api/v1';
const account = {
  accountId: '11111111-1111-4111-8111-111111111111', email: 'access@example.test',
  childId: MOCK_CHILD_ID, hasPin: true, guardianUnlockedUntil: null,
};
const conversation = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const unlock = '/guardian/unlock';
const lock = '/guardian/lock';
const childMode = '아이 모드로 돌아가기';
const hidden = { includeHiddenElements: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tap = (name: string | RegExp) => fireEvent.press(button(name));
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const until = (seconds: number) => new Date(Date.now() + 9 * 3600000 + seconds * 1000).toISOString().slice(0, 19) + '+09:00';

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-30T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'test';
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  process.env.EXPO_PUBLIC_API_BASE_URL = base;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  markers.clear();
  markers.set('@dodamdodam/onboarding-complete-v1', 'true');
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(async key => markers.get(key) ?? null);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(async (key, value) => { markers.set(key, value); });
  jest.mocked(AsyncStorage.removeItem).mockReset().mockImplementation(async key => { markers.delete(key); });
});

afterEach(() => {
  Object.assign(AppState, { currentState: original });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
  // 삭제된 중간 쓰기까지 검사하되 실패 출력에 저장값을 포함하지 않는다.
  expect(jest.mocked(AsyncStorage.setItem).mock.calls.every(args =>
    args.length === 2 && args[0] === lockPending && args[1] === '1')).toBe(true);
  expect(jest.mocked(AsyncStorage.removeItem).mock.calls.every(args =>
    args.length === 1 && args[0] === lockPending)).toBe(true);
});

function json(value: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers,
  } });
}

function error(status: number, code: string, retryAfter?: string) {
  return json({ error: { code, requestId, message: 'fixture-private-message', fields: [] } },
    status, retryAfter ? { 'Retry-After': retryAfter } : {});
}

function pending() {
  let resolve!: (response: Response) => void;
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

async function enter(direct = false) {
  if (direct) {
    // 앱 내부 경로만 지정하고 실제 목적지와 현재 방문의 세션·권한 판정은 유지한다.
    const { EntryDestination } = destination;
    jest.spyOn(destination, 'EntryDestination').mockImplementation(props =>
      <EntryDestination {...props} route={props.route === ROUTES.home ? HOME_DESTINATIONS.guardian : props.route} />);
  }
  await render(<App />);
  await tap('진입');
  if (!direct) await tap('보호자 모드');
}

// 앱의 권한 판정과 전송 코드를 그대로 사용하고 HTTP 응답만 대체한다.
async function start(initial: Omit<typeof account, 'guardianUnlockedUntil'> & {
  guardianUnlockedUntil: string | null;
} = account, direct = false) {
  const change = observeState();
  const register = jest.spyOn(mockApi, 'registerExampleHandlers');
  const me = jest.fn(async () => json({ data: initial }));
  const csrf = jest.fn(async () => json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' }));
  const check = jest.fn(async () => json({ data: { guardianUnlockedUntil: until(1800) } }));
  const leave = jest.fn(async () => new Response(null, { status: 204 }));
  const posts: string[] = [];
  const unexpected: string[] = [];
  const invalid: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init: RequestInit = {}) => {
    const path = String(url).startsWith(base + '/') ? String(url).slice(base.length) : 'invalid';
    if (init.credentials !== 'include' || init.cache !== 'no-store') invalid.push('session');
    if (init.method === 'GET') {
      if (path === '/auth/csrf') return csrf();
      if (path === '/auth/me') return me();
      if (path === '/children/' + MOCK_CHILD_ID + '/home') {
        return json({ data: createHomeFixture({ activeConversationId: conversation }) });
      }
    }
    if (init.method === 'POST') {
      posts.push(path);
      const headers = new Headers(init.headers);
      if (headers.get('X-XSRF-TOKEN') !== 'fixture') invalid.push('csrf');
      if (path === unlock) {
        if (!headers.get('Content-Type')?.startsWith('application/json') ||
          init.body !== JSON.stringify({ pin: '0123' })) invalid.push('pin');
        return check();
      }
      if (path === lock) {
        if (init.body !== undefined) invalid.push('empty');
        return leave();
      }
    }
    unexpected.push('unexpected request');
    throw new Error('Unexpected route');
  });
  await enter(direct);
  return {
    check, leave, change, me, csrf,
    expectRequests(...expected: string[]) {
      expect(register).not.toHaveBeenCalled();
      expect(unexpected).toEqual([]);
      expect(invalid).toEqual([]);
      expect(posts).toEqual(expected);
      expect(screen.queryByText(/fixture-private-message|0123/, hidden)).toBeNull();
      expect(screen.queryByLabelText(/fixture-private-message|0123/, hidden)).toBeNull();
    },
  };
}

async function digits(pin = '0123') {
  for (const digit of pin) await tap(digit);
}

function protectedContentHidden() {
  expect(screen.queryByText('대화 기록', hidden)).toBeNull();
  expect(screen.queryByText('대화 기록을 준비하고 있어요.', hidden)).toBeNull();
  expect(screen.queryByRole('button', { name: childMode, ...hidden })).toBeNull();
}

function records() {
  expect(screen.getByText('대화 기록')).toBeVisible();
  expect(screen.getByText('대화 기록을 준비하고 있어요.')).toBeVisible();
  expect(button(childMode)).toBeEnabled();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
}

test('실행 시 저장소에 잠금 미완료 표시만 있어도 유효한 서버 권한으로 직접 진입할 수 없다', async () => {
  markers.set(lockPending, '1');
  const api = await start({ ...account, guardianUnlockedUntil: until(120) }, true);
  expect(jest.mocked(AsyncStorage.getItem).mock.calls.some(([key]) => key === lockPending)).toBe(true);
  protectedContentHidden();
  expect(screen.getByText('보호자 PIN을 입력해 주세요')).toBeVisible();
  expect(button('0')).toBeEnabled();
  api.expectRequests();
});

test('PIN이 설정된 홈에서 이메일 인증 없이 한 번만 확인하고 아이 모드 전환 시 즉시 가린다', async () => {
  const api = await start();
  protectedContentHidden();
  expect(screen.queryByRole('button', { name: '인증번호 받기', ...hidden })).toBeNull();
  expect(screen.queryByText(/PIN 찾기|PIN을 잊/)).toBeNull();
  const checking = pending();
  api.check.mockReturnValueOnce(checking.promise);
  await digits('012');
  api.expectRequests();
  const last = button('3');
  await fireEvent.press(last);
  await fireEvent.press(last);
  protectedContentHidden();
  api.expectRequests(unlock);
  await checking.finish(json({ data: { guardianUnlockedUntil: until(1800) } }));
  records();
  const locking = pending();
  api.leave.mockReturnValueOnce(locking.promise);
  const exit = button(childMode);
  await fireEvent.press(exit);
  await fireEvent.press(exit);
  protectedContentHidden();
  api.expectRequests(unlock, lock);
  await locking.finish(new Response(null, { status: 204 }));
  expect(button('이어하기')).toBeEnabled();
  await tap('보호자 모드');
  expect(button('0')).toBeEnabled();
  protectedContentHidden();
  api.expectRequests(unlock, lock);
});

test.each([true, false])('내부 /guardian 직접 진입도 권한이 없으면 기록을 가린다 (PIN 설정=%s)', async hasPin => {
  const api = await start({ ...account, hasPin, guardianUnlockedUntil: hasPin ? null : until(60) }, true);
  protectedContentHidden();
  api.expectRequests();
  if (hasPin) {
    expect(screen.getByText('보호자 PIN을 입력해 주세요')).toBeVisible();
    await digits();
    records();
    api.expectRequests(unlock);
  } else expect(button('인증번호 받기')).toBeEnabled();
});

test('현재 계정에 설정된 PIN과 유효한 권한이 함께 있을 때만 재입력 없이 기록을 연다', async () => {
  const api = await start({ ...account, guardianUnlockedUntil: until(15) });
  records();
  api.expectRequests();
  await tap(childMode);
  await tap('보호자 모드');
  expect(screen.getByText('보호자 PIN을 입력해 주세요')).toBeVisible();
  protectedContentHidden();
  api.expectRequests(lock);
});

test('기록에서 앱 전환 시 즉시 가리고 같은 계정의 재확인 후에도 원래 만료 시각에 잠근다', async () => {
  const api = await start();
  const guardianUnlockedUntil = until(10);
  api.check.mockResolvedValueOnce(json({ data: { guardianUnlockedUntil } }));
  await digits();
  records();
  const session = pending();
  api.me.mockReturnValueOnce(session.promise);
  await api.change('background');
  protectedContentHidden();
  await advance(3000);
  await api.change('active');
  protectedContentHidden();
  api.expectRequests(unlock);
  // 새 /me 응답의 더 긴 기한으로 원래 세션을 연장하지 않는다.
  await session.finish(json({ data: { ...account, guardianUnlockedUntil: until(120) } }));
  records();
  await advance(6999);
  records();
  await advance(1);
  protectedContentHidden();
  expect(screen.getByText('PIN을 다시 입력해 주세요')).toBeVisible();
  api.expectRequests(unlock);
  await digits();
  records();
  api.expectRequests(unlock, unlock);
});

test.each(['계정 교체', '권한 회수', '로그인 만료'])('기록에서 복귀할 때 %s이면 이전 보호자 내용에 접근할 수 없다', async mode => {
  const api = await start();
  await digits();
  records();
  await api.change('background');
  protectedContentHidden();
  api.me.mockResolvedValueOnce(mode === '로그인 만료' ? error(401, 'AUTHENTICATION_REQUIRED') : json({ data: {
    ...account, ...(mode === '계정 교체' ? { accountId: requestId, guardianUnlockedUntil: until(60) } : {}),
  } }));
  await api.change('active');
  protectedContentHidden();
  if (mode === '로그인 만료') expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  api.expectRequests(unlock);
});

test('확인 응답이 다른 계정으로 교체된 뒤 도착해도 기록을 열지 않는다', async () => {
  const api = await start();
  const old = pending();
  api.check.mockReturnValueOnce(old.promise);
  await digits();
  expect(screen.getByText('PIN을 확인하고 있어요.')).toBeVisible();
  api.expectRequests(unlock);
  await api.change('background');
  api.me.mockResolvedValueOnce(json({ data: { ...account, accountId: requestId, email: 'next@example.test' } }));
  await api.change('active');
  await old.finish(json({ data: { guardianUnlockedUntil: until(120) } }));
  protectedContentHidden();
  await tap('보호자 모드');
  expect(button('0')).toBeEnabled();
  api.expectRequests(unlock);
});

test('첫 PIN 입력을 닫으면 잠금 요청 없이 아이 홈으로 돌아간다', async () => {
  const api = await start();
  await tap('닫기');
  protectedContentHidden();
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests();
});

test.each([false, true])('기록 만료 뒤 재인증을 닫으면 잠금을 한 번만 보낸다 (오답=%s)', async wrong => {
  const api = await start({ ...account, guardianUnlockedUntil: until(2) });
  records();
  await advance(2000);
  protectedContentHidden();
  expect(screen.getByText('PIN을 다시 입력해 주세요')).toBeVisible();
  if (wrong) {
    api.check.mockResolvedValueOnce(error(400, 'PIN_INVALID'));
    await digits();
    expect(screen.getByText(invalid)).toBeVisible();
  }
  const sent = wrong ? [unlock] : [];
  api.expectRequests(...sent);
  const locking = pending();
  api.leave.mockReturnValueOnce(locking.promise);
  const close = button('닫기');
  await fireEvent.press(close);
  await fireEvent.press(close);
  protectedContentHidden();
  api.expectRequests(...sent, lock);
  await locking.finish(new Response(null, { status: 204 }));
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests(...sent, lock);
});

test.each(['복귀 전', '복귀 후'])('잠금 중 이탈하고 %s 204가 오면 같은 계정 확인 후 중복 잠금 없이 홈을 연다', async order => {
  const api = await start();
  const locking = pending();
  const session = pending();
  api.leave.mockReturnValueOnce(locking.promise);
  await digits();
  await tap(childMode);
  api.expectRequests(unlock, lock);
  await api.change('background');
  const finish = () => locking.finish(new Response(null, { status: 204 }));
  if (order === '복귀 전') await finish();
  api.me.mockReturnValueOnce(session.promise);
  await api.change('active');
  protectedContentHidden();
  expect(screen.queryByRole('button', { name: '이어하기' })).toBeNull();
  await session.finish(json({ data: account }));
  if (order === '복귀 후') {
    protectedContentHidden();
    expect(screen.getByText('아이 모드로 돌아가고 있어요.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /다시 시도/, ...hidden })).toBeNull();
    expect(screen.queryByRole('button', { name: '이어하기' })).toBeNull();
    expect(markers.has(lockPending)).toBe(true);
    await finish();
  }
  protectedContentHidden();
  expect(button('이어하기')).toBeEnabled();
  expect(screen.queryByRole('button', { name: /다시 시도/ })).toBeNull();
  expect(markers.has(lockPending)).toBe(false);
  await tap('보호자 모드');
  expect(button('0')).toBeEnabled();
  api.expectRequests(unlock, lock);
});

test('잠금 전송이 취소를 무시해도 30초 뒤 수동 재시도로 복구하고 늦은 실패는 무시한다', async () => {
  const api = await start();
  const old = pending();
  api.leave.mockReturnValueOnce(old.promise);
  await digits();
  await tap(childMode);
  await advance(29999);
  protectedContentHidden();
  expect(screen.queryByRole('button', { name: /다시 시도/ })).toBeNull();
  await advance(1);
  protectedContentHidden();
  expect(button('다시 시도')).toBeEnabled();
  await advance(1000);
  api.expectRequests(unlock, lock);
  await tap('다시 시도');
  api.expectRequests(unlock, lock, lock);
  expect(button('이어하기')).toBeEnabled();
  await old.finish(error(503, 'AUTH_STATE_UNAVAILABLE'));
  protectedContentHidden();
  expect(button('이어하기')).toBeEnabled();
  expect(markers.has(lockPending)).toBe(false);
  api.expectRequests(unlock, lock, lock);
});

test('시간 초과된 확인이 남아도 재인증 뒤 아이 홈으로 나가고 늦은 성공으로 재실행 시 기록을 열지 않는다', async () => {
  const api = await start();
  const old = pending();
  api.check.mockReturnValueOnce(old.promise);
  await digits();
  await advance(30_000);
  protectedContentHidden();
  api.expectRequests(unlock);
  await tap('다시 입력하기');
  await digits();
  records();
  api.expectRequests(unlock, unlock);
  await tap(childMode);
  protectedContentHidden();
  api.expectRequests(unlock, unlock, lock);
  expect(button('이어하기')).toBeEnabled();
  expect(markers.has(lockPending)).toBe(true);
  await old.finish(json({ data: { guardianUnlockedUntil: until(60) } }));
  protectedContentHidden();
  expect(button('이어하기')).toBeEnabled();
  await screen.unmount();
  api.me.mockResolvedValueOnce(json({ data: { ...account, guardianUnlockedUntil: until(60) } }));
  await enter();
  protectedContentHidden();
  expect(button('0')).toBeEnabled();
  api.expectRequests(unlock, unlock, lock);
});

test('잠금 응답이 유실돼도 내용은 가린 채 수동으로 잠금만 다시 요청한다', async () => {
  const api = await start();
  api.leave.mockRejectedValueOnce(new TypeError('Offline'));
  await digits();
  records();
  await tap(childMode);
  protectedContentHidden();
  expect(button('다시 시도')).toBeEnabled();
  expect(screen.queryByRole('button', { name: '0' })).toBeNull();
  await advance(5000);
  api.expectRequests(unlock, lock);
  const retry = button('다시 시도');
  await fireEvent.press(retry);
  await fireEvent.press(retry);
  protectedContentHidden();
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests(unlock, lock, lock);
});

test('잠금 응답 전에 앱을 다시 시작하면 서버 권한이 남아도 PIN 재확인 전에는 기록을 열지 않는다', async () => {
  const api = await start();
  const locking = pending();
  api.leave.mockReturnValueOnce(locking.promise);
  await digits();
  records();
  await tap(childMode);
  protectedContentHidden();
  api.expectRequests(unlock, lock);
  expect(markers.has(lockPending)).toBe(true);
  await screen.unmount();

  // 저장소를 유지하고 App과 세션 컨트롤러를 새로 만든다.
  api.me.mockResolvedValueOnce(json({ data: { ...account, guardianUnlockedUntil: until(120) } }));
  await enter();
  protectedContentHidden();
  expect(screen.getByText('보호자 PIN을 입력해 주세요')).toBeVisible();
  await locking.finish(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await advance(1000);
  protectedContentHidden();
  api.expectRequests(unlock, lock);
  expect(markers.has(lockPending)).toBe(true);
  await digits();
  records();
  expect(markers.has(lockPending)).toBe(true);
  api.expectRequests(unlock, lock, unlock);
  await tap(childMode);
  protectedContentHidden();
  api.expectRequests(unlock, lock, unlock, lock);
  expect(button('이어하기')).toBeEnabled();
  expect(markers.has(lockPending)).toBe(false);
  expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(1);
});

test('잠금 429 뒤 앱 전환 시 서버에 권한이 남아도 기록은 가리고 잠금 기한을 유지한다', async () => {
  const api = await start();
  api.leave.mockResolvedValueOnce(error(429, 'RATE_LIMITED', '6'));
  await digits();
  await tap(childMode);
  protectedContentHidden();
  expect(button(/다시 시도/)).toBeDisabled();
  await api.change('background');
  await advance(2000);
  api.me.mockResolvedValueOnce(json({ data: { ...account, guardianUnlockedUntil: until(60) } }));
  await api.change('active');
  protectedContentHidden();
  await advance(3999);
  expect(button(/다시 시도/)).toBeDisabled();
  await advance(1);
  expect(button('다시 시도')).toBeEnabled();
  api.expectRequests(unlock, lock);
  await tap('다시 시도');
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests(unlock, lock, lock);
});

test.each([unlock, lock])('%s 중 401은 기록과 PIN을 제거하고 로그인으로 돌린다', async path => {
  const api = await start();
  const call = path === unlock ? api.check : api.leave;
  call.mockResolvedValueOnce(error(401, 'AUTHENTICATION_REQUIRED'));
  await digits();
  if (path === lock) await tap(childMode);
  protectedContentHidden();
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  api.expectRequests(...(path === lock ? [unlock, lock] : [unlock]));
});

test('409 PIN_NOT_SET은 현재 계정 확인 후에만 최초 설정을 열고 이메일 발송을 기다린다', async () => {
  const api = await start();
  const session = pending();
  api.check.mockResolvedValueOnce(error(409, 'PIN_NOT_SET'));
  api.me.mockReturnValueOnce(session.promise);
  await digits();
  protectedContentHidden();
  expect(screen.queryByRole('button', { name: '인증번호 받기', ...hidden })).toBeNull();
  await session.finish(json({ data: { ...account, hasPin: false } }));
  expect(button('인증번호 받기')).toBeEnabled();
  api.expectRequests(unlock);
});

const invalid = 'PIN이 맞지 않아요. 다시 입력해 주세요.';

test('오답 직후 이전 PIN을 비우고 직접 수정하면 오류가 사라지며 다음 확인만 허용한다', async () => {
  const api = await start();
  api.check.mockResolvedValueOnce(error(400, 'PIN_INVALID'));
  await digits();
  protectedContentHidden();
  expect(screen.getByText(invalid)).toBeVisible();
  expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
  await tap('0');
  expect(screen.queryByText(invalid)).toBeNull();
  api.expectRequests(unlock);
  await digits('123');
  records();
  api.expectRequests(unlock, unlock);
});

test.each<[number, string]>([
  [400, 'VALIDATION_FAILED'], [403, 'CSRF_INVALID'], [403, 'GUARDIAN_UNLOCK_REQUIRED'],
  [413, 'REQUEST_TOO_LARGE'], [415, 'UNSUPPORTED_MEDIA_TYPE'], [503, 'AUTH_STATE_UNAVAILABLE'],
])('확인 %i %s는 오답으로 알리거나 자동 재전송하지 않는다', async (status, code) => {
  const api = await start();
  api.check.mockResolvedValueOnce(error(status, code));
  await digits();
  protectedContentHidden();
  expect(screen.queryByText(invalid, hidden)).toBeNull();
  await advance(5000);
  if (code === 'CSRF_INVALID') expect(api.csrf.mock.calls.length).toBeGreaterThan(1);
  if (code === 'GUARDIAN_UNLOCK_REQUIRED') {
    expect(screen.getByText('PIN을 다시 입력해 주세요')).toBeVisible();
    expect(button('0')).toBeEnabled();
  } else {
    expect(screen.getByText('잠시 후 다시 시도해 주세요.')).toBeVisible();
    expect(button('다시 입력하기')).toBeEnabled();
  }
  api.expectRequests(unlock);
});

test('미분류 403은 권한 안내에서 아이 홈으로만 돌아가며 기록을 열지 않는다', async () => {
  const api = await start();
  api.check.mockResolvedValueOnce(error(403, 'FORBIDDEN'));
  await digits();
  protectedContentHidden();
  await tap('아이 홈으로');
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests(unlock);
});

test.each(['만료', '30분 초과', 'UTC', '추가 필드', '기한 누락'])('권한이 유효하지 않은 확인 성공 응답(%s)으로는 기록을 열지 않는다', async mode => {
  const api = await start();
  const data = mode === '기한 누락' ? {} : {
    guardianUnlockedUntil: mode === '만료' ? until(0)
      : mode === 'UTC' ? new Date(Date.now() + 60000).toISOString() : until(mode === '30분 초과' ? 1801 : 60),
    ...(mode === '추가 필드' ? { records: [] } : {}),
  };
  api.check.mockResolvedValueOnce(json({ data }));
  await digits();
  protectedContentHidden();
  expect(screen.queryByText(invalid, hidden)).toBeNull();
  api.expectRequests(unlock);
});

test('PIN 확인 직후 닫으면 늦은 성공을 노출하지 않고 전송된 확인 뒤에 잠근다', async () => {
  const api = await start();
  const old = pending();
  api.check.mockReturnValueOnce(old.promise);
  await digits();
  await tap('닫기');
  protectedContentHidden();
  api.expectRequests(unlock);
  await old.finish(json({ data: { guardianUnlockedUntil: until(60) } }));
  protectedContentHidden();
  api.expectRequests(unlock, lock);
  expect(button('이어하기')).toBeEnabled();
});

test('확인 응답 대기 중 닫고 앱에 복귀하면 잠금 재시도는 이전 확인이 끝난 뒤 한 번만 전송한다', async () => {
  const api = await start();
  const checking = pending();
  const locking = pending();
  api.check.mockReturnValueOnce(checking.promise);
  api.leave.mockReturnValueOnce(locking.promise);
  await digits();
  api.expectRequests(unlock);
  await tap('닫기');
  await api.change('background');
  protectedContentHidden();
  api.me.mockResolvedValueOnce(json({ data: { ...account, guardianUnlockedUntil: until(60) } }));
  await api.change('active');
  protectedContentHidden();
  api.expectRequests(unlock);
  const retry = button('다시 시도');
  await fireEvent.press(retry);
  await fireEvent.press(retry);
  await advance(1000);
  api.expectRequests(unlock);
  protectedContentHidden();
  expect(screen.queryByRole('button', { name: '0', ...hidden })).toBeNull();
  await checking.finish(json({ data: { guardianUnlockedUntil: until(60) } }));
  api.expectRequests(unlock, lock);
  protectedContentHidden();
  await locking.finish(new Response(null, { status: 204 }));
  expect(button('이어하기')).toBeEnabled();
  await tap('보호자 모드');
  expect(button('0')).toBeEnabled();
  protectedContentHidden();
  api.expectRequests(unlock, lock);
});

test('확인 응답 대기 중 앱에 복귀해 다시 입력해도 이전 응답으로 열거나 해제 요청을 앞질러 보내지 않는다', async () => {
  const api = await start();
  const first = pending();
  const second = pending();
  api.check.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await digits();
  api.expectRequests(unlock);
  await api.change('background');
  await api.change('active');
  protectedContentHidden();
  await digits();
  await advance(1000);
  api.expectRequests(unlock);
  await first.finish(json({ data: { guardianUnlockedUntil: until(60) } }));
  protectedContentHidden();
  api.expectRequests(unlock, unlock);
  await second.finish(error(400, 'PIN_INVALID'));
  protectedContentHidden();
  expect(screen.getByText(invalid)).toBeVisible();
  api.expectRequests(unlock, unlock);
});

// 이전 방문에서 전송한 POST의 헤더가 오기 전에 복귀한다. 잠금은 응답을 기다리고 PIN만 재입력할 수 있다.
async function resumeBeforeHeaders(path: string) {
  const api = await start();
  const first = pending();
  const sent = path === unlock ? [unlock] : [unlock, lock];
  const request = path === unlock ? api.check : api.leave;
  request.mockReturnValueOnce(first.promise);
  await digits();
  if (path === lock) await tap(childMode);
  api.expectRequests(...sent);
  await api.change('background');
  protectedContentHidden();
  await api.change('active');
  protectedContentHidden();
  if (path === unlock) await digits();
  else expect(screen.queryByRole('button', { name: /다시 시도/, ...hidden })).toBeNull();
  await advance(2000);
  expect(screen.getByText(path === unlock ? 'PIN을 확인하고 있어요.' : '아이 모드로 돌아가고 있어요.')).toBeVisible();
  api.expectRequests(...sent);
  protectedContentHidden();
  return { api, first, sent };
}

test.each([unlock, lock])('%s 복귀 후 늦은 429는 추가 전송 없이 헤더 수신부터 제한한다', async path => {
  const { api, first, sent } = await resumeBeforeHeaders(path);
  await first.finish(error(429, 'RATE_LIMITED', '5'));
  api.expectRequests(...sent);
  protectedContentHidden();
  const action = path === unlock ? '0' : /다시 시도/;
  expect(screen.getByText(/5초 후/)).toBeVisible();
  expect(button(action)).toBeDisabled();
  await advance(4999);
  expect(button(action)).toBeDisabled();
  await fireEvent.press(button(action));
  api.expectRequests(...sent);
  await advance(1);
  expect(button(action)).toBeEnabled();
  protectedContentHidden();
  api.expectRequests(...sent);
  if (path === unlock) {
    await digits();
    records();
  } else {
    await tap('다시 시도');
    expect(button('이어하기')).toBeEnabled();
  }
  api.expectRequests(...sent, path);
});

test.each([unlock, lock])('%s 응답 대기 중 계정이 바뀌면 늦은 429와 대기 요청이 넘어가지 않는다', async path => {
  const { api, first, sent } = await resumeBeforeHeaders(path);
  await api.change('background');
  api.me.mockResolvedValueOnce(json({ data: { ...account, accountId: requestId, email: 'next@example.test' } }));
  await api.change('active');
  await first.finish(error(429, 'RATE_LIMITED', '60'));
  protectedContentHidden();
  api.expectRequests(...sent);
  await tap('보호자 모드');
  expect(button('0')).toBeEnabled();
  await digits();
  records();
  await tap(childMode);
  expect(button('이어하기')).toBeEnabled();
  api.expectRequests(...sent, unlock, lock);
});

test('확인 요청의 429 제한은 닫기와 앱 전환 후에도 남고 해제 뒤 직접 입력해야 한다', async () => {
  const api = await start();
  api.check.mockResolvedValueOnce(error(429, 'RATE_LIMITED', '7'));
  await digits();
  expect(button('0')).toBeDisabled();
  await tap('닫기');
  await api.change('background');
  await advance(3000);
  await api.change('active');
  await tap('보호자 모드');
  protectedContentHidden();
  expect(screen.getByText(/4초 후/)).toBeVisible();
  await advance(3999);
  expect(button('0')).toBeDisabled();
  await advance(1);
  expect(button('0')).toBeEnabled();
  api.expectRequests(unlock);
  await digits();
  records();
  api.expectRequests(unlock, unlock);
});

test.each([undefined, 'invalid'])('429에 유효한 기한이 없으면(%s) 횟수나 초를 추정하지 않고 직접 재입력한다', async header => {
  const api = await start();
  api.check.mockResolvedValueOnce(error(429, 'RATE_LIMITED', header));
  await digits();
  protectedContentHidden();
  expect(screen.getByText(/요청이 많아요/)).toBeVisible();
  expect(screen.queryByText(/\d+초|\d+회/)).toBeNull();
  expect(button('0')).toBeEnabled();
  await advance(5000);
  api.expectRequests(unlock);
  await digits();
  records();
  api.expectRequests(unlock, unlock);
});

test('확인 연결이 끊기면 자동 재전송하지 않고 다시 입력하기에서 빈 PIN으로 돌아간다', async () => {
  const api = await start();
  api.check.mockRejectedValueOnce(new TypeError('Offline'));
  await digits();
  protectedContentHidden();
  expect(screen.getByText('PIN을 확인하지 못했어요')).toBeVisible();
  await advance(5000);
  await tap('다시 입력하기');
  expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
  api.expectRequests(unlock);
  await digits();
  records();
  api.expectRequests(unlock, unlock);
});

test('DEV Mock 최초 설정은 자동으로 열지 않으며 성공과 아이 모드 잠금 뒤에도 이전 오답이 누적된다', async () => {
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  const handler = mockApi.registerExampleHandlers('childRegistered');
  const posts: string[] = [];
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(async request => {
    if (request.method === 'POST') posts.push(request.path);
    return handler(request);
  });
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'));
  await enter();
  await tap('인증번호 받기');
  await fireEvent.changeText(screen.getByLabelText('인증번호 6자리'), '012345');
  await tap('인증번호 확인');
  await digits('01230123');
  expect(screen.getByText('보호자 PIN을 설정했어요')).toBeVisible();
  await tap('확인');
  protectedContentHidden();
  const setup = ['/auth/email-verifications', '/auth/email-verifications/verify', '/guardian/pin'];
  expect(posts).toEqual(setup);
  await tap('보호자 모드');
  expect(screen.getByText('보호자 PIN을 입력해 주세요')).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await digits('9876');
    expect(screen.getByText(invalid)).toBeVisible();
  }
  await digits();
  records();
  await tap(childMode);
  await tap('보호자 모드');
  await digits('9876');
  protectedContentHidden();
  expect(button('0')).toBeDisabled();
  expect(screen.getByText(/900초 후/)).toBeVisible();
  expect(posts).toEqual([...setup, unlock, unlock, unlock, unlock, unlock, lock, unlock]);
  expect(fetch).not.toHaveBeenCalled();
  expect(markers.has(lockPending)).toBe(false);
});

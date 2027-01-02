import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Linking, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';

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
  'EXPO_PUBLIC_OAUTH_REDIRECT_URI', 'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);
const originalState = AppState.currentState;
const issue = '/auth/email-verifications';
const verify = issue + '/verify';
const save = '/auth/password-resets';
const code = '인증번호 6자리';
const submit = '비밀번호 변경하기';
const sample = 'sample@example.com';
const minimum = '가'.repeat(14) + '🌱';
const button = (name: string) => screen.getByRole('button', { name });
const tap = (name: string) => fireEvent.press(button(name));
const fill = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
const visibleTitle = (name: string) => expect(screen.getByRole('header', { name })).toBeVisible();
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-30T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
  delete process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URI;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.mocked(Linking.getInitialURL).mockReset().mockResolvedValue(null);
  jest.mocked(Linking.openURL).mockReset().mockResolvedValue(true);
  jest.mocked(AsyncStorage.getItem).mockImplementation(async key =>
    key === '@dodamdodam/onboarding-complete-v1' ? 'true' : null);
  jest.mocked(AsyncStorage.setItem).mockClear();
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'));
});

afterEach(() => {
  const networkCalls = jest.mocked(globalThis.fetch).mock.calls.length;
  Object.assign(AppState, { currentState: originalState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
  expect(networkCalls).toBe(0);
  expect(jest.mocked(Linking.openURL).mock.calls.length).toBe(0);
  expect(jest.mocked(AsyncStorage.setItem).mock.calls.length).toBe(0);
});

// 지정한 POST 한 번만 가로챈다. 응답 유실은 DEV 핸들러가 처리한 뒤 응답만 끊는다.
function observe(respond?: (send: () => Promise<Response>) => Response | Promise<Response>, path = save, occurrence = 1) {
  const posts: string[] = [];
  let count = 0;
  const register = mockApi.registerExampleHandlers;
  jest.spyOn(mockApi, 'registerExampleHandlers').mockImplementation((...args) => {
    const handle = register(...args);
    const trace: typeof handle = async request => {
      if (request.method === 'POST') {
        posts.push(request.path);
        if (request.path === path) {
          count += 1;
          if (count === occurrence && respond) return respond(() => handle(request));
        }
      }
      return handle(request);
    };
    return Object.assign(trace, handle);
  });
  return posts;
}

function failure(status: number, errorCode: string, retryAfter?: string) {
  const requestId = '22222222-2222-4222-8222-222222222222';
  return new Response(JSON.stringify({ error: { code: errorCode, message: 'private-fixture', fields: [], requestId } }), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId,
      ...(retryAfter ? { 'Retry-After': retryAfter } : {}) },
  });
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

async function openReset() {
  await render(<App />);
  await tap('진입');
  visibleTitle('보호자 로그인');
  await tap('비밀번호를 잊으셨나요?');
  visibleTitle('비밀번호 재설정');
  expect(screen.queryByRole('button', { name: '로그인' })).not.toBeOnTheScreen();
}

async function openCode(email = sample) {
  await openReset();
  await fill('이메일', email);
  await tap('인증번호 받기');
  visibleTitle('인증번호 입력');
}

async function verifyCode() {
  await fill(code, '012345');
  await tap('인증번호 확인');
  visibleTitle('새 비밀번호 설정');
}

async function passwords(password: string, confirmation = password) {
  await fill('새 비밀번호', password);
  await fill('새 비밀번호 확인', confirmation);
}

async function ready(email = sample) {
  await openCode(email);
  await verifyCode();
  await passwords(minimum);
  expect(button(submit)).toBeEnabled();
}

test('빈 이메일과 잘못된 형식은 발급하지 않고 닫으면 로그인 조작을 복원한다', async () => {
  const posts = observe();
  await openReset();
  expect(button('인증번호 받기')).toBeDisabled();
  await fill('이메일', 'sample@');
  await tap('인증번호 받기');
  expect(screen.getByRole('alert')).toHaveTextContent('이메일 주소를 확인해 주세요.');
  await tap('닫기');
  visibleTitle('보호자 로그인');
  expect(button('비밀번호를 잊으셨나요?')).toBeEnabled();
  expect(posts).toEqual([]);
});

test('DEV 발급·확인·변경은 각각 한 번이고 완료 후 사용자가 로그인 화면으로 돌아간다', async () => {
  const posts = observe();
  await ready();
  await tap(submit);
  visibleTitle('비밀번호를 변경했어요');
  await advance(1500);
  await tap('로그인하기');
  visibleTitle('보호자 로그인');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expect(screen.queryByLabelText('새 비밀번호', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(posts).toEqual([issue, verify, save]);
});

test('메일 앱 왕복 후 원래 기한과 앞자리 0을 유지하고, 미완성은 오류 없이 확인만 막는다', async () => {
  const state = observeAppState();
  const posts = observe();
  await openCode();
  await fill(code, '012');
  await state('background');
  expect(screen.queryByLabelText(code)).not.toBeOnTheScreen();
  jest.setSystemTime(Date.now() + 73_000);
  await state('active');
  expect(screen.getByLabelText(code)).toHaveDisplayValue('012');
  expect(screen.getByText(/08:47/)).toBeVisible();
  expect(button('인증번호 확인')).toBeDisabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(posts).toEqual([issue]);
  await fill(code, '012346');
  await tap('인증번호 확인');
  expect(screen.getByRole('alert')).toHaveTextContent('인증번호를 다시 확인해 주세요.');
  expect(button('인증번호 확인')).toBeDisabled();
  await verifyCode();
  expect(posts).toEqual([issue, verify, verify]);
});

test('메일 앱에서 만료 시각에 돌아오면 이메일만 유지하고 새 번호는 직접 요청한다', async () => {
  const state = observeAppState();
  const posts = observe();
  await openCode();
  await fill(code, '012345');
  await state('background');
  jest.setSystemTime(Date.now() + 600_000);
  await state('active');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue(sample);
  expect(screen.queryByLabelText(code)).not.toBeOnTheScreen();
  expect(screen.getByRole('alert')).toHaveTextContent('인증 시간이 지났어요. 새 인증번호를 받아 주세요.');
  expect(posts).toEqual([issue]);
  await tap('새 인증번호 받기');
  expect(screen.getByLabelText(code)).toHaveDisplayValue('');
  await verifyCode();
  expect(posts).toEqual([issue, issue, verify]);
});

test('재전송은 이전 번호 입력을 지우고 닫기 후 재진입은 확인 권한을 재사용하지 않는다', async () => {
  const posts = observe();
  await openCode();
  await fill(code, '012345');
  await advance(60_000);
  await tap('인증번호 재전송');
  expect(screen.getByLabelText(code)).toHaveDisplayValue('');
  expect(button('인증번호 확인')).toBeDisabled();
  await verifyCode();
  await passwords(minimum);
  await tap('닫기');
  visibleTitle('보호자 로그인');
  await tap('비밀번호를 잊으셨나요?');
  visibleTitle('비밀번호 재설정');
  expect(screen.queryByLabelText('새 비밀번호')).not.toBeOnTheScreen();
  expect(posts).toEqual([issue, issue, verify]);
});

test('같은 주소의 재발급 제한은 기존 번호와 만료 시각을 유지하고 60초 뒤 직접 재전송한다', async () => {
  const posts = observe();
  await openCode();
  await fill(code, '012');
  await tap('인증번호 재전송');
  expect(button('인증번호 재전송')).toBeDisabled();
  await advance(59_000);
  expect(button('인증번호 재전송')).toBeDisabled();
  expect(screen.getByLabelText(code)).toHaveDisplayValue('012');
  expect(screen.getByText(/09:01/)).toBeVisible();
  await advance(1000);
  expect(button('인증번호 재전송')).toBeEnabled();
  expect(posts).toEqual([issue, issue]);
  await tap('인증번호 재전송');
  expect(screen.getByLabelText(code)).toHaveDisplayValue('');
  expect(screen.getByText(/10:00/)).toBeVisible();
  expect(posts).toEqual([issue, issue, issue]);
});

test.each(['확인 응답 유실', '재전송 메일 발송 실패'])('%s 후 기존 번호를 폐기하고 같은 이메일로 새 번호를 직접 받는다', async reason => {
  const lost = reason === '확인 응답 유실';
  let verified = false;
  const posts = lost
    ? observe(async send => {
      verified = (await send()).status === 200;
      throw new TypeError('offline');
    }, verify)
    : observe(() => failure(503, 'EMAIL_DELIVERY_UNAVAILABLE'), issue, 2);
  await openCode();
  await advance(60_000);
  await fill(code, '012345');
  await tap(lost ? '인증번호 확인' : '인증번호 재전송');
  if (lost) expect(verified).toBe(true);
  visibleTitle('비밀번호 재설정');
  expect(screen.getByRole('alert')).toHaveTextContent(lost
    ? '인증 결과를 확인하지 못했어요. 새 인증번호를 받아 주세요.'
    : '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue(sample);
  expect(screen.queryByLabelText(code, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText('새 비밀번호')).not.toBeOnTheScreen();
  expect(button('새 인증번호 받기')).toBeEnabled();
  await advance(60_000);
  const before = [issue, lost ? verify : issue];
  expect(posts).toEqual(before);
  await tap('새 인증번호 받기');
  expect(screen.getByLabelText(code)).toHaveDisplayValue('');
  expect(button('인증번호 확인')).toBeDisabled();
  await verifyCode();
  expect(posts).toEqual([...before, issue, verify]);
});

test('다섯 번째 오답의 확인 제한은 새 인증번호 안내만 표시하고 직접 재전송하면 해제한다', async () => {
  const posts = observe();
  const hint = '번호가 계속 맞지 않으면 새 인증번호를 받아 주세요.';
  const spam = '메일이 보이지 않으면 스팸함도 확인해 주세요.';
  await openCode();
  for (const wrong of ['012340', '012341', '012342', '012343', '012344']) {
    expect(screen.queryByText(hint)).not.toBeOnTheScreen();
    expect(screen.getByText(spam)).toBeVisible();
    await fill(code, wrong);
    await tap('인증번호 확인');
  }
  expect(screen.getByText(hint)).toBeVisible();
  expect(screen.queryByText(spam)).not.toBeOnTheScreen();
  await advance(60_000);
  const attempts = [issue, verify, verify, verify, verify, verify];
  expect(posts).toEqual(attempts);
  expect(screen.getByText(hint)).toBeVisible();
  await tap('인증번호 재전송');
  expect(screen.queryByText(hint)).not.toBeOnTheScreen();
  expect(screen.getByText(spam)).toBeVisible();
  expect(screen.getByLabelText(code)).toHaveDisplayValue('');
  await verifyCode();
  expect(posts).toEqual([...attempts, issue, verify]);
});

test('새 비밀번호는 유니코드 15~128자와 두 값 일치를 모두 만족해야 변경할 수 있다', async () => {
  const posts = observe();
  await openCode();
  await verifyCode();
  await passwords('가'.repeat(13) + '🌱');
  expect(button(submit)).toBeDisabled();
  await passwords(minimum, minimum + ' ');
  await fireEvent(screen.getByLabelText('새 비밀번호 확인'), 'blur');
  expect(screen.getByRole('alert')).toHaveTextContent('비밀번호가 일치하지 않아요.');
  expect(button(submit)).toBeDisabled();
  await passwords(minimum);
  expect(button(submit)).toBeEnabled();
  await passwords('가'.repeat(128) + '🌱');
  expect(button(submit)).toBeDisabled();
  expect(posts).toEqual([issue, verify]);
  await passwords('가'.repeat(127) + '🌱');
  await tap(submit);
  visibleTitle('비밀번호를 변경했어요');
  expect(posts).toEqual([issue, verify, save]);
});

test.each(['기한 만료', '서버 거절'])('인증 무효 시 새 비밀번호를 폐기하고 수동 재인증만 허용한다 (%s)', async reason => {
  const expired = reason === '기한 만료';
  const posts = observe(expired ? undefined : () => failure(400, 'VERIFICATION_INVALID'));
  await ready();
  if (expired) {
    await advance(599_999);
    expect(button(submit)).toBeEnabled();
    await advance(1);
  } else await tap(submit);
  visibleTitle('이메일 인증이 필요해요');
  expect(screen.queryByLabelText('새 비밀번호', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await tap('다시 인증하기');
  visibleTitle('비밀번호 재설정');
  expect(posts).toEqual(expired ? [issue, verify] : [issue, verify, save]);
});

test('Google 전용 계정도 변경 요청 전에는 구별하지 않고 409 이후 직접 선택할 때만 로그인한다', async () => {
  const posts = observe();
  await ready('google@example.com');
  await tap(submit);
  await advance(1500);
  visibleTitle('Google로 가입한 계정이에요');
  expect(screen.queryByText('아이 프로필', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await tap('Google로 로그인');
  await advance(1500);
  visibleTitle('아이 프로필');
  expect(posts).toEqual([issue, verify, save]);
});

test('다른 409는 Google로 유도하지 않고 사용자가 직접 변경을 재시도한다', async () => {
  const posts = observe(() => failure(409, 'ACCOUNT_ALREADY_EXISTS'));
  await ready();
  await tap(submit);
  expect(screen.getByRole('alert')).toHaveTextContent('비밀번호를 변경하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(screen.queryByRole('button', { name: 'Google로 로그인' })).not.toBeOnTheScreen();
  await advance(3000);
  expect(posts).toEqual([issue, verify, save]);
  await tap(submit);
  visibleTitle('비밀번호를 변경했어요');
  expect(posts).toEqual([issue, verify, save, save]);
});

test.each(['3', 'invalid'])('변경 429는 유효한 초만 표시하며 자동 재시도하지 않는다 (%s)', async header => {
  const posts = observe(() => failure(429, 'RATE_LIMITED', header));
  await ready();
  await tap(submit);
  if (header === '3') {
    expect(button('3초 후 변경 가능')).toBeDisabled();
    await advance(2000);
    expect(button('1초 후 변경 가능')).toBeDisabled();
    await advance(1000);
  } else {
    expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 후 다시 시도해 주세요.');
    expect(screen.queryByRole('button', { name: /초 후 변경 가능/ })).not.toBeOnTheScreen();
  }
  expect(button(submit)).toBeEnabled();
  expect(posts).toEqual([issue, verify, save]);
  await tap(submit);
  visibleTitle('비밀번호를 변경했어요');
  expect(posts).toEqual([issue, verify, save, save]);
});

test('변경 503 AUTH_STATE_UNAVAILABLE 응답은 유효한 인증으로 직접 재시도할 수 있다', async () => {
  const posts = observe(() => failure(503, 'AUTH_STATE_UNAVAILABLE'));
  await ready();
  await tap(submit);
  visibleTitle('새 비밀번호 설정');
  expect(screen.getByRole('alert')).toHaveTextContent('일시적인 오류가 발생했어요. 잠시 후 다시 시도해 주세요.');
  expect(screen.queryByText('private-fixture')).not.toBeOnTheScreen();
  await advance(31_000);
  expect(posts).toEqual([issue, verify, save]);
  expect(button(submit)).toBeEnabled();
  await tap(submit);
  visibleTitle('비밀번호를 변경했어요');
  expect(posts).toEqual([issue, verify, save, save]);
});

test('변경 응답이 끊기면 저장 성공을 단정하지 않고 재전송 없이 로그인으로 안내한다', async () => {
  let accepted = false;
  const posts = observe(async send => {
    accepted = (await send()).status === 204;
    throw new TypeError('offline');
  });
  await ready();
  await tap(submit);
  expect(accepted).toBe(true);
  await advance(31_000);
  visibleTitle('변경 결과를 확인하지 못했어요');
  expect(screen.queryByRole('button', { name: submit })).not.toBeOnTheScreen();
  await tap('로그인 화면으로');
  visibleTitle('보호자 로그인');
  expect(posts).toEqual([issue, verify, save]);
});

test('변경 전송 후 이탈하면 뒤늦은 204로 완료를 표시하거나 자동 재전송하지 않는다', async () => {
  const state = observeAppState();
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const posts = observe(() => pending);
  await ready();
  await tap(submit);
  expect(screen.getByRole('progressbar', { name: '저장하는 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '닫기' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: submit })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('새 비밀번호 확인')).toBeDisabled();
  expect(posts).toEqual([issue, verify, save]);
  await state('background');
  await state('active');
  visibleTitle('변경 결과를 확인하지 못했어요');
  await act(() => finish(new Response(null, { status: 204 })));
  await advance(31_000);
  visibleTitle('변경 결과를 확인하지 못했어요');
  await tap('로그인 화면으로');
  visibleTitle('보호자 로그인');
  expect(posts).toEqual([issue, verify, save]);
});

test('변경 제한 중 닫고 재인증해도 원래 기한까지 저장만 제한한다', async () => {
  const posts = observe(() => failure(429, 'RATE_LIMITED', '73'));
  await ready();
  await tap(submit);
  await tap('닫기');
  await advance(62_000);
  await tap('비밀번호를 잊으셨나요?');
  await fill('이메일', sample);
  await tap('인증번호 받기');
  await verifyCode();
  await passwords(minimum);
  expect(button('11초 후 변경 가능')).toBeDisabled();
  await advance(11000);
  expect(button(submit)).toBeEnabled();
  expect(posts).toEqual([issue, verify, save, issue, verify]);
});

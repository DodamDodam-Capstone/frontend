import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createElement } from 'react';
import { AccessibilityInfo } from 'react-native';

import App from '../../App';
import * as env from '../config/env';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: async () => 'true' }));
jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: () => undefined,
}));

// 합성 응답으로 현재 FE가 허용하는 경계를 비교한다. 변형은 서버 계약 변경을 뜻하지 않는다.
const origin = 'https://api.example.invalid';
const base = origin + '/api/v1';
const requestId = '33333333-3333-4333-8333-333333333333';
const raw = 'synthetic-server-detail';
const seconds = '2026-12-18T12:00:00+09:00';
const fraction = '2026-12-18T12:00:00.123456+09:00';
const identity = { accountId: '11111111-1111-4111-8111-111111111111', email: 'guardian@example.test', hasPin: false };
const account = { ...identity, childId: null, guardianUnlockedUntil: null };
const registered = { ...account, childId: MOCK_CHILD_ID };
const home = createHomeFixture({ serverTime: seconds });
const homeRoute = `GET /children/${MOCK_CHILD_ID}/home`;
const me = 'GET /auth/me';
const submit = 'POST /children';
const issue = 'POST /auth/email-verifications';
const verify = issue + '/verify';

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers },
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse(seconds) });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(env, 'readEnvironment').mockReturnValue({ appEnv: 'test', apiMode: 'real', apiBaseUrl: base });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function openApp(routes: Record<string, () => Response>) {
  const trace: string[] = [];
  const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input).replace(base, '');
    const key = `${init?.method} ${path}`;
    if (key === 'GET /auth/csrf') return json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'test-csrf' });
    trace.push(key);
    if (!routes[key]) throw new Error('Unexpected API request');
    return routes[key]();
  });
  await render(createElement(App));
  // 스플래시의 이미지 로드 대기와 다음 프레임을 별도로 진행한다.
  await act(() => { jest.advanceTimersByTime(2000); });
  await act(() => { jest.advanceTimersByTime(16); });
  return (...expected: string[]) => {
    expect(trace).toEqual(expected);
    for (const [url, init] of send.mock.calls) {
      expect(String(url).startsWith(base + '/')).toBe(true);
      expect(init?.credentials).toBe('include');
      if (init?.method === 'POST') expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe('test-csrf');
    }
    expect(screen.queryByText(/synthetic-server-detail/)).not.toBeOnTheScreen();
  };
}

async function press(name: string) {
  await fireEvent.press(await screen.findByRole('button', { name }));
}

const challengeId = '12345678-abcd-4abc-8abc-123456789012';
const expiresAt = '2026-12-18T12:05:00.123456+09:00';
const token = challengeId + '.' + 'a'.repeat(43);
const grant = { verificationToken: token, tokenExpiresAt: expiresAt };

test.each([
  { variant: '정상 토큰과 소수초 만료 시각', data: grant, accepted: true },
  { variant: '다른 발급 ID의 토큰', data: { ...grant, verificationToken: requestId + token.slice(36) }, accepted: false },
  { variant: '발급 ID 없는 토큰', data: { ...grant, verificationToken: token.slice(37) }, accepted: false },
  { variant: '응답 필드 추가', data: { ...grant, detail: raw }, accepted: false },
])('가입 인증 $variant', async ({ data, accepted }) => {
  const check = await openApp({
    [me]: () => json({ error: { code: 'AUTHENTICATION_REQUIRED', message: raw, requestId } }, 401),
    [issue]: () => json({ data: { challengeId, expiresAt } }),
    [verify]: () => json({ data }),
  });
  await press('이메일로 회원 가입');
  await fireEvent.changeText(screen.getByLabelText('이메일'), identity.email);
  await press('인증하기');
  await press('인증번호 받기');
  await fireEvent.changeText(await screen.findByLabelText('인증번호 6자리'), '012345');
  await press('인증번호 확인');
  if (accepted) {
    expect(await screen.findByRole('button', { name: '비밀번호 설정하기' })).toBeEnabled();
  } else {
    expect(await screen.findByRole('button', { name: '새 인증번호 받기' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '비밀번호 설정하기' })).not.toBeOnTheScreen();
  }
  expect(screen.queryByText(/a{43}/)).not.toBeOnTheScreen();
  check(me, issue, verify);
});

test.each([
  { variant: 'childId 누락', data: { ...identity, guardianUnlockedUntil: null } },
  { variant: 'guardianUnlockedUntil 누락', data: { ...identity, childId: null } },
  { variant: '필드 추가', data: { ...registered, detail: raw } },
  { variant: '소수초', data: { ...registered, guardianUnlockedUntil: fraction } },
])('계정 $variant 시 보호 화면을 가리고 사용자가 정상 계정을 다시 조회한다', async ({ data }) => {
  const read = jest.fn(() => json({ data: { ...registered, guardianUnlockedUntil: seconds } }))
    .mockImplementationOnce(() => json({ data }));
  const check = await openApp({ [me]: read, [homeRoute]: () => json({ data: home }) });
  expect(await screen.findByRole('button', { name: '다시 시도' })).toBeEnabled();
  expect(screen.queryByRole('header', { name: '아이 프로필' })).not.toBeOnTheScreen();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  check(me);
  await press('다시 시도');
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  check(me, me, homeRoute);
});

test.each([
  { variant: '메뉴 순서 변경', data: { ...home, menus: [...home.menus].reverse() } },
  { variant: '필드 추가', data: { ...home, detail: raw } },
  { variant: '이용시간 필드 추가', data: { ...home, availability: { ...home.availability, detail: raw } } },
  { variant: 'joinedAt 잘못된 소수초', data: { ...home, joinedAt: '2026-02-30T08:00:00.1+09:00' } },
  { variant: '서버 시각 빈 소수부', data: { ...home, availability: { ...home.availability, serverTime: '2026-12-18T12:00:00.+09:00' } } },
  { variant: 'UTC 시각', data: { ...home, availability: { ...home.availability, serverTime: '2026-12-18T03:00:00Z' } } },
])('홈 $variant 시 대화를 차단하고 수동 재조회에서만 정상 홈을 연다', async ({ data }) => {
  const read = jest.fn(() => json({ data: home })).mockImplementationOnce(() => json({ data }));
  const check = await openApp({ [me]: () => json({ data: registered }), [homeRoute]: read });
  expect(await screen.findByRole('button', { name: '다시 시도하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /대화하기|이어하기/ })).not.toBeOnTheScreen();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  check(me, homeRoute);
  await press('다시 시도하기');
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  check(me, homeRoute, homeRoute);
});

test.each([
  { variant: 'joinedAt 소수초', data: { ...home, joinedAt: home.joinedAt.replace('+09:00', '.123456+09:00') } },
  { variant: '서버 시각 소수초', data: { ...home, availability: { ...home.availability, serverTime: fraction } } },
])('홈 $variant 응답을 재조회 없이 표시한다', async ({ data }) => {
  const check = await openApp({ [me]: () => json({ data: registered }), [homeRoute]: () => json({ data }) });
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  check(me, homeRoute);
});

const location = `/api/v1/children/${MOCK_CHILD_ID}`;
const child = {
  childId: MOCK_CHILD_ID, name: '가상', nickname: '별이', birthDate: '2026-12-18', gender: 'FEMALE',
  interests: [], characterId: 'dodam-girl', createdAt: seconds,
};

async function submitProfile(
  reply: () => Response, afterSubmit = () => json({ data: registered }), list = () => json({ data: { items: [] } }),
) {
  const check = await openApp({
    [me]: jest.fn(afterSubmit).mockImplementationOnce(() => json({ data: account })),
    [submit]: reply,
    'GET /children': list,
    [homeRoute]: () => json({ data: home }),
  });
  await fireEvent.changeText(await screen.findByLabelText('아이 이름'), child.name);
  await fireEvent.changeText(screen.getByLabelText('아이 애칭'), child.nickname);
  await press('생년월일 선택');
  await press('선택 완료');
  await press('성별');
  await press('여자');
  await press('다음으로');
  check(me);
  await press('등록하고 시작');
  return check;
}

test('201 상대 Location과 초 단위 생성 시각을 확인하고 같은 아이의 홈을 연다', async () => {
  const check = await submitProfile(() => json({ data: child }, 201, { Location: location }));
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  check(me, submit, me, homeRoute);
});

test('등록 201과 첫 목록의 createdAt이 소수초이면 재등록 없이 정상 목록을 다시 확인한 뒤 홈을 연다', async () => {
  const precise = { ...child, createdAt: fraction };
  const list = jest.fn(() => json({ data: { items: [child] } }))
    .mockImplementationOnce(() => json({ data: { items: [precise] } }));
  const check = await submitProfile(() => json({ data: precise }, 201, { Location: location }), undefined, list);
  check(me, submit);
  await press('등록 결과 확인하기');
  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작|대화하기/ })).not.toBeOnTheScreen();
  check(me, submit, 'GET /children');
  await press('다시 확인');
  expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
  check(me, submit, 'GET /children', 'GET /children', me, homeRoute);
});

test('503 후 빈 목록을 받아도 최신 계정 응답의 childId 누락을 null로 취급하지 않는다', async () => {
  const check = await submitProfile(
    () => json({ error: { code: 'AUTH_STATE_UNAVAILABLE', message: raw, requestId } }, 503),
    () => json({ data: { ...identity, guardianUnlockedUntil: null } }),
  );
  check(me, submit);
  await press('등록 결과 확인하기');
  expect(await screen.findByRole('button', { name: '다시 시도' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작|대화하기/ })).not.toBeOnTheScreen();
  check(me, submit, 'GET /children', me);
});

test.each([
  { path: 'GET /children', retry: '다시 확인', reads: ['GET /children'] },
  { path: me, retry: '다시 시도', reads: ['GET /children', me] },
])('503 이후 $path 200에 data와 error가 함께 오면 재확인해도 미등록으로 판단하지 않는다', async ({ path, retry, reads }) => {
  const error = { code: 'AUTH_STATE_UNAVAILABLE', message: raw, requestId, fields: [] };
  const check = await submitProfile(
    () => json({ error }, 503),
    () => json(path === me ? { data: account, error } : { data: account }),
    () => json(path === me ? { data: { items: [] } } : { data: { items: [] }, error }),
  );
  check(me, submit);
  await press('등록 결과 확인하기');
  const expectBlocked = async () => {
    expect(await screen.findByRole('button', { name: retry })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작|대화하기|이어하기/ })).not.toBeOnTheScreen();
    expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  };
  await expectBlocked();
  check(me, submit, ...reads);
  await press(retry);
  await expectBlocked();
  check(me, submit, ...reads, path);
});

const validation = { code: 'VALIDATION_FAILED', message: raw, requestId };
const rateHeaders = { 'Retry-After': '7' };

test.each([
  { variant: '201 절대 Location', reply: () => json({ data: child }, 201, { Location: origin + location }) },
  { variant: '201 createdAt 소수초', reply: () => json({ data: { ...child, createdAt: fraction } }, 201, { Location: location }) },
  { variant: '400 reason 대신 message', reply: () => json({ error: { ...validation, fields: [{ field: 'name', message: raw }] } }, 400) },
  { variant: '429 일반 텍스트', reply: () => new Response(raw, { status: 429, headers: { ...rateHeaders, 'Content-Type': 'text/plain' } }) },
  { variant: '429 코드 불일치', reply: () => json({ error: validation }, 429, rateHeaders) },
])('등록 $variant 후 빈 목록만으로 재등록을 허용하지 않는다', async ({ reply }) => {
  const check = await submitProfile(reply);
  expect(await screen.findByRole('button', { name: '등록 결과 확인하기' })).toBeEnabled();
  check(me, submit);
  await press('등록 결과 확인하기');
  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /아이 등록 계속하기|등록하고 시작/ })).not.toBeOnTheScreen();
  check(me, submit, 'GET /children');
});

test('400 field와 reason은 입력값을 보존하고 해당 필드에 FE 안내를 표시한다', async () => {
  const check = await submitProfile(() => json({ error: { ...validation, fields: [{ field: 'name', reason: raw }] } }, 400));
  expect(await screen.findByText('이름은 1~5자로 입력해 주세요.')).toBeVisible();
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue(child.name);
  expect(screen.getByRole('button', { name: '다음으로' })).toBeDisabled();
  check(me, submit);
});

test('429 RATE_LIMITED는 Retry-After만큼 등록을 막고 기한 뒤에도 자동 제출하지 않는다', async () => {
  const check = await submitProfile(() => json({ error: { code: 'RATE_LIMITED', message: raw, requestId } }, 429, rateHeaders));
  expect(await screen.findByRole('header', { name: '요청이 많아요' })).toBeVisible();
  check(me, submit);
  await press('확인');
  expect(screen.getByRole('button', { name: '7초 후 등록 가능' })).toBeDisabled();
  await act(() => { jest.advanceTimersByTime(7000); });
  expect(screen.getByRole('button', { name: '등록하고 시작' })).toBeEnabled();
  check(me, submit);
});

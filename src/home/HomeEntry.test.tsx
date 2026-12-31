import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { AccessibilityInfo, Animated } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { createGuardianSetup } from '../guardian/guardianSetup';
import { EntrySessionContext } from '../navigation/entrySession';
import { HomeEntry } from './HomeEntry';
import { createHomeFixture, MOCK_CHILD_ID } from './homeFixture';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const homeResponse = () => new Response(JSON.stringify({ data: createHomeFixture({
  serverTime: '2026-11-25T12:00:00+09:00', closing: true,
}) }), { headers: { 'Content-Type': 'application/json' } });

function homeSession(fetchImpl: ApiFetch) {
  const result = createApiClient({
    appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://api.example.invalid/api/v1',
  }, { fetchImpl });
  if (!result.ok) throw new Error('Invalid synthetic configuration');
  return {
    client: result.value,
    receiveProtectedAuthResult: async () => false,
    isHomeVisitCurrent: () => true, getHomeRetryAt: () => undefined, rememberHomeRetry: jest.fn(),
    refreshEntry: async () => {}, childCharacters: [], submitChild: async () => undefined,
    checkChildRegistration: async () => {}, submitLogin: async () => undefined,
    submitLogout: async () => {}, retryLogoutCsrf: async () => {},
  };
}

function homeVisit(fetchImpl: ApiFetch, animateRegistrationEntry: boolean, reduceMotion: boolean) {
  return <EntrySessionContext.Provider value={homeSession(fetchImpl)}>
    <HomeEntry visit={1} childId={MOCK_CHILD_ID} animateRegistrationEntry={animateRegistrationEntry} reduceMotion={reduceMotion} />
  </EntrySessionContext.Provider>;
}

test.each([
  { animateRegistrationEntry: true, reduceMotion: false, expected: [180] },
  { animateRegistrationEntry: true, reduceMotion: true, expected: [] },
  { animateRegistrationEntry: false, reduceMotion: false, expected: [] },
])('홈 진입 요청과 새 장면 표시 후 모션을 확인한다 ($animateRegistrationEntry, $reduceMotion)', async ({
  animateRegistrationEntry, reduceMotion, expected,
}) => {
  const preference = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(new Promise(() => {}));
  const animation = { start: jest.fn<Animated.CompositeAnimation['start']>(), stop: jest.fn(), reset: jest.fn() };
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue(animation);
  let resolveHome!: (response: Response) => void;
  const home = new Promise<Response>(resolve => { resolveHome = resolve; });
  const fetchHome = jest.fn<ApiFetch>().mockReturnValueOnce(home).mockImplementation(async () => homeResponse());
  try {
    await render(homeVisit(fetchHome, animateRegistrationEntry, reduceMotion));
    expect(fetchHome).toHaveBeenCalledWith(`https://api.example.invalid/api/v1/children/${MOCK_CHILD_ID}/home`, expect.objectContaining({ method: 'GET' }));
    expect(screen.getByLabelText('홈 정보 확인 중')).toBeVisible();
    expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
    expect(timing).not.toHaveBeenCalled();

    await act(() => { resolveHome(homeResponse()); });
    await screen.findByText('함께한 시간');
    expect(timing.mock.calls.map(([, config]) => config.duration)).toEqual(expected);
    // 첫 조회의 세 점 로딩만 자체적으로 동작 줄이기를 확인한다. 홈은 전달받은 설정을 따른다.
    expect(preference).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
    await screen.findByText('함께한 시간');
    expect(fetchHome).toHaveBeenCalledTimes(2);
    expect(timing.mock.calls.map(([, config]) => config.duration)).toEqual(expected);
  } finally {
    timing.mockRestore();
    preference.mockRestore();
  }
});

test('홈을 다시 조회하는 동안 대화하기를 막고 재생 중인 인사·Idle 모션을 유지한다', async () => {
  let resolveRefresh!: (response: Response) => void;
  const refresh = new Promise<Response>(resolve => { resolveRefresh = resolve; });
  const fetchHome = jest.fn<ApiFetch>().mockImplementationOnce(async () => homeResponse()).mockReturnValueOnce(refresh);
  await render(homeVisit(fetchHome, false, false));
  const refreshButton = await screen.findByRole('button', { name: '다시 확인' });
  const hidden = { includeHiddenElements: true };
  const motion = screen.getByTestId('character-motion-home', hidden);

  await fireEvent.press(refreshButton);
  expect(screen.getByRole('progressbar', { name: '이용시간 확인 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' })).toBeDisabled();
  expect(screen.getByTestId('character-motion-home', hidden)).toBe(motion);

  await act(() => { resolveRefresh(homeResponse()); });
  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeVisible();
  expect(screen.getByTestId('character-motion-home', hidden)).toBe(motion);
});

test.each<[string, ApiFetch]>([
  ['연결 끊김', async () => { throw new TypeError('Offline'); }],
  ['원인 미확인', async () => new Response('invalid', { status: 503 })],
  ['아이 정보 없음', async () => new Response(JSON.stringify({
    error: { code: 'RESOURCE_NOT_FOUND', message: 'fixture', requestId: '33333333-3333-4333-8333-333333333333', fields: [] },
  }), { status: 404, headers: { 'Content-Type': 'application/json' } })],
])('%s 이후 직접 재시도하면 같은 아이의 홈만 조회한다', async (scenario, fail) => {
  const fetchHome = jest.fn<ApiFetch>().mockImplementationOnce(fail).mockImplementationOnce(async () => homeResponse());
  await render(homeVisit(fetchHome, false, true));
  const retry = await screen.findByRole('button', { name: '다시 시도하기' });
  expect(retry).toBeEnabled();
  expect(screen.getByRole('header')).toHaveTextContent(scenario === '아이 정보 없음'
    ? '아이의 홈 정보를 확인할 수 없어요' : '홈을 불러오지 못했어요');
  expect(screen.getByRole('alert')).toHaveTextContent(scenario === '연결 끊김'
    ? '인터넷 연결을 확인한 뒤 다시 시도해 주세요.' : '잠시 후 다시 시도해 주세요.');
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.queryByText('함께한 시간')).not.toBeOnTheScreen();
  expect(screen.queryByText(/쉬는 시간/)).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /대화하기|이어하기/ })).not.toBeOnTheScreen();
  expect(fetchHome).toHaveBeenCalledTimes(1);
  await fireEvent.press(retry);
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(fetchHome).toHaveBeenCalledTimes(2);
  for (const [url, init] of fetchHome.mock.calls) {
    expect(url).toBe(`https://api.example.invalid/api/v1/children/${MOCK_CHILD_ID}/home`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'include' });
  }
});

test.each([undefined, '0', '1.5', 'invalid'])('홈 제한 시간이 %s이면 임의 대기나 자동 재시도 없이 직접 조회한다', async value => {
  jest.useFakeTimers();
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (value !== undefined) headers.set('Retry-After', value);
    const fetchHome = jest.fn<ApiFetch>().mockResolvedValueOnce(new Response(JSON.stringify({
      error: { code: 'RATE_LIMITED', message: 'fixture', requestId: '33333333-3333-4333-8333-333333333333', fields: [] },
    }), { status: 429, headers })).mockImplementationOnce(async () => homeResponse());
    await render(homeVisit(fetchHome, false, true));
    expect(await screen.findByRole('button', { name: '다시 시도하기' })).toBeEnabled();
    expect(screen.getByRole('header', { name: '요청이 많아요' })).toBeVisible();
    expect(screen.queryByText(/[0-9]+초/)).not.toBeOnTheScreen();
    await act(() => { jest.advanceTimersByTime(60_000); });
    expect(fetchHome).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(await screen.findByText('함께한 시간')).toBeVisible();
    expect(fetchHome).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['홈', '조회 실패', '보호자 인증 닫은 뒤'])('%s 로그아웃 팝업은 배경 조작을 차단하고 닫은 뒤에만 원래 동작을 허용한다', async origin => {
  const fetchHome = jest.fn<ApiFetch>().mockImplementation(async () => homeResponse());
  if (origin === '조회 실패') fetchHome.mockRejectedValueOnce(new TypeError('Offline'));
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const submitLogout = jest.fn(async () => {});
  const dismissLogoutFeedback = jest.fn();
  const base = homeSession(fetchHome);
  const guardian = createGuardianSetup(base.client, {
    email: 'pi••••@example.test', hasPin: false, current: () => true,
    receiveProtectedAuthResult: base.receiveProtectedAuthResult, refresh: base.refreshEntry,
  });
  const session = { ...base, getGuardianSetup: () => guardian, submitLogout, dismissLogoutFeedback };
  const visit = (phase?: 'pending' | 'rejected') => <EntrySessionContext.Provider value={session}>
    <HomeEntry visit={1} childId={MOCK_CHILD_ID} reduceMotion logoutPending={phase === 'pending'}
      logoutFailure={phase === 'rejected' ? 'failed' : undefined}
      logoutFeedback={phase === 'rejected' ? '로그아웃 요청을 처리할 수 없어요.' : undefined} />
  </EntrySessionContext.Provider>;
  await render(visit());
  if (origin === '보호자 인증 닫은 뒤') {
    await fireEvent.press(await screen.findByRole('button', { name: '보호자 모드' }));
    expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeEnabled();
    for (const name of ['로그아웃', '다시 확인']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name, includeHiddenElements: true }));
    }
    expect(submitLogout).not.toHaveBeenCalled();
    expect(fetchHome).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: /닫기/ }));
  }
  const action = origin === '조회 실패' ? '다시 시도하기' : '다시 확인';
  const reads = origin === '보호자 인증 닫은 뒤' ? 2 : 1;
  expect(await screen.findByRole('button', { name: action })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(submitLogout).toHaveBeenCalledTimes(1);
  await screen.rerender(visit('pending'));
  expect(screen.queryByRole('button', { name: action, includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '확인' })).not.toBeOnTheScreen();
  await screen.rerender(visit('rejected'));
  const confirm = await screen.findByRole('button', { name: '확인' });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByText('로그아웃하지 못했어요')).toBeVisible();
  expect(screen.getByText('잠시 후 다시 시도해 주세요.')).toBeVisible();
  for (const name of [action, '로그아웃']) {
    await fireEvent.press(screen.getByRole('button', { name, includeHiddenElements: true }));
  }
  expect(submitLogout).toHaveBeenCalledTimes(1);
  expect(fetchHome).toHaveBeenCalledTimes(reads);
  await act(() => { jest.advanceTimersByTime(32); });
  focus.mockClear();
  await fireEvent.press(confirm);
  expect(dismissLogoutFeedback).toHaveBeenCalledTimes(1);
  expect(dismissLogoutFeedback).toHaveBeenCalledWith(1);
  await screen.rerender(visit());
  await act(() => { jest.advanceTimersByTime(32); });
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith(expect.objectContaining({
    props: expect.objectContaining({ accessibilityLabel: '로그아웃' }),
  }), 'focus');
  expect(screen.queryByText('로그아웃하지 못했어요')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(fetchHome).toHaveBeenCalledTimes(reads);
  await fireEvent.press(screen.getByRole('button', { name: action }));
  expect(await screen.findByText('함께한 시간')).toBeVisible();
  expect(fetchHome).toHaveBeenCalledTimes(reads + 1);
  expect(screen.queryByRole('button', { name: '확인' })).not.toBeOnTheScreen();
});

test.each(['성공', '실패'])('같은 계정 복귀 후 홈 응답(%s) 전에 로그아웃 팝업을 닫으면 버튼이 나타날 때 초점을 한 번 복원한다', async result => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  let resolveHome!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { resolveHome = resolve; });
  const fetchHome = jest.fn<ApiFetch>().mockReturnValueOnce(pending);
  const session = { ...homeSession(fetchHome), dismissLogoutFeedback: jest.fn(), submitLogout: jest.fn(async () => {}) };
  const resumed = (open: boolean) => <EntrySessionContext.Provider value={session}>
    <HomeEntry visit={2} childId={MOCK_CHILD_ID} reduceMotion logoutFailure={open ? 'failed' : undefined}
      logoutFeedback={open ? '로그아웃 요청을 처리할 수 없어요.' : undefined} />
  </EntrySessionContext.Provider>;
  await render(resumed(true));
  expect(fetchHome).toHaveBeenCalledTimes(1);
  await act(() => { jest.advanceTimersByTime(32); });
  focus.mockClear();
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(session.dismissLogoutFeedback).toHaveBeenCalledWith(2);
  await screen.rerender(resumed(false));
  await act(() => { jest.advanceTimersByTime(100); });
  expect(screen.getByLabelText('홈 정보 확인 중')).toBeVisible();
  expect(screen.queryByRole('button', { name: '로그아웃' })).not.toBeOnTheScreen();
  expect(focus).not.toHaveBeenCalled();

  await act(() => { resolveHome(result === '성공' ? homeResponse() : new Response('invalid', { status: 503 })); });
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
  expect(screen.getByText(result === '성공' ? '함께한 시간' : '홈을 불러오지 못했어요')).toBeVisible();
  await act(() => { jest.advanceTimersByTime(32); });
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith(expect.objectContaining({
    props: expect.objectContaining({ accessibilityLabel: '로그아웃' }),
  }), 'focus');
  await screen.rerender(resumed(false));
  await act(() => { jest.advanceTimersByTime(100); });
  expect(focus).toHaveBeenCalledTimes(1);
  expect(fetchHome).toHaveBeenCalledTimes(1);
  expect(session.submitLogout).not.toHaveBeenCalled();
});

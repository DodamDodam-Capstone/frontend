import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { expect, jest, test } from '@jest/globals';
import { AccessibilityInfo, Animated } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { EntrySessionContext } from '../navigation/entrySession';
import { HomeEntry } from './HomeEntry';
import { createHomeFixture, MOCK_CHILD_ID } from './homeFixture';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const homeResponse = () => new Response(JSON.stringify({ data: createHomeFixture({
  serverTime: '2026-11-25T12:00:00+09:00', closing: true,
}) }), { headers: { 'Content-Type': 'application/json' } });

function homeVisit(fetchImpl: ApiFetch, animateRegistrationEntry: boolean, reduceMotion: boolean) {
  const result = createApiClient({
    appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://api.example.invalid/api/v1',
  }, { fetchImpl });
  if (!result.ok) throw new Error('Invalid synthetic configuration');
  return <EntrySessionContext.Provider value={{
    client: result.value,
    receiveProtectedAuthResult: async () => false,
    isHomeVisitCurrent: () => true, getHomeRetryAt: () => undefined, rememberHomeRetry: jest.fn(),
    refreshEntry: async () => {}, childCharacters: [], submitChild: async () => undefined,
    checkChildRegistration: async () => {}, submitLogin: async () => undefined,
    submitLogout: async () => {}, retryLogoutCsrf: async () => {},
  }}>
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
    expect(preference).not.toHaveBeenCalled();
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
  expect(screen.getByRole('button', { name: '대화하기' })).toBeDisabled();
  expect(screen.getByTestId('character-motion-home', hidden)).toBe(motion);

  await act(() => { resolveRefresh(homeResponse()); });
  expect(await screen.findByRole('button', { name: '다시 확인' })).toBeVisible();
  expect(screen.getByTestId('character-motion-home', hidden)).toBe(motion);
});

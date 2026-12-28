import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import App from '../../../App';
import * as player from './replyPlayer';
import { previewAudio, previewMode } from './replyPreview';

jest.mock('../../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: async () => 'true' },
}));
jest.mock('../../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});
jest.mock('expo-asset', () => ({ Asset: { fromModule: () => ({
  uri: 'file:///fixture.m4a', downloadAsync: async () => ({ localUri: 'file:///fixture.m4a' }),
}) } }));
jest.mock('expo-file-system', () => ({ File: class { async bytes() { return new Uint8Array([1, 2]); } } }));

const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL', 'EXPO_PUBLIC_REPLY_PREVIEW'];
const initialAppState = AppState.currentState;
const saved = keys.map(key => process.env[key]);
const reply = '토끼가 창밖으로 뭘 볼 수 있을까?';
const greeting = '별이야, 오늘 만나서 반가워!';
beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-21T12:00:00+09:00') });
  AppState.currentState = 'active';
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
});
afterEach(() => {
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

async function press(name: string) {
  await userEvent.setup().press(await screen.findByRole('button', { name }));
}

async function sample(mode: string) {
  const greet = jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = mode;
  await render(<App />);
  await press('진입');
  await press('대화하기');
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '눌러서 말하기' })).not.toBeOnTheScreen();
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(2);
  await act(() => { jest.advanceTimersByTime(1500); });
  if (['audio', 'silent', 'unavailable', 'expired', 'failed'].includes(mode)) {
    expect(screen.getByLabelText('아이, 토끼가 사는 집이야. 창문도 있어!')).toBeVisible();
    expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
    await act(async () => { await jest.advanceTimersByTimeAsync(699); });
    expect(screen.queryByText(reply, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(player.playReply).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(screen.getAllByText(reply, { includeHiddenElements: true })).toHaveLength(2);
  }
  expect(greet).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
}

test('검증 자산의 MIME과 바이트를 Mock GET 응답에 담는다', async () => {
  const response = await previewAudio();
  expect(response.headers.get('Content-Type')).toBe('audio/mp4');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
});

test.each([['development', 'real'], ['test', 'mock'], ['production', 'real']])('%s %s에서는 시험 발화를 생성하지 않는다', (env, mode) => {
  process.env.EXPO_PUBLIC_APP_ENV = env;
  process.env.EXPO_PUBLIC_API_MODE = mode;
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'audio';
  expect(previewMode()).toBeUndefined();
});

test.each(['home', 'inactive', 'background', 'finished'])('%s에서 스피커 표시와 재생을 정리하고 늦은 이벤트를 무시한다', async action => {
  let controls!: Parameters<typeof player.playReply>[1];
  let finish!: () => void;
  const play = jest.spyOn(player, 'playReply').mockImplementation((_, listener) => {
    controls = listener;
    return new Promise(resolve => {
      finish = () => resolve('finished');
      listener.signal.addEventListener('abort', () => resolve('cancelled'));
    });
  });
  const listeners = new Set<(value: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const change = (status: AppStateStatus) => act(() => { for (const listener of [...listeners]) listener(status); });
  await sample('audio');
  expect(play).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '도담이가 말해요' })).not.toBeOnTheScreen();
  expect(screen.queryByTestId('reply-playing', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('도담이, ' + reply)).toBeVisible();
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(1);
  await act(() => controls.playing(true));
  expect(screen.getByRole('button', { name: '도담이가 말해요', busy: true })).toBeDisabled();
  expect(screen.getByTestId('reply-playing', { includeHiddenElements: true })).toBeOnTheScreen();
  if (action === 'finished') await act(() => finish());
  if (action === 'background' || action === 'inactive') {
    await change(action);
    await change('active');
  }
  if (action === 'home' || action === 'background') {
    if (action === 'home') {
      await press('이야기 마치기');
      await act(() => jest.advanceTimersByTime(300));
      await press('마치고 홈으로');
    }
    expect(controls.signal.aborted).toBe(true);
    if (action === 'home') {
      expect(await screen.findByRole('button', { name: '대화하기' })).toBeEnabled();
      expect(screen.queryByText(reply, { includeHiddenElements: true })).toBeNull();
    }
    else expect(await screen.findByRole('header', { name: '오늘의 이야기' })).toBeVisible();
  } else {
    expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  }
  await act(() => { controls.playing(true); jest.advanceTimersByTime(3000); });
  expect(screen.queryByRole('button', { name: '도담이가 말해요' })).not.toBeOnTheScreen();
  expect(screen.queryByTestId('reply-playing', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '다시 듣기' })).not.toBeOnTheScreen();
  expect(play).toHaveBeenCalledTimes(1);
});

test.each(['silent', 'omitted', 'unavailable', 'expired', 'failed', 'failedEmpty'])('%s에서는 음성 재생 없이 허용된 안내만 표시한다', async mode => {
  const play = jest.spyOn(player, 'playReply');
  await sample(mode);
  if (mode === 'failedEmpty') {
    expect(screen.getByRole('alert', { name: '답을 만들지 못했어요' })).toBeVisible();
    await press('확인');
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  }
  expect(screen.getByLabelText('아이, 토끼가 사는 집이야. 창문도 있어!')).toBeVisible();
  if (mode === 'omitted' || mode === 'failedEmpty') {
    expect(screen.queryByText(reply, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('도담이, ' + reply, { includeHiddenElements: true })).not.toBeOnTheScreen();
    expect(screen.queryByTestId('conversation-tail', { includeHiddenElements: true })).not.toBeOnTheScreen();
  } else {
    expect(screen.getByLabelText('도담이, ' + reply)).toBeVisible();
  }
  if (mode === 'failed') expect(screen.getByText('목소리 대신 글로 읽어 줘.')).toBeVisible();
  else if (mode === 'expired' || mode === 'unavailable') {
    expect(screen.getByText('지금은 글로 읽어 줘.')).toBeVisible();
  } else expect(screen.queryByText(/글로 읽어 줘/)).not.toBeOnTheScreen();
  expect(play).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { PermissionStatus } from 'expo';
import { getRecordingPermissionsAsync } from 'expo-audio';
import { AccessibilityInfo, Animated, AppState, BackHandler, Dimensions, Platform } from 'react-native';

import App from '../../App';
import type { ExampleRequest } from '../api/exampleTransport';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture } from '../home/homeFixture';
import * as player from './reply/replyPlayer';
import { createVoiceFile } from './voiceFile';
import { voiceFileFixture } from './voiceFileFixture';
import { createVoiceRecorder } from './voiceRecorder';

jest.mock('expo-audio', () => ({ getRecordingPermissionsAsync: jest.fn() }));
jest.mock('./voiceRecorder', () => ({ createVoiceRecorder: jest.fn() }));
jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: async () => 'true' },
}));
jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});

const talk = '눌러서 말하기';
const stopSend = '멈추고 보내기';
const end = '이야기 마치기';
const cancel = '계속 이야기하기';
const confirm = '마치고 홈으로';
const warning = '마치면 방금 녹음한 말이 사라져.';
const question = /우리 이제\s*이야기를 마칠까\?/;
const hints = {
  recording: '다 말했으면 눌러 줘!',
  ready: '보내기 버튼을 눌러 줘.',
  waiting: '이전 이야기의 답을 기다리고 있어요.',
  retry: '마이크를 눌러 다시 말해 줘.',
  fallback: '목소리 대신 글로 읽어 줘.',
  read: '지금은 글로 읽어 줘.',
  unavailable: '지금은 소리를 들을 수 없어.',
};
const all = { includeHiddenElements: true };
const now = '2026-12-28T12:00:00+09:00';
const turnId = '55555555-5555-4555-8555-555555555555';
const conversationId = '33333333-3333-4333-8333-333333333333';
const env = ['EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = env.map(key => process.env[key]);
const originalState = AppState.currentState;
const size = Dimensions.get('window');
const granted = { status: PermissionStatus.GRANTED, granted: true, canAskAgain: true, expires: 'never' } as const;

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse(now) });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected external request'));
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
  jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  jest.mocked(getRecordingPermissionsAsync).mockReset().mockResolvedValue(granted);
});

afterEach(async () => {
  await act(() => Dimensions.set({ window: size }));
  Object.assign(AppState, { currentState: originalState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  env.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release: () => act(() => release()) };
}

const button = (name: string) => screen.getByRole('button', { name });
const tap = (name: string) => userEvent.setup().press(button(name));
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

function expectHint(key?: keyof typeof hints | 'unsent') {
  if (key) {
    expect(screen.getByTestId('conversation-guide')).toBeVisible();
  } else {
    expect(screen.queryByTestId('conversation-guide', all)).toBeNull();
  }
  for (const [name, text] of Object.entries(hints)) {
    if (name === key) expect(screen.getByText(text)).toBeVisible();
    else expect(screen.queryByText(text, all)).toBeNull();
  }
  expect(screen.queryByText('지금은 소리를 들을 수 없어. 글로 읽어 줘.', all)).toBeNull();
}

function json(data: object) {
  return new Response(JSON.stringify({ data }), { status: 200, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}

function answer(errorCode?: string, readable = true, audio: unknown = null) {
  return json({ turn: {
    turnId, sequence: 1, status: errorCode ? 'FAILED' : 'SUCCEEDED', errorCode,
    childText: null, childTextVisibility: 'OMITTED',
    replyText: '읽을 수 있는 이야기', replyTextVisibility: readable ? 'VISIBLE' : 'OMITTED',
  }, audio });
}

// 기기 이벤트와 로컬 응답만 제어한다. 화면·녹음 제어·종료·공통 요청 처리는 앱을 그대로 통과한다.
async function enter(options: {
  stopped?: Promise<void>; ending?: Promise<void>; reply?: (path: string) => Response | Promise<Response>;
  resume?: boolean; large?: boolean;
} = {}) {
  await act(() => Dimensions.set({ window: { ...size, width: 1280, height: 800, fontScale: options.large ? 1.5 : 1 } }));
  const file = createVoiceFile(voiceFileFixture(1200));
  type Recorder = ReturnType<typeof createVoiceRecorder>;
  const start = jest.fn<Recorder['start']>().mockResolvedValue(undefined);
  const stop = jest.fn<Recorder['stop']>().mockImplementation(async () => {
    await options.stopped;
    return { file, automatic: false };
  });
  jest.mocked(createVoiceRecorder).mockReset().mockReturnValue({ start, stop, discard: jest.fn() });
  const standard = mockApi.registerExampleHandlers('childRegistered');
  const requests: ExampleRequest[] = [];
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(async request => {
    requests.push(request);
    if (request.path.endsWith('/end')) await options.ending;
    if (request.path.endsWith('/turns') && request.method === 'POST') return options.reply?.(request.path) ?? answer();
    if (options.resume) {
      if (request.path.endsWith('/home')) return json(createHomeFixture({ activeConversationId: conversationId }));
      if (request.path.endsWith('/resume')) return json({
        conversationId, serviceDate: now.slice(0, 10), status: 'ACTIVE', processingTurnId: turnId,
        turns: [{ turnId, sequence: 1, status: 'PROCESSING' }],
      });
      if (request.path.endsWith('/turns/' + turnId)) return answer();
    }
    return standard(request);
  });
  await render(<App />);
  await tap('진입');
  await tap(options.resume ? '이어하기' : '대화하기');
  return {
    start, stop, file,
    calls: (suffix: string) => requests.filter(request => request.path.endsWith(suffix)),
  };
}

function expectConfirmation(unsent: boolean) {
  expect(screen.getByText(question)).toBeVisible();
  expect(screen.queryByText('이야기를 마치면 홈으로 돌아가요.', all)).toBeNull();
  // 확인 중에는 내역을 화면에 유지하되 터치와 접근성 탐색에서 제외한다.
  const history = screen.getByTestId('conversation-history', all);
  const row = within(history).getByLabelText(/도담이, .*오늘 만나서 반가워/, all);
  expect(screen.queryByLabelText(/도담이, .*오늘 만나서 반가워/)).toBeNull();
  expect(history).toHaveProp('pointerEvents', 'none');
  for (let layer: typeof row | null = row; layer; layer = layer.parent) {
    expect(layer).not.toHaveStyle({ opacity: 0 });
    expect(layer).not.toHaveStyle({ display: 'none' });
  }
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /^(홈으로|이야기 마치기|눌러서 말하기|멈추고 보내기|보내기)$/ })).toBeNull();
  expect(button(cancel)).toBeVisible();
  expect(button(confirm)).toBeVisible();
  if (unsent) expect(screen.getByText(warning)).toBeVisible();
  else expect(screen.queryByText(warning, all)).toBeNull();
  expectHint(unsent ? 'unsent' : undefined);
}

test.each([1, 1.5])('글자 배율 %s에서 안내가 바뀌어도 하단 터치 영역과 접근성 이름이 유지된다', async fontScale => {
  const api = await enter({ large: fontScale > 1 });
  const expectButtons = (primary: string, secondary = end) => {
    expect(button(primary)).toHaveStyle({ width: 234, height: 124, borderRadius: 43 });
    expect(button(secondary)).toHaveStyle({ width: 176, height: 96, borderRadius: 33 });
    expect(within(screen.getByTestId('conversation-actions')).getAllByRole('button')).toHaveLength(2);
  };
  expectHint();
  expectButtons(talk);
  await tap(talk);
  expectButtons(stopSend);
  expectHint('recording');
  expect(screen.getByTestId('conversation-guide')).toHaveStyle({
    paddingLeft: 43, paddingRight: 33, gap: 16, marginBottom: 22,
  });
  expect(screen.getByTestId('conversation-stop')).toHaveStyle({ width: 29, height: 29, borderRadius: 6 });
  expect(screen.queryByTestId('recording-wave', all)).toBeNull();
  await tap(end);
  expectButtons(cancel, confirm);
  expectConfirmation(true);
  await tap(cancel);
  expectButtons('보내기');
  expectHint('ready');
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(0);
});

test('녹음 음량은 바깥 파형에만 반영하며 정지 후 늦게 도착한 값은 무시한다', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const api = await enter();
  await advance(400);
  // 네이티브 드라이버가 없는 Jest에서만 같은 보간을 JS로 실행한다.
  const timing = Animated.timing;
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => timing(value, { ...config, useNativeDriver: false }));
  await tap(talk);
  const meter = jest.mocked(createVoiceRecorder).mock.lastCall?.[0];
  expect(meter).toBeDefined();
  const wave = screen.getByTestId('recording-wave', all);
  const stop = screen.getByTestId('conversation-stop');
  expect(wave).toHaveProp('pointerEvents', 'none');
  expect(wave).toHaveStyle({ opacity: 0 });
  await act(() => meter?.(-15));
  await advance(250);
  expect(wave).not.toHaveStyle({ opacity: 0 });
  expect(screen.getByTestId('conversation-stop')).toBe(stop);
  await act(() => meter?.(undefined));
  expect(wave).toHaveStyle({ opacity: 0 });
  await tap(end);
  await act(() => meter?.(-12));
  await advance(250);
  expect(screen.queryByTestId('recording-wave', all)).toBeNull();
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(0);
});

test.each(['녹음 중', '전송 정지 중'])('%s 마치기를 열고 정지보다 먼저 취소해도 보내기를 눌러야만 한 번 전송한다', async reason => {
  const stopped = gate();
  const api = await enter({ stopped: stopped.wait, large: true });
  await tap(talk);
  expectHint('recording');
  expect(button(stopSend)).toBeEnabled();
  if (reason === '전송 정지 중') await tap(stopSend);
  await tap(end);
  expect(api.stop).toHaveBeenCalledTimes(1);
  expectConfirmation(true);
  await tap(cancel);
  expect(screen.queryByText(warning, all)).toBeNull();
  expect(screen.getByRole('button', { name: '준비 중', busy: true })).toBeDisabled();
  expectHint();
  await stopped.release();
  expectHint('ready');
  expect(button('보내기')).toBeEnabled();
  expect(api.file.size).toBeGreaterThan(0);
  await advance(2000);
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(0);
  await tap('보내기');
  expect(api.calls('/turns')).toHaveLength(1);
  expect(api.start).toHaveBeenCalledTimes(1);
  expectHint();
});

function touch(pageX: number, timestamp: number) {
  return { nativeEvent: { pageX, pageY: 659, identifier: 1, timestamp }, timeStamp: timestamp };
}

test.each(['정지 완료', '정지 대기'])('%s 상태에서 계속 이야기하기를 연타해도 보존된 녹음을 전송하지 않는다', async reason => {
  const stopped = gate();
  const api = await enter({ stopped: stopped.wait });
  await tap(talk);
  await tap(end);
  if (reason === '정지 완료') await stopped.release();
  await fireEvent.press(button(cancel), touch(860, 1000));
  if (reason === '정지 대기') await stopped.release();
  expectHint('ready');
  await advance(50);
  await fireEvent.press(button('보내기'), touch(860, 1050));
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.file.size).toBeGreaterThan(0);
  expectHint('ready');
  await advance(350);
  await fireEvent.press(button('보내기'), touch(860, 1400));
  expect(api.calls('/turns')).toHaveLength(1);
  expect(api.calls('/end')).toHaveLength(0);
  expect(api.stop).toHaveBeenCalledTimes(1);
});

test('마치기 연속 탭은 종료하지 않고 명시적 확정 후 늦은 녹음은 폐기한다', async () => {
  const stopped = gate();
  const ending = gate();
  const api = await enter({ stopped: stopped.wait, ending: ending.wait });
  await tap(talk);
  await fireEvent.press(button(end), touch(1091, 1000));
  await advance(50);
  await fireEvent.press(button(confirm), touch(1091, 1050));
  expect(api.calls('/end')).toHaveLength(0);
  expectConfirmation(true);
  await advance(1000);
  await fireEvent.press(button(confirm), touch(1091, 2050));
  expect(api.calls('/end')).toHaveLength(1);
  expect(screen.queryByTestId('conversation-history', all)).toBeNull();
  expect(screen.queryByText(question, all)).toBeNull();
  expect(screen.queryByText(warning, all)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  await stopped.release();
  expect(api.file.size).toBe(0);
  expect(api.calls('/turns')).toHaveLength(0);
  await ending.release();
  expect(button('대화하기')).toBeEnabled();
  expect(api.calls('/end')).toHaveLength(1);
  expect(api.calls('/home')).toHaveLength(2);
});

test('Android 이야기 마치기와 뒤로도 기록을 보존하고 미전송 녹음이 있을 때만 경고한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  // 확인을 닫으면 그 화면의 리스너가 해제된다. 다음 뒤로 가기는 현재 구독 중인 화면만 받는다.
  const listeners = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const back = () => act(() => {
    const handled = [...listeners].reverse().some(listener => listener({ type: 'hardwareBackPress', timeStamp: 0 }));
    expect(handled).toBe(true);
  });
  const api = await enter();
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  await tap(end);
  expectConfirmation(false);
  await back();
  expect(button(talk)).toBeEnabled();
  await tap(talk);
  await back();
  expectConfirmation(true);
  await back();
  expectHint('ready');
  expect(button('보내기')).toBeEnabled();
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(0);
});

test('처리 중인 이야기 복원은 조회 동안만 대기 안내를 보여 주고 무음 답변을 받으면 안내를 지운다', async () => {
  const api = await enter({ resume: true, large: true });
  expectHint('waiting');
  expect(button('생각하는 중')).toBeDisabled();
  await advance(1000);
  expectHint();
  expect(button(talk)).toBeEnabled();
  expect(screen.getByLabelText('도담이, 읽을 수 있는 이야기')).toBeVisible();
  expect(api.calls('/turns/' + turnId)).toHaveLength(1);
  expect(api.calls('/turns')).toHaveLength(0);
  expect(player.playReply).not.toHaveBeenCalled();
});

test('자동 정지 후 종료 확인을 취소하면 같은 녹음을 보존하고 확정하면 즉시 폐기한다', async () => {
  const ending = gate();
  const api = await enter({ ending: ending.wait });
  await tap(talk);
  api.stop.mockResolvedValueOnce({ file: api.file, automatic: true });
  await act(() => api.start.mock.calls[0][1](false));
  expectHint('ready');
  await tap(end);
  expectConfirmation(true);
  await tap(cancel);
  expectHint('ready');
  expect(api.file.size).toBeGreaterThan(0);
  await tap(end);
  await advance(1000);
  await tap(confirm);
  expect(api.file.size).toBe(0);
  expect(api.stop).toHaveBeenCalledTimes(1);
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(1);
  await ending.release();
});

test.each(['권한 재확인', '발화 요청 후'])('%s 대기 중에는 실제 전송 여부에 맞게 미전송 경고를 구분한다', async stage => {
  const beforeSend = stage === '권한 재확인';
  const held = gate();
  const api = await enter({ reply: async () => {
    await held.wait;
    return answer();
  } });
  await tap(talk);
  if (beforeSend) {
    jest.mocked(getRecordingPermissionsAsync).mockImplementationOnce(async () => {
      await held.wait;
      return granted;
    });
  }
  await tap(stopSend);
  expect(api.calls('/turns')).toHaveLength(beforeSend ? 0 : 1);
  await tap(end);
  expectConfirmation(beforeSend);
  await tap(cancel);
  await held.release();
  await advance(1000);
  if (beforeSend) {
    expectHint('ready');
    expect(api.calls('/turns')).toHaveLength(0);
    await tap('보내기');
  } else {
    expectHint();
    expect(button(talk)).toBeEnabled();
    expect(screen.getByLabelText('도담이, 읽을 수 있는 이야기')).toBeVisible();
  }
  expect(api.calls('/turns')).toHaveLength(1);
  expect(api.calls('/end')).toHaveLength(0);
});

test('종료 확인 중 녹음 정지가 실패하면 경고를 지우고 취소 후 녹음 오류만 안내한다', async () => {
  const stopped = gate();
  const api = await enter();
  api.stop.mockImplementationOnce(async () => { await stopped.wait; throw new Error('recording interrupted'); });
  await tap(talk);
  await tap(end);
  expectConfirmation(true);
  await stopped.release();
  expectConfirmation(false);
  await tap(cancel);
  expect(screen.getByText('녹음하지 못했어요')).toBeVisible();
  await tap('확인');
  expect(button(talk)).toBeEnabled();
  expect(api.calls('/turns')).toHaveLength(0);
  expect(api.calls('/end')).toHaveLength(0);
});

test.each([
  { kind: '무음 감지', hint: 'retry', reply: () => answer('STT_NO_SPEECH', false) },
  { kind: '답변 생성 실패 후 글 있음', hint: 'fallback', reply: () => answer('AI_UPSTREAM_FAILED') },
  { kind: '음성 만료 후 글 있음', hint: 'read', reply: (path: string) => answer(undefined, true, {
    url: path + '/' + turnId + '/audio', expiresAt: '2026-12-28T11:59:00+09:00', contentType: 'audio/mp4',
  }) },
  { kind: '허용된 글 없음', hint: 'unavailable', reply: () => answer(undefined, false, {}) },
  { kind: '정상 무음', hint: undefined, reply: () => answer() },
] as const)('$kind 안내는 한 번만 표시되고 다음 녹음에 남지 않는다', async ({ hint, reply }) => {
  const api = await enter({ reply, large: true });
  await tap(talk);
  await tap(stopSend);
  await advance(800);
  expectHint(hint);
  if (hint === 'retry' || hint === 'unavailable') expect(screen.queryByText('읽을 수 있는 이야기', all)).toBeNull();
  else expect(screen.getByLabelText('도담이, 읽을 수 있는 이야기')).toBeVisible();
  expect(player.playReply).not.toHaveBeenCalled();
  expect(api.calls('/audio')).toHaveLength(0);
  await tap(hint === 'retry' ? '다시 말하기' : talk);
  expectHint('recording');
  expect(api.calls('/turns')).toHaveLength(1);
});

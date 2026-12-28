import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, isHiddenFromAccessibility, render, screen, userEvent } from '@testing-library/react-native';
import { PermissionStatus } from 'expo';
import {
  createAudioPlayer, getRecordingPermissionsAsync, requestRecordingPermissionsAsync, type AudioStatus,
} from 'expo-audio';
import { AccessibilityInfo, Animated, AppState, Platform, type AppStateStatus } from 'react-native';

import App from '../../App';
import durations from '../../assets/images/conversation-motion/durations-ms.json';
import type { ExampleTransport } from '../api/exampleTransport';
import * as mockApi from '../api/mockAuthMe';
import * as preview from './reply/replyPreview';
import { createVoiceFile } from './voiceFile';
import { voiceFileFixture } from './voiceFileFixture';
import { createVoiceRecorder } from './voiceRecorder';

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
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('./voiceRecorder', () => ({ createVoiceRecorder: jest.fn() }));
jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: async () => {},
  setIsAudioActiveAsync: async () => {},
  getRecordingPermissionsAsync: jest.fn(),
  requestRecordingPermissionsAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { list: () => [] } },
  File: class {
    uri = 'file:///cache/fixture.m4a';
    create = jest.fn();
    write = jest.fn();
    delete = jest.fn();
  },
}));

const env = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'];
const saved = env.map(key => process.env[key]);
const originalState = AppState.currentState;
const talk = '눌러서 말하기';
const speaker = '도담이가 말해요';
const hidden = { includeHiddenElements: true };
const audioResponse = () => new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/mp4' } });

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://fixture.invalid/api/v1';
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  jest.spyOn(preview, 'greetingAsset').mockReturnValue({ uri: 'file:///app/test.m4a' } as ReturnType<typeof preview.greetingAsset>);
  jest.spyOn(preview, 'previewAudio').mockImplementation(async () => audioResponse());
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValue({
    status: PermissionStatus.GRANTED, granted: true, canAskAgain: true, expires: 'never',
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.useRealTimers();
  Object.assign(AppState, { currentState: originalState });
  env.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
});

// 재생 요청과 디코더의 실제 재생 신호를 분리한다. 해제 뒤에도 이미 큐에 든 이벤트를 전달할 수 있다.
function decoder() {
  const events = new Map<string, (value: unknown) => void>();
  const native = {
    currentStatus: { isLoaded: true, isBuffering: false },
    play: jest.fn(), pause: jest.fn(), remove: jest.fn(), release: jest.fn(),
    isAudioSamplingSupported: true, setAudioSamplingEnabled: jest.fn(),
    addListener(name: string, handler: (value: unknown) => void) {
      events.set(name, handler);
      return { remove: jest.fn() };
    },
  };
  function status(change: Partial<AudioStatus>) {
    return act(() => events.get('playbackStatusUpdate')?.({ ...native.currentStatus, ...change }));
  }
  return {
    native, status,
    sample: (level: number, other = 0) => act(() => events.get('audioSampleUpdate')?.({
      channels: [{ frames: [level, -level] }, { frames: [other, -other] }],
    })),
  };
}

function advance(ms: number) {
  return act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

async function tap(name: string) {
  await userEvent.setup().press(await screen.findByRole('button', { name }));
}

async function finishDeliberately() {
  await tap('이야기 마치기');
  // 같은 좌표의 연속 입력 보호 시간이 지난 뒤 사용자가 별도로 확정한다.
  await advance(300);
  expect(screen.getByRole('button', { name: '마치고 홈으로' })).toBeEnabled();
  await tap('마치고 홈으로');
}

// 장식용 이미지가 접근성 트리에서 숨겨진 경우에도 실제 공통 플레이어의 표시 클립을 대조한다.
const clip = (name: string) => screen.getByTestId('character-motion-' + name, hidden);
const absent = (name: string) => expect(screen.queryByTestId('character-motion-' + name, hidden)).not.toBeOnTheScreen();
const display = (name: string) => fireEvent(clip(name), 'display');

// 캐릭터는 중복 낭독 방지용 aria-hidden 안에 있다. 이 구간은 표시 스타일을 직접 확인한다.
function expectLayerVisible(layer: ReturnType<typeof clip>) {
  let node: typeof layer | null = layer;
  while (node && isHiddenFromAccessibility(node)) {
    expect(node).not.toHaveStyle({ display: 'none' });
    expect(node).not.toHaveStyle({ opacity: 0 });
    node = node.parent;
  }
  expect(node).toBeVisible();
}

async function loadMouths() {
  const pose = screen.getByTestId('conversation-pose', hidden);
  const mouths = pose.queryAll(node => node.props.accessible === false && typeof node.props.onLoad === 'function');
  expect(mouths).toHaveLength(4);
  for (const mouth of mouths) await fireEvent(mouth, 'load');
  for (const mouth of mouths) expect(mouth).toHaveStyle({ opacity: 0 });
  return (frame: number) => {
    expectLayerVisible(clip('speaking'));
    expect(clip('neutral')).toHaveStyle({ opacity: 0 });
    const selected = clip('mouth-' + frame);
    expectLayerVisible(selected);
    expect(selected).toBe(mouths[frame]);
    mouths.forEach((mouth, index) => expect(mouth).toHaveStyle({ opacity: index === frame ? 1 : 0 }));
  };
}

function holdAudio() {
  let respond!: (response: Response) => void;
  jest.mocked(preview.previewAudio).mockReturnValueOnce(new Promise(resolve => { respond = resolve; }));
  return () => act(() => respond(audioResponse()));
}

async function visit(reduced = false) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const requests = jest.fn<ExampleTransport>(mockApi.registerExampleHandlers('childRegistered'));
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(requests);
  const players: ReturnType<typeof decoder>[] = [];
  jest.mocked(createAudioPlayer).mockImplementation(() => {
    const player = decoder();
    players.push(player);
    return player.native as unknown as ReturnType<typeof createAudioPlayer>;
  });
  const recording = {
    start: jest.fn<ReturnType<typeof createVoiceRecorder>['start']>().mockResolvedValue(undefined),
    stop: jest.fn<ReturnType<typeof createVoiceRecorder>['stop']>().mockImplementation(async () =>
      ({ file: createVoiceFile(voiceFileFixture()), automatic: false })),
    discard: jest.fn(),
  };
  jest.mocked(createVoiceRecorder).mockReturnValue(recording);
  await render(<App />);
  await tap('진입');
  await tap('대화하기');
  await advance(400);
  return { players, recording, count: (suffix: string) => requests.mock.calls.filter(([r]) => r.path.endsWith(suffix)).length };
}

test('새 인사의 재생·음량·버퍼링·종료 신호에 맞춰 스피커와 입이 함께 바뀐다', async () => {
  const { players } = await visit();
  const [greeting] = players;
  expect(greeting.native.play).toHaveBeenCalledTimes(1);
  absent('speaking');
  await greeting.status({ playing: true });
  expect(screen.getByRole('button', { name: speaker })).toBeDisabled();
  expect(screen.getByTestId('reply-playing', hidden)).toBeVisible();
  const expectFrame = await loadMouths();
  expect(clip('speaking')).toHaveStyle({ opacity: 0 });
  expectLayerVisible(clip('neutral'));
  await display('speaking');
  await greeting.sample(0, 0.5);
  await advance(130);
  expectFrame(0);
  await greeting.sample(0.25);
  for (const frame of [1, 2, 3]) {
    await advance(42);
    expectFrame(frame);
  }
  await advance(500);
  expectFrame(0);
  await greeting.status({ playing: true, isBuffering: true });
  absent('speaking');
  expect(screen.queryByRole('button', { name: speaker })).not.toBeOnTheScreen();
  await greeting.status({ playing: true });
  await display('speaking');
  expectFrame(0);
  await greeting.status({ didJustFinish: true });
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  absent('speaking');
  expect(greeting.native.release).toHaveBeenCalledTimes(1);
});

test('녹음 시작 후 듣고, 발화 처리 중에는 생각하고, 답변 재생이 실패하면 말하기를 멈춘다', async () => {
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'delayed';
  const { players, recording, count } = await visit();
  await players[0].status({ playing: true });
  const expectFrame = await loadMouths();
  await display('speaking');
  expect(players[0].native.setAudioSamplingEnabled).toHaveBeenCalledWith(true);
  await players[0].status({ didJustFinish: true });
  let start!: () => void;
  recording.start.mockReturnValueOnce(new Promise<void>(resolve => { start = resolve; }));
  await tap(talk);
  absent('listening-enter');
  await act(() => start());
  await display('listening-enter');
  await advance(durations['listening-enter']);
  await display('listening-hold');
  expectLayerVisible(clip('listening-hold'));
  await tap('멈추고 보내기');
  await display('listening-exit');
  await advance(durations['listening-exit']);
  expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
  await display('thinking-enter');
  await advance(durations['thinking-enter']);
  await display('thinking-hold');
  expectLayerVisible(clip('thinking-hold'));
  expect(players).toHaveLength(1);
  await advance(2500);
  expect(count('/audio')).toBe(1);
  expect(players).toHaveLength(2);
  absent('speaking');
  const reply = players[1];
  await reply.status({ playing: true });
  await display('speaking');
  await players[0].sample(0.4);
  await advance(130);
  expectFrame(0);
  await reply.sample(0.25);
  await advance(130);
  expectFrame(3);
  await reply.status({ playbackState: 'failed' });
  absent('speaking');
  expect(reply.native.release).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(recording.start).toHaveBeenCalledTimes(1);
});

test('답변 글 표시 후 음성 파일을 기다릴 때는 생각하기를 끝내고 실제 재생 전까지 기본 자세를 유지한다', async () => {
  const { players, count } = await visit();
  await players[0].status({ didJustFinish: true });
  const download = holdAudio();
  await tap(talk);
  await tap('멈추고 보내기');
  await display('thinking-enter');
  await advance(durations['thinking-enter']);
  await display('thinking-hold');
  expectLayerVisible(clip('thinking-hold'));
  await advance(500);
  expect(screen.getByLabelText('도담이, 토끼가 창밖으로 뭘 볼 수 있을까?')).toBeOnTheScreen();
  expect(count('/audio')).toBe(1);
  await display('thinking-exit');
  await advance(durations['thinking-exit']);
  expectLayerVisible(clip('neutral'));
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  expect(players).toHaveLength(1);
  await download();
  expect(players[1].native.play).toHaveBeenCalledTimes(1);
  expectLayerVisible(clip('neutral'));
  absent('speaking');
  await players[1].status({ playing: true });
  await display('speaking');
  expect(screen.getByRole('button', { name: speaker })).toBeDisabled();
});

test.each([false, true])('무음 답변은 문장만 표시하고 재생·입 움직임을 시작하지 않는다 (동작 줄이기 %s)', async reduced => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'silent';
  const { players, count } = await visit(reduced);
  await advance(2200);
  const line = '토끼가 창밖으로 뭘 볼 수 있을까?';
  expect(screen.getAllByText(line, hidden)).toHaveLength(2);
  const row = screen.getByLabelText('도담이, ' + line);
  // Jest는 네이티브 말풍선의 투명도 전환을 그리지 않는다. 정지 화면에서 가시성까지 확인한다.
  if (reduced) expect(row).toBeVisible();
  expect(screen.queryByRole('button', { name: speaker })).not.toBeOnTheScreen();
  expect(count('/audio')).toBe(0);
  expect(players).toHaveLength(0);
  absent('speaking');
  absent('mouth-0');
});

function observeAppState() {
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

test('인사 재생 중 배경 전환은 재생을 정리하고 같은 대화 복원 후 늦은 재생 신호를 버린다', async () => {
  const change = observeAppState();
  const { players, recording, count } = await visit();
  const [greeting] = players;
  await greeting.status({ playing: true });
  await display('speaking');
  await change('background');
  absent('speaking');
  expect(greeting.native.release).toHaveBeenCalledTimes(1);
  await change('active');
  await advance(400);
  expect(count('/resume')).toBe(1);
  await greeting.status({ playing: true });
  await greeting.sample(0.25);
  await advance(250);
  absent('speaking');
  expect(players).toHaveLength(1);
  expect(greeting.native.play).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(recording.start).not.toHaveBeenCalled();
  expect(count('/end')).toBe(0);
});

test('녹음 중 종료 취소는 보내기 대기로, 확정은 작별 한 번으로 이어지고 다음 대화에 이전 음성이 끼지 않는다', async () => {
  const { players, count } = await visit();
  const timing = jest.spyOn(Animated, 'timing');
  await players[0].status({ didJustFinish: true });
  await tap(talk);
  expect(clip('listening-enter')).toBeOnTheScreen();
  await tap('이야기 마치기');
  await tap('계속 이야기하기');
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  absent('listening-enter');
  absent('farewell');
  expect(count('/end')).toBe(0);
  expect(count('/turns')).toBe(0);

  const download = holdAudio();
  await advance(300);
  await tap('보내기');
  await advance(1500);
  expect(count('/audio')).toBe(1);
  await finishDeliberately();
  expect(count('/end')).toBe(1);
  await display('farewell');
  await advance(durations.farewell - 1);
  expect(clip('farewell')).toBeOnTheScreen();
  expect(count('/home')).toBe(1);
  expect(timing.mock.calls.filter(([, config]) => config.duration === 350)).toHaveLength(0);
  expect(screen.queryByRole('button', { name: talk })).not.toBeOnTheScreen();
  await advance(1);
  const returns = timing.mock.calls.filter(([, config]) => config.duration === 350);
  expect(returns).toHaveLength(1);
  expect(returns[0][1]).toMatchObject({ toValue: 0, useNativeDriver: true });
  await advance(350);
  absent('farewell');
  expect(count('/home')).toBe(2);
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  await tap('대화하기');
  await advance(400);
  expect(players).toHaveLength(2);
  await download();
  await advance(500);
  expect(players).toHaveLength(2);
  absent('speaking');
  expect(count('/end')).toBe(1);
  await players[1].status({ playing: true });
  await display('speaking');
});

test('인사 재생 중 종료를 확정하면 늦은 음량·재생 이벤트가 작별을 덮지 않는다', async () => {
  const { players, count } = await visit();
  const [greeting] = players;
  await greeting.status({ playing: true });
  await display('speaking');
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  await finishDeliberately();
  expect(greeting.native.release).toHaveBeenCalledTimes(1);
  await display('farewell');
  await greeting.status({ playing: true });
  await greeting.sample(0.25);
  await advance(300);
  expect(clip('farewell')).toBeOnTheScreen();
  absent('speaking');
  expect(screen.queryByTestId(/character-motion-mouth-/, hidden)).not.toBeOnTheScreen();
  expect(count('/end')).toBe(1);
});

test.each(['표시 오류', '표시 시간초과', '백그라운드'])('종료 확정 후 작별 %s 시 줌아웃을 생략하고 이전 화면을 정리한다', async reason => {
  const change = observeAppState();
  const { count } = await visit();
  const timing = jest.spyOn(Animated, 'timing');
  await finishDeliberately();
  const image = clip('farewell');
  const lateDisplay = image.props.onDisplay;
  expect(count('/home')).toBe(1);
  if (reason === '표시 오류') await fireEvent(image, 'error');
  else if (reason === '표시 시간초과') await advance(5000);
  else {
    await display('farewell');
    await change('background');
    expect(screen.queryByTestId('home-top-controls', hidden)).toBeNull();
    expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
    await change('active');
  }
  absent('farewell');
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  await act(() => lateDisplay());
  await advance(9000);
  expect(timing.mock.calls.filter(([, config]) => config.duration === 350)).toHaveLength(0);
  expect(count('/end')).toBe(1);
  expect(count('/home')).toBe(2);
  expect(count('/resume')).toBe(0);
});

test('동작 줄이기에서는 정지 이미지로 재생과 녹음 잠금을 구분하고 작별을 기다리지 않는다', async () => {
  const { players, count } = await visit(true);
  const timing = jest.spyOn(Animated, 'timing');
  await players[0].status({ playing: true });
  expect(screen.getByRole('button', { name: speaker })).toBeDisabled();
  expectLayerVisible(clip('neutral'));
  absent('speaking');
  expect(players[0].native.setAudioSamplingEnabled).not.toHaveBeenCalledWith(true);
  await players[0].status({ didJustFinish: true });
  await tap(talk);
  expect(screen.getByRole('button', { name: '멈추고 보내기' })).toBeEnabled();
  absent('listening-enter');
  await finishDeliberately();
  absent('farewell');
  expect(timing.mock.calls.filter(([, config]) => config.duration === 350)).toHaveLength(0);
  expect(count('/home')).toBe(2);
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(count('/end')).toBe(1);
});

test('Android 마이크 권한 거부 상태에서도 인사를 재생하고 음량 수집을 위해 권한을 요청하지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValue({
    status: PermissionStatus.DENIED, granted: false, canAskAgain: true, expires: 'never',
  });
  const { players } = await visit();
  await players[0].status({ playing: true });
  const expectFrame = await loadMouths();
  await display('speaking');
  await players[0].sample(0.25);
  await advance(250);
  expectFrame(0);
  expect(screen.getByRole('button', { name: speaker })).toBeDisabled();
  expect(players[0].native.setAudioSamplingEnabled).not.toHaveBeenCalledWith(true);
  expect(requestRecordingPermissionsAsync).not.toHaveBeenCalled();
});

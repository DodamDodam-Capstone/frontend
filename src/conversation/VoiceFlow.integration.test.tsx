import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { PermissionStatus } from 'expo';
import {
  createAudioPlayer, getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, setIsAudioActiveAsync, type AudioStatus,
} from 'expo-audio';
import { AccessibilityInfo, AppState, BackHandler, Linking, Platform, type AppStateStatus } from 'react-native';

import App from '../../App';
import { createApiClient } from '../api/client';
import type { ExampleRequest, ExampleTransport } from '../api/exampleTransport';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import * as player from './reply/replyPlayer';
import * as preview from './reply/replyPreview';
import * as voiceController from './voiceController';
import { createVoiceFile, type VoiceFile } from './voiceFile';
import { voiceFileFixture } from './voiceFileFixture';
import { createVoiceRecorder } from './voiceRecorder';
import { requestVoice } from './voiceRequest';

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(),
  setIsAudioActiveAsync: jest.fn(),
  getRecordingPermissionsAsync: jest.fn(),
  requestRecordingPermissionsAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { list: () => [] } },
  File: class {
    uri = 'file:///cache/test.m4a';
    create = jest.fn();
    write = jest.fn();
    delete = jest.fn();
  },
}));
jest.mock('./voiceRecorder', () => ({ createVoiceRecorder: jest.fn() }));

jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: async () => 'true' },
}));
jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});

const start = `/children/${MOCK_CHILD_ID}/conversations`;
const talk = '눌러서 말하기';
const send = '멈추고 보내기';
const checkPermission = jest.mocked(getRecordingPermissionsAsync);
const requestPermission = jest.mocked(requestRecordingPermissionsAsync);
const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_API_BASE_URL', 'EXPO_PUBLIC_REPLY_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);
const savedAppState = AppState.currentState;

function permission(status: PermissionStatus, canAskAgain = true) {
  return { status, granted: status === PermissionStatus.GRANTED, canAskAgain, expires: 'never' as const };
}

beforeEach(() => {
  Object.assign(AppState, { currentState: 'active' });
  jest.useFakeTimers({ now: Date.parse('2026-12-24T12:00:00+09:00') });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  checkPermission.mockReset().mockResolvedValue(permission(PermissionStatus.GRANTED));
  requestPermission.mockReset();
  jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
});

afterEach(() => {
  Object.assign(AppState, { currentState: savedAppState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function observeAppState() {
  const listeners = new Set<(value: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (status: AppStateStatus) => act(() => {
    Object.assign(AppState, { currentState: status });
    for (const listener of [...listeners]) listener(status);
  });
}

async function tap(name: string) {
  await userEvent.setup().press(await screen.findByRole('button', { name }));
}

async function doubleTap(name: string) {
  const button = screen.getByRole('button', { name });
  await fireEvent.press(button);
  await fireEvent.press(button);
}

function recording(ms = 1200) {
  const bytes = voiceFileFixture(ms);
  bytes[bytes.length - 1] = 255;
  return { bytes, file: createVoiceFile(bytes) };
}

function recorder(sample = recording()) {
  type Device = ReturnType<typeof createVoiceRecorder>;
  const start = jest.fn<Device['start']>().mockResolvedValue(undefined);
  const stop = jest.fn<Device['stop']>().mockResolvedValue({ file: sample.file, automatic: false });
  const discard = jest.fn<Device['discard']>();
  jest.mocked(createVoiceRecorder).mockReset().mockReturnValue({ start, stop, discard });
  return {
    start, stop, discard, ...sample,
    async finish(interrupted = false) {
      const [, notify] = start.mock.calls[0];
      stop.mockResolvedValue({ file: sample.file, automatic: true });
      await act(() => notify(interrupted));
    },
  };
}

// 녹음 기기와 OS 권한만 대체한다. App → 대화 제어 → 공통 client → DEV Mock 요청을 관찰한다.
type HandleRequest = (request: ExampleRequest, standard: ExampleTransport) => Promise<Response>;

async function openConversation(onUpload?: HandleRequest, onOther?: HandleRequest, greetingPlaying = false) {
  const standard = mockApi.registerExampleHandlers('childRegistered');
  const requests: ExampleRequest[] = [];
  let conversationId: string | undefined;
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(async request => {
    requests.push(request);
    if (request.path.endsWith('/turns') && onUpload) return onUpload(request, standard);
    const response = await (onOther ? onOther(request, standard) : standard(request));
    if (request.path === start) conversationId = (await response.clone().json()).data.conversationId;
    return response;
  });
  await render(<App />);
  await tap('진입');
  await tap('대화하기');
  if (greetingPlaying) expect(await screen.findByRole('button', { name: '준비 중' })).toBeDisabled();
  else expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(conversationId).toBeDefined();
  return {
    conversationId,
    path: `${start}/${conversationId}/turns`,
    uploads: () => requests.filter(r => r.path.endsWith('/turns')),
    turnRequests: () => requests.filter(r => r.path.includes('/turns')),
    posts: () => requests.filter(r => r.method === 'POST').map(r => r.path),
    startKey: JSON.parse(String(requests.find(r => r.path === start)?.body)).clientRequestId,
  };
}

test('처음에는 계속을 눌러야 권한을 요청하고 허용 직후에는 다시 누르기 전까지 녹음하지 않는다', async () => {
  const device = recorder();
  checkPermission.mockResolvedValue(permission(PermissionStatus.UNDETERMINED));
  requestPermission.mockImplementation(async () => {
    checkPermission.mockResolvedValue(permission(PermissionStatus.GRANTED));
    return permission(PermissionStatus.GRANTED);
  });
  const api = await openConversation();
  await tap(talk);
  await tap('다음에');
  expect(requestPermission).not.toHaveBeenCalled();
  await tap(talk);
  await tap('계속');
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).not.toHaveBeenCalled();
  await tap(talk);
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: send })).toBeEnabled();
  expect(api.posts()).toEqual([start]);
});

test('권한 조회 중 앱이 비활성화되면 뒤늦은 허용 결과로 녹음을 시작하지 않는다', async () => {
  const change = observeAppState();
  const device = recorder();
  const api = await openConversation();
  const permissionResult = deferred<Awaited<ReturnType<typeof getRecordingPermissionsAsync>>>();
  checkPermission.mockReturnValueOnce(permissionResult.promise);
  await tap(talk);
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  await change('inactive');
  await act(() => permissionResult.resolve(permission(PermissionStatus.GRANTED)));
  expect(device.start).not.toHaveBeenCalled();
  await change('active');
  expect(device.start).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: send })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([start]);
});

test('OS 권한창으로 비활성화되었다가 허용해도 대기 상태로 복귀하고 자동 녹음하지 않는다', async () => {
  const change = observeAppState();
  const device = recorder();
  checkPermission.mockResolvedValue(permission(PermissionStatus.UNDETERMINED));
  const requested = deferred<Awaited<ReturnType<typeof requestRecordingPermissionsAsync>>>();
  requestPermission.mockReturnValueOnce(requested.promise);
  const api = await openConversation();
  await tap(talk);
  await tap('계속');
  expect(requestPermission).toHaveBeenCalledTimes(1);
  await change('inactive');
  await act(() => requested.resolve(permission(PermissionStatus.GRANTED)));
  await change('active');
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).not.toHaveBeenCalled();
  expect(api.posts()).toEqual([start]);
});

async function androidPermissionDialog(onOther?: HandleRequest) {
  jest.replaceProperty(Platform, 'OS', 'android');
  const change = observeAppState();
  const requested = deferred<Awaited<ReturnType<typeof requestRecordingPermissionsAsync>>>();
  const device = recorder();
  checkPermission.mockResolvedValue(permission(PermissionStatus.UNDETERMINED));
  requestPermission.mockReturnValue(requested.promise);
  const api = await openConversation(undefined, onOther);
  await tap(talk);
  await tap('계속');
  expect(requestPermission).toHaveBeenCalledTimes(1);
  await change('background');
  expect(screen.queryByText(/별이/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  async function settle(status: PermissionStatus) {
    checkPermission.mockResolvedValue(permission(status));
    await act(() => requested.resolve(permission(status)));
  }
  return { change, settle, device, api };
}

test.each(['허용', '늦은 허용', '거부'])('Android 첫 권한 %s 직후 background → active 복귀는 동일 대화를 재확인하고 직접 누를 때까지 대기한다', async choice => {
  const session = deferred<void>();
  let returning = false;
  const checks: string[] = [];
  const { change, settle, device, api } = await androidPermissionDialog(async (request, standard) => {
    if (returning && request.path === '/auth/me') {
      checks.push('session');
      await session.promise;
    }
    if (returning && request.path.endsWith('/home')) checks.push('home');
    return standard(request);
  });
  returning = true;
  if (choice !== '늦은 허용') await settle(choice === '허용' ? PermissionStatus.GRANTED : PermissionStatus.DENIED);
  await change('active');
  expect(checks).toEqual(['session']);
  expect(screen.queryByText(/별이/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(device.start).not.toHaveBeenCalled();
  await act(() => session.resolve());
  if (choice === '늦은 허용') {
    expect(await screen.findByRole('button', { name: '준비 중' })).toBeDisabled();
    expect(device.start).not.toHaveBeenCalled();
    expect(api.turnRequests()).toHaveLength(0);
    await settle(PermissionStatus.GRANTED);
  }
  if (choice === '거부') {
    expect(await screen.findByRole('header', { name: '마이크가 꺼져 있어요' })).toBeVisible();
    await tap('확인');
  }
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '이어하기' })).not.toBeOnTheScreen();
  expect(device.start).not.toHaveBeenCalled();
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(api.turnRequests()).toHaveLength(0);
  expect(checks).toEqual(['session', 'home']);
  expect(api.posts()).toEqual([start, start + '/' + api.conversationId + '/resume']);
  if (choice !== '거부') {
    await tap(talk);
    expect(device.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: send })).toBeEnabled();
    expect(api.turnRequests()).toHaveLength(0);
  }
  await change('background');
  await change('active');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(device.start).toHaveBeenCalledTimes(choice === '거부' ? 0 : 1);
  expect(api.turnRequests()).toHaveLength(0);
  const resume = start + '/' + api.conversationId + '/resume';
  expect(api.posts()).toEqual([start, resume, resume]);
});

test.each(['계정 변경', '아이 변경', '다른 대화', '서비스 날짜 변경', '자정', '이전 기한 경과'])('Android 첫 권한 허용 뒤 %s 시 대화를 자동 복원하지 않는다', async reason => {
  let returning = false;
  const { change, settle, device, api } = await androidPermissionDialog(async (request, standard) => {
    if (!returning) return standard(request);
    const other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    if (request.path === '/children/' + other + '/home') {
      const data = createHomeFixture({ childId: other, activeConversationId: api.conversationId });
      return new Response(JSON.stringify({ data }), { status: 200, headers: {
        'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': other,
      } });
    }
    const response = await standard(request);
    if (request.path === '/auth/me' && (reason === '계정 변경' || reason === '아이 변경')) {
      const { data } = await response.json();
      const field = reason === '계정 변경' ? 'accountId' : 'childId';
      return new Response(JSON.stringify({ data: { ...data, [field]: other } }), { status: 200, headers: response.headers });
    }
    if (request.path.endsWith('/home') && (reason === '다른 대화' || reason === '서비스 날짜 변경')) {
      const { data } = await response.json();
      const activeConversationId = reason === '다른 대화' ? other : api.conversationId;
      return new Response(JSON.stringify({ data: { ...data, activeConversationId } }), { status: 200, headers: response.headers });
    }
    return response;
  });
  returning = true;
  await settle(PermissionStatus.GRANTED);
  // 새 홈 응답이 이전 날짜와 대화 ID를 그대로 보내도 원래의 단조 시계 기한은 연장하지 않는다.
  if (reason === '이전 기한 경과') jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 12 * 3600_000);
  if (reason === '자정') jest.setSystemTime(Date.parse('2026-12-25T00:00:01+09:00'));
  if (reason === '서비스 날짜 변경') jest.setSystemTime(Date.parse('2026-12-25T12:00:00+09:00'));
  await change('active');
  if (reason === '자정') expect(await screen.findByText('오전 8시에 만나요')).toBeVisible();
  else expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: talk })).not.toBeOnTheScreen();
  expect(device.start).not.toHaveBeenCalled();
  expect(api.posts()).toEqual([start]);
});

test.each(['ios', 'android'] as const)('%s 첫 인사 뒤 세션과 홈을 확인한 다음에만 같은 대화를 한 번 복원한다', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  const change = observeAppState();
  const device = recorder();
  const me = deferred<void>();
  const home = deferred<void>();
  const order: string[] = [];
  let returning = false;
  const api = await openConversation(undefined, async (request, standard) => {
    if (returning) {
      if (request.path === '/auth/me') { order.push('session'); await me.promise; }
      if (request.path.endsWith('/home')) { order.push('home'); await home.promise; }
      if (request.path.endsWith('/resume')) {
        order.push('resume');
        expect(request).not.toHaveProperty('body');
      }
    }
    return standard(request);
  });
  expect(screen.getByText(/오늘 만나서 반가워/)).toBeVisible();
  returning = true;
  await change('background');
  await change('active');
  await change('active');
  expect(order).toEqual(['session']);
  expect(screen.queryByText(/별이/, { includeHiddenElements: true })).toBeNull();
  await act(() => me.resolve());
  expect(order).toEqual(['session', 'home']);
  expect(screen.queryByTestId('conversation-panel', { includeHiddenElements: true })).toBeNull();
  await act(() => home.resolve());
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(order).toEqual(['session', 'home', 'resume']);
  expect(screen.getByText('우리 이야기 이어서 해볼까?')).toBeVisible();
  expect(api.posts()).toEqual([start, start + '/' + api.conversationId + '/resume']);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(device.start).not.toHaveBeenCalled();
});

test.each(['ios', 'android'] as const)('%s 자동 정지 후 앱을 떠나면 미전송 파일을 버리고 녹음 대기로만 복귀한다', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  const change = observeAppState();
  const device = recorder(recording(29900));
  const api = await openConversation();
  await tap(talk);
  await device.finish();
  expect(await screen.findByRole('button', { name: '보내기' })).toBeEnabled();
  await change('background');
  expect(device.file.size).toBe(0);
  await change('active');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(api.posts()).toEqual([start, start + '/' + api.conversationId + '/resume']);
});

test('설정에서 허용한 뒤 같은 대화로 돌아와도 직접 눌러야 녹음한다', async () => {
  const change = observeAppState();
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  const device = recorder();
  checkPermission.mockResolvedValue(permission(PermissionStatus.DENIED, false));
  const api = await openConversation();
  await tap(talk);
  await tap('설정 열기');
  expect(settings).toHaveBeenCalledTimes(1);
  expect(requestPermission).not.toHaveBeenCalled();
  await change('background');
  checkPermission.mockClear().mockResolvedValue(permission(PermissionStatus.GRANTED));
  await change('active');
  expect(api.posts()).toEqual([start, start + '/' + api.conversationId + '/resume']);
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).not.toHaveBeenCalled();
  expect(api.uploads()).toHaveLength(0);
  expect(checkPermission).toHaveBeenCalledTimes(1);
  await tap(talk);
  expect(device.start).toHaveBeenCalledTimes(1);
});

test.each(['홈으로', 'Android 뒤로', '백그라운드'])('녹음 중 %s 이탈은 전송 없이 정리하고 같은 대화를 다시 열 수 있다', async exit => {
  const change = observeAppState();
  if (exit === 'Android 뒤로') jest.replaceProperty(Platform, 'OS', 'android');
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const device = recorder();
  const api = await openConversation();
  await tap(talk);
  expect(screen.getByRole('button', { name: send })).toBeEnabled();
  if (exit === 'Android 뒤로') {
    await act(() => { expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
  } else if (exit === '백그라운드') {
    await change('background');
    expect(screen.queryByText(/별이/, { includeHiddenElements: true })).not.toBeOnTheScreen();
    await change('active');
  } else {
    await tap('홈으로');
  }
  expect(device.discard).toHaveBeenCalled();
  if (exit !== '백그라운드') {
    await change('background');
    await change('active');
    expect(api.posts()).toEqual([start]);
    await tap('이어하기');
  }
  expect(api.posts()).toEqual([start, start + '/' + api.conversationId + '/resume']);
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(api.uploads()).toHaveLength(0);
});

async function checkUpload(api: Awaited<ReturnType<typeof openConversation>>, expected: Uint8Array, count = 1) {
  expect(api.posts()).toEqual([start, ...Array(count).fill(api.path)]);
  const request = api.uploads()[count - 1];
  expect(request.body).toBeInstanceOf(FormData);
  const form = request.body as FormData;
  const keys = form.getAll('clientRequestId');
  expect(keys).toEqual([expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)]);
  expect(keys[0]).not.toBe(api.startKey);
  const parts = form.getAll('audio');
  expect(parts).toHaveLength(1);
  expect(parts[0]).toMatchObject({ name: 'voice.m4a', type: 'audio/mp4' });
  const audio = parts[0] as unknown as { arrayBuffer(): Promise<ArrayBuffer> };
  expect(new Uint8Array(await audio.arrayBuffer())).toEqual(expected);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  return keys[0];
}

test('준비·정지·응답 대기 중 연타해도 실제 녹음이 시작된 뒤 한 파일과 별도 발화 키만 한 번 전송한다', async () => {
  const device = recorder();
  const prepared = deferred<void>();
  const stopped = deferred<{ file: VoiceFile; automatic: boolean }>();
  const reply = deferred<void>();
  device.start.mockReturnValueOnce(prepared.promise);
  device.stop.mockReturnValueOnce(stopped.promise);
  const api = await openConversation(async (request, standard) => {
    await reply.promise;
    return standard(request);
  });
  await doubleTap(talk);
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  expect(screen.queryByText(/듣고 있어/)).not.toBeOnTheScreen();
  await act(() => prepared.resolve());
  expect(screen.getByText('듣고 있어! 천천히 말해 줘.')).toBeVisible();
  await doubleTap(send);
  expect(device.stop).toHaveBeenCalledTimes(1);
  expect(api.uploads()).toHaveLength(0);
  await act(() => stopped.resolve({ file: device.file, automatic: false }));
  expect(await screen.findByRole('button', { name: '보내는 중' })).toBeDisabled();
  await tap('보내는 중');
  await checkUpload(api, device.bytes);
  await act(() => reply.resolve());
  await act(async () => { await jest.advanceTimersByTimeAsync(699); });
  expect(screen.getByRole('button', { name: '보내는 중' })).toBeDisabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(api.uploads()).toHaveLength(1);
  expect(device.file.size).toBe(0);
});

test.each(['ios', 'android'] as const)('%s 발화 성공 후 앱 복귀는 같은 대화만 복원하고 녹음과 전송을 반복하지 않는다', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  const change = observeAppState();
  const device = recorder();
  const api = await openConversation();
  await tap(talk);
  await tap(send);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(device.file.size).toBe(0);
  await change('background');
  await change('active');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(api.posts()).toEqual([start, api.path, start + '/' + api.conversationId + '/resume']);
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(requestPermission).not.toHaveBeenCalled();
});

test('29.9초 자동 정지 후 30초 파일을 같은 자리의 보내기를 누를 때까지 보존한다', async () => {
  const device = recorder(recording(30000));
  const api = await openConversation();
  await tap(talk);
  await act(async () => { await jest.advanceTimersByTimeAsync(29900); });
  await device.finish();
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  expect(screen.getByText('녹음이 끝났어!')).toBeVisible();
  await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
  expect(api.uploads()).toHaveLength(0);
  expect(await device.file.bytes()).toEqual(device.bytes);
  await tap('보내기');
  await checkUpload(api, device.bytes);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(device.stop).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
});

test('자동 정지 후 홈으로 나가면 보내지 않은 파일을 폐기하고 이어하기에서도 전송하지 않는다', async () => {
  const device = recorder(recording(30000));
  const api = await openConversation();
  await tap(talk);
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
  await device.finish();
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  await tap('홈으로');
  expect(device.file.size).toBe(0);
  await tap('이어하기');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(api.uploads()).toHaveLength(0);
});

test('녹음 인터럽트 후 확인을 눌러도 다시 녹음하거나 전송하지 않는다', async () => {
  const device = recorder();
  const api = await openConversation();
  await tap(talk);
  await device.finish(true);
  await tap('확인');
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(device.discard).toHaveBeenCalled();
  expect(api.posts()).toEqual([start]);
});

test('처음 권한을 거절하면 확인 뒤에도 파일이나 요청을 만들지 않는다', async () => {
  const device = recorder();
  checkPermission.mockResolvedValue(permission(PermissionStatus.UNDETERMINED));
  requestPermission.mockResolvedValue(permission(PermissionStatus.DENIED));
  const api = await openConversation();
  await tap(talk);
  await tap('계속');
  await tap('확인');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(device.start).not.toHaveBeenCalled();
  expect(api.posts()).toEqual([start]);
});

test('정지 직후 홈으로 나가면 뒤늦게 받은 파일도 폐기하고 전송하지 않는다', async () => {
  const device = recorder();
  const stopped = deferred<{ file: VoiceFile; automatic: boolean }>();
  device.stop.mockReturnValueOnce(stopped.promise);
  const api = await openConversation();
  await tap(talk);
  await tap(send);
  expect(device.stop).toHaveBeenCalledTimes(1);
  await tap('홈으로');
  await act(() => stopped.resolve({ file: device.file, automatic: false }));
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(device.file.size).toBe(0);
  expect(api.posts()).toEqual([start]);
});

test('녹음 정지와 자동 완료가 겹치면 이전 탭으로 보내지 않고 다음 보내기를 기다린다', async () => {
  const device = recorder(recording(30000));
  device.stop.mockResolvedValueOnce({ file: device.file, automatic: true });
  const api = await openConversation();
  await tap(talk);
  await tap(send);
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  expect(api.uploads()).toHaveLength(0);
  await tap('보내기');
  await checkUpload(api, device.bytes);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(device.stop).toHaveBeenCalledTimes(1);
});

function voiceError(status: number, code: string, headers = {}) {
  const requestId = '55555555-5555-4555-8555-555555555555';
  return new Response(JSON.stringify({ error: { code, message: 'fixture', requestId, fields: [] } }), {
    status, headers: { 'X-Request-ID': requestId, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

test('정지 후 마이크 권한 철회가 확인되면 녹음 파일을 폐기하고 전송하지 않는다', async () => {
  const device = recorder();
  const api = await openConversation();
  await tap(talk);
  checkPermission.mockResolvedValue(permission(PermissionStatus.DENIED, false));
  await tap(send);
  expect(await screen.findByRole('button', { name: '설정 열기' })).toBeEnabled();
  await tap('다음에');
  expect(device.file.size).toBe(0);
  expect(api.posts()).toEqual([start]);
});

function disconnectedBody(response: Response) {
  jest.spyOn(response, 'text').mockRejectedValue(new TypeError('offline'));
  return response;
}

test.each([413, 415])('%d 거절 헤더 뒤 본문을 잃어도 결과 미확인으로 잠그거나 재전송하지 않는다', async status => {
  const device = recorder();
  const api = await openConversation(async () => disconnectedBody(voiceError(status,
    status === 413 ? 'AUDIO_TOO_LARGE' : 'AUDIO_FORMAT_UNSUPPORTED')));
  await tap(talk);
  await tap(send);
  const name = status === 413 ? '녹음 파일이 너무 커요' : '녹음하지 못했어요';
  expect(await screen.findByRole('header', { name })).toBeVisible();
  await tap('확인');
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(device.file.size).toBe(0);
  expect(api.turnRequests()).toHaveLength(1);
});

test.each(['정상', '단절'])('429 본문 %s 시 제한 해제 후 직접 보내면 같은 파일과 UUID로 한 번 재시도한다', async body => {
  const device = recorder();
  let first = true;
  const api = await openConversation(async (request, standard) => {
    if (!first) return standard(request);
    first = false;
    const response = voiceError(429, 'RATE_LIMITED', { 'Retry-After': '5' });
    return body === '단절' ? disconnectedBody(response) : response;
  });
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, device.bytes);
  expect(await screen.findByRole('header', { name: '요청이 많아요' })).toBeVisible();
  await tap('확인');
  expect(screen.getByRole('button', { name: /초 후 가능/ })).toBeDisabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  expect(api.uploads()).toHaveLength(1);
  await tap('보내기');
  expect(await checkUpload(api, device.bytes, 2)).toBe(key);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(device.file.size).toBe(0);
  expect(device.start).toHaveBeenCalledTimes(1);
});

test('보내는 중 홈으로 나간 뒤 늦은 201이 와도 이전 대화를 다시 열거나 두 번째 요청을 보내지 않는다', async () => {
  const device = recorder();
  const api = await openConversation();
  await tap(talk);
  await tap(send);
  expect(screen.getByRole('button', { name: '보내는 중' })).toBeDisabled();
  await tap('홈으로');
  expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(await device.file.bytes()).toEqual(device.bytes);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: talk })).not.toBeOnTheScreen();
  expect(api.posts()).toEqual([start, api.path]);
  await tap('로그아웃');
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(device.file.size).toBe(0);
});

test('확정 성공 후에만 두 번째 녹음을 시작하고 새 파일과 새 키로 한 번 전송한다', async () => {
  const first = recorder();
  const api = await openConversation();
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, first.bytes);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(first.file.size).toBe(0);
  const second = recorder(recording(2200));
  await tap(talk);
  await tap(send);
  expect(await checkUpload(api, second.bytes, 2)).not.toBe(key);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(second.file.size).toBe(0);
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
});

test('업로드 401은 로그인으로 이동하고 녹음과 아이 정보를 정리하며 전송을 반복하지 않는다', async () => {
  const device = recorder();
  const api = await openConversation(async () => voiceError(401, 'AUTHENTICATION_REQUIRED'));
  await tap(talk);
  await tap(send);
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByText(/별이|듣고 있어/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(device.file.size).toBe(0);
  expect(api.posts()).toEqual([start, api.path]);
});

const turnId = '88888888-8888-4888-8888-888888888888';

async function lostResponse(): Promise<Response> { throw new TypeError('offline'); }

async function processing(request: ExampleRequest) {
  const statusUrl = '/api/v1' + request.path + '/' + turnId;
  return new Response(JSON.stringify({ data: { turnId, status: 'PROCESSING', statusUrl } }), {
    status: 202,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Request-ID': '55555555-5555-4555-8555-555555555555', Location: statusUrl },
  });
}

test.each(['이탈', '유지'])('CSRF 명시 거절 뒤 토큰 갱신 대기 중 화면 %s 시 중복 전송하지 않는다', async action => {
  const device = recorder();
  const refresh = deferred<void>();
  let rejected = false;
  let refreshCalls = 0;
  const api = await openConversation(async (request, standard) => {
    if (rejected) return standard(request);
    rejected = true;
    return voiceError(403, 'CSRF_INVALID');
  }, async (request, standard) => {
    if (rejected && request.path === '/auth/csrf') {
      refreshCalls++;
      await refresh.promise;
    }
    return standard(request);
  });
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, device.bytes);
  expect(refreshCalls).toBe(1);
  if (action === '이탈') {
    await tap('홈으로');
    expect(device.file.size).toBe(0);
  }
  await act(() => refresh.resolve());
  expect(api.uploads()).toHaveLength(1);
  if (action === '이탈') {
    await tap('이어하기');
    expect(screen.queryByRole('button', { name: '확인 안 됨' })).not.toBeOnTheScreen();
    expect(device.file.size).toBe(0);
    expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
    expect(api.turnRequests()).toHaveLength(1);
    return;
  }
  expect(await screen.findByRole('header', { name: '이야기를 보내지 못했어요' })).toBeVisible();
  expect(screen.getByText('보내기 버튼을 다시 눌러 주세요.')).toBeVisible();
  await tap('확인');
  expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
  expect(api.uploads()).toHaveLength(1);
  expect(await device.file.bytes()).toEqual(device.bytes);
  await tap('보내기');
  expect(await checkUpload(api, device.bytes, 2)).toBe(key);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(device.file.size).toBe(0);
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
});

test.each([
  ['동일', 'SUCCEEDED'], ['동일', 'FAILED'], ['다른', 'SUCCEEDED'], ['다른', 'FAILED'],
])('202 후 이어하기에서 %s 발화를 %s로 복원하면 일치하는 발화의 잠금과 파일만 해제한다', async (match, status) => {
  const device = recorder();
  const api = await openConversation(processing, async (request, standard) => {
    const response = await standard(request);
    if (!request.path.endsWith('/resume')) return response;
    const { data } = await response.json();
    const turn = {
      turnId: match === '동일' ? turnId : '77777777-7777-4777-8777-777777777777',
      status, sequence: 1, childTextVisibility: 'VISIBLE', childText: '시험 질문',
      ...(status === 'FAILED'
        ? { errorCode: 'AI_TIMEOUT', replyTextVisibility: 'OMITTED', replyText: null }
        : { replyTextVisibility: 'VISIBLE', replyText: '시험 답변' }),
    };
    return new Response(JSON.stringify({ data: { ...data, turns: [turn] } }), { status: 200, headers: response.headers });
  });
  await tap(talk);
  await tap(send);
  expect(await screen.findByRole('button', { name: '생각하는 중' })).toBeDisabled();
  await tap('홈으로');
  expect(await device.file.bytes()).toEqual(device.bytes);
  await tap('이어하기');
  expect(await screen.findByLabelText('아이, 시험 질문')).toBeVisible();
  if (match === '동일') {
    expect(screen.getByRole('button', { name: talk })).toBeEnabled();
    expect(device.file.size).toBe(0);
  } else {
    expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
    expect(await device.file.bytes()).toEqual(device.bytes);
  }
  expect(api.turnRequests()).toHaveLength(1);
});

test.each(['202', '유실'])('%s 후 inactive → active에서 권한이 철회돼도 원본만 폐기하고 입력을 잠근다', async kind => {
  const change = observeAppState();
  const device = recorder();
  const controllers = jest.spyOn(voiceController, 'createVoiceController');
  const api = await openConversation(kind === '202' ? processing : lostResponse);
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, device.bytes);
  if (kind === '유실') await tap('확인');
  await change('inactive');
  expect(await device.file.bytes()).toEqual(device.bytes);
  checkPermission.mockClear().mockResolvedValue(permission(PermissionStatus.DENIED, false));
  await change('active');
  const name = kind === '202' ? '생각하는 중' : '확인 안 됨';
  expect(screen.getByRole('button', { name })).toBeDisabled();
  expect(checkPermission).toHaveBeenCalledTimes(1);
  expect(device.file.size).toBe(0);
  await expect(device.file.bytes()).rejects.toThrow();
  expect(controllers.mock.lastCall?.[0].scope.pending?.upload.clientRequestId).toBe(key);
  expect(api.posts()).toEqual([start, api.path]);
});

test.each([
  ['202', '성공'], ['유실', '성공'], ['202', '지연'], ['유실', '지연'], ['202', '실패'], ['유실', '실패'],
  ['202', '오류 화면 재복귀'], ['유실', '오류 화면 재복귀'],
])('%s 후 권한 철회 상태로 복귀하면 /auth/me %s 시에도 음성만 폐기하고 원래 키를 유지한다', async (kind, session) => {
  const change = observeAppState();
  const device = recorder();
  const controllers = jest.spyOn(voiceController, 'createVoiceController');
  const held = deferred<void>();
  const failed = session === '실패' || session === '오류 화면 재복귀';
  let recovering = false;
  let checks = 0;
  const api = await openConversation(kind === '202' ? processing : lostResponse, async (request, standard) => {
    if (recovering && request.path === '/auth/me') {
      checks++;
      if (session === '지연') await held.promise;
      if (failed && checks === 1) throw new TypeError('offline');
    }
    return standard(request);
  });
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, device.bytes);
  if (kind === '유실') await tap('확인');
  await change('background');
  expect(await device.file.bytes()).toEqual(device.bytes);
  recovering = true;
  if (session === '오류 화면 재복귀') {
    // 첫 복귀 시 권한은 유효하다. 세션 오류 화면에서 다시 나간 사이에만 권한을 철회한다.
    await change('active');
    expect(await screen.findByRole('button', { name: '다시 시도' })).toBeEnabled();
    expect(await device.file.bytes()).toEqual(device.bytes);
    await change('background');
  }
  checkPermission.mockResolvedValue(permission(PermissionStatus.DENIED, false));
  await change('active');
  if (session !== '성공') {
    if (session === '지연') expect(await screen.findByText('잠시만 기다려 주세요')).toBeVisible();
    else expect(await screen.findByRole('button', { name: '다시 시도' })).toBeEnabled();
    expect(checks).toBe(1);
    expect(device.file.size).toBe(0);
    await expect(device.file.bytes()).rejects.toThrow();
    expect(controllers.mock.lastCall?.[0].scope.pending?.upload.clientRequestId).toBe(key);
    expect(api.turnRequests()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '이어하기' })).not.toBeOnTheScreen();
    if (session === '지연') await act(() => held.resolve());
    else await tap('다시 시도');
  }
  if (failed) {
    expect(await screen.findByRole('button', { name: '이어하기' })).toBeEnabled();
    expect(api.posts()).toEqual([start, api.path]);
    await tap('이어하기');
  }
  expect(checks).toBe(failed ? 2 : 1);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(device.file.size).toBe(0);
  expect(controllers.mock.lastCall?.[0].scope.pending?.upload.clientRequestId).toBe(key);
  expect(api.posts()).toEqual([start, api.path, start + '/' + api.conversationId + '/resume']);
  const name = kind === '202' ? '생각하는 중' : '확인 안 됨';
  expect(await screen.findByRole('button', { name })).toBeDisabled();
  expect(device.file.size).toBe(0);
  await expect(device.file.bytes()).rejects.toThrow();
  expect(controllers.mock.lastCall?.[0].scope.pending?.upload.clientRequestId).toBe(key);
  expect(device.start).toHaveBeenCalledTimes(1);
  expect(api.turnRequests()).toHaveLength(1);
});

test.each(['202', '응답 유실'])('%s이면 자동 재요청 없이 같은 대화에서 같은 파일과 요청 키만 보존한다', async kind => {
  const device = recorder();
  const controllers = jest.spyOn(voiceController, 'createVoiceController');
  const api = await openConversation(kind === '202' ? processing : lostResponse);
  await tap(talk);
  await tap(send);
  const key = await checkUpload(api, device.bytes);
  if (kind === '응답 유실') {
    expect(await screen.findByRole('header', { name: '도착했는지 확인하지 못했어요' })).toBeVisible();
    await tap('확인');
  }
  const name = kind === '202' ? '생각하는 중' : '확인 안 됨';
  expect(await screen.findByRole('button', { name })).toBeDisabled();
  await tap('홈으로');
  expect(await device.file.bytes()).toEqual(device.bytes);
  await tap('이어하기');
  expect(await screen.findByRole('button', { name })).toBeDisabled();
  await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
  expect(api.turnRequests()).toHaveLength(1);
  const retained = controllers.mock.lastCall?.[0].scope.pending;
  expect(retained?.upload.file).toBe(device.file);
  expect(retained?.upload.clientRequestId).toBe(key);
  expect(retained?.outcome).toEqual(kind === '202'
    ? { kind: 'processing', turnId, statusUrl: '/api/v1' + api.path + '/' + turnId }
    : { kind: 'lost', network: true });
  expect(await device.file.bytes()).toEqual(device.bytes);
  expect(device.start).toHaveBeenCalledTimes(1);
  await tap('홈으로');
  await tap('로그아웃');
  expect(await screen.findByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(device.file.size).toBe(0);
  expect(api.uploads()).toHaveLength(1);
});

// jest-expo에서는 기본 FormData가 웹 표준 구현이다. 기기용 FormData와 Expo 변환기를 별도로 통과시킨다.
test('네이티브 multipart 직렬화에서 파일 바이트와 요청 UUID가 한 번씩 동일하게 전달된다', async () => {
  const original = globalThis.FormData;
  const { default: NativeForm } = jest.requireActual<{ default: typeof FormData }>('react-native/Libraries/Network/FormData');
  const { installFormDataPatch } = jest.requireActual<{
    installFormDataPatch: (form: typeof FormData) => typeof FormData;
  }>('expo/src/winter/FormData');
  const { convertFormDataAsync } = jest.requireActual<{
    convertFormDataAsync: (form: FormData) => Promise<{ body: Uint8Array; boundary: string }>;
  }>('expo/src/winter/fetch/convertFormData');
  const { file, bytes } = recording();
  const clientRequestId = '77777777-7777-4777-8777-777777777777';
  const responses = jest.fn<ExampleTransport>(mockApi.registerExampleHandlers('childRegistered'));
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(responses);
  const client = createApiClient();
  if (!client.ok) throw new Error('configuration');
  try {
    globalThis.FormData = installFormDataPatch(class extends NativeForm {});
    const begin = await client.value.request({ method: 'POST', path: start,
      body: JSON.stringify({ clientRequestId: '44444444-4444-4444-8444-444444444444' }),
    });
    if (begin.kind !== 'response') throw new Error(begin.kind);
    const { data: { conversationId } } = await begin.response.json();
    const pending = requestVoice(client.value, { childId: MOCK_CHILD_ID, conversationId, clientRequestId, file }, {
      signal: new AbortController().signal, current: () => true, sent: jest.fn(), onLimited: jest.fn(),
      receiveProtectedAuthResult: async () => false,
    });
    await jest.advanceTimersByTimeAsync(700);
    expect((await pending).kind).toBe('succeeded');
    expect(responses.mock.calls.map(([r]) => [r.method, r.path])).toEqual([
      ['GET', '/auth/csrf'], ['POST', start], ['POST', `${start}/${conversationId}/turns`],
    ]);
    const form = responses.mock.calls[2][0].body as FormData;
    expect(form.getAll('audio')[0]).toBe(file);
    expect(form.getAll('clientRequestId')).toEqual([clientRequestId]);
    const { body, boundary } = await convertFormDataAsync(form);
    const wire = Buffer.from(body);
    const text = wire.toString('latin1');
    expect(text.match(/content-disposition:/gi)).toHaveLength(2);
    expect(text).toContain('name="audio"; filename="voice.m4a"');
    expect(text).toContain('content-type: audio/mp4');
    expect(text).toContain(`name="clientRequestId"\r\n\r\n${clientRequestId}\r\n--${boundary}`);
    expect(wire.indexOf(bytes)).toBeGreaterThan(0);
    expect(wire.lastIndexOf(bytes)).toBe(wire.indexOf(bytes));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  } finally {
    globalThis.FormData = original;
    file.dispose();
  }
});

test('녹음 시험은 직접 보낸 뒤에만 재생하고 두 발화의 순서를 홈·앱 복귀에도 유지한다', async () => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  const change = observeAppState();
  const first = recorder();
  const audio = jest.spyOn(preview, 'previewAudio').mockImplementation(async () =>
    new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/mp4' } }));
  const playing = deferred<'finished'>();
  const play = jest.spyOn(player, 'playReply').mockReturnValueOnce(playing.promise).mockResolvedValue('finished');
  const api = await openConversation();
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  const label = '도담이, 토끼가 창밖으로 뭘 볼 수 있을까?';
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(api.turnRequests()).toHaveLength(0);
  expect(screen.queryByLabelText(label)).not.toBeOnTheScreen();
  await tap(talk);
  await tap(send);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(first.file.size).toBe(0);
  expect(play).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText(label)).toBeVisible();
  expect(screen.getByRole('button', { name: '준비 중', busy: true })).toBeDisabled();
  const listener = play.mock.calls[0][1];
  await act(() => listener.playing(true));
  expect(screen.getByRole('button', { name: '도담이가 말해요', busy: true })).toBeDisabled();
  expect(screen.queryByRole('button', { name: talk })).not.toBeOnTheScreen();
  await tap('도담이가 말해요');
  expect(first.start).toHaveBeenCalledTimes(1);
  await act(() => playing.resolve('finished'));
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  const second = recorder(recording(2200));
  await tap(talk);
  expect(screen.getByLabelText(label)).toBeVisible();
  await tap(send);
  await act(async () => { await jest.advanceTimersByTimeAsync(700); });
  expect(second.file.size).toBe(0);
  expect(screen.getAllByLabelText(label)).toHaveLength(2);
  expect(screen.getAllByText('별이야, 오늘 만나서 반가워!', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.queryByText(/토끼가 사는 집이야/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  await tap('홈으로');
  await tap('이어하기');
  expect(screen.getAllByLabelText(label)).toHaveLength(2);
  await change('background');
  await change('active');
  expect(await screen.findByRole('button', { name: talk })).toBeEnabled();
  expect(screen.getAllByLabelText(label)).toHaveLength(2);
  expect(api.turnRequests().map(r => r.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
  expect(api.turnRequests()[1].path).not.toBe(api.turnRequests()[3].path);
  expect(player.playGreeting).toHaveBeenCalledTimes(1);
  expect(audio).toHaveBeenCalledTimes(2);
  expect(play).toHaveBeenCalledTimes(2);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test.each(['AI_TIMEOUT', 'STT_NO_SPEECH', 'AI_UPSTREAM_FAILED'])('200 FAILED %s는 녹음 오류와 구분해 한 번만 표시한다', async errorCode => {
  const device = recorder();
  const play = jest.spyOn(player, 'playReply');
  const api = await openConversation(async () => new Response(JSON.stringify({ data: { turn: {
    turnId, status: 'FAILED', sequence: 1, errorCode, childText: '아이 문장', childTextVisibility: 'VISIBLE',
    replyText: '허용된 글', replyTextVisibility: errorCode === 'AI_UPSTREAM_FAILED' ? 'REDACTED' : 'OMITTED',
  }, audio: null } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await tap(talk);
  await tap(send);
  if (errorCode === 'AI_TIMEOUT') {
    expect(await screen.findByRole('alert', { name: '답변 시간이 지났어요' })).toBeVisible();
    expect(screen.queryByRole('button', { name: talk })).not.toBeOnTheScreen();
    await tap('확인');
  } else if (errorCode === 'STT_NO_SPEECH') {
    expect(screen.getByText('잘 못 들었어.')).toBeVisible();
  } else {
    expect(screen.getByText('목소리 대신 글로 읽어 줘.')).toBeVisible();
    expect(screen.getByLabelText('도담이, 허용된 글')).toBeVisible();
  }
  expect(screen.getByLabelText('아이, 아이 문장')).toBeVisible();
  expect(screen.getByRole('button', { name: talk })).toBeEnabled();
  expect(play).not.toHaveBeenCalled();
  expect(device.file.size).toBe(0);
  expect(api.turnRequests()).toHaveLength(1);
});

// 실제 replyPlayer와 iOS 세션 해제 Promise를 연결하고, 네이티브 경계만 제어한다.
test.each(['인사 비활성', '답변 비활성', '답변 만료', '홈 재진입', '배경 복귀', '인사 해제 실패', '답변 해제 시간 초과'])(
  'iOS %s 후 정리 중에는 빠른 복귀와 연타로도 녹음할 수 없다', async reason => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const greeting = reason.startsWith('인사') || reason === '홈 재진입';
    const expired = reason === '답변 만료';
    const change = observeAppState();
    const release = deferred<void>();
    const device = recorder();
    let notify!: (status: Partial<AudioStatus>) => void;
    const native = {
      currentStatus: { isLoaded: true, isBuffering: false },
      play: jest.fn(), pause: jest.fn(), remove: jest.fn(), release: jest.fn(),
      addListener: (_: string, listener: typeof notify) => { notify = listener; return { remove: jest.fn() }; },
    };
    jest.mocked(createAudioPlayer).mockReturnValue(native as unknown as ReturnType<typeof createAudioPlayer>);
    jest.mocked(setAudioModeAsync).mockResolvedValue();
    jest.mocked(setIsAudioActiveAsync).mockReset().mockImplementation(async () => {
      await release.promise;
      if (reason === '인사 해제 실패') throw Error('fixture');
    });
    if (greeting) {
      jest.mocked(player.playGreeting).mockRestore();
      jest.spyOn(preview, 'greetingAsset').mockReturnValue({ uri: 'file:///app/test.m4a' } as ReturnType<typeof preview.greetingAsset>);
    } else {
      process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
      jest.spyOn(preview, 'previewAudio').mockImplementation(async () =>
        new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/mp4' } }));
    }
    const api = await openConversation(undefined, undefined, greeting);
    if (!greeting) {
      await tap(talk);
      await tap(send);
      await act(async () => { await jest.advanceTimersByTimeAsync(700); });
    }
    expect(native.play).toHaveBeenCalledTimes(1);
    await act(() => notify({ isLoaded: true, playing: true }));
    expect(screen.getByRole('button', { name: '도담이가 말해요' })).toBeDisabled();
    if (expired) await act(async () => { await jest.advanceTimersByTimeAsync(60000); });
    else if (reason === '홈 재진입') { await tap('홈으로'); await tap('이어하기'); }
    else await change(reason === '배경 복귀' ? 'background' : 'inactive');
    expect(setIsAudioActiveAsync).toHaveBeenCalledWith(false);
    expect(native.release).toHaveBeenCalledTimes(1);
    await change('active');
    await change('inactive');
    await change('active');
    await act(() => notify({ isLoaded: true, playing: true }));
    expect(screen.queryByRole('button', { name: '도담이가 말해요' })).toBeNull();
    expect(screen.getByLabelText(greeting ? '도담이, 별이야, 오늘 만나서 반가워!' : '도담이, 토끼가 창밖으로 뭘 볼 수 있을까?')).toBeVisible();
    const notice = '지금은 소리를 들을 수 없어. 글로 읽어 줘.';
    if (expired) expect(screen.getByText(notice)).toBeVisible();
    expect(screen.queryByRole('button', { name: talk })).toBeNull();
    expect(screen.getByRole('button', { name: '준비 중', busy: true })).toBeDisabled();
    await doubleTap('준비 중');
    expect(device.start).toHaveBeenCalledTimes(greeting ? 0 : 1);
    if (reason === '답변 해제 시간 초과') {
      await act(async () => { await jest.advanceTimersByTimeAsync(9999); });
      expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
      await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    } else await act(() => release.resolve());
    expect(screen.getByRole('button', { name: talk })).toBeEnabled();
    if (expired) expect(screen.getByText(notice)).toBeVisible();
    await tap(talk);
    if (reason === '답변 해제 시간 초과') await act(() => release.resolve());
    expect(screen.getByRole('button', { name: send })).toBeEnabled();
    expect(device.start).toHaveBeenCalledTimes(greeting ? 1 : 2);
    expect(api.uploads()).toHaveLength(greeting ? 0 : 1);
    expect(setIsAudioActiveAsync).toHaveBeenCalledTimes(1);
  });

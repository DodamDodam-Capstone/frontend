import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PermissionStatus } from 'expo';
import { getRecordingPermissionsAsync } from 'expo-audio';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture } from '../home/homeFixture';
import * as player from './reply/replyPlayer';
import * as preview from './reply/replyPreview';
import { createVoiceFile, type VoiceFile } from './voiceFile';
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

const env = ['EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = env.map(key => process.env[key]);
const originalState = AppState.currentState;
const base = 'https://api.example.invalid/api/v1';
const childId = 'f0000001-2222-4333-8444-555555555555';
const conversationId = 'f0000002-2222-4333-8444-555555555555';
const turnId = 'f0000003-2222-4333-8444-555555555555';
const accountId = 'f0000004-2222-4333-8444-555555555555';
const requestId = 'f0000005-2222-4333-8444-555555555555';
const home = '/children/' + childId + '/home';
const start = '/children/' + childId + '/conversations';
const root = start + '/' + conversationId;
const upload = root + '/turns';
const statusPath = upload + '/' + turnId;
const audioPath = statusPath + '/audio';
const talk = '눌러서 말하기';
const send = '멈추고 보내기';
const hidden = { includeHiddenElements: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tap = (name: string) => fireEvent.press(button(name));
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-29T12:00:00+09:00') });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_APP_ENV = 'test';
  process.env.EXPO_PUBLIC_API_MODE = 'real';
  process.env.EXPO_PUBLIC_API_BASE_URL = base;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.mocked(getRecordingPermissionsAsync).mockReset().mockResolvedValue({
    granted: true, status: PermissionStatus.GRANTED, canAskAgain: true, expires: 'never',
  });
  jest.spyOn(mockApi, 'registerExampleHandlers');
  jest.spyOn(preview, 'previewReply');
  jest.spyOn(preview, 'greetingAsset');
  jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
  jest.spyOn(player, 'playReply').mockResolvedValue('finished');
});

afterEach(() => {
  Object.assign(AppState, { currentState: originalState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  env.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  });
});

function json(body: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId, ...headers,
  } });
}

function error(status: number, code: string, headers = {}) {
  return json({ error: { code, message: 'fixture', fields: [], requestId } }, status, headers);
}

function pending() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, finish: (response: Response) => act(() => resolve(response)) };
}

function accepted(path = '/api/v1' + statusPath) {
  return json({ data: { status: 'PROCESSING', statusUrl: path, turnId } }, 202, { Location: path });
}

function turn(status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED', clientRequestId: string) {
  const success = status === 'SUCCEEDED';
  return json({ data: {
    turn: {
      turnId, clientRequestId, sequence: 1, status,
      childText: success ? '무지개를 봤어.' : null, childTextVisibility: success ? 'VISIBLE' : 'OMITTED',
      replyText: success ? '어떤 색이었어?' : null, replyTextVisibility: success ? 'VISIBLE' : 'OMITTED',
      errorCode: status === 'FAILED' ? 'STT_NO_SPEECH' : null,
    },
    audio: success ? { url: '/api/v1' + audioPath, contentType: 'audio/mp4',
      expiresAt: new Date(Date.now() + 60000).toISOString() } : null,
  } });
}

type Options = {
  post?: () => Response | Promise<Response>;
  check?: (index: number, key: string) => Response | Promise<Response>;
  returning?: () => Response | Promise<Response>;
  resumeProcessing?: boolean;
  duration?: number;
  size?: number;
};

// 일반 앱에서 로그인 상태 확인부터 진입한다. fetch 밖으로 나가는 요청과 실제 녹음은 없다.
async function enter(options: Options = {}) {
  type Device = ReturnType<typeof createVoiceRecorder>;
  let file: VoiceFile | undefined;
  const record = jest.fn<Device['start']>().mockResolvedValue(undefined);
  const stop = jest.fn<Device['stop']>().mockImplementation(async () => {
    file = createVoiceFile(voiceFileFixture(options.duration, options.size));
    return { file, automatic: false };
  });
  jest.mocked(createVoiceRecorder).mockReset().mockReturnValue({ start: record, stop, discard: jest.fn() });
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const change = (state: AppStateStatus) => act(() => {
    Object.assign(AppState, { currentState: state });
    for (const listener of [...listeners]) listener(state);
  });

  const requests: { path: string; init: RequestInit }[] = [];
  const calls = (path: string) => requests.filter(r => r.path === path);
  const checks: string[] = [];
  const unexpected: string[] = [];
  let key = '';
  let active = false;
  const account = { accountId, childId, hasPin: false, guardianUnlockedUntil: null, email: 'qa@example.com' };
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init: RequestInit = {}) => {
    const path = String(input).startsWith(base + '/') ? String(input).slice(base.length) : 'invalid';
    requests.push({ path, init });
    if (init.method === 'GET') {
      if (path === '/auth/csrf') return json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' });
      if (path === '/auth/me') return calls(path).length > 1 && options.returning ? options.returning() : json({ data: account });
      if (path === home) return json({ data: createHomeFixture({
        childId, nickname: '하늘', activeConversationId: active ? conversationId : null,
      }) });
      if (path === audioPath) return new Response(new Uint8Array([1, 2]).buffer, {
        headers: { 'Content-Type': 'audio/mp4', 'Cache-Control': 'no-store' },
      });
      if (path === statusPath || (key && path === root + '/turn-requests/' + key)) {
        checks.push(path);
        return options.check?.(checks.length, key) ?? turn('PROCESSING', key);
      }
    }
    if (init.method === 'POST') {
      if (path === start) {
        active = true;
        const { serviceDate, serverTime: startedAt, closesAt: scheduledEndAt } = createHomeFixture().availability;
        return json({ data: { conversationId, status: 'ACTIVE', startedAt, serviceDate, scheduledEndAt } }, 201,
          { Location: '/api/v1' + root });
      }
      if (path === root + '/resume') return json({ data: {
        conversationId, serviceDate: createHomeFixture().availability.serviceDate,
        status: 'ACTIVE', processingTurnId: options.resumeProcessing ? turnId : null,
        turns: options.resumeProcessing ? [{ turnId, sequence: 1, status: 'PROCESSING' }] : [],
      } });
      if (path === upload) {
        key = String((init.body as FormData).get('clientRequestId'));
        return options.post?.() ?? accepted();
      }
      if (path === root + '/end') {
        active = false;
        return json({ data: { conversationId, status: 'ENDED', endedAt: '2026-12-29T12:01:00+09:00', summaryStatus: 'PENDING' } });
      }
    }
    unexpected.push(path);
    throw new Error('Unexpected request');
  });

  await render(<App />);
  await tap('진입');
  await tap('대화하기');
  expect(button(talk)).toBeEnabled();
  expect(screen.getByLabelText('도담이, 하늘아, 오늘 만나서 반가워!')).toBeVisible();
  return {
    calls, checks, change, record, stop,
    get file() { return file; },
    get key() { return key; },
    async send() {
      await tap(talk);
      const target = button(send);
      await fireEvent.press(target);
      await fireEvent.press(target);
    },
    verify(uploads = 1, recordings = 1) {
      expect(unexpected).toEqual([]);
      expect(calls(start)).toHaveLength(1);
      expect(calls(upload)).toHaveLength(uploads);
      expect(record).toHaveBeenCalledTimes(recordings);
      expect(stop).toHaveBeenCalledTimes(recordings);
      expect(mockApi.registerExampleHandlers).not.toHaveBeenCalled();
      expect(preview.previewReply).not.toHaveBeenCalled();
      expect(preview.greetingAsset).not.toHaveBeenCalled();
      expect(player.playGreeting).not.toHaveBeenCalled();
      expect(screen.queryByText(/토끼가 사는 집|토끼가 창밖/, hidden)).toBeNull();
      for (const { init } of requests) {
        expect(init).toMatchObject({ credentials: 'include', cache: 'no-store' });
        if (init.method === 'POST') expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe('fixture');
      }
      if (uploads) {
        expect(key).toMatch(/^[0-9a-f-]{36}$/i);
        const form = calls(upload)[0].init.body as FormData;
        expect(Array.from(form.keys())).toEqual(['audio', 'clientRequestId']);
        expect(form.get('audio')).toMatchObject({ name: 'voice.m4a', type: 'audio/mp4' });
      }
    },
  };
}

test('202 후 진행 중인 GET을 겹치지 않고 응답 완료 2초 뒤 조회해 답변을 한 번 재생하고 마친다', async () => {
  const held = pending();
  const api = await enter({ check: (i, key) => i === 1 ? held.promise : turn('SUCCEEDED', key) });
  await api.send();
  expect(button('생각하는 중')).toBeDisabled();
  await advance(999);
  expect(api.checks).toEqual([]);
  await advance(1);
  await advance(4100);
  expect(api.checks).toEqual([statusPath]);
  await held.finish(turn('PROCESSING', api.key));
  await advance(1999);
  expect(api.checks).toEqual([statusPath]);
  await advance(1);
  expect(api.checks).toEqual([statusPath, statusPath]);
  expect(screen.getByLabelText('아이, 무지개를 봤어.')).toBeVisible();
  await advance(699);
  expect(api.calls(audioPath)).toHaveLength(0);
  await advance(1);
  expect(screen.getByLabelText('도담이, 어떤 색이었어?')).toBeVisible();
  expect(api.calls(audioPath)).toHaveLength(1);
  expect(player.playReply).toHaveBeenCalledTimes(1);
  expect(api.file?.size).toBe(0);
  expect(button(talk)).toBeEnabled();
  await tap('이야기 마치기');
  await advance(300);
  await tap('마치고 홈으로');
  expect(button('대화하기')).toBeEnabled();
  expect(api.calls(root + '/end')).toHaveLength(1);
  expect(api.calls(root + '/end')[0].init.body).toBeUndefined();
  expect(api.calls(home)).toHaveLength(2);
  api.verify();
});

test.each(['응답 유실', '다른 발화의 주소'])('%s 뒤 첫 404는 파일과 키를 보존하고 동일 키로만 다시 확인한다', async reason => {
  const api = await enter({
    post: () => {
      if (reason === '응답 유실') throw new TypeError('offline');
      return accepted('/api/v1' + upload + '/' + requestId);
    },
    check: (i, key) => i === 1 ? error(404, 'RESOURCE_NOT_FOUND') : turn(i === 2 ? 'PROCESSING' : 'FAILED', key),
  });
  await api.send();
  const path = root + '/turn-requests/' + api.key;
  await advance(1000);
  expect(api.checks).toEqual([path]);
  expect(button('확인하는 중')).toBeDisabled();
  expect(await api.file?.bytes()).toEqual(voiceFileFixture());
  await advance(1999);
  expect(api.checks).toHaveLength(1);
  await advance(1);
  expect(api.checks).toEqual([path, path]);
  await advance(2000);
  expect(api.checks).toEqual([path, path, statusPath]);
  expect(button('다시 말하기')).toBeEnabled();
  expect(api.file?.size).toBe(0);
  expect(player.playReply).not.toHaveBeenCalled();
  api.verify();
});

test('202의 Retry-After가 첫 조회보다 길면 그 기한을 지키고 조회 401은 즉시 대화를 가린다', async () => {
  const api = await enter({
    post: () => {
      const response = accepted();
      response.headers.set('Retry-After', '4');
      return response;
    },
    check: () => error(401, 'AUTHENTICATION_REQUIRED'),
  });
  await api.send();
  await advance(3999);
  expect(api.checks).toEqual([]);
  await advance(1);
  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
  await advance(31000);
  expect(api.checks).toEqual([statusPath]);
  expect(api.file?.size).toBe(0);
  expect(player.playReply).not.toHaveBeenCalled();
  api.verify();
});

test.each(['429', '30초 상한'])('%s 뒤 직접 확인 한 번으로 GET만 한 건 허용하고 진행 중이어도 자동 반복하지 않는다', async reason => {
  const late = pending();
  const manual = pending();
  const api = await enter({ check: i => {
    if (i > 1) return manual.promise;
    return reason === '429' ? error(429, 'RATE_LIMITED', { 'Retry-After': '5' }) : late.promise;
  } });
  await api.send();
  await advance(1000);
  await advance(reason === '429' ? 4999 : 28999);
  if (reason === '429') expect(button(/초 후 다시 확인/)).toBeDisabled();
  else expect(button('생각하는 중')).toBeDisabled();
  await advance(1);
  expect(button('다시 확인')).toBeEnabled();
  await advance(31000);
  expect(api.checks).toEqual([statusPath]);
  const action = button('다시 확인');
  await fireEvent.press(action);
  await fireEvent.press(action);
  if (reason !== '429') await late.finish(turn('SUCCEEDED', api.key));
  expect(api.checks).toEqual([statusPath, statusPath]);
  await manual.finish(turn('PROCESSING', api.key));
  await advance(31000);
  expect(api.checks).toEqual([statusPath, statusPath]);
  expect(button('다시 확인')).toBeEnabled();
  expect(api.file?.size).toBeGreaterThan(0);
  expect(screen.queryByText('어떤 색이었어?', hidden)).toBeNull();
  expect(api.calls(audioPath)).toHaveLength(0);
  api.verify();
});

test.each(['202', '유실'])('%s 직후 앱 복귀 시 같은 계정과 대화를 확인하고 보류한 발화만 조회한다', async mode => {
  const auth = pending();
  const api = await enter({
    post: () => {
      if (mode === '유실') throw new TypeError('offline');
      return accepted();
    },
    returning: () => auth.promise,
    check: (_, key) => turn('SUCCEEDED', key),
  });
  await api.send();
  await api.change('background');
  await api.change('active');
  await advance(1600);
  expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
  expect(api.checks).toEqual([]);
  expect(api.calls(root + '/resume')).toHaveLength(0);
  await auth.finish(json({ data: { accountId, childId, email: 'qa@example.com', hasPin: false, guardianUnlockedUntil: null } }));
  await advance(2000);
  expect(api.calls(home)).toHaveLength(2);
  expect(api.calls(root + '/resume')).toHaveLength(1);
  expect(api.calls(root + '/resume')[0].init.body).toBeUndefined();
  expect(api.checks).toEqual([mode === '202' ? statusPath : root + '/turn-requests/' + api.key]);
  expect(screen.getByLabelText('도담이, 어떤 색이었어?')).toBeVisible();
  expect(player.playReply).toHaveBeenCalledTimes(1);
  api.verify();
});

test.each([true, false])('로컬 발화 없이 복귀하면 서버에 남은 처리 중 발화만 조회한다 · 처리 중 %s', async processing => {
  const api = await enter({
    resumeProcessing: processing,
    check: () => turn('SUCCEEDED', requestId),
  });
  await api.change('background');
  await api.change('active');
  expect(api.calls(root + '/resume')).toHaveLength(1);
  if (processing) expect(button('생각하는 중')).toBeDisabled();
  else expect(button(talk)).toBeEnabled();
  await advance(999);
  expect(api.checks).toEqual([]);
  await advance(1);
  expect(api.checks).toEqual(processing ? [statusPath] : []);
  await advance(31000);
  expect(api.checks).toHaveLength(processing ? 1 : 0);
  expect(player.playReply).toHaveBeenCalledTimes(processing ? 1 : 0);
  expect(button(talk)).toBeEnabled();
  api.verify(0, 0);
});

test.each(['계정 교체', '세션 만료', '자정'])('상태 조회 중 %s 이후 도착한 답변은 본문·음성을 모두 버린다', async reason => {
  const late = pending();
  if (reason === '자정') jest.setSystemTime(Date.parse('2026-12-29T23:59:55+09:00'));
  const api = await enter({
    check: () => late.promise,
    returning: () => reason === '세션 만료' ? error(401, 'AUTHENTICATION_REQUIRED')
      : json({ data: { accountId: requestId, childId, email: 'other@example.com', hasPin: false, guardianUnlockedUntil: null } }),
  });
  await api.send();
  await advance(1000);
  expect(api.checks).toEqual([statusPath]);
  if (reason === '자정') {
    await advance(4000);
    expect(screen.getByText('오늘 이야기는 여기까지예요')).toBeVisible();
  } else {
    await api.change('background');
    await api.change('active');
    if (reason === '세션 만료') expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
    else expect(button('이어하기')).toBeEnabled();
  }
  await late.finish(turn('SUCCEEDED', api.key));
  await advance(31000);
  expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
  expect(screen.queryByText('어떤 색이었어?', hidden)).toBeNull();
  expect(api.checks).toEqual([statusPath]);
  expect(api.calls(root + '/resume')).toHaveLength(0);
  expect(api.calls(audioPath)).toHaveLength(0);
  expect(player.playReply).not.toHaveBeenCalled();
  expect(api.file?.size).toBe(0);
  api.verify();
});

test('답변 재생 중 앱 이탈 시 즉시 재생을 중단하고 다른 계정으로 복귀한 뒤에도 이전 내용을 되살리지 않는다', async () => {
  const play = jest.mocked(player.playReply).mockImplementationOnce(async (_, controls) => {
    controls.playing(true);
    return new Promise<'cancelled'>(resolve => {
      controls.signal.addEventListener('abort', () => resolve('cancelled'), { once: true });
    });
  });
  const api = await enter({
    check: (_, key) => turn('SUCCEEDED', key),
    returning: () => json({ data: {
      accountId: requestId, childId, email: 'other@example.com', hasPin: false, guardianUnlockedUntil: null,
    } }),
  });
  await api.send();
  await advance(1700);
  expect(button('도담이가 말해요')).toBeDisabled();
  const controls = play.mock.calls[0][1];
  expect(controls.signal.aborted).toBe(false);
  await api.change('background');
  expect(controls.signal.aborted).toBe(true);
  expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
  await api.change('active');
  expect(button('이어하기')).toBeEnabled();
  await act(() => controls.playing(true));
  await advance(31000);
  expect(screen.queryByText('어떤 색이었어?', hidden)).toBeNull();
  expect(screen.queryByText('도담이가 말해요', hidden)).toBeNull();
  expect(api.calls(root + '/resume')).toHaveLength(0);
  expect(api.checks).toEqual([statusPath]);
  expect(api.calls(audioPath)).toHaveLength(1);
  expect(play).toHaveBeenCalledTimes(1);
  api.verify();
});

const limit = 10 * 1024 * 1024;
test.each([
  { size: limit - 1, duration: 29999, sent: true },
  { size: limit, duration: 30000, sent: true },
  { size: limit + 1, duration: 30000, sent: false },
  { size: 149, duration: 30001, sent: false },
])('$size 바이트 · $duration ms 파일의 로컬 차단과 413 거절을 구분한다', async ({ size, duration, sent }) => {
  const api = await enter({ size, duration, post: () => error(413, 'AUDIO_TOO_LARGE') });
  await api.send();
  expect(screen.getByText(duration > 30000 ? '이야기가 너무 길어요' : '녹음 파일이 너무 커요')).toBeVisible();
  await advance(31000);
  expect(api.checks).toEqual([]);
  if (sent) {
    const form = api.calls(upload)[0].init.body as FormData;
    expect((form.get('audio') as Blob).size).toBe(size);
    expect(api.file?.size).toBe(0);
  }
  api.verify(sent ? 1 : 0);
});

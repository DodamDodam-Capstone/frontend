import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../../api/client';
import { createHomeFixture } from '../../home/homeFixture';
import { createEntryController } from '../../navigation/entryController';
import { createConversationController } from '../conversationController';
import { createVoiceFile } from '../voiceFile';
import { voiceFileFixture } from '../voiceFileFixture';
import { createVoiceRecorder } from '../voiceRecorder';
import { audioPath } from './replyData';
import * as player from './replyPlayer';

jest.mock('../../onboarding/microphonePermission', () => ({ getMicrophonePermission: async () => 'granted' }));
jest.mock('../voiceRecorder', () => ({ createVoiceRecorder: jest.fn() }));

const startedAt = '2026-12-21T12:00:00+09:00';
const home = createHomeFixture({ serverTime: startedAt });
const { childId } = home.child;
const { serviceDate, closesAt: scheduledEndAt } = home.availability;
const conversationId = '33333333-3333-4333-8333-333333333333';
const turnId = '44444444-4444-4444-8444-444444444444';
const clientRequestId = '55555555-5555-4555-8555-555555555555';
const owner = { childId, conversationId, turnId, clientRequestId };
const turn = { turnId, sequence: 1, status: 'SUCCEEDED', childTextVisibility: 'OMITTED', replyTextVisibility: 'VISIBLE', replyText: '답변' };
const pair = { ...turn, childTextVisibility: 'VISIBLE', childText: '내 이야기' };
const audio = { url: '/api/v1' + audioPath(owner, turnId), contentType: 'audio/wav',
  expiresAt: new Date(Date.parse(startedAt) + 1000).toISOString() };

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

function bytes() {
  return new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': 'audio/wav' } });
}

async function setup(response: Response | Promise<Response>, processing = false, upload?: ApiFetch, greetingAudio = false) {
  let accountId = clientRequestId;
  const fetchImpl = jest.fn<ApiFetch>(async (url, init) => {
    if (url.endsWith('/turns') && upload) return upload(url, init);
    if (url.endsWith('/auth/csrf')) return json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' });
    if (url.endsWith('/auth/me')) return json({ data: {
      accountId, childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false,
    } });
    if (url.endsWith('/audio')) return response;
    return json({ data: { serviceDate, startedAt, scheduledEndAt, conversationId, status: 'ACTIVE',
      processingTurnId: processing ? turnId : null,
      turns: processing ? [{ ...turn, status: 'PROCESSING', replyText: '이전 내용' }] : [] } }, processing ? 200 : 201);
  });
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!result.ok) throw Error();
  const client = result.value;
  const entry = createEntryController(client, () => 0);
  await entry.start();
  const route = entry.getSnapshot();
  if (route.kind !== 'route') throw Error();
  const scope = entry.getConversationScope(route.visit, childId, serviceDate);
  if (!scope) throw Error();
  const onHome = jest.fn();
  const flow = createConversationController({
    client, greetingAudio, home: { ...home, activeConversationId: processing ? conversationId : null }, scope, deadline: 60000,
    current: () => entry.isHomeVisitCurrent(route.visit), onHome, rememberHomeRetry: jest.fn(),
    receiveProtectedAuthResult: entry.receiveProtectedAuthResult,
  });
  await flow.begin();
  if (!greetingAudio) flow.panelReady();
  const play = jest.spyOn(player, 'playReply').mockResolvedValue('finished');
  const audioCalls = () => fetchImpl.mock.calls.filter(([url]) => url.endsWith('/audio'));
  const replace = async () => { entry.suspend(); accountId = turnId; await entry.resume(); };
  return { flow, entry, play, onHome, audioCalls, replace };
}

beforeEach(() => { jest.useFakeTimers({ now: Date.parse(startedAt) }); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it('진입 전과 공통 인사 중 직접 마이크를 호출해도 녹음할 수 없고 계정 교체 후 늦은 신호를 무시한다', async () => {
  jest.mocked(createVoiceRecorder).mockClear();
  let finish!: () => void;
  const greet = jest.spyOn(player, 'playGreeting').mockImplementation(() => new Promise(resolve => {
    finish = () => resolve('finished');
  }));
  const { flow, entry, audioCalls, replace } = await setup(bytes(), false, undefined, true);
  const state = flow.getSnapshot();
  if (state.phase !== 'active' || !state.voice) throw Error('missing active voice');
  expect(state.canInput).toBe(false);
  state.voice.onPress();
  expect(greet).not.toHaveBeenCalled();
  flow.panelReady();
  flow.panelReady();
  expect(greet).toHaveBeenCalledTimes(1);
  const [controls] = greet.mock.calls[0];
  controls.playing(true);
  state.voice.onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()).toMatchObject({ canInput: false, turns: [], reply: { phase: 'playing' } });
  expect(createVoiceRecorder).not.toHaveBeenCalled();
  expect(flow.beginReply(owner)).toBeUndefined();
  await replace();
  expect(controls.signal.aborted).toBe(true);
  controls.playing(true);
  state.voice.onPress();
  finish();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home' });
  expect(createVoiceRecorder).not.toHaveBeenCalled();
  expect(audioCalls()).toHaveLength(0);
  entry.stop();
});

it.each(['expiry', 'inactive', 'account'])('401 본문 판독 중 %s에도 이전 대화를 가리고 같은 계정의 만료만 처리한다', async reason => {
  const response = json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'fixture', requestId: turnId } }, 401);
  const copy = response.clone();
  const body = await response.clone().text();
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  jest.spyOn(copy, 'text').mockImplementation(async () => { await wait; return body; });
  jest.spyOn(response, 'clone').mockReturnValue(copy);
  const { flow, entry, play, onHome, replace } = await setup(response);
  const pending = flow.beginReply(owner)!({ turn, audio });
  await jest.advanceTimersByTimeAsync(0);
  expect(copy.text).toHaveBeenCalledTimes(1);
  if (reason === 'inactive') { flow.setInactive(true); flow.setInactive(false); }
  if (reason === 'account') await replace();
  await jest.advanceTimersByTimeAsync(1001);
  expect(flow.getSnapshot().phase).toBe(reason === 'account' ? 'stopped' : 'checking');
  expect(flow.getSnapshot()).not.toHaveProperty('turns');
  release();
  await pending;
  expect(flow.getSnapshot().phase).toBe('stopped');
  if (reason === 'account') expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/home' });
  else expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  expect(onHome).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

it('발화가 교체되거나 같은 결과가 중복 도착해도 한 번만 재생하고 입력을 복원한다', async () => {
  const { flow, entry, audioCalls, play } = await setup(bytes());
  const stale = flow.beginReply({ ...owner, clientRequestId: turnId })!;
  const receive = flow.beginReply(owner)!;
  await stale({ turn, audio });
  await receive({ turn: { ...turn, turnId: childId }, audio });
  expect(audioCalls()).toHaveLength(0);
  const operation = receive({ turn, audio });
  expect(flow.getSnapshot()).toMatchObject({ canInput: false, reply: { phase: 'loading' } });
  expect(flow.beginReply({ ...owner, clientRequestId: turnId })).toBeUndefined();
  await Promise.all([operation, receive({ turn, audio })]);
  expect(flow.beginReply(owner)).toBeUndefined();
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { phase: 'done' } });
  expect(audioCalls()).toHaveLength(1);
  expect(play).toHaveBeenCalledTimes(1);
  entry.stop();
});

it('복원한 처리 중 발화는 같은 ID와 순서일 때만 교체하며 생략된 이전 답변을 제거한다', async () => {
  const { flow, entry, play } = await setup(bytes(), true);
  expect(flow.beginReply({ ...owner, turnId: childId })).toBeUndefined();
  const receive = flow.beginReply({ childId, conversationId, turnId })!;
  await receive({ turn: { ...turn, sequence: 2 }, audio });
  expect(flow.getSnapshot()).toMatchObject({ processingTurnId: turnId, canInput: false });
  await receive({ turn: { ...turn, replyTextVisibility: 'OMITTED' }, audio: null });
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, processingTurnId: null, turns: [{ messages: [] }] });
  expect(JSON.stringify(flow.getSnapshot())).not.toContain('이전 내용');
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

it.each(['exit', 'account', 'expiry', 'inactive'])('%s 뒤 도착한 본문은 폐기되고 재생하지 않는다', async reason => {
  const response = bytes();
  let release!: (value: ArrayBuffer) => void;
  const read = jest.spyOn(response, 'arrayBuffer').mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const { flow, entry, play, replace } = await setup(response);
  const pending = flow.beginReply(owner)!({ turn, audio });
  await jest.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  if (reason === 'exit') flow.exit();
  if (reason === 'account') await replace();
  if (reason === 'expiry') await jest.advanceTimersByTimeAsync(1001);
  if (reason === 'inactive') { flow.setInactive(true); flow.setInactive(false); }
  if (reason === 'expiry' || reason === 'inactive') {
    // GET 본문만 기다리던 경우 해제할 플레이어가 없다. 응답이 오지 않아도 녹음을 허용한다.
    expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { phase: 'done' } });
  }
  const content = new Uint8Array([1]);
  release(content.buffer);
  await pending;
  expect(content[0]).toBe(0);
  expect(play).not.toHaveBeenCalled();
  if (reason === 'expiry') expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { notice: '지금은 소리를 들을 수 없어. 글로 읽어 줘.' } });
  if (reason === 'account' || reason === 'exit') expect(flow.getSnapshot().phase).toBe('stopped');
  entry.stop();
});

it('디코딩 실패 시 허용된 글이 없으면 읽기 지시를 하지 않는다', async () => {
  const { flow, entry, play } = await setup(bytes());
  play.mockResolvedValue('failed');
  await flow.beginReply(owner)!({ turn: { ...turn, replyTextVisibility: 'OMITTED' }, audio });
  expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { notice: '지금은 소리를 들을 수 없어.' } });
  entry.stop();
});

it.each(['CONVERSATION_CLOSING', 'CONVERSATION_ENDED'])('409 %s 본문 대기 중 비활성 복귀해도 이전 대화를 복원하지 않는다', async code => {
  const response = json({ error: { code, message: 'fixture', requestId: turnId } }, 409);
  const body = await response.clone().text();
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  jest.spyOn(response, 'text').mockImplementation(async () => { await wait; return body; });
  const { flow, entry, play, onHome } = await setup(response);
  const pending = flow.beginReply(owner)!({ turn, audio });
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
  flow.setInactive(true);
  flow.setInactive(false);
  await jest.advanceTimersByTimeAsync(1001);
  expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
  release();
  await pending;
  expect(flow.getSnapshot()).toEqual({ phase: 'stopped', status: code === 'CONVERSATION_CLOSING' ? 'CLOSING' : 'ENDED' });
  expect(onHome).toHaveBeenCalledTimes(1);
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

it.each([401, 403, 409])('%i 오류 형식이 잘못되어도 내용을 다시 열지 않는다', async status => {
  const { flow, entry, play, onHome } = await setup(new Response('invalid', { status }));
  await flow.beginReply(owner)!({ turn, audio });
  expect(flow.getSnapshot().phase).toBe('stopped');
  expect(onHome).toHaveBeenCalledTimes(1);
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

async function uploadThroughController(status: number, extra: Record<string, unknown> = {}, response = bytes()) {
  const file = createVoiceFile(voiceFileFixture());
  const recorder = { start: jest.fn<ReturnType<typeof createVoiceRecorder>['start']>().mockResolvedValue(undefined),
    stop: jest.fn(async () => ({ file, automatic: false })), discard: jest.fn() };
  jest.mocked(createVoiceRecorder).mockReturnValue(recorder);
  const post = jest.fn<ApiFetch>(async (_, init) => {
    const key = (init.body as FormData).getAll('clientRequestId')[0];
    return json({ data: { childId, conversationId, clientRequestId: key, turn, audio, ...extra } }, status);
  });
  const api = await setup(response, false, post);
  let complete!: () => void;
  api.play.mockImplementation((_, controls) => new Promise(resolve => {
    complete = () => resolve('finished');
    controls.signal.addEventListener('abort', () => resolve('cancelled'));
  }));
  const read = () => {
    const state = api.flow.getSnapshot();
    if (state.phase !== 'active' || !state.voice) throw Error('missing active voice');
    return state;
  };
  const events: string[] = [];
  api.flow.subscribe(() => {
    const state = api.flow.getSnapshot();
    if (state.phase === 'active') events.push(state.canInput ? 'enabled' : state.reply?.phase ?? state.voice!.phase);
  });
  read().voice!.onPress();
  await jest.advanceTimersByTimeAsync(0);
  read().voice!.onPress();
  await jest.advanceTimersByTimeAsync(0);
  return { ...api, file, recorder, read, events, post, finish: () => complete() };
}

it.each([200, 201])('전송 %i의 두 문장을 700ms 간격으로 표시하고 답변을 공개한 뒤에만 음성을 한 번 요청한다', async status => {
  const api = await uploadThroughController(status, { turn: pair });
  expect(api.file.size).toBe(0);
  expect(api.read()).toMatchObject({ awaitingReply: true, transcribing: false, canInput: false,
    turns: [{ messages: [{ role: 'child', text: '내 이야기' }] }] });
  const mic = api.read().voice!;
  mic.onPress();
  await jest.advanceTimersByTimeAsync(699);
  expect(api.read().turns[0].messages).toHaveLength(1);
  expect(api.recorder.start).toHaveBeenCalledTimes(1);
  expect(api.audioCalls()).toHaveLength(0);
  expect(api.play).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(api.read().awaitingReply).toBeFalsy();
  expect(api.read()).toMatchObject({ canInput: false, turns: [{ messages: [
    { role: 'child', text: '내 이야기' }, { role: 'dodam', text: '답변' },
  ] }] });
  expect(api.audioCalls()).toHaveLength(1);
  expect(api.play).toHaveBeenCalledTimes(1);
  api.finish();
  await jest.advanceTimersByTimeAsync(0);
  expect(api.read().canInput).toBe(true);
  expect(api.post).toHaveBeenCalledTimes(1);
  api.entry.stop();
});

it.each(['음성 없음', '대기 중 음성 만료'])('%s에도 문장은 순서대로 남고 음성 조회 없이 입력을 허용한다', async reason => {
  const api = await uploadThroughController(201, {
    turn: { ...pair, childTextVisibility: 'REDACTED', childText: '대체문' },
    audio: reason === '음성 없음' ? null : { ...audio, expiresAt: new Date(Date.now() + 500).toISOString() },
  });
  await jest.advanceTimersByTimeAsync(699);
  expect(api.read()).toMatchObject({ canInput: false, turns: [{ messages: [{ role: 'child', text: '대체문' }] }] });
  await jest.advanceTimersByTimeAsync(1);
  expect(api.read()).toMatchObject({ canInput: true, reply: { phase: 'done' },
    turns: [{ messages: [{ role: 'child', text: '대체문' }, { role: 'dodam', text: '답변' }] }] });
  expect(api.read().reply?.notice).toBe(reason === '음성 없음' ? undefined : '지금은 소리를 들을 수 없어. 글로 읽어 줘.');
  expect(api.audioCalls()).toHaveLength(0);
  expect(api.play).not.toHaveBeenCalled();
  api.entry.stop();
});

it.each(['홈', '계정 교체', '제어 센터', '기한 종료'])('아이 문장 표시 후 %s에서는 늦은 음성과 중복 표시를 취소한다', async reason => {
  const { flow, entry, audioCalls, play, replace } = await setup(bytes());
  if (reason === '기한 종료') await jest.advanceTimersByTimeAsync(59500);
  const receive = flow.beginReply(owner)!;
  const data = { turn: pair, audio: { ...audio, expiresAt: new Date(Date.now() + 5000).toISOString() } };
  const operation = receive(data);
  await receive(data);
  await jest.advanceTimersByTimeAsync(300);
  expect(flow.getSnapshot()).toMatchObject({ awaitingReply: true, canInput: false });
  if (reason === '홈') flow.exit();
  if (reason === '계정 교체') await replace();
  if (reason === '제어 센터') { flow.setInactive(true); flow.setInactive(false); }
  await jest.advanceTimersByTimeAsync(1000);
  await operation;
  if (reason === '제어 센터') {
    expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { phase: 'done' },
      turns: [{ messages: [{ role: 'child' }, { role: 'dodam' }] }] });
    expect(flow.beginReply(owner)).toBeUndefined();
  } else if (reason === '기한 종료') {
    // 자정에는 대화 내용과 후속 수신을 폐기하고 홈 이동 전까지 종료 안내만 유지한다.
    expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
    expect(flow.end.getSnapshot().phase).toBe('midnight');
    expect(flow.signal.aborted).toBe(true);
    expect(flow.beginReply(owner)).toBeUndefined();
  } else expect(flow.getSnapshot().phase).toBe('stopped');
  expect(audioCalls()).toHaveLength(0);
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

it.each([200, 201])('실제 전송 경로 %i는 녹음 정리 직후 입력을 열지 않고 인증 GET 한 번과 재생으로 연결한다', async status => {
  const api = await uploadThroughController(status);
  expect(api.events).toEqual(['preparing', 'recording', 'stopping', 'sending', 'loading']);
  expect(api.file.size).toBe(0);
  expect(api.audioCalls()).toHaveLength(1);
  expect(api.audioCalls()[0][1]).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store' });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.play).toHaveBeenCalledTimes(1);
  const mic = api.read().voice!;
  mic.onPress();
  api.play.mock.calls[0][1].playing(true);
  mic.onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(api.recorder.start).toHaveBeenCalledTimes(1);
  expect(api.read()).toMatchObject({ canInput: false, reply: { phase: 'playing' },
    turns: [{ turnId, sequence: 1, messages: [{ role: 'dodam', text: '답변' }] }] });
  api.finish();
  await jest.advanceTimersByTimeAsync(0);
  expect(api.read().canInput).toBe(true);
  expect(api.events).toEqual(['preparing', 'recording', 'stopping', 'sending', 'loading', 'playing', 'enabled']);
  api.entry.stop();
});

it.each([{ clientRequestId: turnId }, { childId: turnId }, { conversationId: turnId }, { turnId: childId },
  { turn: { ...turn, sequence: -1 } }])('다른 요청이거나 발화 순서가 부정확한 결과 %j는 표시·재생 없이 보류한다', async extra => {
  const api = await uploadThroughController(201, extra);
  expect(api.read()).toMatchObject({ canInput: false, voice: { phase: 'pending' }, turns: [] });
  expect(api.audioCalls()).toHaveLength(0);
  expect(api.play).not.toHaveBeenCalled();
  expect(api.file.size).toBeGreaterThan(0);
  api.entry.stop();
  expect(api.file.size).toBe(0);
});

it('전송 후 재생 중 계정이 바뀌면 마이크와 늦은 재생 이벤트 모두 폐기한다', async () => {
  const api = await uploadThroughController(201);
  const mic = api.read().voice!;
  const controls = api.play.mock.calls[0][1];
  controls.playing(true);
  await api.replace();
  expect(controls.signal.aborted).toBe(true);
  controls.playing(true);
  mic.onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(api.flow.getSnapshot()).toEqual({ phase: 'stopped', status: undefined });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.recorder.start).toHaveBeenCalledTimes(1);
  api.entry.stop();
});

it('전송한 발화의 음성 GET 401에서 원본과 이전 대화를 지우고 로그인 화면으로 이동한다', async () => {
  const api = await uploadThroughController(201, {}, json({ error: {
    code: 'AUTHENTICATION_REQUIRED', message: 'fixture', requestId: turnId,
  } }, 401));
  expect(api.file.size).toBe(0);
  expect(api.flow.getSnapshot().phase).toBe('stopped');
  expect(api.entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  expect(api.play).not.toHaveBeenCalled();
  api.entry.stop();
});

it('접근 차단 헤더 이후 본문을 기다리던 중 앱을 떠나도 자동 복원 대상을 남기지 않는다', async () => {
  const response = json({ error: { code: 'CONVERSATION_ENDED', message: 'fixture', requestId: turnId } }, 409);
  const body = await response.clone().text();
  let release!: () => void;
  jest.spyOn(response, 'text').mockImplementation(() => new Promise(resolve => { release = () => resolve(body); }));
  const { flow, entry, play } = await setup(response);
  flow.panelReady();
  const pending = flow.beginReply(owner)!({ turn, audio });
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()).toEqual({ phase: 'checking' });
  entry.suspend();
  await entry.resume();
  release();
  await pending;
  const route = entry.getSnapshot();
  if (route.kind !== 'route') throw Error('missing route');
  expect(entry.takeConversationReturn(route.visit)).toBeUndefined();
  expect(play).not.toHaveBeenCalled();
  entry.stop();
});

it.each(['인사', '답변', '만료', '계정 교체'])('%s 중단 후 정리 전에 이전 마이크 콜백을 직접 호출해도 녹음되지 않는다', async reason => {
  const recorder = { start: jest.fn<ReturnType<typeof createVoiceRecorder>['start']>().mockResolvedValue(undefined),
    stop: jest.fn<ReturnType<typeof createVoiceRecorder>['stop']>(), discard: jest.fn() };
  jest.mocked(createVoiceRecorder).mockReturnValue(recorder);
  const { flow, play, entry, replace } = await setup(bytes(), false, undefined, reason === '인사');
  const state = flow.getSnapshot();
  if (state.phase !== 'active' || !state.voice) throw Error('missing active voice');
  const mic = state.voice;
  let release!: () => void;
  const wait = new Promise<'cancelled'>(resolve => { release = () => resolve('cancelled'); });
  const greet = jest.spyOn(player, 'playGreeting').mockReturnValue(wait);
  play.mockReturnValue(wait);
  if (reason === '인사') flow.panelReady();
  else void flow.beginReply(owner)!({ turn, audio });
  await jest.advanceTimersByTimeAsync(0);
  const controls = reason === '인사' ? greet.mock.calls[0][0] : play.mock.calls[0][1];
  controls.playing(true);
  const enabled = jest.fn();
  flow.subscribe(() => {
    const next = flow.getSnapshot();
    if (next.phase === 'active' && next.canInput) enabled();
  });
  if (reason === '만료') await jest.advanceTimersByTimeAsync(1001);
  for (let i = 0; i < 2; i++) {
    flow.setInactive(true);
    flow.setInactive(false);
    mic.onPress();
    mic.onPress();
    await jest.advanceTimersByTimeAsync(0);
    controls.playing(true);
  }
  await jest.advanceTimersByTimeAsync(0);
  expect(controls.signal.aborted).toBe(true);
  expect(recorder.start).not.toHaveBeenCalled();
  expect(enabled).not.toHaveBeenCalled();
  expect(flow.getSnapshot()).toMatchObject({ canInput: false, reply: { phase: 'loading' } });
  if (reason === '계정 교체') await replace();
  release();
  await jest.advanceTimersByTimeAsync(0);
  controls.playing(true);
  if (reason === '계정 교체') {
    expect(flow.getSnapshot().phase).toBe('stopped');
    expect(enabled).not.toHaveBeenCalled();
  } else {
    expect(enabled).toHaveBeenCalledTimes(1);
    expect(flow.getSnapshot()).toMatchObject({ canInput: true, reply: { phase: 'done' } });
    if (reason === '만료') expect(flow.getSnapshot()).toMatchObject({ reply: { notice: '지금은 소리를 들을 수 없어. 글로 읽어 줘.' } });
    mic.onPress();
    await jest.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalledTimes(1);
  }
  entry.stop();
});

it.each(['계속', '비활성', '교체'])('이전 화면 정리 중 새 인사는 대기하고 %s 상태에서 현재 방문만 처리한다', async reason => {
  let release!: () => void;
  const wait = new Promise<'cancelled'>(resolve => { release = () => resolve('cancelled'); });
  const greet = jest.spyOn(player, 'playGreeting').mockReturnValueOnce(wait).mockResolvedValue('finished');
  const first = await setup(bytes(), false, undefined, true);
  first.flow.panelReady();
  const [stale] = greet.mock.calls[0];
  stale.playing(true);
  first.flow.exit();
  first.entry.stop();
  const next = await setup(bytes(), false, undefined, true);
  next.flow.panelReady();
  expect(stale.signal.aborted).toBe(true);
  expect(greet).toHaveBeenCalledTimes(1);
  expect(next.flow.getSnapshot()).toMatchObject({ canInput: false, reply: { phase: 'loading' } });
  if (reason === '비활성') {
    next.flow.setInactive(true);
    next.flow.setInactive(false);
  }
  if (reason === '교체') await next.replace();
  release();
  await jest.advanceTimersByTimeAsync(0);
  stale.playing(true);
  expect(first.flow.getSnapshot().phase).toBe('stopped');
  expect(greet).toHaveBeenCalledTimes(reason === '계속' ? 2 : 1);
  if (reason === '교체') expect(next.flow.getSnapshot().phase).toBe('stopped');
  else expect(next.flow.getSnapshot()).toMatchObject({ phase: 'active', canInput: true, turns: [] });
  next.entry.stop();
});

import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { Platform } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { createHomeFixture } from '../home/homeFixture';
import { createEntryController } from '../navigation/entryController';
import { getMicrophonePermission, requestMicrophonePermission } from '../onboarding/microphonePermission';
import { createConversationController } from './conversationController';
import { checkPendingVoicePermission, clearVoice, createVoiceController, reconcileVoice, type VoiceHandoff, type VoiceScope } from './voiceController';
import { createVoiceFile, VoiceFileError } from './voiceFile';
import { voiceFileFixture } from './voiceFileFixture';
import { createVoiceRecorder } from './voiceRecorder';
import type { VoiceControls } from './voiceTypes';

jest.mock('../onboarding/microphonePermission', () => ({ getMicrophonePermission: jest.fn(), requestMicrophonePermission: jest.fn() }));
jest.mock('./voiceRecorder', () => ({ createVoiceRecorder: jest.fn() }));

const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const childId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const turnId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const statusUrl = '/api/v1/children/' + childId + '/conversations/' + conversationId + '/turns/' + turnId;
const csrf = { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' };

function json(data: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function setup(handler: ApiFetch, issue: () => Promise<Response> = async () => json(csrf)) {
  const file = createVoiceFile(voiceFileFixture());
  const recorder = { start: jest.fn<ReturnType<typeof createVoiceRecorder>['start']>().mockResolvedValue(undefined),
    stop: jest.fn(async () => ({ file, automatic: false })), discard: jest.fn() };
  jest.mocked(createVoiceRecorder).mockReturnValue(recorder);
  const post = jest.fn(handler);
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' },
    { fetchImpl: async (url, init) => url.endsWith('/auth/csrf') ? issue() : post(url, init) });
  if (!result.ok) throw Error('config');
  const scope: VoiceScope = { conversationId };
  let state!: VoiceControls;
  const publish = jest.fn((next: VoiceControls) => { state = next; });
  const receiveTurn = jest.fn<(handoff: VoiceHandoff) => void>();
  const options = {
    scope, childId, client: result.value, current: jest.fn(() => true), deadline: 5000,
    close: jest.fn(), receiveProtectedAuthResult: async () => false,
    receiveTurn, publish,
  };
  const voice = createVoiceController(options);
  voice.begin();
  async function record() {
    const press = state.onPress;
    press();
    press();
    await jest.advanceTimersByTimeAsync(0);
    expect(state.phase).toBe('recording');
    const finish = state.onPress;
    press();
    finish();
    finish();
    await jest.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalledTimes(1);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
  }
  return { options, voice, receiveTurn, scope, file, post, recorder, record, state: () => state };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(getMicrophonePermission).mockResolvedValue('granted');
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); jest.resetAllMocks(); });

it('녹음 중에만 레벨을 구독하고 해제·이탈·재녹음 뒤 이전 녹음의 이벤트를 버린다', async () => {
  const flow = setup(async () => json({}));
  expect(flow.state().subscribeMetering).toBeUndefined();
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  const receive = jest.fn();
  const first = flow.state().subscribeMetering!;
  const emit = jest.mocked(createVoiceRecorder).mock.calls[0][0]!;
  const remove = first(receive);
  emit(-32);
  remove();
  emit(-29);
  first(receive);
  flow.voice.setInactive(true);
  emit(-22);
  expect(flow.state().subscribeMetering).toBeUndefined();
  flow.voice.setInactive(false);
  flow.state().onDismiss();
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  const next = jest.fn();
  flow.state().subscribeMetering!(next);
  first(receive);
  emit(-28);
  const emitNext = jest.mocked(createVoiceRecorder).mock.calls[1][0]!;
  emitNext(-17);
  flow.voice.openEndPrompt();
  emitNext(-19);
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.state().phase).toBe('ready');
  expect(flow.state().subscribeMetering).toBeUndefined();
  expect(receive.mock.calls).toEqual([[-32]]);
  expect(next.mock.calls).toEqual([[-17]]);
  flow.voice.stop();
});

it.each(['녹음 중', '멈추고 보내기 직후', '자동 정지 직후'])('마치기 취소 후 보관한 파일은 직접 보내야 한다 · %s', async timing => {
  const flow = setup(async () => json({ data: { turn: { turnId, status: 'SUCCEEDED' } } }, 201));
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  const finish = flow.state().onPress;
  const autoStop = flow.recorder.start.mock.calls[0][1];
  if (timing === '멈추고 보내기 직후') finish();
  if (timing === '자동 정지 직후') autoStop(false);
  flow.voice.openEndPrompt();
  expect(flow.recorder.stop).toHaveBeenCalledTimes(1);
  flow.voice.openEndPrompt();
  autoStop(false);
  finish();
  // 정지 완료보다 취소가 빨라도 이전의 ‘멈추고 보내기’ 요청이 되살아나지 않는다.
  if (timing === '멈추고 보내기 직후') flow.voice.cancelEndPrompt();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.state().phase).toBe('ready');
  if (timing !== '멈추고 보내기 직후') flow.state().onPress();
  flow.voice.cancelEndPrompt();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).not.toHaveBeenCalled();
  expect(flow.recorder.stop).toHaveBeenCalledTimes(1);
  expect(await flow.file.bytes()).toEqual(voiceFileFixture());
  const send = flow.state().onPress;
  send();
  send();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).toHaveBeenCalledTimes(1);
  expect(flow.receiveTurn.mock.calls[0][0].upload.file).toBe(flow.file);
  expect(flow.file.size).toBe(0);
});

it.each(['정지 중', '정지 완료'])('마치기를 확정하면 %s 원본을 폐기하고 뒤늦은 결과를 무시한다', async timing => {
  const flow = setup(async () => json({}));
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  flow.voice.openEndPrompt();
  if (timing === '정지 완료') await jest.advanceTimersByTimeAsync(0);
  flow.voice.stop();
  clearVoice(flow.scope);
  flow.options.publish.mockClear();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.file.size).toBe(0);
  expect(flow.post).not.toHaveBeenCalled();
  expect(flow.options.publish).not.toHaveBeenCalled();
});

it('마치기로 정지한 녹음이 유효하지 않으면 오류를 유지하고 다시 녹음해야 한다', async () => {
  const flow = setup(async () => json({}));
  flow.recorder.stop.mockRejectedValueOnce(new VoiceFileError('tooLong'));
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  flow.voice.openEndPrompt();
  await jest.advanceTimersByTimeAsync(0);
  flow.state().onDismiss();
  flow.voice.cancelEndPrompt();
  expect(flow.state()).toMatchObject({ phase: 'idle', dialog: 'tooLong' });
  expect(flow.recorder.discard).toHaveBeenCalledTimes(1);
  expect(flow.post).not.toHaveBeenCalled();
});

it.each(['권한 조회', '기기 준비'])('마치기를 취소해도 %s 결과로 녹음을 시작하지 않는다', async timing => {
  const flow = setup(async () => json({}));
  flow.state().onPress();
  if (timing === '기기 준비') await Promise.resolve();
  flow.voice.openEndPrompt();
  flow.state().onPress();
  flow.voice.cancelEndPrompt();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.state().phase).toBe('idle');
  expect(flow.recorder.start).toHaveBeenCalledTimes(timing === '권한 조회' ? 0 : 1);
  if (timing === '기기 준비') expect(flow.recorder.discard).toHaveBeenCalledTimes(1);
  expect(flow.post).not.toHaveBeenCalled();
});

it('마치기 확인 중에는 마이크 권한을 요청하지 않고 늦은 허용으로도 녹음을 시작하지 않는다', async () => {
  const flow = setup(async () => json({}));
  jest.mocked(getMicrophonePermission).mockResolvedValueOnce('requestable');
  jest.mocked(requestMicrophonePermission).mockResolvedValueOnce('granted');
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  flow.voice.openEndPrompt();
  flow.state().onConfirm();
  expect(requestMicrophonePermission).not.toHaveBeenCalled();
  flow.voice.cancelEndPrompt();
  flow.state().onConfirm();
  flow.voice.openEndPrompt();
  await jest.advanceTimersByTimeAsync(0);
  flow.voice.cancelEndPrompt();
  expect(requestMicrophonePermission).toHaveBeenCalledTimes(1);
  expect(flow.state().phase).toBe('idle');
  expect(createVoiceRecorder).not.toHaveBeenCalled();
  expect(flow.post).not.toHaveBeenCalled();
});

it.each(['권한 조회', 'CSRF 준비'])('발화 전송 직전 %s 중 마치기를 취소하면 다시 누르기 전까지 보내지 않는다', async timing => {
  let grant!: () => void;
  const wait = new Promise<void>(resolve => { grant = resolve; });
  const flow = setup(async () => json({}), async () => { await wait; return json(csrf); });
  if (timing === '권한 조회') {
    jest.mocked(getMicrophonePermission).mockResolvedValueOnce('granted')
      .mockImplementationOnce(async () => { await wait; return 'granted'; });
  }
  await flow.record();
  expect(flow.state().phase).toBe('sending');
  flow.voice.openEndPrompt();
  flow.voice.cancelEndPrompt();
  grant();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.state().phase).toBe('ready');
  expect(flow.post).not.toHaveBeenCalled();
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).toHaveBeenCalledTimes(1);
  flow.voice.stop();
  clearVoice(flow.scope);
});

it('이미 보낸 발화는 마치기 취소 후에도 중복 전송하지 않고 확인을 기다린다', async () => {
  let accept!: (response: Response) => void;
  const flow = setup(() => new Promise(resolve => { accept = resolve; }));
  await flow.record();
  const upload = flow.scope.pending?.upload;
  expect(upload).toBeDefined();
  flow.voice.openEndPrompt();
  flow.voice.cancelEndPrompt();
  flow.state().onPress();
  accept(json({ data: { turnId, status: 'PROCESSING', statusUrl } }, 202));
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).toHaveBeenCalledTimes(1);
  expect(flow.scope.pending?.upload).toBe(upload);
  expect(flow.state().phase).toBe('pending');
  flow.voice.stop();
  clearVoice(flow.scope);
});

it.each(['먼저 허용', '늦은 허용', '현재 거부', '다시 이탈'])('Android 권한 창의 최근 앱 복귀를 한 번만 적용한다 · %s', async order => {
  jest.replaceProperty(Platform, 'OS', 'android');
  let grant!: () => void;
  jest.mocked(requestMicrophonePermission).mockImplementation(() => new Promise(resolve => {
    grant = () => resolve('granted');
  }));
  jest.mocked(getMicrophonePermission).mockResolvedValueOnce('requestable');
  const home = createHomeFixture({ childId, serverTime: '2026-12-24T10:00:00+09:00', activeConversationId: conversationId });
  const { serviceDate } = home.availability;
  const { post, options } = setup(async url => url.endsWith('/auth/me')
    ? json({ data: { accountId: turnId, childId, email: 'fixture@example.com', guardianUnlockedUntil: null, hasPin: false } })
    : json({ data: { conversationId, status: 'ACTIVE', serviceDate, turns: [] } }));
  let generation = 0;
  const entry = createEntryController(options.client, () => generation);
  await entry.start();
  async function open(returning = false) {
    const route = entry.getSnapshot();
    if (route.kind !== 'route') throw Error('missing route');
    const visit = returning ? entry.takeConversationReturn(route.visit) : undefined;
    const scope = returning ? visit?.scope : entry.getConversationScope(route.visit, childId, serviceDate);
    if (!scope) throw Error('missing conversation');
    if (returning) expect(visit?.returnIntent).toMatchObject({ kind: 'permission', conversationId });
    const controller = createConversationController({ ...options, home: { ...home, activeConversationId: conversationId.toUpperCase() },
      scope, returnIntent: visit?.returnIntent, current: () => entry.isHomeVisitCurrent(route.visit),
      onHome: jest.fn(), rememberHomeRetry: jest.fn() });
    await controller.begin();
    return controller;
  }
  const first = await open();
  first.panelReady();
  function controls() {
    const state = first.getSnapshot();
    if (state.phase !== 'active' || !state.voice) throw Error('missing input');
    return state.voice;
  }
  controls().onPress();
  await jest.advanceTimersByTimeAsync(0);
  controls().onConfirm();
  generation++;
  if (order === '먼저 허용') {
    grant();
    await jest.advanceTimersByTimeAsync(0);
  }
  entry.reenterTask(generation);
  entry.reenterTask(generation);
  expect(first.getSnapshot().phase).toBe('stopped');
  await jest.advanceTimersByTimeAsync(0);
  const second = await open(true);
  if (order !== '먼저 허용') {
    expect(second.getSnapshot()).toMatchObject({ canInput: false, voice: { phase: 'preparing' } });
    if (order === '현재 거부') jest.mocked(getMicrophonePermission).mockResolvedValue('blocked');
    if (order === '다시 이탈') second.exit();
    grant();
  }
  await jest.advanceTimersByTimeAsync(0);
  if (order === '다시 이탈') expect(second.getSnapshot().phase).toBe('stopped');
  else expect(second.getSnapshot()).toMatchObject({ phase: 'active', canInput: order !== '현재 거부',
    voice: { phase: 'idle', dialog: order === '현재 거부' ? 'denied' : undefined } });
  const route = entry.getSnapshot();
  if (route.kind !== 'route') throw Error('missing route');
  expect(entry.takeConversationReturn(route.visit)).toBeUndefined();
  expect(requestMicrophonePermission).toHaveBeenCalledTimes(1);
  expect(createVoiceRecorder).not.toHaveBeenCalled();
  expect(post.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['me', 'resume', 'me', 'resume']);
  entry.stop();
});

it.each(['processing', 'lost', 'turn_in_progress', 'idempotency_conflict'])(
  '139 시험 수신자는 %s일 때 동일한 원본과 UUID를 받고 복귀 후 중복 입력을 차단한다', async kind => {
    const flow = setup(async () => {
      if (kind === 'lost') throw Error('offline');
      if (kind === 'processing') return json({ data: { turnId, status: 'PROCESSING', statusUrl } }, 202);
      return json({ error: { code: kind.toUpperCase(), requestId: turnId, message: 'fixture' } }, 409);
    });
    await flow.record();
    expect(flow.receiveTurn).toHaveBeenCalledTimes(1);
    const [handoff] = flow.receiveTurn.mock.calls[0];
    const form = flow.post.mock.calls[0][1].body as FormData;
    expect(handoff.outcome.kind).toBe(kind);
    expect(handoff.upload.clientRequestId).toBe(form.getAll('clientRequestId')[0]);
    expect(handoff.upload.file).toBe(flow.file);
    expect(await handoff.upload.file.bytes()).toEqual(voiceFileFixture());
    expect(flow.scope.pending).toBe(handoff);
    flow.state().onDismiss();
    flow.voice.stop();
    const next = createVoiceController(flow.options);
    next.begin();
    expect(flow.state()).toMatchObject({ phase: 'pending', pendingKind: kind === 'processing' ? 'processing' : 'uncertain' });
    flow.state().onPress();
    expect(flow.post).toHaveBeenCalledTimes(1);
    next.stop();
    jest.advanceTimersByTime(5000);
    expect(flow.file.size).toBe(0);
    expect(flow.scope.pending).toBeUndefined();
  });

it('복귀의 로컬 권한 조회가 늦어도 이어하기에서 중복 조회하지 않고 미확인 전송을 잠근다', async () => {
  const flow = setup(async () => { throw Error('offline'); });
  await flow.record();
  flow.voice.stop();
  const permission = jest.mocked(getMicrophonePermission).mockClear();
  let deny!: () => void;
  permission.mockImplementationOnce(() => new Promise(resolve => { deny = () => resolve('blocked'); }));
  const check = checkPendingVoicePermission(flow.scope, true);
  reconcileVoice(flow.scope, childId, []);
  const next = createVoiceController(flow.options);
  next.begin();
  flow.state().onPress();
  expect(flow.state().phase).toBe('pending');
  expect(permission).toHaveBeenCalledTimes(1);
  deny();
  await check;
  expect(flow.file.size).toBe(0);
  expect(flow.scope.pending?.upload.clientRequestId).toBe(flow.receiveTurn.mock.calls[0][0].upload.clientRequestId);
  expect(flow.post).toHaveBeenCalledTimes(1);
  next.stop();
  clearVoice(flow.scope);
});

it('이탈 직전 POST는 미접수로 단정하지 않고 계정 전환 후 늦은 응답은 버린다', async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  const flow = setup(async () => pending);
  await flow.record();
  expect(flow.scope.pending?.upload.file).toBe(flow.file);
  flow.voice.stop();
  clearVoice(flow.scope);
  resolve(json({ data: { turn: { turnId, status: 'SUCCEEDED' } } }, 201));
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.receiveTurn).not.toHaveBeenCalled();
  expect(flow.file.size).toBe(0);
  expect(flow.scope.pending).toBeUndefined();
  expect(flow.post).toHaveBeenCalledTimes(1);
});

it('429 이후 기한 전 재시도와 자동 전송을 막고 수동 전송은 원본·키를 유지한다', async () => {
  const flow = setup(async () => json({ error: { code: 'RATE_LIMITED', requestId: turnId, message: 'fixture' } }, 429,
    { 'Retry-After': '2' }));
  await flow.record();
  expect(flow.state()).toMatchObject({ phase: 'ready', dialog: 'limited', retryAt: 2000 });
  flow.state().onConfirm();
  jest.advanceTimersByTime(1999);
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(1);
  expect(flow.post).toHaveBeenCalledTimes(1);
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).toHaveBeenCalledTimes(2);
  expect(flow.receiveTurn.mock.calls[0][0].upload).toBe(flow.receiveTurn.mock.calls[1][0].upload);
  flow.voice.stop();
  expect(flow.file.size).toBe(0);
});

it.each<[number, string, string | undefined, string | undefined]>([
  [413, 'AUDIO_TOO_LARGE', 'tooLarge', undefined], [415, 'AUDIO_FORMAT_UNSUPPORTED', 'format', undefined],
  [422, 'STT_NO_SPEECH', undefined, 'noSpeech'], [502, 'AI_UPSTREAM_FAILED', undefined, 'failed'], [504, 'AI_TIMEOUT', undefined, 'timeout'],
])('HTTP %d %s는 오류 분류를 인계하고 원본을 폐기한다', async (status, code, dialog, failure) => {
  const flow = setup(async () => json({ error: { code, requestId: turnId, message: 'fixture' } }, status));
  await flow.record();
  expect(flow.receiveTurn.mock.calls[0][0].outcome.kind).toBe(code.toLowerCase());
  expect(flow.state()).toMatchObject({ phase: 'idle', dialog });
  expect(flow.options.publish).toHaveBeenLastCalledWith(flow.state(), undefined, failure);
  expect(flow.file.size).toBe(0);
  expect(flow.post).toHaveBeenCalledTimes(1);
});

it('마이크 권한 조회 중 inactive가 되면 이전 허용 응답은 무시한다', async () => {
  const flow = setup(async () => json({}));
  flow.state().onPress();
  flow.voice.setInactive(true);
  flow.voice.setInactive(false);
  await jest.advanceTimersByTimeAsync(0);
  expect(createVoiceRecorder).not.toHaveBeenCalled();
  expect(flow.post).not.toHaveBeenCalled();
});

function csrfInvalid() {
  return json({ error: { code: 'CSRF_INVALID', requestId: turnId, message: 'fixture' } }, 403);
}

it('403 확정 뒤 CSRF 갱신 중 나가면 미확인 잠금과 파일을 남기지 않는다', async () => {
  let finish!: (response: Response) => void;
  const recovery = new Promise<Response>(resolve => { finish = resolve; });
  const issue = jest.fn(async () => recovery).mockResolvedValueOnce(json(csrf));
  const flow = setup(async () => csrfInvalid(), issue);
  await flow.record();
  expect(issue).toHaveBeenCalledTimes(2);
  expect(flow.scope.pending).toBeUndefined();
  expect(flow.scope.expiry).toBeUndefined();
  expect(flow.file.size).toBeGreaterThan(0);
  flow.voice.stop();
  expect(flow.file.size).toBe(0);
  createVoiceController(flow.options).begin();
  finish(json(csrf));
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.state().phase).toBe('idle');
  expect(flow.receiveTurn).not.toHaveBeenCalled();
  expect(flow.post).toHaveBeenCalledTimes(1);
});

it.each(['before', 'recovered', 'failed'])('CSRF 실패 %s는 직접 보내기 전까지 같은 파일과 키를 유지한다', async mode => {
  const issue = jest.fn(async () => json(csrf));
  if (mode === 'before') issue.mockResolvedValueOnce(json({}));
  if (mode === 'failed') issue.mockResolvedValueOnce(json(csrf)).mockRejectedValueOnce(Error('offline'));
  const handler = jest.fn(async () => json({ data: { turn: { turnId, status: 'SUCCEEDED' } } }, 201));
  if (mode !== 'before') handler.mockResolvedValueOnce(csrfInvalid());
  const flow = setup(handler, issue);
  await flow.record();
  expect(flow.state()).toMatchObject({ phase: 'ready', dialog: 'sendError' });
  expect(flow.scope.pending).toBeUndefined();
  expect(flow.scope.expiry).toBeUndefined();
  expect(flow.file.size).toBeGreaterThan(0);
  flow.state().onConfirm();
  await jest.advanceTimersByTimeAsync(50);
  expect(flow.post).toHaveBeenCalledTimes(mode === 'before' ? 0 : 1);
  flow.state().onPress();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post).toHaveBeenCalledTimes(mode === 'before' ? 1 : 2);
  expect(flow.receiveTurn.mock.calls[1][0].upload).toBe(flow.receiveTurn.mock.calls[0][0].upload);
  expect(flow.file.size).toBe(0);
  expect(flow.state().phase).toBe('idle');
});

it.each<[number, string]>([[429, 'RATE_LIMITED'], [413, 'AUDIO_TOO_LARGE'], [415, 'AUDIO_FORMAT_UNSUPPORTED']])(
  '확정 거절 %d %s 수신자가 즉시 이탈해도 미확인 상태는 남지 않는다', async (status, code) => {
    const flow = setup(async () => json({ error: { code, requestId: turnId, message: 'fixture' } }, status,
      { 'Retry-After': '2' }));
    flow.receiveTurn.mockImplementationOnce(() => flow.voice.stop());
    await flow.record();
    expect(flow.scope.pending).toBeUndefined();
    expect(flow.scope.expiry).toBeUndefined();
    expect(flow.scope.retryAt).toBe(status === 429 ? 2000 : undefined);
    expect(flow.file.size).toBe(0);
    expect(flow.post).toHaveBeenCalledTimes(1);
  });

async function restore(status: string, options: { other?: boolean; lost?: boolean; revoked?: boolean } = {}) {
  const home = createHomeFixture({ serverTime: '2026-12-24T10:00:00+09:00', activeConversationId: conversationId });
  const { serviceDate } = home.availability;
  const id = options.other ? childId : turnId.toUpperCase();
  const flow = setup(async url => {
    if (url.endsWith('/resume')) return json({ data: { conversationId, serviceDate, status: 'ACTIVE',
      processingTurnId: status === 'PROCESSING' ? id : null, turns: [{ turnId: id, sequence: 1, status, errorCode: 'AI_TIMEOUT' }] } });
    if (options.lost) throw Error('offline');
    return json({ data: { turnId, status: 'PROCESSING', statusUrl } }, 202);
  });
  await flow.record();
  flow.voice.stop();
  if (options.revoked) jest.mocked(getMicrophonePermission).mockResolvedValue('blocked');
  const { client, receiveProtectedAuthResult } = flow.options;
  const entry = createConversationController({ client, receiveProtectedAuthResult, receiveTurn: flow.receiveTurn,
    home: { ...home, child: { ...home.child, childId } }, scope: { serviceDate, voice: flow.scope },
    current: () => true, deadline: 5000, onHome: jest.fn(), rememberHomeRetry: jest.fn() });
  await entry.begin();
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.post.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['turns', 'resume']);
  return { ...flow, entry };
}

it.each(['SUCCEEDED', 'FAILED'])('같은 202 발화의 복원 결과 %s에서만 잠금 해제와 최종 인계를 한다', async status => {
  const flow = await restore(status);
  expect(flow.entry.getSnapshot()).toMatchObject({ phase: 'active', canInput: true, voice: { phase: 'idle' } });
  expect(flow.receiveTurn).toHaveBeenCalledTimes(2);
  expect(flow.receiveTurn.mock.calls[1][0].upload).toBe(flow.receiveTurn.mock.calls[0][0].upload);
  expect(flow.receiveTurn.mock.calls[1][0].outcome).toEqual(status === 'FAILED'
    ? { kind: 'failed', turnId, errorCode: 'AI_TIMEOUT' } : { kind: 'succeeded', turnId });
  expect(flow.file.size).toBe(0);
  expect(flow.scope.pending).toBeUndefined();
  flow.entry.stop();
});

it.each([true, false])('다른 발화 완료를 기존 응답 유실=%s의 결과로 오인하지 않는다', async lost => {
  const flow = await restore('SUCCEEDED', { other: true, lost });
  expect(flow.entry.getSnapshot()).toMatchObject({ phase: 'active', canInput: false, voice: { phase: 'pending' } });
  expect(flow.receiveTurn).toHaveBeenCalledTimes(1);
  expect(flow.file.size).toBeGreaterThan(0);
  flow.entry.stop();
  clearVoice(flow.scope);
});

it.each(['processing', 'lost', 'server-processing'])('권한 철회 후 복귀 %s에서 원본만 폐기하고 확인용 키와 잠금은 유지한다', async kind => {
  const flow = await restore(kind === 'server-processing' ? 'PROCESSING' : 'SUCCEEDED',
    { other: kind !== 'server-processing', lost: kind === 'lost', revoked: true });
  expect(flow.file.size).toBe(0);
  expect(flow.scope.pending?.upload.clientRequestId).toBe(flow.receiveTurn.mock.calls[0][0].upload.clientRequestId);
  expect(flow.entry.getSnapshot()).toMatchObject({ phase: 'active', canInput: false });
  flow.entry.stop();
  clearVoice(flow.scope);
});

it.each<[number, string]>([
  [400, 'recordingError'], [413, 'tooLarge'], [415, 'format'], [422, 'recordingError'], [429, 'limited'],
])('HTTP %d의 거절 본문을 읽지 못해도 %s로 처리하고 미확인 잠금으로 돌리지 않는다', async (status, dialog) => {
  const response = json({}, status, { 'Retry-After': '2' });
  jest.spyOn(response, 'text').mockRejectedValue(new TypeError('offline'));
  const flow = setup(async () => response);
  await flow.record();
  expect(flow.state()).toMatchObject({ phase: status === 429 ? 'ready' : 'idle', dialog });
  expect(flow.scope.pending).toBeUndefined();
  expect(flow.scope.expiry).toBeUndefined();
  expect(flow.scope.retryAt).toBe(status === 429 ? 2000 : undefined);
  expect(flow.file.size > 0).toBe(status === 429);
  expect(flow.post).toHaveBeenCalledTimes(1);
  flow.voice.stop();
});

it.each([400, 403, 404, 413, 415, 422, 429])('HTTP %d 거절 헤더를 받은 뒤 본문 대기 중 이탈하면 파일과 잠금이 남지 않는다', async status => {
  const response = json({}, status, { 'Retry-After': '2' });
  let finish!: (text: string) => void;
  const body = new Promise<string>(resolve => { finish = resolve; });
  jest.spyOn(response, 'text').mockReturnValueOnce(body);
  const flow = setup(async () => response);
  await flow.record();
  expect(response.text).toHaveBeenCalledTimes(1);
  flow.voice.stop();
  finish('{}');
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.file.size).toBe(0);
  expect(flow.scope.pending).toBeUndefined();
  expect(flow.scope.expiry).toBeUndefined();
  expect(flow.scope.retryAt).toBe(status === 429 ? 2000 : undefined);
  expect(flow.receiveTurn).not.toHaveBeenCalled();
  expect(flow.post).toHaveBeenCalledTimes(1);
});

it.each(['아이 생략', '도담이 생략', '양쪽 대체'])('키 조회가 이미 복원된 발화를 확인하면 %s 범위를 그 행에만 반영하고 음성을 재요청하지 않는다', async visibility => {
  const home = createHomeFixture({ childId, serverTime: '2026-12-24T10:00:00+09:00', activeConversationId: conversationId });
  const { serviceDate } = home.availability;
  const base = { turnId, status: 'SUCCEEDED', sequence: 2, childText: '지난 아이 문구', childTextVisibility: 'VISIBLE',
    replyText: '지난 도담이 문구', replyTextVisibility: 'VISIBLE' };
  const older = { ...base, turnId: childId, sequence: 1, childText: '앞', replyTextVisibility: 'OMITTED' };
  const newer = { ...base, turnId: conversationId, sequence: 3, childText: '뒤', replyTextVisibility: 'OMITTED' };
  const flow = setup(async url => {
    if (url.endsWith('/resume')) return json({ data: { conversationId, serviceDate, status: 'ACTIVE',
      processingTurnId: null, turns: [newer, base, older] } });
    if (!url.includes('/turn-requests/')) throw Error('offline');
    return json({ data: { turn: { ...base, clientRequestId: url.split('/').pop(),
      childTextVisibility: visibility === '아이 생략' ? 'OMITTED' : 'REDACTED', childText: '아이 대체',
      replyTextVisibility: visibility === '도담이 생략' ? 'OMITTED' : 'REDACTED', replyText: '도담이 대체' },
      audio: { url: statusUrl + '/audio', contentType: 'audio/mp4', expiresAt: new Date(Date.now() + 10000).toISOString() } } });
  });
  await flow.record();
  flow.voice.stop();
  const { client, receiveProtectedAuthResult } = flow.options;
  const entry = createConversationController({ client, receiveProtectedAuthResult, devMock: true,
    home, scope: { serviceDate, voice: flow.scope }, current: () => true,
    deadline: 5000, onHome: jest.fn(), rememberHomeRetry: jest.fn() });
  await entry.begin();
  await jest.advanceTimersByTimeAsync(1000);
  const state = entry.getSnapshot();
  if (state.phase !== 'active') throw Error('not active');
  expect(state.canInput).toBe(true);
  expect(state.turns.map(item => item.sequence)).toEqual([1, 2, 3]);
  expect(state.turns.flatMap(item => item.messages.map(message => message.text))).toEqual([
    '앞', ...(visibility === '아이 생략' ? [] : ['아이 대체']), ...(visibility === '도담이 생략' ? [] : ['도담이 대체']), '뒤',
  ]);
  expect(flow.file.size).toBe(0);
  expect(flow.post.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'POST', 'GET']);
  entry.stop();
});

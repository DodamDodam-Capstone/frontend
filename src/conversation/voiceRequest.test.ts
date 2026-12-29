import { afterEach, expect, it, jest } from '@jest/globals';
import { createApiClient, type ApiFetch } from '../api/client';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { requestConversation } from './conversationRequest';
import { createVoiceFile } from './voiceFile';
import { voiceFileFixture } from './voiceFileFixture';
import { requestVoice } from './voiceRequest';

const config = { appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' };
const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const clientRequestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const turnId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const path = '/children/' + childId + '/conversations/' + conversationId + '/turns';
const statusUrl = '/api/v1' + path + '/' + turnId;
const request = { childId, conversationId, clientRequestId, file: createVoiceFile(voiceFileFixture()) };
const csrf = { headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture' };
const processing = { turnId, status: 'PROCESSING', statusUrl };
const succeeded = { turn: { turnId, status: 'SUCCEEDED' } };

function json(data: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
function error(status: number, code: string, headers = {}) {
  return json({ error: { code, requestId: turnId, message: 'fixture' } }, status, headers);
}
function setup(handler: ApiFetch, token: ApiFetch = async () => json(csrf)) {
  const send = jest.fn<ApiFetch>((url, init) => url.endsWith('/auth/csrf') ? token(url, init) : handler(url, init));
  const client = createApiClient(config, { fetchImpl: send });
  if (!client.ok) throw new Error('config');
  const controls = { current: jest.fn(() => true), sent: jest.fn(), onLimited: jest.fn(),
    signal: new AbortController().signal, receiveProtectedAuthResult: jest.fn(async () => false) };
  return { send, controls, api: client.value };
}
afterEach(() => { jest.useRealTimers(); });

it('10 MiB M4A를 전송하고 1바이트라도 초과하면 CSRF 준비 전 차단한다', async () => {
  const { send, api, controls } = setup(async () => error(413, 'AUDIO_TOO_LARGE'));
  const size = 10 * 1024 * 1024;
  const file = createVoiceFile(voiceFileFixture(30000, size));
  const oversized = { ...file, size: size + 1 };
  expect(await requestVoice(api, { ...request, file: oversized }, controls)).toEqual({ kind: 'validation_failed' });
  expect(send).not.toHaveBeenCalled();
  expect(await requestVoice(api, { ...request, file }, controls)).toEqual({ kind: 'audio_too_large' });
  const form = send.mock.calls[1][1].body as FormData;
  expect(form.get('audio')).toMatchObject({ size, type: 'audio/mp4', name: 'voice.m4a' });
  expect(send.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST']);
  file.dispose();
});

it.each([201, 200])('HTTP %d에서 Expo 발화 경로와 쿠키·CSRF·정확히 두 파트 및 원본 바이트를 확인한다', async status => {
  const { send, api, controls } = setup(async () => json({ data: succeeded }, status));
  expect(await requestVoice(api, request, controls)).toEqual({ kind: 'succeeded', turnId });
  expect(send).toHaveBeenCalledTimes(2);
  expect(controls.sent).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[1];
  expect(url).toBe(config.apiBaseUrl + path);
  expect(init).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store' });
  expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe(csrf.token);
  expect(new Headers(init.headers).has('Content-Type')).toBe(false);
  const form = init.body as FormData;
  expect(Array.from(form.keys())).toEqual(['audio', 'clientRequestId']);
  expect(form.getAll('clientRequestId')).toEqual([clientRequestId]);
  const audio = form.getAll('audio')[0] as unknown as File;
  expect(audio).toMatchObject({ type: 'audio/mp4', name: 'voice.m4a' });
  expect(new Uint8Array(await audio.arrayBuffer())).toEqual(voiceFileFixture());
});

it.each<[number, unknown, string]>([
  [200, { turn: { turnId, status: 'FAILED', errorCode: 'AI_TIMEOUT' } }, 'failed'],
  [202, processing, 'processing'],
  [202, { ...processing, statusUrl: 'https://example.invalid' + statusUrl }, 'lost'],
  [202, { ...processing, statusUrl: statusUrl + '?other' }, 'lost'],
  [202, { ...processing, turnId: childId }, 'lost'],
  [201, { ...succeeded, childId: turnId }, 'lost'],
  [200, { turn: { ...succeeded.turn, clientRequestId: childId } }, 'lost'],
  [200, { turn: { ...succeeded.turn, status: 'UNKNOWN' } }, 'lost'],
])('%d 응답 문맥과 결과 %s → %s', async (status, data, kind) => {
  const { api, controls } = setup(async () => json({ data }, status));
  expect(await requestVoice(api, request, controls)).toMatchObject(kind === 'processing' ? { kind, statusUrl, turnId } : { kind });
});

it.each<[number, string, string]>([
  [401, 'AUTHENTICATION_REQUIRED', 'closed'], [403, 'CHILD_SESSION_REQUIRED', 'closed'],
  [403, 'CSRF_INVALID', 'csrf_invalid'], [403, 'SERVICE_HOURS_CLOSED', 'closed'],
  [409, 'TURN_IN_PROGRESS', 'turn_in_progress'], [409, 'IDEMPOTENCY_CONFLICT', 'idempotency_conflict'],
  [409, 'CONVERSATION_ENDED', 'closed'], [409, 'CONVERSATION_CLOSING', 'closed'],
  [413, 'AUDIO_TOO_LARGE', 'audio_too_large'], [413, 'REQUEST_TOO_LARGE', 'request_too_large'],
  [415, 'AUDIO_FORMAT_UNSUPPORTED', 'audio_format_unsupported'], [415, 'UNSUPPORTED_MEDIA_TYPE', 'unsupported_media_type'],
  [422, 'STT_NO_SPEECH', 'stt_no_speech'], [502, 'AI_UPSTREAM_FAILED', 'ai_upstream_failed'],
  [503, 'AUTH_STATE_UNAVAILABLE', 'lost'], [504, 'AI_TIMEOUT', 'ai_timeout'],
])('%d %s에서 발화를 자동 재전송하지 않는다', async (status, code, kind) => {
  const { api, send, controls } = setup(async () => error(status, code));
  expect(await requestVoice(api, request, controls)).toEqual({ kind });
  expect(send.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  expect(send.mock.calls).toHaveLength(kind === 'csrf_invalid' ? 3 : 2);
  expect(controls.receiveProtectedAuthResult).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

it.each<[number, string]>([
  [400, 'validation_failed'], [403, 'closed'], [404, 'closed'], [413, 'request_too_large'],
  [415, 'unsupported_media_type'], [422, 'validation_failed'], [429, 'limited'], [409, 'lost'], [503, 'lost'],
])('잘못된 본문의 HTTP %d는 %s로 판정하고 확정된 거절만 인계한다', async (status, kind) => {
  const { api, controls, send } = setup(async () => json({ error: {} }, status, { 'Retry-After': 'invalid' }));
  const onRejected = jest.fn();
  expect(await requestVoice(api, request, { ...controls, onRejected })).toEqual({ kind });
  expect(onRejected).toHaveBeenCalledTimes(kind === 'lost' ? 0 : 1);
  expect(controls.onLimited).not.toHaveBeenCalled();
  expect(send.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
});

it.each(['2', '0', 'abc', '9007199254741'])('429 헤더 %s만큼만 제한한다', async value => {
  jest.useFakeTimers();
  const { api, controls } = setup(async () => error(429, 'RATE_LIMITED', { 'Retry-After': value }));
  expect(await requestVoice(api, request, controls)).toEqual({ kind: 'limited', retryAt: value === '2' ? 2000 : undefined });
  expect(controls.onLimited).toHaveBeenCalledTimes(value === '2' ? 1 : 0);
});

it('CSRF 대기 중 권한 상실 시 POST를 막고 전송 뒤 응답 유실과 구분한다', async () => {
  const { api, controls, send } = setup(async () => json({}), async () => {
    controls.current.mockReturnValue(false);
    return json(csrf);
  });
  expect(await requestVoice(api, request, controls)).toEqual({ kind: 'ignored' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(controls.sent).not.toHaveBeenCalled();
  const offline = async () => { throw Error('offline'); };
  const before = setup(offline, offline);
  expect(await requestVoice(before.api, request, before.controls)).toEqual({ kind: 'network' });
  expect(before.controls.sent).not.toHaveBeenCalled();
  const after = setup(offline);
  expect(await requestVoice(after.api, request, after.controls)).toEqual({ kind: 'lost', network: true });
  expect(after.controls.sent).toHaveBeenCalledTimes(1);
});

it('DEV Mock은 등록한 아이의 같은 대화에서 원본 파일을 받고 확정 성공을 반환한다', async () => {
  const startedAt = '2026-12-24T12:00:00+09:00';
  jest.useFakeTimers({ now: Date.parse(startedAt) });
  const result = createApiClient({ ...config, appEnv: 'development', apiMode: 'mock' }, { scenario: 'childRegistered' });
  if (!result.ok) throw Error('config');
  const { controls } = setup(async () => json({}));
  const active = await requestConversation(result.value, { childId, serviceDate: '2026-12-24',
    opensAt: '2026-12-24T08:00:00+09:00', closesAt: '2026-12-25T00:00:00+09:00' }, { kind: 'start', key: turnId }, controls);
  if (active.kind !== 'active') throw Error(active.kind);
  const upload = { ...request, conversationId: active.conversation.conversationId };
  const pending = requestVoice(result.value, upload, controls);
  await jest.advanceTimersByTimeAsync(700);
  const success = await pending;
  expect(success.kind).toBe('succeeded');
  const repeated = requestVoice(result.value, upload, controls);
  await jest.advanceTimersByTimeAsync(700);
  expect(await repeated).toEqual(success);
});

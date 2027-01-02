import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { createPasswordReset } from './passwordReset';

const base = 'https://api.example.invalid/api/v1';
const now = Date.parse('2030-10-01T00:00:00Z');
const expiresAt = now + 60_000;
const id = '11111111-1111-4111-8111-111111111111';
const token = id + '.' + 'r'.repeat(43);
const password = ' ' + '🙂'.repeat(13) + ' ';

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function error(status: number, code: string, after?: string, field?: string) {
  const fields = field ? [{ field, reason: 'invalid' }] : [];
  return json({ error: { code, requestId: id, message: 'fixture-message', fields } },
    status, after === undefined ? {} : { 'Retry-After': after });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  let active = true;
  const csrf = jest.fn<() => Promise<Response>>().mockImplementation(async () =>
    json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture-xsrf' }));
  const post = jest.fn<() => Promise<Response>>().mockImplementation(async () => new Response(null, { status: 204 }));
  const send = jest.fn<ApiFetch>(async (url, init) => {
    if (url === base + '/auth/csrf' && init.method === 'GET') return csrf();
    if (url === base + '/auth/password-resets' && init.method === 'POST') return post();
    throw new Error('Unexpected request');
  });
  const api = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: base }, { fetchImpl: send });
  if (!api.ok) throw new Error('Invalid fixture config');
  const flow = createPasswordReset(api.value, () => active);
  const submit = () => flow.submit(password, password);
  return { flow, submit, csrf, post, send, client: api.value, deactivate: () => { active = false; } };
}

beforeEach(() => { jest.useFakeTimers({ now }); });
afterEach(() => { jest.useRealTimers(); });

it('인계 전·중복·완료 후 요청을 막고 204까지 토큰과 새 비밀번호 두 필드만 보낸다', async () => {
  const { flow, submit, send } = fixture();
  const states: string[] = [];
  const unsubscribe = flow.subscribe(() => {
    states.push(flow.getSnapshot().status);
    const snapshot = JSON.stringify(flow.getSnapshot());
    expect(snapshot.includes(password) || snapshot.includes(token)).toBe(false);
  });
  await submit();
  expect(send).not.toHaveBeenCalled();
  flow.grant(token, expiresAt);
  await Promise.all([submit(), submit()]);
  await submit();
  expect(states).toEqual(['ready', 'saving', 'complete']);
  expect(flow.getSnapshot()).toEqual({ status: 'complete' });
  expect(send.mock.calls.map(([url]) => url)).toEqual([base + '/auth/csrf', base + '/auth/password-resets']);
  const request = send.mock.calls[1][1];
  expect(request).toMatchObject({ method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error' });
  expect(new Headers(request.headers).get('X-XSRF-TOKEN')).toBe('fixture-xsrf');
  const body = JSON.parse(String(request.body));
  expect(Object.keys(body).sort()).toEqual(['newPassword', 'verificationToken']);
  expect(body.newPassword === password && body.verificationToken === token).toBe(true);
  unsubscribe();
  flow.reset();
  expect(states).toHaveLength(3);
});

it('코드포인트·확인 불일치·만료된 권한을 전송 전에 차단한다', async () => {
  const { flow, submit, send } = fixture();
  flow.grant(token, expiresAt);
  for (const value of ['🙂'.repeat(14), '🙂'.repeat(129), password + '\uD800']) await flow.submit(value, value);
  await flow.submit(password, password.trim());
  flow.grant(token, now);
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'expired' });
  expect(send).not.toHaveBeenCalled();
  flow.grant(token, expiresAt);
  const longest = '🙂'.repeat(128);
  await flow.submit(longest, longest);
  expect(flow.getSnapshot().status).toBe('complete');
});

it.each<[number, string, 'expired' | 'google' | 'failed' | 'uncertain']>([
  [400, 'VERIFICATION_INVALID', 'expired'],
  [409, 'PASSWORD_RESET_NOT_AVAILABLE', 'google'],
  [409, 'ACCOUNT_ALREADY_EXISTS', 'failed'],
  [400, 'PASSWORD_RESET_NOT_AVAILABLE', 'failed'],
  [413, 'REQUEST_TOO_LARGE', 'failed'],
  [415, 'UNSUPPORTED_MEDIA_TYPE', 'failed'],
  [502, 'AUTH_STATE_UNAVAILABLE', 'uncertain'],
  [503, 'EMAIL_DELIVERY_UNAVAILABLE', 'uncertain'],
])('%i %s 응답에서 %s 상태로 전환하고 자동 재전송하지 않는다', async (status, code, expected) => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(status, code));
  await submit();
  expect(flow.getSnapshot().status).toBe(expected);
  expect(post).toHaveBeenCalledTimes(1);
  await submit();
  expect(post).toHaveBeenCalledTimes(expected === 'failed' ? 2 : 1);
});

it('503 AUTH_STATE_UNAVAILABLE 뒤 원래 기한 안에 수동으로 다시 저장할 수 있다', async () => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await submit();
  await jest.advanceTimersByTimeAsync(59_999);
  flow.syncTime();
  expect(flow.getSnapshot()).toEqual({ status: 'unavailable', expiresAt });
  expect(post).toHaveBeenCalledTimes(1);
  await Promise.all([submit(), submit()]);
  expect(post).toHaveBeenCalledTimes(2);
  expect(flow.getSnapshot()).toEqual({ status: 'complete' });
});

it.each(['expired', 'session'])('503 수신 후 %s이면 수동 재전송도 막는다', async kind => {
  const { flow, submit, post, client } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await submit();
  expect(flow.getSnapshot().status).toBe('unavailable');
  if (kind === 'expired') jest.setSystemTime(expiresAt);
  else client.discardRequestContexts();
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: kind === 'expired' ? 'expired' : 'idle' });
  expect(post).toHaveBeenCalledTimes(1);
});

it('토큰 만료 시각에 도착한 503은 재시도 상태를 노출하지 않는다', async () => {
  const { flow, submit, post } = fixture();
  const reply = deferred<Response>();
  post.mockReturnValueOnce(reply.promise);
  flow.grant(token, now + 1000);
  const states: string[] = [];
  flow.subscribe(() => states.push(flow.getSnapshot().status));
  const saving = submit();
  await jest.advanceTimersByTimeAsync(1000);
  expect(post).toHaveBeenCalledTimes(1);
  reply.resolve(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await saving;
  expect(states).toEqual(['saving', 'expired']);
});

it('503의 오류 코드가 같아도 requestId가 빠진 응답은 결과 불명으로 처리한다', async () => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(json({ error: { code: 'AUTH_STATE_UNAVAILABLE', message: 'fixture' } }, 503));
  await submit();
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'uncertain' });
  expect(post).toHaveBeenCalledTimes(1);
});

it.each(['verificationToken', 'newPassword'])('400 VALIDATION_FAILED의 %s 오류를 구분한다', async field => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(400, 'VALIDATION_FAILED', undefined, field));
  await submit();
  expect(flow.getSnapshot().status).toBe(field === 'verificationToken' ? 'expired' : 'failed');
  await submit();
  expect(post).toHaveBeenCalledTimes(field === 'verificationToken' ? 1 : 2);
});

it.each(['lost', 'unexpected', 'timeout'])('%s 결과는 토큰을 폐기하고 뒤늦은 완료도 적용하지 않는다', async kind => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  const reply = deferred<Response>();
  if (kind === 'lost') post.mockRejectedValueOnce(new Error('interrupted'));
  if (kind === 'unexpected') post.mockResolvedValueOnce(json({ data: {} }));
  if (kind === 'timeout') post.mockReturnValueOnce(reply.promise);
  const saving = submit();
  await jest.advanceTimersByTimeAsync(30_000);
  await saving;
  reply.resolve(new Response(null, { status: 204 }));
  await jest.advanceTimersByTimeAsync(1);
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'uncertain' });
  expect(post).toHaveBeenCalledTimes(1);
});

it.each(['csrf', 'post'])('%s의 유효한 429 기한만 유지하고 해제 시 수동 요청을 기다린다', async target => {
  const { flow, submit, csrf, post } = fixture();
  flow.grant(token, expiresAt);
  const first = target === 'csrf' ? 0 : 1;
  (target === 'csrf' ? csrf : post).mockResolvedValueOnce(error(429, 'RATE_LIMITED', '4'));
  await submit();
  flow.suspend();
  expect(flow.getSnapshot()).toEqual({ status: 'limited', retryAt: now + 4000, expiresAt });
  await jest.advanceTimersByTimeAsync(3999);
  await submit();
  await jest.advanceTimersByTimeAsync(1);
  flow.syncTime();
  expect(post).toHaveBeenCalledTimes(first);
  expect(flow.getSnapshot()).toEqual({ status: 'ready', expiresAt });
  await submit();
  expect(post).toHaveBeenCalledTimes(first + 1);
  expect(flow.getSnapshot().status).toBe('complete');
});

it.each([undefined, '0', '1.5', 'bad'])('429 Retry-After %s에 임의 기한을 넣지 않는다', async after => {
  const { flow, submit, post } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(429, 'RATE_LIMITED', after));
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'limited', expiresAt });
  await submit();
  expect(flow.getSnapshot().status).toBe('complete');
});

it('429 헤더 수신 후 본문을 읽는 중 앱을 떠나도 기한을 연장하지 않고 토큰 만료가 우선한다', async () => {
  const { flow, submit, post } = fixture();
  flow.grant(token, now + 2000);
  const response = error(429, 'RATE_LIMITED', '4');
  const body = deferred<string>();
  const reading = jest.spyOn(response, 'text').mockReturnValueOnce(body.promise);
  post.mockResolvedValueOnce(response);
  const saving = submit();
  await jest.advanceTimersByTimeAsync(1000);
  expect(reading).toHaveBeenCalledTimes(1);
  flow.suspend();
  await saving;
  expect(flow.getSnapshot()).toEqual({ status: 'limited', expiresAt: now + 2000, retryAt: now + 4000 });
  body.resolve('{}');
  await jest.advanceTimersByTimeAsync(1000);
  flow.syncTime();
  expect(flow.getSnapshot()).toEqual({ status: 'expired' });
  await submit();
  expect(post).toHaveBeenCalledTimes(1);
});

it('공개 흐름의 미전송 권한은 앱 복귀 시 원래 만료 시각을 유지하고 수동 제출에만 사용한다', async () => {
  const { flow, submit, client, post } = fixture();
  flow.grant(token, expiresAt);
  flow.suspend();
  client.discardRequestContexts();
  await jest.advanceTimersByTimeAsync(5000);
  flow.syncTime();
  expect(flow.getSnapshot()).toEqual({ status: 'ready', expiresAt });
  expect(post).not.toHaveBeenCalled();
  await submit();
  expect(flow.getSnapshot().status).toBe('complete');
});

it('403이면 CSRF만 복구하고 재시도할 때 새 헤더를 사용한다', async () => {
  const { flow, submit, csrf, post, send } = fixture();
  flow.grant(token, expiresAt);
  post.mockResolvedValueOnce(error(403, 'CSRF_INVALID'));
  csrf.mockResolvedValueOnce(json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'first' }));
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'security', expiresAt });
  expect(csrf).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledTimes(1);
  await submit();
  expect(new Headers(send.mock.calls[3][1].headers).get('X-XSRF-TOKEN')).toBe('fixture-xsrf');
  expect(flow.getSnapshot().status).toBe('complete');
});

it('403 뒤 CSRF 복구가 제한되면 최초 기한 이전에는 변경도 재발급도 반복하지 않는다', async () => {
  const { flow, submit, client, csrf, post } = fixture();
  flow.grant(token, expiresAt);
  await client.prepareCsrf();
  post.mockResolvedValueOnce(error(403, 'CSRF_INVALID'));
  csrf.mockResolvedValueOnce(error(429, 'RATE_LIMITED', '5'));
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'limited', expiresAt, retryAt: now + 5000 });
  await submit();
  expect(post).toHaveBeenCalledTimes(1);
  expect(csrf).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(5000);
  await submit();
  expect(flow.getSnapshot().status).toBe('complete');
});

it('CSRF 조회 연결 실패는 미전송이므로 권한이 남아 있으면 수동 재시도한다', async () => {
  const { flow, submit, csrf, post } = fixture();
  flow.grant(token, expiresAt);
  csrf.mockRejectedValueOnce(new Error('offline'));
  await submit();
  expect(flow.getSnapshot()).toEqual({ status: 'failed', expiresAt });
  expect(post).not.toHaveBeenCalled();
  await submit();
  expect(flow.getSnapshot().status).toBe('complete');
});

it.each(['expired', 'suspended', 'replaced'])('CSRF 대기 중 %s이면 이전 POST를 보내지 않는다', async kind => {
  const { flow, submit, csrf, post, client } = fixture();
  const reply = deferred<Response>();
  csrf.mockReturnValueOnce(reply.promise);
  flow.grant(token, now + 1000);
  const saving = submit();
  if (kind === 'expired') jest.setSystemTime(now + 1000);
  else if (kind === 'suspended') flow.suspend();
  else client.discardRequestContexts();
  reply.resolve(json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fresh' }));
  await saving;
  expect(post).not.toHaveBeenCalled();
  expect(flow.getSnapshot().status).toBe(kind === 'expired' ? 'expired' : kind === 'suspended' ? 'ready' : 'idle');
});

it.each(['expires', 'suspend', 'reset', 'inactive', 'newGrant', 'session'])('전송 후 %s 경합에서 204 소유권을 확인한다', async kind => {
  const { flow, submit, post, deactivate, client } = fixture();
  const reply = deferred<Response>();
  post.mockReturnValueOnce(reply.promise);
  flow.grant(token, now + 1000);
  const saving = submit();
  await jest.advanceTimersByTimeAsync(0);
  expect(post).toHaveBeenCalledTimes(1);
  if (kind === 'expires') {
    jest.setSystemTime(now + 1000);
    flow.syncTime();
    expect(flow.getSnapshot().status).toBe('saving');
  } else if (kind === 'suspend') flow.suspend();
  else if (kind === 'reset') flow.reset();
  else if (kind === 'newGrant') flow.grant(id + '.' + 's'.repeat(43), expiresAt);
  else if (kind === 'inactive') deactivate();
  else client.discardRequestContexts();
  reply.resolve(new Response(null, { status: 204 }));
  await saving;
  expect(flow.getSnapshot().status).toBe({
    expires: 'complete', suspend: 'uncertain', reset: 'idle', inactive: 'uncertain', newGrant: 'ready', session: 'idle',
  }[kind]);
  expect(post).toHaveBeenCalledTimes(1);
});

it.each(['429', 'expired', 'closed', 'ready'])('복귀 중인 CSRF 응답을 기다리고 %s 상태에서 저장 가능 여부를 다시 확인한다', async reason => {
  const { client, send, post } = fixture();
  const entry = deferred<void>();
  const flow = createPasswordReset(client, () => true, undefined, () => entry.promise);
  flow.grant(token, expiresAt);
  const pending = flow.submit(password, password);
  await flow.submit(password, password);
  expect(send).not.toHaveBeenCalled();
  if (reason === '429') flow.deferUntil(now + 12000);
  if (reason === 'expired') jest.setSystemTime(expiresAt);
  if (reason === 'closed') flow.reset();
  entry.resolve();
  await pending;
  expect(post).toHaveBeenCalledTimes(reason === 'ready' ? 1 : 0);
  if (reason === '429') expect(flow.getSnapshot()).toMatchObject({ status: 'limited', retryAt: now + 12000 });
  if (reason === 'expired') expect(flow.getSnapshot().status).toBe('expired');
  if (reason === 'closed') expect(flow.getSnapshot().status).toBe('idle');
  if (reason === 'ready') expect(flow.getSnapshot().status).toBe('complete');
});

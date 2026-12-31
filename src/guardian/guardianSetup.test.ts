import { afterEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { createEntryController } from '../navigation/entryController';
import { maskedEmail } from './guardianSetup';

const id = '11111111-1111-4111-8111-111111111111';
const childId = '22222222-2222-4222-8222-222222222222';
const grant = id + '.' + 'a'.repeat(43);
const account = { accountId: id, childId, hasPin: false, email: 'guardian@example.test', guardianUnlockedUntil: null };
const kst = (ms: number) => new Date(Date.now() + ms + 9 * 3600_000).toISOString().replace('Z', '+09:00');
const json = (data: unknown, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', ...headers },
});
const error = (status: number, code: string, headers = {}) =>
  json({ error: { code, message: 'synthetic', requestId: id, fields: [] } }, status, headers);
const issued = () => json({ data: { challengeId: id, expiresAt: kst(60_000) } });
const verified = () => json({ data: { verificationToken: grant, tokenExpiresAt: kst(20_000) } });

async function fixture(mock = false) {
  const me = { ...account };
  const post = jest.fn<() => Response | Promise<Response>>();
  const fetchImpl = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/auth/csrf')) return json({ token: 'sample', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' });
    if (url.endsWith('/auth/me')) return json({ data: me });
    return post();
  });
  const client = createApiClient({ apiBaseUrl: 'https://api.example.invalid/api/v1',
    appEnv: mock ? 'development' : 'test', apiMode: mock ? 'mock' : 'real' }, { fetchImpl, scenario: 'childRegistered' });
  if (!client.ok) throw new Error('Invalid fixture');
  const entry = createEntryController(client.value, () => 1);
  await entry.start();
  function current() {
    const route = entry.getSnapshot();
    const setup = route.kind === 'route' && entry.getGuardianSetup(route.visit);
    if (!setup) throw new Error('Missing guardian setup');
    return setup;
  }
  const flow = current();
  flow.open();
  async function pinStage() {
    post.mockImplementationOnce(issued).mockImplementationOnce(verified);
    await flow.issue();
    flow.changeCode('012345');
    await flow.verify();
    expect(flow.getSnapshot()?.stage).toBe('pin');
  }
  return { entry, flow, current, me, post, fetchImpl, pinStage, api: client.value };
}

afterEach(() => { jest.useRealTimers(); });

it('보호자용 발급 요청에 주소를 넣지 않고 한 번만 저장하며 PIN과 토큰을 화면에 전달하지 않는다', async () => {
  const { flow, fetchImpl, post } = await fixture();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'request', email: 'gu••••••@example.test' });
  post.mockImplementationOnce(issued).mockImplementationOnce(verified).mockReturnValueOnce(new Response(null, { status: 204 }));
  await Promise.all([flow.issue(), flow.issue()]);
  flow.changeCode('012345');
  await Promise.all([flow.verify(), flow.verify()]);
  expect(JSON.stringify(flow.getSnapshot())).not.toContain(grant);
  await flow.save(' 012');
  await flow.save('１２３４');
  await Promise.all([flow.save('0031'), flow.save('9999')]);
  expect(flow.getSnapshot()).toMatchObject({ stage: 'complete', code: '' });
  expect(JSON.stringify(flow.getSnapshot())).not.toContain('0031');
  const posts = fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(posts.map(([url, init]) => [new URL(url).pathname, JSON.parse(String(init.body))])).toEqual([
    ['/api/v1/auth/email-verifications', { purpose: 'PIN_SETUP' }],
    ['/api/v1/auth/email-verifications/verify', { challengeId: id, code: '012345' }],
    ['/api/v1/guardian/pin', { pin: '0031', verificationToken: grant }],
  ]);
  for (const [, init] of posts) {
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe('sample');
  }
  flow.close();
  flow.open();
  await flow.issue();
  expect(flow.getSnapshot()?.stage).toBe('alreadySet');
  expect(post).toHaveBeenCalledTimes(3);
});

it('DEV Mock에서 잘못된 번호를 고치고 설정 후 복귀하면 PIN 확인이 필요하며 자동 해제하지 않는다', async () => {
  const { flow, entry, current, api, fetchImpl } = await fixture(true);
  await flow.issue();
  flow.changeCode('123456');
  await flow.verify();
  expect(flow.getSnapshot()?.issue).toBe('code');
  flow.changeCode('012345');
  expect(flow.getSnapshot()?.issue).toBeUndefined();
  await flow.verify();
  await flow.save('0123');
  expect(flow.getSnapshot()?.stage).toBe('complete');
  entry.suspend();
  await entry.resume();
  current().open();
  expect(current().getSnapshot()?.stage).toBe('alreadySet');
  const me = await api.request({ method: 'GET', path: '/auth/me' });
  expect(me.kind === 'response' && await me.response.json()).toMatchObject({ data: { hasPin: true, guardianUnlockedUntil: null } });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('메일 앱 복귀 시 같은 계정의 유효한 발급 건과 기한만 복구하고 옛 화면의 동작을 차단한다', async () => {
  const { flow, post, entry, current } = await fixture();
  post.mockImplementationOnce(issued).mockImplementationOnce(verified);
  await flow.issue();
  const until = flow.getSnapshot()?.expiresAt;
  flow.changeCode('012');
  entry.suspend();
  await entry.resume();
  expect(current().getSnapshot()).toMatchObject({ stage: 'code', code: '', expiresAt: until });
  await flow.issue();
  current().changeCode('012345');
  await current().verify();
  expect(current().getSnapshot()?.stage).toBe('pin');
  const old = current();
  entry.suspend();
  await entry.resume();
  await old.save('0123');
  expect(current().getSnapshot()).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});

it.each([{ accountId: childId }, { childId: id }, { hasPin: true }])('복귀 시 변경된 상태에 이전 인증을 넘기지 않는다 %o', async change => {
  const { flow, post, entry, current, me } = await fixture();
  post.mockImplementationOnce(issued);
  await flow.issue();
  entry.suspend();
  Object.assign(me, change);
  await entry.resume();
  expect(current().getSnapshot()).toBeNull();
  current().open();
  expect(current().getSnapshot()?.stage).toBe(me.hasPin ? 'alreadySet' : 'request');
});

it('메일 앱에서 만료되면 재발급만 허용하고 PIN 입력 중 기한이 지나면 저장하지 않는다', async () => {
  jest.useFakeTimers();
  const { flow, post, entry, current } = await fixture();
  post.mockImplementationOnce(issued).mockImplementationOnce(issued).mockImplementationOnce(verified);
  await flow.issue();
  entry.suspend();
  jest.advanceTimersByTime(60_000);
  await entry.resume();
  const resumed = current();
  expect(resumed.getSnapshot()?.issue).toBe('codeExpired');
  resumed.changeCode('012345');
  await resumed.verify();
  expect(post).toHaveBeenCalledTimes(1);
  await resumed.issue();
  resumed.changeCode('012345');
  await resumed.verify();
  jest.advanceTimersByTime(20_000);
  await resumed.save('0000');
  expect(resumed.getSnapshot()?.stage).toBe('expired');
  resumed.confirm();
  expect(resumed.getSnapshot()?.stage).toBe('request');
  expect(post).toHaveBeenCalledTimes(3);
});

it.each<[number, string, string]>([
  [400, 'VERIFICATION_INVALID', 'expired'], [400, 'VALIDATION_FAILED', 'failed'],
  [403, 'CSRF_INVALID', 'failed'], [403, 'PIN_SETUP_AUTHORIZATION_REQUIRED', 'forbidden'],
  [409, 'PIN_ALREADY_SET', 'alreadySet'], [429, 'RATE_LIMITED', 'limited'], [503, 'AUTH_STATE_UNAVAILABLE', 'unknown'],
])('저장 %s %s 후 자동 반복하지 않는다', async (status, code, stage) => {
  const { flow, post, pinStage, fetchImpl } = await fixture();
  await pinStage();
  post.mockReturnValueOnce(error(status, code, { 'Retry-After': '3' }));
  await flow.save('0000');
  expect(flow.getSnapshot()?.stage).toBe(stage);
  expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  await flow.save('0000');
  expect(post).toHaveBeenCalledTimes(3);
  if (code === 'CSRF_INVALID') expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/csrf'))).toHaveLength(3);
});

it('저장 중 401은 공통 로그인 경로로 전환한다', async () => {
  const { flow, post, pinStage, entry } = await fixture();
  await pinStage();
  post.mockReturnValueOnce(error(401, 'AUTHENTICATION_REQUIRED'));
  await flow.save('0123');
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  expect(flow.getSnapshot()).toBeNull();
});

it('응답 유실 후 확인은 현재 상태만 다시 조회한다', async () => {
  const { flow, post, pinStage, me, fetchImpl, current } = await fixture();
  await pinStage();
  post.mockImplementationOnce(async () => { throw new TypeError(); });
  await flow.save('0123');
  expect(flow.getSnapshot()?.stage).toBe('unknown');
  me.hasPin = true;
  flow.close();
  await new Promise(resolve => setTimeout(resolve, 0));
  current().open();
  expect(current().getSnapshot()?.stage).toBe('alreadySet');
  expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/me'))).toHaveLength(2);
  expect(post).toHaveBeenCalledTimes(3);
});

it('짧은 계정과 따옴표 주소도 로컬 부분을 그대로 노출하지 않는다', () => {
  expect(maskedEmail('a@example.test')).toBe('•@example.test');
  expect(maskedEmail('"test@name"@example.test')).toBe('"t•••••••••@example.test');
});

it('재발급 전 CSRF 통신 실패는 기존 번호 입력과 만료를 유지하고 전송 뒤 유실은 번호를 폐기한다', async () => {
  const { flow, post, fetchImpl } = await fixture();
  post.mockImplementationOnce(issued);
  await flow.issue();
  flow.changeCode('0123');
  const expiresAt = flow.getSnapshot()?.expiresAt;
  fetchImpl.mockRejectedValueOnce(new TypeError());
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: 'resendNetwork', code: '0123', expiresAt });
  expect(post).toHaveBeenCalledTimes(1);
  post.mockImplementationOnce(async () => { throw new TypeError(); });
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: 'resendNetwork', code: '', expiresAt: undefined });
  flow.changeCode('012345');
  await flow.verify();
  expect(post).toHaveBeenCalledTimes(2);
});

it('저장 30초 무응답은 요청을 중단하고 늦은 성공을 폐기한다', async () => {
  jest.useFakeTimers();
  const { flow, pinStage, post, fetchImpl } = await fixture();
  await pinStage();
  let finish!: (response: Response) => void;
  post.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const writing = flow.save('0000');
  await jest.advanceTimersByTimeAsync(29_999);
  flow.close();
  expect(flow.getSnapshot()?.stage).toBe('saving');
  await jest.advanceTimersByTimeAsync(1);
  await writing;
  expect(fetchImpl.mock.calls.at(-1)?.[1].signal?.aborted).toBe(true);
  expect(flow.getSnapshot()?.stage).toBe('unknown');
  finish(new Response(null, { status: 204 }));
  await jest.advanceTimersByTimeAsync(0);
  expect(flow.getSnapshot()?.stage).toBe('unknown');
  expect(post).toHaveBeenCalledTimes(3);
});

it.each([false, true])('저장 중 복귀하면 현재 hasPin=%s에 따라 기존 요청만 확인하고 늦은 응답은 무시한다', async hasPin => {
  const { flow, pinStage, post, entry, current, me } = await fixture();
  await pinStage();
  let finish!: (response: Response) => void;
  let sent!: () => void;
  const started = new Promise<void>(resolve => { sent = resolve; });
  post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; sent(); }));
  const writing = flow.save('0000');
  await started;
  entry.suspend();
  me.hasPin = hasPin;
  await entry.resume();
  const restored = current();
  expect(restored.getSnapshot()?.stage).toBe(hasPin ? 'alreadySet' : 'unknown');
  finish(new Response(null, { status: 204 }));
  await writing;
  await restored.save('0000');
  expect(restored.getSnapshot()?.stage).toBe(hasPin ? 'alreadySet' : 'unknown');
  expect(post).toHaveBeenCalledTimes(3);
});

it('유효한 발급 제한은 같은 계정에서만 유지하고 확인 요청은 허용한다', async () => {
  jest.useFakeTimers();
  const { flow, post, entry, current } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '9' }))
    .mockImplementationOnce(verified);
  await flow.issue();
  await flow.issue();
  const deadline = Date.now() + 9000;
  expect(flow.getSnapshot()).toMatchObject({ issueRetryAt: deadline, verifyRetryAt: undefined });
  expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  entry.suspend();
  await entry.resume();
  expect(current().getSnapshot()?.issueRetryAt).toBe(deadline);
  await current().issue();
  expect(post).toHaveBeenCalledTimes(2);
  current().changeCode('012345');
  await current().verify();
  expect(current().getSnapshot()?.stage).toBe('pin');
});

it('재발급 실패는 최초 메일 발송 실패와 구별하고 새 번호를 직접 다시 요청한다', async () => {
  const { flow, post } = await fixture();
  post.mockReturnValueOnce(error(503, 'EMAIL_DELIVERY_UNAVAILABLE')).mockImplementationOnce(issued)
    .mockReturnValueOnce(error(503, 'EMAIL_DELIVERY_UNAVAILABLE')).mockImplementationOnce(issued);
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'request', issue: 'delivery' });
  await flow.issue();
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: 'reissueFailed', code: '' });
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: undefined, expiresAt: expect.any(Number) });
});

it('저장 제한은 닫거나 앱을 전환해도 무시할 수 없고 해제 후 새 메일 인증을 사용자가 시작한다', async () => {
  jest.useFakeTimers();
  const { flow, post, pinStage, entry, current } = await fixture();
  await pinStage();
  post.mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '4' }));
  await flow.save('0000');
  flow.confirm();
  entry.suspend();
  await entry.resume();
  jest.advanceTimersByTime(3999);
  const restored = current();
  restored.open();
  await restored.issue();
  expect(restored.getSnapshot()?.stage).toBe('limited');
  restored.confirm();
  jest.advanceTimersByTime(1);
  restored.open();
  expect(restored.getSnapshot()?.stage).toBe('request');
  expect(post).toHaveBeenCalledTimes(3);
});

it('409 확인 후에는 상태를 다시 조회하며 PIN 덮어쓰기나 잠금 해제를 요청하지 않는다', async () => {
  const { flow, post, pinStage, entry, current, me, fetchImpl } = await fixture();
  await pinStage();
  post.mockReturnValueOnce(error(409, 'PIN_ALREADY_SET'));
  await flow.save('0000');
  expect(flow.getSnapshot()?.stage).toBe('alreadySet');
  me.hasPin = true;
  const returned = new Promise<void>(resolve => {
    const unsubscribe = entry.subscribe(() => {
      if (entry.getSnapshot().kind === 'route') { unsubscribe(); resolve(); }
    });
  });
  flow.confirm();
  await returned;
  current().open();
  expect(current().getSnapshot()?.stage).toBe('alreadySet');
  expect(fetchImpl.mock.calls.filter(([url]) => url.endsWith('/auth/me'))).toHaveLength(2);
  expect(post).toHaveBeenCalledTimes(3);
});

it.each([false, true])('메일 확인 전 CSRF 제한은 같은 계정 복귀에만 적용한다 (교체=%s)', async changed => {
  jest.useFakeTimers();
  const { entry, me, current, flow, post, fetchImpl } = await fixture();
  post.mockImplementationOnce(issued);
  await flow.issue();
  flow.changeCode('012345');
  fetchImpl.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '12' }));
  await flow.verify();
  const deadline = Date.now() + 12_000;
  expect(flow.getSnapshot()).toMatchObject({ issueRetryAt: deadline, verifyRetryAt: deadline });
  expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  entry.suspend();
  if (changed) me.accountId = childId;
  await entry.resume();
  const checks = () => fetchImpl.mock.calls.filter(([url]) => url.endsWith('/csrf')).length;
  if (changed) {
    expect(checks()).toBe(3);
    expect(current().getSnapshot()).toBeNull();
    current().open();
    expect(current().getSnapshot()?.issueRetryAt).toBeUndefined();
  } else {
    expect(checks()).toBe(2);
    expect(entry.getSnapshot()).toMatchObject({ kind: 'error', reason: 'rate_limited', retryAt: deadline });
    jest.advanceTimersByTime(12_000);
    expect(checks()).toBe(2);
    await entry.retry();
    expect(checks()).toBe(3);
    expect(current().getSnapshot()?.stage).toBe('code');
  }
  expect(post).toHaveBeenCalledTimes(1);
});

it.each(['delivery', 'network'])('만료 후 새 발급 %s 실패는 이전 만료 안내로 덮지 않는다', async failure => {
  jest.useFakeTimers();
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockImplementationOnce(async () => {
    if (failure === 'network') throw new TypeError();
    return error(503, 'EMAIL_DELIVERY_UNAVAILABLE');
  }).mockImplementationOnce(issued);
  await flow.issue();
  jest.advanceTimersByTime(60_000);
  flow.syncTime();
  expect(flow.getSnapshot()?.issue).toBe('codeExpired');
  await flow.issue();
  flow.syncTime();
  expect(flow.getSnapshot()?.issue).toBe(failure === 'network' ? 'resendNetwork' : 'reissueFailed');
  expect(post).toHaveBeenCalledTimes(2);
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', expiresAt: expect.any(Number), issue: undefined });
});

it.each([0, 60_000])('재발급 시점 %i ms의 AUTH_STATE_UNAVAILABLE은 이전 번호와 기한을 지우고 보안 안내만 유지한다', async elapsed => {
  jest.useFakeTimers();
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(503, 'AUTH_STATE_UNAVAILABLE')).mockImplementationOnce(issued);
  await flow.issue();
  flow.changeCode('012345');
  jest.advanceTimersByTime(elapsed);
  flow.syncTime();
  if (elapsed) expect(flow.getSnapshot()?.issue).toBe('codeExpired');
  await flow.issue();
  jest.advanceTimersByTime(60_000);
  flow.syncTime();
  flow.changeCode('012345');
  await flow.verify();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', busy: false, issue: 'security', code: '', expiresAt: undefined });
  expect(post).toHaveBeenCalledTimes(2);
  await flow.issue();
  expect(post).toHaveBeenCalledTimes(3);
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: undefined, code: '', expiresAt: expect.any(Number) });
});

it.each(['issue', 'verify', 'resend'])('메일 %s 중 CSRF_INVALID는 해당 단계에서 보안 확인 후 수동 재시도한다', async action => {
  const { flow, post } = await fixture();
  if (action !== 'issue') {
    post.mockImplementationOnce(issued);
    await flow.issue();
    flow.changeCode('012345');
  }
  post.mockReturnValueOnce(error(403, 'CSRF_INVALID'));
  const submit = action === 'verify' ? flow.verify : flow.issue;
  await submit();
  expect(flow.getSnapshot()).toMatchObject({ stage: action === 'issue' ? 'request' : 'code', busy: false });
  expect(flow.getSnapshot()?.issue).toBe('security');
  expect(post).toHaveBeenCalledTimes(action === 'issue' ? 1 : 2);
  post.mockImplementationOnce(action === 'verify' ? verified : issued);
  await submit();
  expect(flow.getSnapshot()?.stage).toBe(action === 'verify' ? 'pin' : 'code');
});

it.each([59_999, 60_000, 60_001])('번호 확인 오류가 %i ms에 도착해도 발송 실패를 표시하지 않는다', async elapsed => {
  jest.useFakeTimers();
  const { flow, post, fetchImpl } = await fixture();
  post.mockImplementationOnce(issued).mockImplementationOnce(async () => {
    jest.advanceTimersByTime(elapsed);
    return error(400, 'VERIFICATION_INVALID');
  });
  await flow.issue();
  flow.changeCode('012345');
  await flow.verify();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', busy: false,
    issue: elapsed < 60_000 ? 'code' : 'codeExpired', code: elapsed < 60_000 ? '012345' : '' });
  expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => new URL(url).pathname))
    .toEqual(['/api/v1/auth/email-verifications', '/api/v1/auth/email-verifications/verify']);
});

it('확인 결과가 기한 전에 불명확하면 발송 실패로 오인하지 않고 직접 새 번호를 받는다', async () => {
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(503, 'AUTH_STATE_UNAVAILABLE')).mockImplementationOnce(issued);
  await flow.issue();
  flow.changeCode('012345');
  await flow.verify();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: 'security', code: '', expiresAt: undefined });
  expect(post).toHaveBeenCalledTimes(2);
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: undefined, expiresAt: expect.any(Number) });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it.each(['issue', 'verify', 'save'])('429 %s 헤더를 받은 후 본문 대기 중 이탈해도 최초 기한을 넘기거나 앞당기지 않는다', async action => {
  jest.useFakeTimers();
  const { flow, post, entry, current, pinStage } = await fixture();
  if (action === 'save') await pinStage();
  if (action === 'verify') {
    post.mockImplementationOnce(issued);
    await flow.issue();
    flow.changeCode('012345');
  }
  const response = error(429, 'RATE_LIMITED', { 'Retry-After': '6' });
  const read = deferred<void>();
  const body = deferred<string>();
  jest.spyOn(response, 'text').mockImplementation(() => { read.resolve(); return body.promise; });
  post.mockReturnValueOnce(response);
  const deadline = Date.now() + 6000;
  const request = action === 'save' ? flow.save('0123') : action === 'verify' ? flow.verify() : flow.issue();
  await read.promise;
  if (action === 'issue') flow.close();
  else entry.suspend();
  jest.advanceTimersByTime(2000);
  if (action !== 'issue') await entry.resume();
  const restored = current();
  restored.open();
  expect(restored.getSnapshot()?.[action === 'verify' ? 'verifyRetryAt' : 'issueRetryAt']).toBe(deadline);
  body.resolve(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'synthetic', requestId: id } }));
  await request;
  expect(restored.getSnapshot()?.[action === 'verify' ? 'verifyRetryAt' : 'issueRetryAt']).toBe(deadline);
  if (action === 'save') expect(restored.getSnapshot()?.stage).toBe('limited');
});

it.each([false, true])('로그아웃 거절 중 이탈 시 발급 제한은 같은 계정에만 남는다 (교체=%s)', async changed => {
  jest.useFakeTimers();
  const { flow, post, me, entry, current } = await fixture();
  const sent = deferred<void>();
  const logout = deferred<Response>();
  post.mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '8' }))
    .mockImplementationOnce(() => { sent.resolve(); return logout.promise; });
  await flow.issue();
  const deadline = Date.now() + 8000;
  flow.close();
  const leaving = entry.submitLogout();
  await sent.promise;
  entry.suspend();
  if (changed) me.accountId = childId;
  await entry.resume();
  logout.resolve(error(400, 'VALIDATION_FAILED'));
  await leaving;
  current().open();
  expect(current().getSnapshot()?.issueRetryAt).toBe(changed ? undefined : deadline);
  if (!changed) {
    await current().issue();
    expect(post).toHaveBeenCalledTimes(2);
  }
});

it('DEV Mock 오답 5회 후 바로 재발급하고 확인 제한 1초가 지나면 새 번호를 확인할 수 있다', async () => {
  jest.useFakeTimers();
  const { flow, fetchImpl } = await fixture(true);
  await flow.issue();
  flow.changeCode('000000');
  for (let i = 0; i < 4; i++) {
    await flow.verify();
    expect(flow.getSnapshot()?.issue).toBe('code');
    expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  }
  await flow.verify();
  const verifyRetryAt = Date.now() + 1000;
  expect(flow.getSnapshot()).toMatchObject({ showResendHint: true, verifyRetryAt, issueRetryAt: undefined });
  await flow.issue();
  expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  expect(flow.getSnapshot()).toMatchObject({ code: '', verifyRetryAt });
  flow.changeCode('012345');
  await flow.verify();
  expect(flow.getSnapshot()?.stage).toBe('code');
  jest.advanceTimersByTime(1000);
  await flow.verify();
  expect(flow.getSnapshot()?.stage).toBe('pin');
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each(['', 'invalid', '3'])('번호 확인 429(%s)의 재전송 도움말은 기한이 지나도 남고 기존 번호 확인을 허용한다', async value => {
  jest.useFakeTimers();
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED', value ? { 'Retry-After': value } : {}))
    .mockImplementationOnce(verified);
  await flow.issue();
  const expiresAt = flow.getSnapshot()?.expiresAt;
  flow.changeCode('123456');
  await flow.verify();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', showResendHint: true, expiresAt, code: '123456',
    verifyRetryAt: value === '3' ? Date.now() + 3000 : undefined, issue: value === '3' ? undefined : 'limited' });
  flow.changeCode('012345');
  if (value === '3') await flow.verify();
  jest.advanceTimersByTime(3000);
  flow.syncTime();
  expect(flow.getSnapshot()?.showResendHint).toBe(true);
  expect(post).toHaveBeenCalledTimes(2);
  await flow.verify();
  expect(flow.getSnapshot()?.stage).toBe('pin');
  expect(flow.getSnapshot()?.showResendHint).not.toBe(true);
  expect(post).toHaveBeenCalledTimes(3);
});

it('같은 번호의 재전송 제한과 앱 복귀 후에도 도움말을 유지하고 새 발급 성공 시에만 지운다', async () => {
  jest.useFakeTimers();
  const { flow, post, entry, current } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '9' }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '3' })).mockImplementationOnce(issued);
  await flow.issue();
  flow.changeCode('123456');
  await flow.verify();
  await flow.issue();
  const verifyRetryAt = Date.now() + 9000;
  const issueRetryAt = Date.now() + 3000;
  expect(flow.getSnapshot()).toMatchObject({ showResendHint: true, issueRetryAt, verifyRetryAt });
  entry.suspend();
  await entry.resume();
  const restored = current();
  expect(restored.getSnapshot()).toMatchObject({ showResendHint: true, code: '', issueRetryAt, verifyRetryAt });
  jest.advanceTimersByTime(3000);
  expect(post).toHaveBeenCalledTimes(3);
  await restored.issue();
  expect(restored.getSnapshot()?.showResendHint).not.toBe(true);
  expect(restored.getSnapshot()?.verifyRetryAt).toBe(verifyRetryAt);
});

it.each(['expiry', 'close', 'account'])('확인 제한 도움말은 %s 이후 남기지 않는다', async action => {
  jest.useFakeTimers();
  const { flow, post, entry, current, me } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '90' }));
  await flow.issue();
  flow.changeCode('123456');
  await flow.verify();
  expect(flow.getSnapshot()?.showResendHint).toBe(true);
  if (action === 'expiry') {
    jest.advanceTimersByTime(60_000);
    flow.syncTime();
    expect(flow.getSnapshot()?.issue).toBe('codeExpired');
  } else if (action === 'close') {
    flow.close();
    flow.open();
  } else {
    entry.suspend();
    me.accountId = childId;
    await entry.resume();
    current().open();
    expect(current().getSnapshot()?.verifyRetryAt).toBeUndefined();
  }
  expect(current().getSnapshot()?.showResendHint).not.toBe(true);
  expect(post).toHaveBeenCalledTimes(2);
});

it.each(['', '0', 'invalid', '9007199254741'])('기한을 정할 수 없는 재전송 429(%s)는 기존 번호 확인을 막지 않는다', async value => {
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED', value ? { 'Retry-After': value } : {}))
    .mockImplementationOnce(verified);
  await flow.issue();
  const expiresAt = flow.getSnapshot()?.expiresAt;
  flow.changeCode('012345');
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', issue: 'limited', code: '012345', expiresAt,
    issueRetryAt: undefined, verifyRetryAt: undefined });
  await flow.verify();
  expect(flow.getSnapshot()?.stage).toBe('pin');
  expect(post).toHaveBeenCalledTimes(3);
});

it.each(['verify', 'resend'])('기한 없는 재전송 제한 뒤 %s에 기한이 오면 이전 안내를 지우고 두 제한을 독립 적용한다', async action => {
  jest.useFakeTimers();
  const { flow, post } = await fixture();
  post.mockImplementationOnce(issued).mockReturnValueOnce(error(429, 'RATE_LIMITED'))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '3' }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '6' }))
    .mockImplementationOnce(verified);
  await flow.issue();
  flow.changeCode('012345');
  await flow.issue();
  expect(flow.getSnapshot()?.issue).toBe('limited');
  const verifyFirst = action === 'verify';
  await (verifyFirst ? flow.verify() : flow.issue());
  expect(flow.getSnapshot()?.issue).toBeUndefined();
  await (verifyFirst ? flow.issue() : flow.verify());
  expect(flow.getSnapshot()).toMatchObject({ stage: 'code', code: '012345', issue: undefined,
    issueRetryAt: Date.now() + (verifyFirst ? 6000 : 3000), verifyRetryAt: Date.now() + (verifyFirst ? 3000 : 6000) });
  await flow.issue();
  await flow.verify();
  expect(post).toHaveBeenCalledTimes(4);
  jest.advanceTimersByTime(6000);
  flow.syncTime();
  expect(flow.getSnapshot()?.issue).toBeUndefined();
  await flow.verify();
  expect(flow.getSnapshot()?.stage).toBe('pin');
});

it.each(['verify', 'resend'])('%s POST 전 CSRF 대기에서 전환하면 발급 건만 복귀하고 입력은 비운다', async action => {
  jest.useFakeTimers();
  const { flow, post, fetchImpl, entry, current } = await fixture();
  post.mockImplementationOnce(issued).mockImplementationOnce(verified);
  await flow.issue();
  const expiresAt = flow.getSnapshot()?.expiresAt;
  flow.changeCode('012345');
  const sent = deferred<void>();
  const csrf = deferred<Response>();
  fetchImpl.mockImplementationOnce(async () => { sent.resolve(); return csrf.promise; });
  const attempt = action === 'verify' ? flow.verify() : flow.issue();
  await sent.promise;
  entry.suspend();
  jest.advanceTimersByTime(1000);
  csrf.resolve(json({ token: 'sample', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' }));
  await attempt;
  await entry.resume();
  expect(post).toHaveBeenCalledTimes(1);
  expect(current().getSnapshot()).toMatchObject({ stage: 'code', busy: false, expiresAt, code: '' });
  current().changeCode('012345');
  await current().verify();
  expect(current().getSnapshot()?.stage).toBe('pin');
});

it('로그아웃이 확정되면 같은 계정으로 다시 로그인해도 이전 발급 제한은 복원하지 않는다', async () => {
  const { flow, entry, post, current } = await fixture();
  post.mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '30' }))
    .mockReturnValueOnce(new Response(null, { status: 204 }))
    .mockReturnValueOnce(json({ data: account })).mockImplementationOnce(issued);
  await flow.issue();
  expect(flow.getSnapshot()?.issueRetryAt).toBeDefined();
  flow.close();
  await entry.submitLogout();
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  await entry.submitLogin(account.email, 'synthetic');
  current().open();
  expect(current().getSnapshot()?.issueRetryAt).toBeUndefined();
  await current().issue();
  expect(current().getSnapshot()?.stage).toBe('code');
});

it.each(['verify', 'resend'])('%s POST 이후 이탈하면 이전 번호와 늦은 결과를 복원하지 않는다', async action => {
  const { flow, post, entry, current } = await fixture();
  const sent = deferred<void>();
  const pending = deferred<Response>();
  post.mockImplementationOnce(issued).mockImplementationOnce(() => { sent.resolve(); return pending.promise; });
  await flow.issue();
  flow.changeCode('012345');
  const actionRequest = action === 'verify' ? flow.verify() : flow.issue();
  await sent.promise;
  entry.suspend();
  await entry.resume();
  pending.resolve(action === 'verify' ? verified() : issued());
  await actionRequest;
  expect(current().getSnapshot()).toBeNull();
  current().open();
  expect(current().getSnapshot()).toMatchObject({ stage: 'request', code: '', expiresAt: undefined });
  expect(post).toHaveBeenCalledTimes(2);
});

import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch, type ApiResult } from '../api/client';
import { createEmailVerification, type VerificationPurpose } from './emailVerification';

const email = ' Someone+Signup@example.test ';
const id = '88888888-8888-4888-8888-888888888888';
const secondId = '11111111-1111-4111-8111-111111111111';
const token = id + '.' + 'a'.repeat(43);
const initialTime = Date.parse('2030-10-01T01:00:00Z');
const expiresAt = '2030-10-01T10:02:01.123456+09:00';
const tokenExpiresAt = '2030-10-01T10:10:00+09:00';
const issuePath = '/api/v1/auth/email-verifications';
const issued = { challengeId: id, expiresAt };
const granted = { verificationToken: token, tokenExpiresAt };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function error(status: number, code: string, headers?: Record<string, string>) {
  return json({ error: { code, message: 'private server text', requestId: id } }, status, headers);
}

function fixture(purpose: VerificationPurpose = 'SIGNUP') {
  const reply = jest.fn<() => Response | Promise<Response>>();
  const send = jest.fn<ApiFetch>(async (url) => {
    if (url.endsWith('/csrf')) {
      return json({ token: 'sample', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' });
    }
    return reply();
  });
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://api.example.invalid/api/v1' },
    { fetchImpl: send });
  if (!result.ok) throw new Error('Invalid fixture config');
  const receive = jest.fn<(response: ApiResult) => Promise<boolean>>().mockResolvedValue(false);
  let active = true;
  const onPinUnavailable = jest.fn();
  const onCsrfLimited = jest.fn<(deadline: number, announce?: boolean) => void>();
  const flow = createEmailVerification(result.value, purpose, {
    receiveProtectedAuthResult: receive, isActive: () => active, onPinUnavailable, onCsrfLimited,
  });
  flow.setEmail(email);
  flow.openEmail();
  return {
    flow, reply, send, receive, onPinUnavailable, onCsrfLimited, api: result.value,
    deactivate: () => { active = false; }, activate: () => { active = true; },
    posts: () => send.mock.calls.filter(([, init]) => init.method === 'POST'),
  };
}

beforeEach(() => { jest.spyOn(Date, 'now').mockReturnValue(initialTime); });
afterEach(() => { jest.restoreAllMocks(); });

it.each(['SIGNUP', 'RESET_PASSWORD', 'PIN_SETUP', 'PIN_RESET'] as const)(
  '%s sends the exact fields, verifies a leading zero, hands off only to its purpose once', async (purpose) => {
    const { flow, reply, posts } = fixture(purpose);
    expect(posts()).toHaveLength(0);
    reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: granted }));
    await Promise.all([flow.issue(), flow.issue()]);
    const [url, request] = posts()[0];
    expect(new URL(url).pathname).toBe(issuePath);
    expect(JSON.parse(String(request.body))).toEqual(purpose.startsWith('PIN') ? { purpose } : { email, purpose });
    expect(new Headers(request.headers).get('X-XSRF-TOKEN')).toBe('sample');
    expect(request.credentials).toBe('include');
    expect(flow.getSnapshot()).toMatchObject({ step: 'code', expiresAt: Date.parse(expiresAt) + 1 });
    await Promise.all([flow.verify('012345'), flow.verify('012345')]);
    expect(posts()).toHaveLength(2);
    expect(new URL(posts()[1][0]).pathname).toBe(issuePath + '/verify');
    expect(JSON.parse(String(posts()[1][1].body))).toEqual({ challengeId: id, code: '012345' });
    expect(flow.getSnapshot()).toMatchObject({ step: 'success', tokenExpiresAt: Date.parse(tokenExpiresAt) });
    expect(JSON.stringify(flow.getSnapshot())).not.toContain(token);
    flow.finish();
    expect(flow.getSnapshot().step).toBe('verified');
    expect(flow.takeToken(purpose === 'SIGNUP' ? 'RESET_PASSWORD' : 'SIGNUP')).toBeUndefined();
    expect(flow.takeToken(purpose)).toBe(token);
    expect(flow.takeToken(purpose)).toBeUndefined();
  });

it('keeps a delivered code on a mail app visit and uses the new challenge after resend', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  flow.suspend();
  expect(flow.getSnapshot().step).toBe('code');
  reply.mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  reply.mockReturnValueOnce(error(400, 'VERIFICATION_INVALID'));
  await flow.verify('123456');
  expect(JSON.parse(String(posts()[2][1].body)).challengeId).toBe(secondId);
  expect(flow.getSnapshot()).toMatchObject({ step: 'code', challengeId: secondId, message: expect.any(String) });
  expect(flow.getSnapshot().message).not.toContain('private server text');
});

it('protects rate limits even on close/reopen and refuses to replace a still-current code on rejected resend', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '13' }));
  await flow.issue();
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ challengeId: id, issueRetryAt: initialTime + 13000 });
  flow.closeDialog();
  flow.openEmail();
  await flow.issue();
  expect(posts()).toHaveLength(2);
  jest.spyOn(Date, 'now').mockReturnValue(initialTime + 13000);
  reply.mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  expect(flow.getSnapshot().challengeId).toBe(secondId);
});

it('prevents expired code and expired token use at the server deadline', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt) + 1);
  await flow.verify('012345');
  expect(posts()).toHaveLength(1);
  expect(flow.getSnapshot().message).toBeTruthy();
  jest.spyOn(Date, 'now').mockReturnValue(initialTime);
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: granted }));
  await flow.issue();
  await flow.verify('012345');
  flow.finish();
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(tokenExpiresAt));
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
  expect(flow.getSnapshot().step).not.toBe('verified');
});

it('accepts the already delivered number during a resend cooldown', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '13' }))
    .mockReturnValueOnce(json({ data: granted }));
  await flow.issue();
  await flow.issue();
  await flow.verify('012345');
  expect(posts()).toHaveLength(3);
  expect(flow.getSnapshot().step).toBe('success');
});

it('allows issuance during a verification cooldown and waits before checking the new number', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '13' }))
    .mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  await flow.verify('012345');
  await flow.issue();
  await flow.verify('012345');
  expect(posts()).toHaveLength(3);
  expect(flow.getSnapshot()).toMatchObject({ challengeId: secondId, verifyRetryAt: initialTime + 13000 });
});

it('안내 타이머가 끝난 뒤에 이전 번호의 오답 응답이 오면 새 발급 상태로 전환한다', async () => {
  const { flow, reply } = fixture();
  let answer!: (response: Response) => void;
  const held = new Promise<Response>(resolve => { answer = resolve; });
  let sent!: () => void;
  const started = new Promise<void>(resolve => { sent = resolve; });
  reply.mockReturnValueOnce(json({ data: issued })).mockImplementationOnce(() => { sent(); return held; });
  await flow.issue();
  const check = flow.verify('012345');
  await started;
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt) + 1);
  flow.syncTime();
  answer(error(400, 'VERIFICATION_INVALID'));
  await check;
  expect(flow.getSnapshot()).toMatchObject({ step: 'email', busy: false, reissue: true, message: '새 인증번호를 받아주세요.' });
  expect(flow.getSnapshot().challengeId).toBeUndefined();
});

it.each(['1234', '012345\n', '０１２３４５'])('refuses an invalid code', async (bad) => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  await flow.verify(bad);
  expect(posts()).toHaveLength(1);
  expect(flow.getSnapshot().message).toBeTruthy();
});

it('drops a late POST when the flow is closed or the app leaves the foreground', async () => {
  for (const discard of ['reset', 'suspend', 'inactive'] as const) {
    const { flow, reply, deactivate } = fixture();
    let release!: (response: Response) => void;
    let sent!: () => void;
    const sending = new Promise<void>(resolve => { sent = resolve; });
    reply.mockImplementationOnce(() => { sent(); return new Promise(resolve => { release = resolve; }); });
    const pending = flow.issue();
    await sending;
    if (discard === 'inactive') deactivate();
    else flow[discard]();
    release(json({ data: issued }));
    await pending;
    expect(flow.getSnapshot().challengeId).toBeUndefined();
  }
});

it('fails closed after a lost verification response and accepts only a fresh issue', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockImplementationOnce(() => { throw new Error('lost'); });
  await flow.issue();
  await flow.verify('012345');
  await flow.verify('012345');
  expect(posts()).toHaveLength(2);
  expect(flow.getSnapshot().challengeId).toBeUndefined();
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
});

it('recovers CSRF without replaying the failed email POST', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(error(403, 'CSRF_INVALID'));
  await flow.issue();
  expect(posts()).toHaveLength(1);
  expect(flow.getSnapshot()).toMatchObject({ busy: false, step: 'email', message: expect.any(String) });
});

it.each([['2029-01-01T10:00:00+09:00', id], ['2030-02-30T10:10:00+09:00', id],
  [expiresAt, 'invalid']])('rejects an unusable challenge DTO', async (date, challengeId) => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(json({ data: { challengeId, expiresAt: date } }));
  await flow.issue();
  expect(flow.getSnapshot().challengeId).toBeUndefined();
  expect(flow.getSnapshot().step).toBe('email');
});

it('rejects a grant issued for a different challenge', async () => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: {
    ...granted, verificationToken: secondId + '.' + 'b'.repeat(43),
  } }));
  await flow.issue();
  await flow.verify('012345');
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
  expect(flow.getSnapshot().step).toBe('email');
});

it('delivers 401 to the protected auth receiver before reading its body', async () => {
  const { flow, reply, receive } = fixture('PIN_SETUP');
  reply.mockReturnValueOnce(error(401, 'AUTHENTICATION_REQUIRED'));
  receive.mockImplementationOnce(async result => {
    expect(result.kind === 'response' && !result.response.bodyUsed).toBe(true);
    return true;
  });
  await flow.issue();
  expect(receive).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot().challengeId).toBeUndefined();
});

it.each<[number, string, boolean]>([[403, 'PIN_RESET_AUTHORIZATION_REQUIRED', true], [409, 'PIN_NOT_SET', true],
  [403, 'PIN_SETUP_AUTHORIZATION_REQUIRED', true], [409, 'PIN_ALREADY_SET', true], [401, 'AUTHENTICATION_REQUIRED', true],
  [503, 'EMAIL_DELIVERY_UNAVAILABLE', false], [503, 'AUTH_STATE_UNAVAILABLE', false]])('requires new issue on %s %s', async (status, code, terminal) => {
  const { flow, reply, onPinUnavailable } = fixture('PIN_RESET');
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(error(status, code));
  await flow.issue();
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ step: terminal ? 'form' : 'email', busy: false, message: expect.any(String) });
  expect(flow.getSnapshot().challengeId).toBeUndefined();
  if (terminal) expect(onPinUnavailable).toHaveBeenCalledWith(code.toLowerCase());
  else expect(onPinUnavailable).not.toHaveBeenCalled();
});

it('invalidates a verified grant when email or authenticated PIN context changes', async () => {
  for (const purpose of ['SIGNUP', 'PIN_SETUP'] as const) {
    const { flow, reply, api } = fixture(purpose);
    reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: granted }));
    await flow.issue();
    await flow.verify('012345');
    flow.finish();
    if (purpose === 'SIGNUP') flow.setEmail('other@example.test');
    else api.discardRequestContexts();
    expect(flow.takeToken(purpose)).toBeUndefined();
  }
});

it.each(['', 'invalid', 'a@', 'a @example.test', 'é@example.test'])('keeps an invalid address on the editable form', (address) => {
  const { flow, posts } = fixture();
  flow.closeDialog();
  flow.setEmail(address);
  flow.openEmail();
  expect(flow.getSnapshot()).toMatchObject({ step: 'form', email: address, emailFormatError: '이메일 주소를 확인해 주세요.' });
  expect(posts()).toHaveLength(0);
});

it('accepts trim and case normalization without rewriting a quoted or plus address', async () => {
  const { flow, reply, posts } = fixture();
  flow.closeDialog();
  const input = '\u00a0"Quoted@Mail".Name+Signup@example.test\u001c';
  flow.setEmail(input);
  flow.openEmail();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  expect(flow.getSnapshot().step).toBe('code');
  expect(JSON.parse(String(posts()[0][1].body)).email).toBe(input);
});

it('retains rate limit metadata even when it comes from the initial CSRF GET', async () => {
  const send = jest.fn<ApiFetch>().mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '3' }));
  const api = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl: send });
  if (!api.ok) throw new Error('Invalid config');
  const flow = createEmailVerification(api.value, 'SIGNUP');
  flow.setEmail(email);
  flow.openEmail();
  await flow.issue();
  await flow.issue();
  expect(send).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot()).toMatchObject({ issueRetryAt: initialTime + 3000, verifyRetryAt: initialTime + 3000 });
});

it.each([undefined, 'Mon, 01 Oct 2030 01:00:00 GMT', '1.5'])('shows a manual rate-limit error without inventing a wait', async retryAfter => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(error(429, 'RATE_LIMITED', retryAfter ? { 'Retry-After': retryAfter } : {}));
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ step: 'email', message: expect.any(String) });
  expect(flow.getSnapshot().issueRetryAt).toBeUndefined();
});

it('resending an already verified address revokes its previous unconsumed grant', async () => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: granted }))
    .mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  await flow.verify('012345');
  flow.finish();
  flow.openEmail();
  await flow.issue();
  flow.closeDialog();
  expect(flow.getSnapshot().step).toBe('form');
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
});

it('can finish or abandon the flow without accidentally consuming or exposing the grant', async () => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(json({ data: granted }));
  await flow.issue();
  await flow.verify('012345');
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
  flow.closeDialog();
  flow.reset();
  expect(flow.getSnapshot()).toEqual({ busy: false, email: '', step: 'form' });
  expect(flow.takeToken('SIGNUP')).toBeUndefined();
});

it('가입 중 앱 복귀 시 번호와 기한을 유지하고 오답을 고치면 필드 오류만 지운다', async () => {
  const { flow, reply, api } = fixture();
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(error(400, 'VERIFICATION_INVALID'))
    .mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  flow.setCodeDraft('0012');
  flow.suspend();
  api.discardRequestContexts();
  flow.syncTime();
  expect(flow.getSnapshot()).toMatchObject({ codeDraft: '0012', challengeId: id, expiresAt: Date.parse(expiresAt) + 1 });
  flow.setCodeDraft('001234');
  await flow.verify('001234');
  expect(flow.getSnapshot()).toMatchObject({ fieldCodeError: true, message: expect.any(String) });
  flow.setCodeDraft('00123');
  expect(flow.getSnapshot().fieldCodeError).toBeUndefined();
  expect(flow.getSnapshot().message).toBeUndefined();
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ codeDraft: '', challengeId: secondId });
  flow.setCodeDraft('456');
  flow.reset();
  expect(flow.getSnapshot().codeDraft).toBeUndefined();
});

it('공통 CSRF 대기 중 번호가 만료되면 확인 POST를 보내지 않고 재발급을 안내한다', async () => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  flow.setCodeDraft('012345');
  const checking = flow.verify('012345');
  jest.mocked(Date.now).mockReturnValue(Date.parse(expiresAt) + 1);
  await checking;
  expect(posts()).toHaveLength(1);
  expect(flow.getSnapshot()).toMatchObject({ step: 'email', email, reissue: true, message: '새 인증번호를 받아주세요.' });
  expect(flow.getSnapshot().codeDraft).toBeUndefined();
});

it.each(['verify', 'resend'])('가입 %s 시 캐시가 있어도 연결 실패를 먼저 확인하고 수동 재시도한다', async action => {
  const { flow, reply, send, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }))
    .mockReturnValueOnce(json({ data: action === 'verify' ? granted : { ...issued, challengeId: secondId } }));
  await flow.issue();
  flow.setCodeDraft('012345');
  const submit = () => action === 'verify' ? flow.verify('012345') : flow.issue();
  send.mockRejectedValueOnce(new TypeError('offline'));
  await Promise.all([submit(), submit()]);
  expect(flow.getSnapshot()).toMatchObject({
    step: 'code', codeDraft: '012345', challengeId: id, expiresAt: Date.parse(expiresAt) + 1,
    busy: false, message: '인터넷 연결을 확인해 주세요.',
  });
  expect(posts()).toHaveLength(1);
  expect(send.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/api/v1/auth/csrf', issuePath, '/api/v1/auth/csrf']);
  await submit();
  expect(send.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST', 'GET', 'GET', 'POST']);
  expect(flow.getSnapshot().step).toBe(action === 'verify' ? 'success' : 'code');
  expect(flow.getSnapshot().codeDraft).toBe(action === 'verify' ? undefined : '');
  expect(posts()).toHaveLength(2);
});

it.each(['verify', 'resend'])('가입 %s 직전 CSRF 429는 공통 기한을 적용하고 자동 전송하지 않는다', async action => {
  const { flow, reply, send, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  send.mockResolvedValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '7' }));
  await (action === 'verify' ? flow.verify('012345') : flow.issue());
  expect(flow.getSnapshot()).toMatchObject({
    step: 'code', issueRetryAt: initialTime + 7000, verifyRetryAt: initialTime + 7000,
  });
  await flow.verify('012345');
  await flow.issue();
  jest.mocked(Date.now).mockReturnValue(initialTime + 7000);
  flow.syncTime();
  expect(send).toHaveBeenCalledTimes(3);
  expect(posts()).toHaveLength(1);
});

it.each(['cancel', 'expire', 'context', 'limit', 'suspend'])('재전송 보안 확인 중 %s 이후 POST를 막는다', async event => {
  const { flow, api, reply, send, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  let release!: (value: Response) => void;
  const held = new Promise<Response>(resolve => { release = resolve; });
  send.mockReturnValueOnce(held);
  flow.setCodeDraft('012');
  const pending = flow.issue();
  expect(send).toHaveBeenCalledTimes(3);
  if (event === 'cancel') flow.reset();
  if (event === 'suspend') {
    flow.suspend();
    api.discardRequestContexts();
  }
  if (event === 'expire') jest.mocked(Date.now).mockReturnValue(Date.parse(expiresAt) + 1);
  if (event === 'context') api.discardRequestContexts();
  if (event === 'limit') flow.deferUntil(initialTime + 7000, 'issue');
  release(json({ token: 'fresh', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' }));
  await pending;
  expect(posts()).toHaveLength(1);
  if (event === 'suspend') expect(flow.getSnapshot()).toMatchObject({ step: 'code', codeDraft: '012', busy: false });
  if (event === 'expire') expect(flow.getSnapshot()).toMatchObject({ step: 'email', reissue: true });
});

it.each(['issue', 'resend', 'verify'])('가입 %s 전송 후 응답 유실 시 기존 번호를 폐기하고 수동 발급만 허용한다', async action => {
  const { flow, reply, posts } = fixture();
  if (action !== 'issue') {
    reply.mockReturnValueOnce(json({ data: issued }));
    await flow.issue();
    flow.setCodeDraft('012345');
  }
  reply.mockImplementationOnce(() => { throw new Error('offline'); });
  await (action === 'verify' ? flow.verify('012345') : flow.issue());
  expect(flow.getSnapshot()).toMatchObject({ step: 'email', email, message: '인터넷 연결을 확인해 주세요.' });
  expect(!!flow.getSnapshot().reissue).toBe(action !== 'issue');
  expect(flow.getSnapshot().codeDraft).toBeUndefined();
  expect(posts()).toHaveLength(action === 'issue' ? 1 : 2);
  reply.mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ challengeId: secondId, step: 'code' });
});

it('재전송 제한은 별도 문구 없이 기한만 제공하고 확인 제한이 먼저 끝나면 확인 안내를 지운다', async () => {
  const { flow, reply } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '13' }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '3' }));
  await flow.issue();
  await flow.issue();
  expect(flow.getSnapshot().message).toBeUndefined();
  await flow.verify('012345');
  expect(flow.getSnapshot().message).toBeTruthy();
  jest.mocked(Date.now).mockReturnValue(initialTime + 3000);
  flow.syncTime();
  expect(flow.getSnapshot().message).toBeUndefined();
  expect(flow.getSnapshot().issueRetryAt).toBe(initialTime + 13000);
});

async function pendingCodeRequest(action: string) {
  const setup = fixture();
  const { flow, reply, send } = setup;
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  flow.setCodeDraft('012345');
  let release!: (response: Response) => void;
  send.mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }));
  const pending = action === 'verify' ? flow.verify('012345') : flow.issue();
  expect(send).toHaveBeenCalledTimes(3);
  return { ...setup, pending, release };
}

it.each(['verify', 'resend'])('네이티브 전경 전환 직후 %s 보안 조회가 먼저 끝나도 미전송 번호를 유지한다', async action => {
  const { flow, posts, release, pending, deactivate, activate, api } = await pendingCodeRequest(action);
  deactivate();
  release(json({ token: 'fresh', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' }));
  await pending;
  flow.suspend();
  api.discardRequestContexts();
  activate();
  flow.syncTime();
  expect(flow.getSnapshot()).toMatchObject({
    step: 'code', busy: false, codeDraft: '012345', challengeId: id, expiresAt: Date.parse(expiresAt) + 1,
  });
  expect(posts()).toHaveLength(1);
});

it.each(['verify', 'resend'])('%s 팝업을 닫아도 같은 문맥의 늦은 CSRF 429는 재진입 후 전송을 막는다', async action => {
  const { flow, send, posts, release, pending, onCsrfLimited } = await pendingCodeRequest(action);
  flow.closeDialog();
  await pending;
  flow.openEmail();
  release(error(429, 'RATE_LIMITED', { 'Retry-After': '7' }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(onCsrfLimited).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot()).toMatchObject({
    step: 'code', challengeId: id, issueRetryAt: initialTime + 7000, verifyRetryAt: initialTime + 7000,
  });
  await flow.issue();
  await flow.verify('012345');
  expect(send).toHaveBeenCalledTimes(3);
  expect(posts()).toHaveLength(1);
});

it.each(['reset', 'discard', 'expire', 'inactive', 'invalid'])('팝업 닫기 후 %s 상황의 CSRF 429는 전파하지 않는다', async change => {
  const { flow, api, posts, release, pending, deactivate, onCsrfLimited } = await pendingCodeRequest('verify');
  flow.closeDialog();
  await pending;
  if (change === 'reset') flow.reset();
  if (change === 'discard') api.discardRequestContexts();
  if (change === 'expire') api.expireIfCurrent(api.captureCurrentContext(), () => undefined);
  if (change === 'inactive') deactivate();
  release(error(429, 'RATE_LIMITED', { 'Retry-After': change === 'invalid' ? '3.4' : '7' }));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(onCsrfLimited).not.toHaveBeenCalled();
  expect(flow.getSnapshot().issueRetryAt).toBeUndefined();
  expect(flow.getSnapshot().verifyRetryAt).toBeUndefined();
  expect(posts()).toHaveLength(1);
});

it.each([undefined, '0', '1.5', '9007199254740991'])('재전송 제한 헤더 %s에 문구나 대기 시간을 임의로 만들지 않는다', async header => {
  const { flow, reply, posts } = fixture();
  reply.mockReturnValueOnce(json({ data: issued }))
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', header ? { 'Retry-After': header } : {}));
  await flow.issue();
  await flow.issue();
  expect(flow.getSnapshot().message).toBeUndefined();
  expect(flow.getSnapshot().issueRetryAt).toBeUndefined();
  expect(flow.getSnapshot().verifyRetryAt).toBeUndefined();
  expect(posts()).toHaveLength(2);
});

it.each(['issue', 'verify'])('재설정 %s 429 본문 대기 중 앱을 떠나도 해당 요청의 제한만 보존한다', async action => {
  const { flow, reply } = fixture('RESET_PASSWORD');
  if (action === 'verify') {
    reply.mockReturnValueOnce(json({ data: issued }));
    await flow.issue();
  }
  const limited = error(429, 'RATE_LIMITED', { 'Retry-After': '12' });
  const read = limited.text.bind(limited);
  const body = jest.spyOn(limited, 'text').mockImplementation(() => {
    flow.suspend();
    return read();
  });
  reply.mockReturnValueOnce(limited);
  if (action === 'verify') await flow.verify('012345');
  else await flow.issue();
  expect(body).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot().issueRetryAt).toBe(action === 'issue' ? initialTime + 12000 : undefined);
  expect(flow.getSnapshot().verifyRetryAt).toBe(action === 'verify' ? initialTime + 12000 : undefined);
});

it.each(['verify', 'resend', 'delivery', 'body'])('재설정 %s 결과를 받을 수 없으면 이전 번호를 버리고 직접 재발급한다', async kind => {
  const { flow, reply, posts } = fixture('RESET_PASSWORD');
  reply.mockReturnValueOnce(json({ data: issued }));
  await flow.issue();
  flow.setCodeDraft('012345');
  if (kind === 'delivery') reply.mockReturnValueOnce(error(503, 'EMAIL_DELIVERY_UNAVAILABLE'));
  else if (kind === 'body') {
    const lost = json({ data: granted });
    jest.spyOn(lost, 'text').mockRejectedValueOnce(new Error('interrupted'));
    reply.mockReturnValueOnce(lost);
  } else reply.mockImplementationOnce(async () => { throw new Error('interrupted'); });
  if (kind === 'verify' || kind === 'body') await flow.verify('012345');
  else await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ step: 'email', email, busy: false, reissue: true });
  expect(flow.getSnapshot().challengeId).toBeUndefined();
  expect(flow.getSnapshot().codeDraft).toBeUndefined();
  expect(flow.takeToken('RESET_PASSWORD')).toBeUndefined();
  await flow.verify('012345');
  expect(posts()).toHaveLength(2);
  reply.mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
  await flow.issue();
  expect(flow.getSnapshot()).toMatchObject({ step: 'code', challengeId: secondId, codeDraft: '' });
});

it.each(['verify', 'resend'])('재설정 %s 제한은 다른 동작을 막지 않고 번호 폐기를 단정하지 않는다', async action => {
  const { flow, reply, posts } = fixture('RESET_PASSWORD');
  reply.mockReturnValueOnce(json({ data: issued })).mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '13' }));
  await flow.issue();
  if (action === 'verify') {
    await flow.verify('012345');
    expect(flow.getSnapshot()).toMatchObject({ step: 'code', challengeId: id, showResendHint: true });
    await flow.verify('012345');
    expect(posts()).toHaveLength(2);
    reply.mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
    await flow.issue();
    expect(flow.getSnapshot().showResendHint).toBeUndefined();
    expect(flow.getSnapshot().challengeId).toBe(secondId);
  } else {
    await flow.issue();
    expect(flow.getSnapshot().showResendHint).toBeUndefined();
    await flow.issue();
    expect(posts()).toHaveLength(2);
    reply.mockReturnValueOnce(json({ data: granted }));
    await flow.verify('012345');
    expect(flow.getSnapshot().step).toBe('success');
  }
});

it('재설정 확인 대기 상한이 지나면 늦은 성공이 새 번호를 덮어쓰지 않는다', async () => {
  jest.useFakeTimers({ now: initialTime });
  try {
    const { flow, reply, posts } = fixture('RESET_PASSWORD');
    let release!: (value: Response) => void;
    reply.mockReturnValueOnce(json({ data: issued }))
      .mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }))
      .mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
    await flow.issue();
    const checking = flow.verify('012345');
    await jest.advanceTimersByTimeAsync(29_999);
    expect(flow.getSnapshot().busy).toBe(true);
    await jest.advanceTimersByTimeAsync(1);
    expect(flow.getSnapshot()).toMatchObject({ step: 'email', reissue: true, busy: false });
    expect(posts()).toHaveLength(2);
    await flow.issue();
    release(json({ data: granted }));
    await checking;
    expect(flow.getSnapshot()).toMatchObject({ step: 'code', challengeId: secondId });
    expect(flow.takeToken('RESET_PASSWORD')).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

it('확인 응답 유실 후 이메일 화면에서 재발급이 멈춰도 30초 뒤 직접 복구하고 늦은 응답은 무시한다', async () => {
  jest.useFakeTimers({ now: initialTime });
  try {
    const { flow, reply, posts } = fixture('RESET_PASSWORD');
    let release!: (value: Response) => void;
    reply.mockReturnValueOnce(json({ data: issued }))
      .mockImplementationOnce(async () => { throw new Error('interrupted'); })
      .mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }))
      .mockReturnValueOnce(json({ data: { ...issued, challengeId: secondId } }));
    await flow.issue();
    await flow.verify('012345');
    expect(flow.getSnapshot()).toMatchObject({ step: 'email', reissue: true });
    const retry = flow.issue();
    await jest.advanceTimersByTimeAsync(29_999);
    expect(flow.getSnapshot().busy).toBe(true);
    await jest.advanceTimersByTimeAsync(1);
    expect(flow.getSnapshot()).toMatchObject({ step: 'email', email, reissue: true, busy: false });
    expect(posts()).toHaveLength(3);
    await flow.issue();
    release(json({ data: issued }));
    await retry;
    expect(flow.getSnapshot()).toMatchObject({ step: 'code', challengeId: secondId });
    expect(posts()).toHaveLength(4);
  } finally {
    jest.useRealTimers();
  }
});

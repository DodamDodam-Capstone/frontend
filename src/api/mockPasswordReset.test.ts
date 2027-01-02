import { afterEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from './client';
import { registerExampleHandlers } from './mockAuthMe';

const issuePath = '/auth/email-verifications';
const resetPath = '/auth/password-resets';
const email = 'sample@example.com';
const newPassword = '가'.repeat(14) + '🌱';

function fixture() {
  const api = registerExampleHandlers('signedOut');
  const post = (path: string, input: unknown) => api({ method: 'POST', path, body: JSON.stringify(input) });
  const issue = (address = email) => post(issuePath, { purpose: 'RESET_PASSWORD', email: address });
  const verify = (challengeId: string, code = '012345') => post(issuePath + '/verify', { challengeId, code });
  const save = (verificationToken: string, password = newPassword) =>
    post(resetPath, { verificationToken, newPassword: password });
  async function challenge(address = email) {
    const response = await issue(address);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(Object.keys(data).sort()).toEqual(['challengeId', 'expiresAt']);
    expect(Date.parse(data.expiresAt)).toBeGreaterThan(Date.now());
    return data.challengeId as string;
  }
  async function grant(address = email) {
    const id = await challenge(address);
    const response = await verify(id);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(Object.keys(data).sort()).toEqual(['tokenExpiresAt', 'verificationToken']);
    expect(Date.parse(data.tokenExpiresAt)).toBeGreaterThan(Date.now());
    expect(data.verificationToken.startsWith(id + '.')).toBe(true);
    expect(data.verificationToken.length).toBe(80);
    return data.verificationToken as string;
  }
  return { api, post, issue, verify, save, challenge, grant };
}

async function error(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect((await response.json()).error.code).toBe(code);
}

async function limited(response: Response, seconds: number) {
  await error(response, 429, 'RATE_LIMITED');
  expect(response.headers.get('Retry-After')).toBe(String(seconds));
}

afterEach(() => { jest.useRealTimers(); });

it('공개 재설정은 한 번만 204 무본문으로 완료하고 로그인 세션을 만들지 않는다', async () => {
  const { api, grant, save } = fixture();
  const token = await grant();
  const [first, duplicate] = await Promise.all([save(token), save(token)]);
  expect(first.status).toBe(204);
  expect(first.headers.get('Cache-Control')).toBe('no-store');
  expect(await first.text()).toBe('');
  await error(duplicate, 400, 'VERIFICATION_INVALID');
  await error(await api({ method: 'GET', path: '/auth/me' }), 401, 'AUTHENTICATION_REQUIRED');
});

it('Google 전용 주소도 발급·확인 응답은 같고 유효한 저장에서만 409를 반환한다', async () => {
  const { grant, save } = fixture();
  const token = await grant(' Google@example.com ');
  await error(await save(token, '짧음'), 400, 'VALIDATION_FAILED');
  // 서버는 이 경우 기존 만료 시각을 유지하고 토큰을 소비하지 않는다.
  await error(await save(token), 409, 'PASSWORD_RESET_NOT_AVAILABLE');
  await error(await save(token), 409, 'PASSWORD_RESET_NOT_AVAILABLE');
});

it('발급·검증은 정해진 필드만 허용하고 재발급 전 번호와 이미 확인한 번호를 거부한다', async () => {
  jest.useFakeTimers();
  const { post, issue, challenge, verify } = fixture();
  await error(await issue('invalid'), 400, 'VALIDATION_FAILED');
  await error(await post(issuePath, { purpose: 'RESET_PASSWORD', email, extra: true }), 400, 'VALIDATION_FAILED');
  const old = await challenge();
  jest.advanceTimersByTime(60_000);
  const id = await challenge();
  await error(await verify(old), 400, 'VERIFICATION_INVALID');
  await error(await verify(id, '12345'), 400, 'VALIDATION_FAILED');
  await error(await verify(id, '１２３４５６'), 400, 'VALIDATION_FAILED');
  await error(await verify(id, '123456'), 400, 'VERIFICATION_INVALID');
  await error(await post(issuePath + '/verify', { challengeId: id, code: '012345', email }), 400, 'VALIDATION_FAILED');
  expect((await verify(id)).status).toBe(200);
  await error(await verify(id), 400, 'VERIFICATION_INVALID');
});

it('형식 오류와 잘못된 인증을 구분하고 비밀번호는 15~128 코드포인트만 허용한다', async () => {
  const { grant, save, post } = fixture();
  const verificationToken = await grant();
  for (const value of [{ newPassword }, { verificationToken }, { verificationToken, newPassword, email },
    { verificationToken, newPassword: null }, { verificationToken: null, newPassword }]) {
    await error(await post(resetPath, value), 400, 'VALIDATION_FAILED');
  }
  await error(await save(verificationToken, '🌱'.repeat(14)), 400, 'VALIDATION_FAILED');
  await error(await save(verificationToken, '🌱'.repeat(129)), 400, 'VALIDATION_FAILED');
  await error(await save(verificationToken.slice(0, 37) + 'x'.repeat(43)), 400, 'VERIFICATION_INVALID');
  expect((await save(verificationToken, '🌱'.repeat(128))).status).toBe(204);
});

it('번호와 토큰은 각각 발급 및 확인 성공 시각부터 600초만 유효하다', async () => {
  jest.useFakeTimers();
  const { issue, verify, save } = fixture();
  const { data: first } = await (await issue()).json();
  expect(Date.parse(first.expiresAt)).toBe(Date.now() + 600_000);
  const { data: second } = await (await issue('other@example.com')).json();
  jest.advanceTimersByTime(599_999);
  const { data: grant } = await (await verify(first.challengeId)).json();
  expect(Date.parse(grant.tokenExpiresAt)).toBe(Date.now() + 600_000);
  jest.advanceTimersByTime(1);
  await error(await verify(second.challengeId), 400, 'VERIFICATION_INVALID');
  jest.advanceTimersByTime(599_998);
  expect((await save(grant.verificationToken)).status).toBe(204);
  const { data: next } = await (await issue()).json();
  const { data: expired } = await (await verify(next.challengeId)).json();
  jest.advanceTimersByTime(600_000);
  await error(await save(expired.verificationToken), 400, 'VERIFICATION_INVALID');
});

it('동일 주소는 최초 발급 후 60초까지 제한하고 다른 주소의 발급과 검증은 독립적이다', async () => {
  jest.useFakeTimers();
  const { challenge, issue, verify, save } = fixture();
  const first = await challenge();
  await limited(await issue(' SAMPLE@EXAMPLE.COM '), 60);
  jest.advanceTimersByTime(10_100);
  const other = await challenge('other@example.com');
  await limited(await issue(), 50);
  jest.advanceTimersByTime(49_899);
  await limited(await issue(), 1);
  const { data } = await (await verify(first)).json();
  jest.advanceTimersByTime(1);
  await challenge();
  await error(await save(data.verificationToken), 400, 'VERIFICATION_INVALID');
  await limited(await issue('other@example.com'), 11);
  expect((await verify(other)).status).toBe(200);
});

it('새 발급은 이전 토큰을 대체하고 204로 소비한 뒤에는 새 흐름을 시작할 수 있다', async () => {
  jest.useFakeTimers();
  const { grant, issue, save } = fixture();
  const previous = await grant();
  await limited(await issue(), 60);
  jest.advanceTimersByTime(60_000);
  const current = await grant();
  await error(await save(previous), 400, 'VERIFICATION_INVALID');
  expect((await save(current)).status).toBe(204);
  expect((await issue()).status).toBe(200);
});

it.each([[0, 60], [12_250, 48], [59_999, 1], [60_001, 1]])(
  '발급 %ims 후 6자리 오답 5회째만 429와 %i초를 받고 해당 번호가 폐기된다', async (elapsed, seconds) => {
    jest.useFakeTimers();
    const { challenge, issue, verify } = fixture();
    const id = await challenge();
    jest.advanceTimersByTime(elapsed);
    for (let i = 0; i < 4; i++) {
      await error(await verify(id, '12345'), 400, 'VALIDATION_FAILED');
      await error(await verify(id, '123456'), 400, 'VERIFICATION_INVALID');
    }
    await limited(await verify(id, '123456'), seconds);
    await error(await verify(id, '123456'), 400, 'VERIFICATION_INVALID');
    await error(await verify(id), 400, 'VERIFICATION_INVALID');
    if (elapsed < 60_000) {
      await limited(await issue(), seconds);
      jest.advanceTimersByTime(60_000 - elapsed);
    }
    const next = await challenge();
    for (let i = 0; i < 4; i++) await error(await verify(next, '123456'), 400, 'VERIFICATION_INVALID');
    expect((await verify(next)).status).toBe(200);
  },
);

it('Google 전용 주소의 409는 확인 기한을 갱신하거나 다른 주소의 토큰을 소비하지 않는다', async () => {
  jest.useFakeTimers();
  const { grant, save } = fixture();
  const first = await grant('google@example.com');
  const second = await grant();
  jest.advanceTimersByTime(599_999);
  await error(await save(first), 409, 'PASSWORD_RESET_NOT_AVAILABLE');
  expect((await save(second)).status).toBe(204);
  jest.advanceTimersByTime(1);
  await error(await save(first), 400, 'VERIFICATION_INVALID');
});

it('비로그인 재설정과 보호자 PIN 인증은 권한과 토큰을 공유하지 않는다', async () => {
  const { api, post, grant, verify, save } = fixture();
  const pinIssue = () => post(issuePath, { purpose: 'PIN_SETUP' });
  await error(await pinIssue(), 401, 'AUTHENTICATION_REQUIRED');
  const old = await grant();
  api.signInWithGoogle?.();
  await error(await save(old), 400, 'VERIFICATION_INVALID');
  const pinId = (await (await pinIssue()).json()).data.challengeId;
  const token = await grant();
  const verificationToken = (await (await verify(pinId)).json()).data.verificationToken;
  await error(await post('/guardian/pin', { pin: '1234', verificationToken: token }), 400, 'VERIFICATION_INVALID');
  await error(await save(verificationToken), 400, 'VERIFICATION_INVALID');
  expect((await post('/guardian/pin', { pin: '1234', verificationToken })).status).toBe(204);
  await api({ method: 'POST', path: '/auth/logout' });
  await error(await save(token), 400, 'VERIFICATION_INVALID');
});

it.each(['mock', 'real'])('%s 모드에서만 지정한 전송 경로로 공개 인증을 보낸다', async apiMode => {
  const base = 'https://api.example.invalid/api/v1';
  const paths: string[] = [];
  const fetchImpl: ApiFetch = async url => {
    paths.push(url);
    if (url === base + '/auth/csrf') return new Response(JSON.stringify({
      headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'fixture',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(null, { status: 503 });
  };
  const result = createApiClient({ appEnv: 'development', apiMode, apiBaseUrl: base }, { scenario: 'signedOut', fetchImpl });
  if (!result.ok) throw new Error('Invalid fixture');
  const response = await result.value.request({ method: 'POST', path: issuePath,
    headers: new Headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ email, purpose: 'RESET_PASSWORD' }) });
  expect(response.kind === 'response' && response.response.status).toBe(apiMode === 'mock' ? 200 : 503);
  expect(paths).toEqual(apiMode === 'mock' ? [] : [base + '/auth/csrf', base + issuePath]);
});

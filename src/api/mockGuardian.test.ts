import { afterEach, expect, it, jest } from '@jest/globals';
import { createMockGuardianAccount, registerExampleHandlers } from './mockAuthMe';

function fixture(account = createMockGuardianAccount()) {
  const api = registerExampleHandlers('childRegistered', account);
  const post = (path: string, value: unknown) => api({ method: 'POST', path, body: JSON.stringify(value) });
  const save = (value: unknown) => post('/guardian/pin', value);
  async function issue() {
    const issued = await post('/auth/email-verifications', { purpose: 'PIN_SETUP' });
    return (await issued.json()).data.challengeId as string;
  }
  const verify = (challengeId: string, code: string) => post('/auth/email-verifications/verify', { challengeId, code });
  async function token() {
    const verified = await verify(await issue(), '012345');
    return (await verified.json()).data.verificationToken as string;
  }
  const unlock = (pin: unknown) => post('/guardian/unlock', { pin });
  const lock = () => api({ method: 'POST', path: '/guardian/lock' });
  const me = async () => (await (await api({ method: 'GET', path: '/auth/me' })).json()).data;
  return { save, token, api, issue, verify, unlock, lock, me };
}

async function rejected(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect((await response.json()).error.code).toBe(code);
}

afterEach(() => { jest.useRealTimers(); });

it('설정한 PIN으로만 해제하며 30분·명시적 잠금·인증 철회를 구분한다', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-31T08:00:00+09:00'));
  const { api, save, token, unlock, lock, me } = fixture();
  await rejected(await unlock('0000'), 409, 'PIN_NOT_SET');
  const revoked = await token();
  expect((await lock()).status).toBe(204);
  await rejected(await save({ pin: '0031', verificationToken: revoked }), 400, 'VERIFICATION_INVALID');
  expect((await save({ pin: '0031', verificationToken: await token() })).status).toBe(204);
  expect((await me()).guardianUnlockedUntil).toBeNull();
  await rejected(await unlock(31), 400, 'VALIDATION_FAILED');
  await rejected(await unlock('0032'), 400, 'PIN_INVALID');
  const until = '2026-12-31T08:30:00+09:00';
  expect(await (await unlock('0031')).json()).toEqual({ data: { guardianUnlockedUntil: until } });
  expect((await me()).guardianUnlockedUntil).toBe(until);
  jest.advanceTimersByTime(30 * 60_000);
  expect((await me()).guardianUnlockedUntil).toBeNull();
  expect((await unlock('0031')).status).toBe(200);
  await rejected(await api({ method: 'POST', path: '/guardian/lock', body: '{}' }), 400, 'VALIDATION_FAILED');
  expect((await lock()).status).toBe(204);
  expect(await me()).toMatchObject({ hasPin: true, guardianUnlockedUntil: null });
  await api({ method: 'POST', path: '/auth/logout' });
  await rejected(await unlock('0031'), 401, 'AUTHENTICATION_REQUIRED');
  await rejected(await lock(), 401, 'AUTHENTICATION_REQUIRED');
});

it('같은 합성 계정의 새 세션은 PIN과 오답만 유지하고 다른 계정과 권한을 공유하지 않는다', async () => {
  const account = createMockGuardianAccount();
  const first = fixture(account);
  await first.save({ pin: '1234', verificationToken: await first.token() });
  for (let i = 0; i < 4; i++) await rejected(await first.unlock('1111'), 400, 'PIN_INVALID');
  expect((await first.unlock('1234')).status).toBe(200);
  await first.api({ method: 'POST', path: '/auth/logout' });
  const next = fixture(account);
  expect(await next.me()).toMatchObject({ hasPin: true, guardianUnlockedUntil: null });
  await rejected(await next.unlock('1111'), 429, 'RATE_LIMITED');
  await rejected(await fixture(account).unlock('1234'), 429, 'RATE_LIMITED');
  await rejected(await fixture().unlock('1234'), 409, 'PIN_NOT_SET');
});

it('최근 15분 오답은 성공·잠금으로 초기화되지 않고 차단 중 시도가 제한을 연장하지 않는다', async () => {
  jest.useFakeTimers();
  const { save, token, unlock, lock } = fixture();
  await save({ pin: '1234', verificationToken: await token() });
  await rejected(await unlock('1111'), 400, 'PIN_INVALID');
  jest.advanceTimersByTime(900_000);
  for (let i = 0; i < 4; i++) await rejected(await unlock('1111'), 400, 'PIN_INVALID');
  expect((await unlock('1234')).status).toBe(200);
  await lock();
  const blocked = await unlock('1111');
  await rejected(blocked, 429, 'RATE_LIMITED');
  expect(blocked.headers.get('Retry-After')).toBe('900');
  jest.advanceTimersByTime(899_999);
  const pending = await unlock('1234');
  await rejected(pending, 429, 'RATE_LIMITED');
  expect(pending.headers.get('Retry-After')).toBe('1');
  jest.advanceTimersByTime(1);
  expect((await unlock('1234')).status).toBe(200);
});

it('Mock은 같은 유효 발급 건의 6자리 오답 5회째만 제한하고 즉시 새로 발급할 수 있다', async () => {
  jest.useFakeTimers();
  const { issue, verify } = fixture();
  const old = await issue();
  const current = await issue();
  for (let i = 0; i < 4; i++) {
    await rejected(await verify(old, '000000'), 400, 'VERIFICATION_INVALID');
    await rejected(await verify(current, 'abc123'), 400, 'VALIDATION_FAILED');
    await rejected(await verify(current, '000000'), 400, 'VERIFICATION_INVALID');
  }
  const limited = await verify(current, '999999');
  expect(limited.headers.get('Retry-After')).toBe('1');
  await rejected(limited, 429, 'RATE_LIMITED');
  await rejected(await verify(current, '012345'), 400, 'VERIFICATION_INVALID');
  const next = await issue();
  for (let i = 0; i < 4; i++) await rejected(await verify(next, '000000'), 400, 'VERIFICATION_INVALID');
  expect((await verify(next, '012345')).status).toBe(200);
});

it('Mock 번호가 5분에 만료되면 이후 오답은 제한 횟수에 포함하지 않는다', async () => {
  jest.useFakeTimers();
  const { issue, verify } = fixture();
  const id = await issue();
  for (let i = 0; i < 4; i++) await rejected(await verify(id, '111111'), 400, 'VERIFICATION_INVALID');
  jest.advanceTimersByTime(5 * 60_000);
  await rejected(await verify(id, '111111'), 400, 'VERIFICATION_INVALID');
  await rejected(await verify(id, '012345'), 400, 'VERIFICATION_INVALID');
});

it('Mock PIN 설정에서 권한 누락, 형식 오류, 유효하지 않은 증명을 구분한다', async () => {
  const { save, token } = fixture();
  const pin = '0001';
  await rejected(await save({ pin }), 403, 'PIN_SETUP_AUTHORIZATION_REQUIRED');
  const verificationToken = await token();
  for (const value of [null, { pin, verificationToken: null }, { pin, verificationToken: 'bad' }, { pin, verificationToken: 1 },
    { pin: 1234, verificationToken }, { pin: '001', verificationToken }, { pin, verificationToken, extra: true }]) {
    await rejected(await save(value), 400, 'VALIDATION_FAILED');
  }
  await rejected(await save({ pin, verificationToken: verificationToken.slice(0, 37) + 'x'.repeat(43) }),
    400, 'VERIFICATION_INVALID');
  expect((await save({ pin, verificationToken })).status).toBe(204);
  await rejected(await save({ pin: null, verificationToken }), 400, 'VALIDATION_FAILED');
  await rejected(await save({ pin, verificationToken: null }), 400, 'VALIDATION_FAILED');
  await rejected(await save({ pin: '0002', verificationToken }), 409, 'PIN_ALREADY_SET');
});

it('이전 발급과 만료된 인증 결과는 재사용할 수 없고 로그아웃 후에는 인증부터 요구한다', async () => {
  jest.useFakeTimers();
  const { save, token, api } = fixture();
  const verificationToken = await token();
  const replacement = await token();
  await rejected(await save({ pin: '0011', verificationToken }), 400, 'VERIFICATION_INVALID');
  jest.advanceTimersByTime(5 * 60_000);
  await rejected(await save({ pin: '0011', verificationToken: replacement }), 400, 'VERIFICATION_INVALID');
  await api({ method: 'POST', path: '/auth/logout' });
  await rejected(await save({ pin: '0011', verificationToken: replacement }), 401, 'AUTHENTICATION_REQUIRED');
});

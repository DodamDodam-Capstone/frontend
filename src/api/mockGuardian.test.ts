import { afterEach, expect, it, jest } from '@jest/globals';
import { registerExampleHandlers } from './mockAuthMe';

function fixture() {
  const api = registerExampleHandlers('childRegistered');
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
  return { save, token, api, issue, verify };
}

async function rejected(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect((await response.json()).error.code).toBe(code);
}

afterEach(() => { jest.useRealTimers(); });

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

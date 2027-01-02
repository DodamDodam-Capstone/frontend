import { afterEach, expect, jest, test } from '@jest/globals';
import { Linking } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { createEntryController } from '../navigation/entryController';
import { googleReturn } from './googleLogin';

const redirect = 'dev.dodamdodamcapstone.dodamdodam://oauth/callback';
const environment = { appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1', oauthRedirectUri: redirect };
const draft = { email: 'draft@example.test', password: 'synthetic-only' };
const account = { accountId: '11111111-1111-4111-8111-111111111111', email: 'parent@example.test',
  childId: null, hasPin: false, guardianUnlockedUntil: null };
function json(value: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
const csrf = () => json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic' });
const error = (code: string, status: number, after?: string) => json({ error: {
  code, fields: [], message: 'fixture', requestId: '22222222-2222-4222-8222-222222222222',
} }, status, after ? { 'Retry-After': after } : undefined);

function client(fetchImpl: ApiFetch) {
  const setup = createApiClient(environment, { fetchImpl });
  if (!setup.ok) throw new Error('Invalid fixture');
  return setup.value;
}

function pending<T>() {
  let finish!: (value: T) => void;
  const task = new Promise<T>(resolve => { finish = resolve; });
  return { finish, task };
}

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test.each([
  ['', 'check'], ['?reason=OAUTH_CANCELLED', 'cancel'], ['?reason=OAUTH_PROFILE_INCOMPLETE', 'unverified'],
  ['?reason=ACCOUNT_LINK_REQUIRED', 'conflict'], ['?reason=OAUTH_LOGIN_FAILED', 'failed'],
  ['?reason=access_denied', 'failed'], ['?reason=email_not_verified', 'failed'], ['?reason=account_conflict', 'failed'],
  ['?reason=OAUTH_CANCELLED&reason=ACCOUNT_LINK_REQUIRED', 'failed'], ['?code=raw', 'failed'],
  ['?reason=OAUTH_CANCELLED#extra', 'failed'], ['?reason=OAUTH_CANCELLED\n', 'failed'],
  ['?state=raw', 'failed'], ['/extra', undefined], ['#fragment', undefined], ['/../callback', undefined],
])('고정 주소와 정확한 단일 reason만 허용한다 %#', (suffix, expected) => {
  expect(googleReturn(redirect + suffix, redirect)).toBe(expected);
});

test('외부 전환은 이전 발급과 GET을 기다리고 이전 토큰과 문맥을 폐기한다', async () => {
  const issue = pending<Response>();
  const read = pending<Response>();
  const fetch = jest.fn<ApiFetch>().mockReturnValueOnce(issue.task).mockReturnValueOnce(read.task)
    .mockImplementation(async () => csrf());
  const api = client(fetch);
  const old = api.captureCurrentContext();
  const before = api.prepareCsrf();
  const previous = api.request({ method: 'GET', path: '/auth/me' });
  const reset = api.resetAfterOAuth();
  expect(api.isCurrentContext(old)).toBe(false);
  expect(await api.prepareCsrf()).toMatchObject({ ok: false, reason: 'auth_transition' });
  issue.finish(csrf());
  expect((await before).ok).toBe(false);
  expect(api.captureCurrentContext()).toBeUndefined();
  read.finish(json({ data: account }));
  await reset;
  expect((await previous).kind).toBe('stale_response');
  expect(await api.prepareCsrf()).toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledTimes(3);
});

async function login(lookup: () => Response | Promise<Response>, redirectUri = redirect) {
  let first = true;
  const calls: string[] = [];
  const api = client(async url => {
    calls.push(url.endsWith('/me') ? 'me' : 'csrf');
    if (url.endsWith('/csrf')) return csrf();
    if (!first) return lookup();
    first = false;
    return error('AUTHENTICATION_REQUIRED', 401);
  });
  const entry = createEntryController(api, () => 0, [], { ...environment, oauthRedirectUri: redirectUri });
  const opened = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  const form = () => {
    const snapshot = entry.getSnapshot();
    if (snapshot.kind !== 'route' || snapshot.route !== '/login') throw new Error('Expected login');
    return entry.googleControls(snapshot.visit);
  };
  async function begin() {
    form().start(draft);
    form().start(draft);
    entry.openSignup();
    await entry.submitLogin('', '');
    await Promise.resolve();
    await Promise.resolve();
  }
  return { entry, form, begin, calls, opened };
}

test('설정되지 않은 복귀 주소는 브라우저를 열지 않으며 다른 로그인은 가능하다', async () => {
  const { form, begin, opened } = await login(() => json({ data: account }), '');
  await begin();
  expect(opened).not.toHaveBeenCalled();
  expect(form().feedback).toMatch(/Google 로그인에 실패/);
  expect(form().busy).toBe(false);
});

test.each(['development', 'test', 'production'])('%s + real은 Mock용 대기 없이 브라우저를 연다', async appEnv => {
  jest.useFakeTimers();
  const settings = { ...environment, appEnv };
  const setup = createApiClient(settings, { fetchImpl: async url =>
    url.endsWith('/csrf') ? csrf() : error('AUTHENTICATION_REQUIRED', 401) });
  if (!setup.ok) throw new Error('Invalid environment');
  const entry = createEntryController(setup.value, () => 0, [], settings);
  const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  const snapshot = entry.getSnapshot();
  if (snapshot.kind !== 'route' || snapshot.route !== '/login') throw new Error('Expected login');
  entry.googleControls(snapshot.visit).start(draft);
  await jest.advanceTimersByTimeAsync(0);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith('https://example.invalid/oauth2/authorization/google');
  entry.stop();
});

test.each(['백그라운드 복귀', '앱 종료'])('DEV + Mock 대기 중 %s 후에는 이전 시도가 세션을 만들지 않는다', async exit => {
  jest.useFakeTimers();
  const settings = { ...environment, appEnv: 'development', apiMode: 'mock' };
  const setup = createApiClient(settings, { scenario: 'signedOut' });
  if (!setup.ok || !setup.value.signInMockGoogle) throw new Error('Expected Google mock');
  const api = setup.value;
  const signIn = jest.spyOn(api, 'signInMockGoogle');
  const entry = createEntryController(api, () => 0, [], settings);
  await entry.start();
  const login = entry.getSnapshot();
  if (login.kind !== 'route' || login.route !== '/login') throw new Error('Expected login');
  entry.googleControls(login.visit).start(draft);
  await jest.advanceTimersByTimeAsync(300);
  expect(signIn).not.toHaveBeenCalled();
  expect(entry.googleControls(login.visit).busy).toBe(true);
  if (exit === '앱 종료') entry.stop();
  else {
    entry.suspend();
    await entry.resume();
  }
  await jest.advanceTimersByTimeAsync(1500);
  expect(signIn).not.toHaveBeenCalled();
  const me = await api.request({ method: 'GET', path: '/auth/me' });
  expect(me).toMatchObject({ kind: 'response', response: { status: 401 } });
  if (exit === '백그라운드 복귀') {
    const next = entry.getSnapshot();
    if (next.kind !== 'route' || next.route !== '/login') throw new Error('Expected login after resume');
    expect(entry.googleControls(next.visit).busy).toBe(false);
    entry.stop();
  }
});

test('취소된 폼 입력은 스냅샷과 다른 방문에 남지 않고 이전 시도의 지연 결과는 새 시도를 닫지 않는다', async () => {
  const { entry, form, begin, opened, calls } = await login(() => json({ data: account }));
  const old = pending<boolean>();
  opened.mockReturnValueOnce(old.task);
  await begin();
  expect(opened).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(entry.getSnapshot())).not.toContain(draft.password);
  entry.suspend();
  entry.receiveGoogleLink(redirect + '?reason=OAUTH_CANCELLED');
  await entry.resume();
  expect(form().restoreFocus).toBe(true);
  expect(form().draft).toEqual(draft);
  expect(JSON.stringify(entry.getSnapshot())).not.toContain(draft.password);
  entry.openSignup();
  const signup = entry.getSnapshot();
  if (signup.kind !== 'route' || !signup.signup) throw new Error('Expected signup');
  entry.closeSignup(signup.signup);
  expect(form().draft).toBeUndefined();
  await begin();
  old.finish(true);
  await Promise.resolve();
  expect(form().busy).toBe(true);
  expect(opened).toHaveBeenCalledTimes(2);
  expect(calls).toEqual(['csrf', 'me']);
  entry.stop();
});

test.each(['3', '0', 'invalid', '9007199254741'])('429 기한 %s 이후에도 조회는 수동 한 번만 수행한다', async after => {
  jest.useFakeTimers();
  const lookup = jest.fn<() => Response>().mockReturnValueOnce(error('RATE_LIMITED', 429, after))
    .mockImplementation(() => json({ data: account }));
  const { entry, form, begin, opened } = await login(lookup);
  await begin();
  entry.suspend();
  entry.receiveGoogleLink(redirect);
  await entry.resume();
  const first = form();
  expect(first.recovery).toBe('unavailable');
  expect(first.retryAt).toBe(after === '3' ? Date.now() + 3000 : undefined);
  if (after === '3') {
    first.retry();
    entry.suspend();
    await entry.resume();
    expect(form().retryAt).toBe(first.retryAt);
    await jest.advanceTimersByTimeAsync(3000);
  }
  expect(lookup).toHaveBeenCalledTimes(1);
  const current = form();
  current.retry();
  current.retry();
  await jest.advanceTimersByTimeAsync(0);
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(entry.getSnapshot()).toMatchObject({ route: '/children/register' });
  entry.stop();
});

test.each(['me', 'csrf'])('%s의 429가 먼저 오면 상대 조회가 끝나기 전 이탈해도 기한과 수동 확인만 유지한다', async first => {
  jest.useFakeTimers();
  const held = pending<Response>();
  const calls = { me: 0, csrf: 0 };
  const api = client(async url => {
    const path = url.endsWith('/me') ? 'me' : 'csrf';
    const count = ++calls[path];
    if (count === 1) return path === 'csrf' ? csrf() : error('AUTHENTICATION_REQUIRED', 401);
    if (count === 2) return path === first ? error('RATE_LIMITED', 429, '3') : held.task;
    return path === 'csrf' ? csrf() : json({ data: account });
  });
  const entry = createEntryController(api, () => 0, [], environment);
  jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  const initial = entry.getSnapshot();
  if (initial.kind !== 'route') throw new Error('Expected login');
  entry.googleControls(initial.visit).start(draft);
  await jest.advanceTimersByTimeAsync(0);
  entry.receiveGoogleLink(redirect);
  await jest.advanceTimersByTimeAsync(0);
  expect(calls).toEqual({ me: 2, csrf: 2 });
  entry.suspend();
  held.finish(first === 'me' ? csrf() : json({ data: account }));
  await jest.advanceTimersByTimeAsync(1000);
  await entry.resume();
  expect(calls).toEqual({ me: 2, csrf: 2 });
  const loginScreen = entry.getSnapshot();
  if (loginScreen.kind !== 'route' || loginScreen.route !== '/login') throw new Error('Expected recovery');
  const recovery = entry.googleControls(loginScreen.visit);
  expect(recovery.retryAt).toBe(Date.now() + 2000);
  recovery.retry();
  await jest.advanceTimersByTimeAsync(3000);
  expect(calls).toEqual({ me: 2, csrf: 2 });
  recovery.retry();
  await jest.advanceTimersByTimeAsync(0);
  expect(entry.getSnapshot()).toMatchObject({ route: '/children/register' });
  expect(calls.me).toBe(3);
  entry.stop();
});

test.each([[3, 7], [7, 3]])('두 조회가 함께 제한되면 더 늦은 기한만 사용한다 (%i, %i)', async (me, security) => {
  jest.useFakeTimers();
  let google = false;
  const api = client(async url => {
    if (google) return error('RATE_LIMITED', 429, String(url.endsWith('/me') ? me : security));
    return url.endsWith('/me') ? error('AUTHENTICATION_REQUIRED', 401) : csrf();
  });
  const entry = createEntryController(api, () => 0, [], environment);
  jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  google = true;
  const login = entry.getSnapshot();
  if (login.kind !== 'route') throw new Error('Expected login');
  entry.googleControls(login.visit).start(draft);
  await jest.advanceTimersByTimeAsync(0);
  entry.receiveGoogleLink(redirect);
  await jest.advanceTimersByTimeAsync(0);
  const recovery = entry.getSnapshot();
  if (recovery.kind !== 'route') throw new Error('Expected recovery');
  expect(entry.googleControls(recovery.visit).retryAt).toBe(Date.now() + 7000);
  entry.stop();
});

test('CSRF 제한을 먼저 받은 뒤 세션이 만료되면 다시 확인 대신 로그인 폼에서 발급 기한을 지킨다', async () => {
  jest.useFakeTimers();
  const signedOut = pending<Response>();
  const calls = { me: 0, csrf: 0 };
  const api = client(async url => {
    if (url.endsWith('/me')) return ++calls.me === 1 ? error('AUTHENTICATION_REQUIRED', 401) : signedOut.task;
    return ++calls.csrf === 1 ? csrf() : error('RATE_LIMITED', 429, '4');
  });
  const entry = createEntryController(api, () => 0, [], environment);
  const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  const login = entry.getSnapshot();
  if (login.kind !== 'route') throw new Error('Expected login');
  entry.googleControls(login.visit).start(draft);
  await jest.advanceTimersByTimeAsync(0);
  entry.receiveGoogleLink(redirect);
  await jest.advanceTimersByTimeAsync(1000);
  signedOut.finish(error('AUTHENTICATION_REQUIRED', 401));
  await jest.advanceTimersByTimeAsync(0);
  const form = entry.getSnapshot();
  if (form.kind !== 'route') throw new Error('Expected login');
  expect(form).toMatchObject({ route: '/login', loginRetryAt: Date.now() + 3000 });
  const controls = entry.googleControls(form.visit);
  expect(controls.recovery).toBeUndefined();
  expect(controls.feedback).toMatch(/로그인이 완료되지/);
  controls.start(draft);
  await jest.advanceTimersByTimeAsync(4000);
  expect(open).toHaveBeenCalledTimes(1);
  expect(calls).toEqual({ me: 2, csrf: 2 });
  entry.stop();
});

test('같은 복귀의 401 뒤 도착한 CSRF 429는 본문을 읽기 전 앱을 떠나도 제한 기한만 지킨다', async () => {
  jest.useFakeTimers();
  const header = pending<Response>();
  const body = pending<string>();
  const calls = { me: 0, csrf: 0 };
  const api = client(async url => {
    if (url.endsWith('/me')) {
      ++calls.me;
      return error('AUTHENTICATION_REQUIRED', 401);
    }
    return ++calls.csrf === 1 ? csrf() : header.task;
  });
  const entry = createEntryController(api, () => 0, [], environment);
  const open = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(true);
  await entry.start();
  const before = entry.getSnapshot();
  if (before.kind !== 'route') throw new Error('Expected login');
  entry.googleControls(before.visit).start(draft);
  await jest.advanceTimersByTimeAsync(0);
  entry.receiveGoogleLink(redirect);
  await jest.advanceTimersByTimeAsync(0);
  expect(entry.getSnapshot()).toMatchObject({ route: '/login' });

  const limited = error('RATE_LIMITED', 429, '5');
  const payload = await limited.clone().text();
  const read = jest.spyOn(limited, 'text').mockReturnValue(body.task);
  header.finish(limited);
  await jest.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  const deadline = Date.now() + 5000;
  entry.suspend();
  await jest.advanceTimersByTimeAsync(1000);
  body.finish(payload);
  await jest.advanceTimersByTimeAsync(0);
  await entry.resume();
  expect(calls).toEqual({ me: 2, csrf: 2 });
  const after = entry.getSnapshot();
  expect(after).toMatchObject({ route: '/login', loginRetryAt: deadline });
  if (after.kind !== 'route') throw new Error('Expected login');
  const google = entry.googleControls(after.visit);
  expect(google.draft).toBeUndefined();
  expect(google.recovery).toBeUndefined();
  google.start(draft);
  await jest.advanceTimersByTimeAsync(5000);
  expect(open).toHaveBeenCalledTimes(1);
  expect(calls).toEqual({ me: 2, csrf: 2 });
  entry.stop();
});

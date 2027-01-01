import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createApiClient, type ApiFetch } from '../api/client';
import { createEntryController } from '../navigation/entryController';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
const markers = new Map<string, string>();
const id = '11111111-1111-4111-8111-111111111111';
const childId = '22222222-2222-4222-8222-222222222222';
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', ...headers },
});
const error = (status: number, code: string, headers = {}) =>
  json({ error: { code, message: 'synthetic', requestId: id, fields: [] } }, status, headers);
const until = (ms: number) => new Date(Date.now() + ms + 9 * 3600_000).toISOString().slice(0, 19) + '+09:00';
const unlocked = (ms = 60_000) => json({ data: { guardianUnlockedUntil: until(ms) } });
const locked = () => new Response(null, { status: 204 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

type Timing = { date?: string; delayHeaders?: number; delayBody?: number };

async function fixture(grant: string | null = null, hasPin = true, timing: Timing = {}) {
  const { date, delayHeaders, delayBody } = timing;
  const me = { accountId: id, childId, email: 'guardian@example.test', hasPin, guardianUnlockedUntil: grant };
  const post = jest.fn<() => Response | Promise<Response>>();
  const fetchImpl = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/auth/csrf')) return json({ token: 'synthetic', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' });
    if (url.endsWith('/auth/me')) {
      if (delayHeaders) jest.advanceTimersByTime(delayHeaders);
      const response = json({ data: me }, 200, date ? { Date: date } : {});
      if (delayBody) jest.spyOn(response, 'text').mockImplementation(async () => {
        jest.advanceTimersByTime(delayBody);
        return JSON.stringify({ data: me });
      });
      return response;
    }
    return post();
  });
  const client = createApiClient({ apiBaseUrl: 'https://api.example.invalid/api/v1', appEnv: 'test', apiMode: 'real' }, { fetchImpl });
  if (!client.ok) throw new Error('Invalid fixture');
  const entry = createEntryController(client.value, () => 1);
  await entry.start();
  function current() {
    const route = entry.getSnapshot();
    if (route.kind !== 'route') throw new Error('Missing route');
    const access = entry.getGuardianAccess(route.visit, me.childId);
    const setup = entry.getGuardianSetup(route.visit);
    if (!access || !setup) throw new Error('Missing guardian access');
    return { access, setup, visit: route.visit };
  }
  const first = current();
  first.access.open();
  return { ...first, entry, current, post, fetchImpl, me, api: client.value };
}

beforeEach(() => {
  markers.clear();
  jest.mocked(AsyncStorage.getItem).mockImplementation(async key => markers.get(key) ?? null);
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => { markers.set(key, value); });
  jest.mocked(AsyncStorage.removeItem).mockImplementation(async key => { markers.delete(key); });
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-31T08:00:00+09:00'));
});
afterEach(() => { jest.useRealTimers(); });

it('현재 방문과 아이만 진입하고 PIN 해제·잠금은 쿠키와 CSRF를 포함해 한 번씩 보낸다', async () => {
  const { access, entry, visit, post, fetchImpl } = await fixture();
  expect(entry.getGuardianAccess(visit + 1, childId)).toBeUndefined();
  expect(entry.getGuardianAccess(visit, id)).toBeUndefined();
  for (const invalid of ['', '123', '１２３４', '12345', '1234\n']) await access.submit(invalid);
  expect(post).not.toHaveBeenCalled();
  post.mockReturnValueOnce(unlocked()).mockReturnValueOnce(locked());
  await Promise.all([access.submit('0031'), access.submit('0031')]);
  expect(access.getSnapshot()?.stage).toBe('records');
  access.open();
  expect(post).toHaveBeenCalledTimes(1);
  const leaving = access.lock();
  expect(access.getSnapshot()?.stage).toBe('locking');
  await Promise.all([leaving, access.lock(), access.submit('0031')]);
  const posts = fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(posts.map(([url]) => new URL(url).pathname)).toEqual(['/api/v1/guardian/unlock', '/api/v1/guardian/lock']);
  for (const [, init] of posts) {
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).has('X-XSRF-TOKEN')).toBe(true);
  }
  expect(posts[0][1].body).toBe(JSON.stringify({ pin: '0031' }));
  expect(posts[1][1]).not.toHaveProperty('body');
  expect(new Headers(posts[1][1].headers).has('Content-Type')).toBe(false);
  expect(access.getSnapshot()).toBeNull();
  access.open();
  expect(access.getSnapshot()?.stage).toBe('pin');
});

it.each([null, '2026-12-31T08:30:01+09:00', '2026-12-31T08:00:00+09:00'])('무효하거나 만료된 /me 기한 %s으로 기록을 열지 않는다', async grant => {
  const { access } = await fixture(grant);
  expect(access.getSnapshot()?.stage).not.toBe('records');
});

it('같은 계정·아이에서만 복원하고 더 짧은 재확인 기한까지 기록을 표시한다', async () => {
  const { access, entry, me, current, post } = await fixture(until(1800_000));
  expect(access.getSnapshot()?.stage).toBe('records');
  entry.suspend();
  expect(access.getSnapshot()).toBeNull();
  me.guardianUnlockedUntil = until(3000);
  await entry.resume();
  const restored = current().access;
  expect(restored.getSnapshot()?.stage).toBe('records');
  jest.advanceTimersByTime(2999);
  restored.open();
  jest.advanceTimersByTime(1);
  expect(restored.getSnapshot()?.stage).toBe('expired');
  entry.suspend();
  me.childId = id;
  await entry.resume();
  expect(current().access.getSnapshot()).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('전송 전에는 닫기로 취소하고 확인 POST 전송 후에는 응답이 올 때까지 잠금을 직렬화한다', async () => {
  const { access, post } = await fixture();
  const unsent = access.submit('0031');
  access.close();
  await unsent;
  expect(post).not.toHaveBeenCalled();
  access.open();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(locked());
  const pending = access.submit('0031');
  await started.promise;
  access.close();
  access.close();
  expect(post).toHaveBeenCalledTimes(1);
  expect(access.getSnapshot()?.stage).toBe('locking');
  const history: unknown[] = [];
  access.subscribe(() => history.push(access.getSnapshot()?.stage));
  reply.resolve(unlocked());
  await pending;
  expect(history).not.toContain('records');
  expect(access.getSnapshot()).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});

it.each(['unlock', 'lock'])('%s 429 본문 지연 중 복귀해도 최초 기한을 지키고 자동으로 전송하지 않는다', async action => {
  const locking = action === 'lock';
  const { access, entry, current, post } = await fixture(locking ? until(60_000) : null);
  const limited = error(429, 'RATE_LIMITED', { 'Retry-After': '6' });
  const reading = deferred<void>();
  const body = deferred<string>();
  jest.spyOn(limited, 'text').mockImplementation(() => { reading.resolve(); return body.promise; });
  post.mockReturnValueOnce(limited).mockReturnValueOnce(locking ? locked() : unlocked());
  const deadline = Date.now() + 6000;
  const pending = locking ? access.lock() : access.submit('0001');
  await reading.promise;
  entry.suspend();
  jest.advanceTimersByTime(2000);
  await entry.resume();
  const restored = current().access;
  body.resolve('{}');
  await pending;
  expect(restored.getSnapshot()).toEqual({ stage: locking ? 'lockFailed' : 'limited', retryAt: deadline });
  const retry = () => locking ? restored.confirm() : restored.submit('0001');
  await retry();
  jest.advanceTimersByTime(4000);
  expect(post).toHaveBeenCalledTimes(1);
  await retry();
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()?.stage).toBe(locking ? undefined : 'records');
});

it('PIN 미설정 오류는 /me에서 확인한 뒤에만 최초 설정을 연다', async () => {
  const { access, current, post, me } = await fixture();
  post.mockReturnValueOnce(error(409, 'PIN_NOT_SET'));
  me.hasPin = false;
  await access.submit('0001');
  expect(current().setup.getSnapshot()?.stage).toBe('request');
  expect(current().access.getSnapshot()).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it('잠금 실패에는 수동 잠금만 허용하고 복귀 시 유효한 /me 권한으로도 기록을 다시 열지 않는다', async () => {
  const { access, entry, current, post } = await fixture(until(60_000));
  post.mockImplementationOnce(async () => { throw new Error('offline'); }).mockReturnValueOnce(locked());
  await access.lock();
  entry.suspend();
  await entry.resume();
  const restored = current().access;
  restored.close();
  restored.open();
  await restored.submit('0000');
  expect(restored.getSnapshot()?.stage).toBe('lockFailed');
  expect(post).toHaveBeenCalledTimes(1);
  await restored.confirm();
  expect(restored.getSnapshot()).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});

it.each([true, false])('전송된 해제 도중 복귀해도 아이 모드 선택은 해제 완료 뒤에만 잠근다 (닫기 선행=%s)', async closed => {
  const { access, entry, current, post } = await fixture();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(locked());
  const checking = access.submit('0001');
  await started.promise;
  if (closed) access.close();
  entry.suspend();
  await entry.resume();
  const restored = current().access;
  expect(restored.getSnapshot()?.stage).toBe(closed ? 'lockFailed' : 'pin');
  expect(post).toHaveBeenCalledTimes(1);
  const returning = closed ? restored.confirm() : restored.close();
  await jest.advanceTimersByTimeAsync(10);
  expect(post).toHaveBeenCalledTimes(1);
  expect(restored.getSnapshot()?.stage).toBe('locking');
  reply.resolve(unlocked());
  await Promise.all([checking, returning]);
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()).toBeNull();
  restored.open();
  expect(restored.getSnapshot()?.stage).toBe('pin');
});

it('/me 본문 판독이 늦어도 헤더 수신 당시 30분을 넘긴 기한으로 진입하지 않는다', async () => {
  const { access } = await fixture(until(1801_000), true, { delayBody: 2000 });
  expect(access.getSnapshot()?.stage).toBe('pin');
});

// 서버 기준 기한은 같은데 기기 시계만 빠르거나 느린 경우를 두 진입 경로에서 비교한다.
async function withServerTime(path: string, grant: string, date?: string, delayHeaders = 0) {
  if (path === 'me') return fixture(grant, true, { date, delayHeaders });
  const flow = await fixture();
  flow.post.mockImplementationOnce(() => {
    if (delayHeaders) jest.advanceTimersByTime(delayHeaders);
    return json({ data: { guardianUnlockedUntil: grant } }, 200, date ? { Date: date } : {});
  });
  await flow.access.submit('0001');
  return flow;
}

describe.each(['me', 'unlock'])('%s 서버 시각 기준', path => {
  it('HTTP Date가 초 미만을 버려도 100ms 남은 권한이 200ms 뒤 도착하면 만료로 처리한다', async () => {
    jest.setSystemTime(Date.now() + 900);
    const date = new Date().toUTCString();
    const grant = until(100);
    expect(Date.parse(grant) - Date.now()).toBe(100);
    const { access, post } = await withServerTime(path, grant, date, 200);
    expect(access.getSnapshot()?.stage).toBe('expired');
    expect(post).toHaveBeenCalledTimes(path === 'me' ? 0 : 1);
  });

  it('서버에서 1초 남은 권한의 헤더가 3초 뒤 도착해도 기록을 열지 않는다', async () => {
    const sentAt = Date.now();
    const date = new Date(sentAt + 5000).toUTCString();
    const { access, post } = await withServerTime(path, until(6000), date, 3000);
    expect(Date.now() - sentAt).toBe(3000);
    expect(access.getSnapshot()?.stage).toBe('expired');
    expect(post).toHaveBeenCalledTimes(path === 'me' ? 0 : 1);
  });

  it.each([-5000, 5000])('기기와 %i ms 차이가 나도 정상 30분 권한을 열고 1초 일찍 가린다', async offset => {
    const date = new Date(Date.now() + offset).toUTCString();
    const { access, post } = await withServerTime(path, until(1800_000 + offset), date);
    expect(access.getSnapshot()?.stage).toBe('records');
    jest.advanceTimersByTime(1798_999);
    expect(access.getSnapshot()?.stage).toBe('records');
    jest.advanceTimersByTime(1);
    expect(access.getSnapshot()?.stage).toBe('expired');
    expect(post).toHaveBeenCalledTimes(path === 'me' ? 0 : 1);
  });

  it.each([undefined, 'invalid'])('Date가 유효하지 않으면(%s) 기기 시각 기준 30분에 별도 차감을 적용하지 않는다', async date => {
    const { access } = await withServerTime(path, until(1800_000), date);
    jest.advanceTimersByTime(1799_999);
    expect(access.getSnapshot()?.stage).toBe('records');
    jest.advanceTimersByTime(1);
    expect(access.getSnapshot()?.stage).toBe('expired');
  });

  it.each([
    { name: '서버에서 이미 만료', offset: 5000, grant: 5000 },
    { name: '서버에서 30분 초과', offset: -5000, grant: 1796_000 },
    { name: 'Date 누락', offset: undefined, grant: 1805_000 },
    { name: 'Date 손상', offset: 'invalid', grant: 1805_000 },
    { name: 'Date 요일 불일치', offset: 'Mon, 30 Dec 2026 23:00:05 GMT', grant: 1805_000 },
  ])('$name 시 기록을 열지 않는다', async ({ offset, grant }) => {
    const date = typeof offset === 'number' ? new Date(Date.now() + offset).toUTCString() : offset;
    const { access, post } = await withServerTime(path, until(grant), date);
    expect(access.getSnapshot()?.stage).not.toBe('records');
    expect(post).toHaveBeenCalledTimes(path === 'me' ? 0 : 1);
  });
});

it('잠금 실패 뒤 새 실행에서 이전 권한은 차단하고 명시적으로 PIN 확인한 뒤에만 연다', async () => {
  const first = await fixture(until(60_000));
  first.post.mockReturnValueOnce(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await first.access.lock();
  first.entry.stop();
  const next = await fixture(until(60_000));
  expect(next.access.getSnapshot()?.stage).toBe('pin');
  expect(next.post).not.toHaveBeenCalled();
  expect([...markers.entries()]).toEqual([['guardian.lockPending', '1']]);
  next.post.mockReturnValueOnce(unlocked()).mockReturnValueOnce(locked());
  await next.access.submit('0001');
  expect(next.access.getSnapshot()?.stage).toBe('records');
  await next.access.lock();
  expect(markers.size).toBe(0);
});

it('미완료 여부를 읽지 못해도 재인증은 가능하고 자동 요청은 하지 않는다', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('Unavailable'));
  const { access, post } = await fixture(until(60_000));
  expect(access.getSnapshot()?.stage).toBe('pin');
  expect(post).not.toHaveBeenCalled();
  post.mockReturnValueOnce(unlocked());
  await access.submit('0001');
  expect(access.getSnapshot()?.stage).toBe('records');
});

it('해제 완료 대기 중 다른 계정으로 바뀌면 이전 잠금 의사를 전송하지 않는다', async () => {
  const { access, entry, me, current, post } = await fixture();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; });
  const checking = access.submit('0001');
  await started.promise;
  access.close();
  entry.suspend();
  await entry.resume();
  const queued = current().access.confirm();
  entry.suspend();
  me.accountId = childId;
  await entry.resume();
  reply.resolve(unlocked());
  await Promise.all([checking, queued]);
  expect(post).toHaveBeenCalledTimes(1);
  expect(current().access.getSnapshot()).toBeNull();
});

it('로컬 잠금 상태 읽기가 멈춰도 진입이 멈추지 않고 PIN으로만 접근한다', async () => {
  const read = deferred<string | null>();
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(read.promise);
  const pending = fixture(until(60_000));
  await jest.advanceTimersByTimeAsync(3000);
  const { access, post } = await pending;
  read.resolve(null);
  await jest.advanceTimersByTimeAsync(1);
  expect(access.getSnapshot()?.stage).toBe('pin');
  expect(post).not.toHaveBeenCalled();
});

it('복귀 시 /me 권한이 null이어도 잠금 대기를 유지하고 실제 실패 후에만 수동 재시도를 허용한다', async () => {
  const { access, post, current, entry, me } = await fixture(until(60_000));
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(locked());
  const first = access.lock();
  await started.promise;
  entry.suspend();
  me.guardianUnlockedUntil = null;
  await entry.resume();
  const restored = current().access;
  expect(restored.getSnapshot()?.stage).toBe('locking');
  const retry = restored.confirm();
  await jest.advanceTimersByTimeAsync(50);
  expect(post).toHaveBeenCalledTimes(1);
  reply.resolve(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await Promise.all([first, retry]);
  expect(restored.getSnapshot()?.stage).toBe('lockFailed');
  expect(markers.has('guardian.lockPending')).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
  await restored.confirm();
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()).toBeNull();
  expect(markers.size).toBe(0);
});

it.each(['accountId', 'childId'])('%s가 바뀐 뒤 이전 잠금 204가 도착해도 새 잠금을 완료하지 않는다', async key => {
  const { access, post, entry, current, me } = await fixture(until(60_000));
  const old = deferred<Response>();
  const next = deferred<Response>();
  post.mockReturnValueOnce(old.promise).mockReturnValueOnce(unlocked()).mockReturnValueOnce(next.promise);
  const first = access.lock();
  await jest.advanceTimersByTimeAsync(1);
  expect(post).toHaveBeenCalledTimes(1);
  entry.suspend();
  if (key === 'accountId') me.accountId = childId;
  else me.childId = id;
  me.guardianUnlockedUntil = null;
  await entry.resume();
  const other = current().access;
  expect(other.getSnapshot()).toBeNull();
  other.open();
  expect(other.getSnapshot()?.stage).toBe('pin');
  await other.submit('0001');
  expect(other.getSnapshot()?.stage).toBe('records');
  const second = other.lock();
  await jest.advanceTimersByTimeAsync(1);
  expect(post).toHaveBeenCalledTimes(3);
  old.resolve(locked());
  await first;
  expect(other.getSnapshot()?.stage).toBe('locking');
  expect(markers.has('guardian.lockPending')).toBe(true);
  next.resolve(error(503, 'AUTH_STATE_UNAVAILABLE'));
  await second;
  expect(other.getSnapshot()?.stage).toBe('lockFailed');
  expect(markers.has('guardian.lockPending')).toBe(true);
  expect(post).toHaveBeenCalledTimes(3);
});

it('시간 초과된 잠금의 늦은 204로 후속 잠금의 429 제한을 해제하지 않는다', async () => {
  const { access, post } = await fixture(until(60_000));
  const old = deferred<Response>();
  post.mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(error(429, 'RATE_LIMITED', { 'Retry-After': '6' })).mockReturnValueOnce(locked());
  const first = access.lock();
  await jest.advanceTimersByTimeAsync(30_000);
  await first;
  expect(access.getSnapshot()?.stage).toBe('lockFailed');
  expect(post).toHaveBeenCalledTimes(1);
  const deadline = Date.now() + 6000;
  await access.confirm();
  expect(post).toHaveBeenCalledTimes(2);
  old.resolve(locked());
  await jest.advanceTimersByTimeAsync(5999);
  expect(access.getSnapshot()).toEqual({ stage: 'lockFailed', retryAt: deadline });
  expect(markers.has('guardian.lockPending')).toBe(true);
  await access.confirm();
  jest.advanceTimersByTime(1);
  expect(post).toHaveBeenCalledTimes(2);
  await access.confirm();
  expect(post).toHaveBeenCalledTimes(3);
  expect(access.getSnapshot()).toBeNull();
});

it('시간 초과된 확인이 남아도 재인증 후 명시적 이탈은 잠금을 전송하고 이전 권한을 재사용하지 않는다', async () => {
  const { access, post, fetchImpl, entry } = await fixture();
  const old = deferred<Response>();
  post.mockReturnValueOnce(old.promise).mockReturnValueOnce(unlocked()).mockReturnValueOnce(locked());
  const first = access.submit('0001');
  await jest.advanceTimersByTimeAsync(30_000);
  await first;
  expect(access.getSnapshot()?.stage).toBe('network');
  await access.confirm();
  expect(post).toHaveBeenCalledTimes(1);
  await access.submit('0001');
  expect(access.getSnapshot()?.stage).toBe('records');
  await access.lock();
  expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => new URL(url).pathname))
    .toEqual(['/api/v1/guardian/unlock', '/api/v1/guardian/unlock', '/api/v1/guardian/lock']);
  expect(access.getSnapshot()).toBeNull();
  expect(markers.has('guardian.lockPending')).toBe(true);
  entry.stop();
  const next = await fixture(until(60_000));
  expect(next.access.getSnapshot()?.stage).toBe('pin');
  old.resolve(unlocked());
  await jest.advanceTimersByTimeAsync(1);
  expect(next.access.getSnapshot()?.stage).toBe('pin');
  expect(next.post).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(3);
});

it('확인 POST가 30초에 AbortError로 끝나도 잠금 직후와 새 실행에서 이전 권한을 사용하지 않는다', async () => {
  const { access, entry, post, fetchImpl } = await fixture();
  const aborted = jest.fn();
  post.mockImplementationOnce(() => new Promise<Response>((_, reject) => {
    const signal = fetchImpl.mock.calls.at(-1)?.[1].signal;
    signal?.addEventListener('abort', () => {
      aborted();
      reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    }, { once: true });
  })).mockReturnValueOnce(locked());
  const first = access.submit('0001');
  await jest.advanceTimersByTimeAsync(29_999);
  expect(aborted).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  await first;
  expect(aborted).toHaveBeenCalledTimes(1);
  expect(access.getSnapshot()?.stage).toBe('network');
  await access.confirm();
  await access.close();
  expect(access.getSnapshot()).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
  expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => new URL(url).pathname))
    .toEqual(['/api/v1/guardian/unlock', '/api/v1/guardian/lock']);
  expect(markers.has('guardian.lockPending')).toBe(true);
  access.open();
  expect(access.getSnapshot()?.stage).toBe('pin');
  entry.stop();
  const next = await fixture(until(60_000));
  expect(next.access.getSnapshot()?.stage).toBe('pin');
  expect(next.post).not.toHaveBeenCalled();
});

it.each([false, true])('잠금 재시도 성공 뒤 로그아웃은 시간 초과된 잠금만 기다리지 않는다 (일반 요청 대기=%s)', async withRead => {
  const { access, api, entry, fetchImpl, post } = await fixture(until(60_000));
  const old = deferred<Response>();
  const read = deferred<Response>();
  const paths = () => fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')
    .map(([url]) => new URL(url).pathname);
  const locks = ['/api/v1/guardian/lock', '/api/v1/guardian/lock'];
  post.mockReturnValueOnce(old.promise).mockReturnValueOnce(locked()).mockReturnValueOnce(locked());
  const first = access.lock();
  await jest.advanceTimersByTimeAsync(30_000);
  await first;
  expect(access.getSnapshot()?.stage).toBe('lockFailed');
  await access.confirm();
  expect(access.getSnapshot()).toBeNull();
  expect(paths()).toEqual(locks);

  if (withRead) fetchImpl.mockReturnValueOnce(read.promise);
  const reading = withRead ? api.request({ method: 'GET', path: '/children' }) : undefined;
  const logout = entry.submitLogout();
  if (withRead) {
    await jest.advanceTimersByTimeAsync(100);
    expect(paths()).toEqual(locks);
    read.resolve(json({ data: [] }));
    await reading;
  }
  await jest.advanceTimersByTimeAsync(1);
  expect(paths()).toEqual([...locks, '/api/v1/auth/logout']);
  await logout;
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  old.resolve(locked());
  await jest.advanceTimersByTimeAsync(1);
  expect(entry.getSnapshot()).toMatchObject({ kind: 'route', route: '/login' });
  expect(paths()).toEqual([...locks, '/api/v1/auth/logout']);
});

it.each(['unlock', 'lock'])('%s 헤더 전 이탈 후 같은 계정에서 복귀하면 늦은 429 기한을 지킨다', async action => {
  const locking = action === 'lock';
  const { access, post, current, entry } = await fixture(locking ? until(60_000) : null);
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(locking ? locked() : unlocked());
  const first = locking ? access.lock() : access.submit('0001');
  await started.promise;
  entry.suspend();
  await entry.resume();
  const restored = current().access;
  expect(restored.getSnapshot()?.stage).toBe(locking ? 'locking' : 'pin');
  const retry = () => locking ? restored.confirm() : restored.submit('0001');
  const queued = retry();
  await jest.advanceTimersByTimeAsync(500);
  const response = error(429, 'RATE_LIMITED', { 'Retry-After': '6' });
  const read = jest.spyOn(response, 'text');
  const deadline = Date.now() + 6000;
  reply.resolve(response);
  await Promise.all([first, queued]);
  expect(read).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(1);
  expect(restored.getSnapshot()).toEqual({ stage: locking ? 'lockFailed' : 'limited', retryAt: deadline });
  await jest.advanceTimersByTimeAsync(5999);
  await retry();
  await jest.advanceTimersByTimeAsync(1);
  expect(post).toHaveBeenCalledTimes(1);
  await retry();
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()?.stage).toBe(locking ? undefined : 'records');
});

it('복귀 후 늦은 확인 제한은 같은 PIN 화면에만 반영하고 아이 모드 잠금을 막지 않는다', async () => {
  const { access, post, entry, current } = await fixture();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(locked());
  const first = access.submit('0001');
  await started.promise;
  entry.suspend();
  await entry.resume();
  const restored = current().access;
  const deadline = Date.now() + 6000;
  reply.resolve(error(429, 'RATE_LIMITED', { 'Retry-After': '6' }));
  await first;
  expect(restored.getSnapshot()).toEqual({ stage: 'limited', retryAt: deadline });
  await restored.submit('0001');
  expect(post).toHaveBeenCalledTimes(1);
  await restored.close();
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()).toBeNull();
  restored.open();
  expect(restored.getSnapshot()).toEqual({ stage: 'limited', retryAt: deadline });
});

it.each(['accountId', 'childId'])('이전 방문의 늦은 확인 제한은 %s 교체 시 인계하지 않는다', async key => {
  const { access, post, entry, current, me } = await fixture();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(unlocked());
  const first = access.submit('0001');
  await started.promise;
  entry.suspend();
  if (key === 'accountId') me.accountId = childId;
  else me.childId = id;
  await entry.resume();
  const next = current().access;
  next.open();
  reply.resolve(error(429, 'RATE_LIMITED', { 'Retry-After': '6' }));
  await first;
  expect(next.getSnapshot()?.stage).toBe('pin');
  await next.submit('0001');
  expect(next.getSnapshot()?.stage).toBe('records');
});

it.each(['', 'bad', '9007199254741'])('이전 방문의 429 기한이 유효하지 않으면 임의 제한 없이 수동 재시도만 보낸다 (%s)', async value => {
  const { access, post, current, entry } = await fixture();
  const started = deferred<void>();
  const reply = deferred<Response>();
  post.mockImplementationOnce(() => { started.resolve(); return reply.promise; }).mockReturnValueOnce(unlocked());
  const first = access.submit('0001');
  await started.promise;
  entry.suspend();
  await entry.resume();
  const restored = current().access;
  reply.resolve(error(429, 'RATE_LIMITED', value ? { 'Retry-After': value } : {}));
  await first;
  expect(restored.getSnapshot()?.stage).toBe('pin');
  expect(post).toHaveBeenCalledTimes(1);
  await restored.submit('0001');
  expect(post).toHaveBeenCalledTimes(2);
  expect(restored.getSnapshot()?.stage).toBe('records');
});

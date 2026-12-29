import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { createApiClient, type ApiFetch } from '../api/client';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { createTurnRecovery, type RecoveryState } from './turnRecoveryController';
import type { TurnRecoveryView } from './voiceTypes';

const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const clientRequestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const turnId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const target = { childId, conversationId, clientRequestId };
function json(data: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
const processing = () => json({ data: { turnId, status: 'PROCESSING', clientRequestId } });
const success = () => json({ data: { turn: { turnId, status: 'SUCCEEDED', sequence: 1 }, audio: null } });
function setup(handler: ApiFetch, state: RecoveryState = { target }, active = true) {
  const fetchImpl = jest.fn<ApiFetch>(handler);
  const api = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!api.ok) throw Error('config');
  let view!: TurnRecoveryView;
  const complete = jest.fn(() => true);
  const close = jest.fn(); const protect = jest.fn();
  const flow = createTurnRecovery({ client: api.value, state, restored: false,
    publish: next => { view = next; }, complete, current: () => true, receiveProtectedAuthResult: async () => false,
    close, protect });
  if (active) flow.setInactive(false);
  return { flow, fetchImpl, complete, close, protect, view: () => view, state };
}
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

it.each([600, 2500, 30000])('발화 처리 시작 후 첫 활성화가 %dms 지연돼도 최초 시각과 기한을 유지한다', async elapsed => {
  const api = setup(async () => processing(), { target }, false);
  await advance(elapsed);
  expect(api.fetchImpl).not.toHaveBeenCalled();
  api.flow.setInactive(false);
  expect(api.state.until).toBe(30000);
  if (elapsed === 30000) {
    expect(api.view().dialog).toBe('unknown');
    await advance(3000);
    expect(api.fetchImpl).not.toHaveBeenCalled();
    api.view().onCheck();
    await advance(30000);
  } else if (elapsed < 1000) {
    await advance(999 - elapsed);
    expect(api.fetchImpl).not.toHaveBeenCalled();
    await advance(1);
  }
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  api.flow.stop();
});

it('첫 404 후 키를 보존하고 접수 확인 후 같은 발화의 상세 GET으로만 진행한다', async () => {
  let count = 0;
  const api = setup(async () => {
    if (!count++) return json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'fixture', requestId: childId } }, 404);
    return count === 2 ? processing() : success();
  });
  expect(api.view().phase).toBe('checking');
  await advance(999);
  expect(api.fetchImpl).not.toHaveBeenCalled();
  await advance(2001);
  expect(api.view().phase).toBe('thinking');
  await advance(1999);
  expect(api.complete).not.toHaveBeenCalled();
  await advance(30000);
  expect(api.fetchImpl.mock.calls.map(([url]) => url.split('/').pop())).toEqual([clientRequestId, clientRequestId, turnId]);
  expect(api.complete).toHaveBeenCalledTimes(1);
});

it('GET이 끝나지 않아도 30초에 취소하고 이전 응답을 버리며 수동 확인 연타는 하나만 전송한다', async () => {
  let resume!: (value: Response) => void;
  const held = new Promise<Response>(resolve => { resume = resolve; });
  const api = setup(async () => held);
  await advance(29999);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  expect(api.view().dialog).toBeUndefined();
  await advance(1);
  expect(api.fetchImpl.mock.calls[0][1].signal?.aborted).toBe(true);
  expect(api.view().dialog).toBe('unknown');
  resume(success());
  await advance(5000);
  expect(api.complete).not.toHaveBeenCalled();
  api.fetchImpl.mockResolvedValueOnce(success());
  const retry = api.view().onCheck;
  retry();
  retry();
  await advance(0);
  expect(api.fetchImpl).toHaveBeenCalledTimes(2);
  expect(api.complete).toHaveBeenCalledTimes(1);
});

it.each(['4', '-1', '9007199254740991', ''])('429 뒤 %s는 복귀해도 유효한 기한과 수동 확인만 적용한다', async header => {
  const api = setup(async () => json({}, 429, { 'Retry-After': header }));
  await advance(1000);
  expect(api.view().dialog).toBe('limited');
  expect(api.view().retryAt).toBe(header === '4' ? 5000 : undefined);
  const stale = api.view().onCheck;
  api.flow.stop();
  const next = setup(async () => success(), api.state);
  stale();
  if (header === '4') {
    next.view().onCheck();
    await advance(3999);
    expect(next.fetchImpl).not.toHaveBeenCalled();
    await advance(1);
  }
  expect(next.fetchImpl).not.toHaveBeenCalled();
  next.view().onCheck();
  await advance(0);
  expect(next.complete).toHaveBeenCalledTimes(1);
});

it('real도 첫 1초 뒤 시작하고 응답이 끝난 2초 뒤 한 번씩만 조회한다', async () => {
  let finish!: (response: Response) => void;
  const api = setup(async () => new Promise<Response>(resolve => { finish = resolve; }));
  await advance(999);
  expect(api.fetchImpl).not.toHaveBeenCalled();
  await advance(1);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  await advance(5000);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  api.fetchImpl.mockResolvedValueOnce(success());
  finish(processing());
  await advance(1999);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(api.fetchImpl.mock.calls.map(([url, init]) => [url.split('/').pop(), init.method]))
    .toEqual([[clientRequestId, 'GET'], [turnId, 'GET']]);
  expect(api.complete).toHaveBeenCalledTimes(1);
});

it('처리 중 GET의 유효한 Retry-After가 더 길면 해당 시각까지 기다린다', async () => {
  const api = setup(async () => json({ data: { turnId, status: 'PROCESSING' } }, 200, { 'Retry-After': '5' }));
  await advance(1000);
  api.fetchImpl.mockResolvedValueOnce(success());
  await advance(4999);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(api.complete).toHaveBeenCalledTimes(1);
});

it('404의 제한이 자동 조회 창을 넘기면 복귀해도 수동 확인 한 번만 같은 키로 요청한다', async () => {
  const api = setup(async () => json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'fixture', requestId: childId } },
    404, { 'Retry-After': '35' }));
  await advance(1000);
  expect(api.state.target).toEqual(target);
  api.flow.stop();
  const next = setup(async () => processing(), api.state);
  await advance(29000);
  expect(next.view()).toMatchObject({ dialog: 'limited', retryAt: 36000 });
  next.view().onCheck();
  await advance(6000);
  expect(next.fetchImpl).not.toHaveBeenCalled();
  next.view().onCheck();
  await advance(30000);
  expect(next.fetchImpl.mock.calls.map(([url, init]) => [url.split('/').pop(), init.method]))
    .toEqual([[clientRequestId, 'GET']]);
  expect(next.view().dialog).toBe('unknown');
});

it('헤더 수신 뒤 본문을 읽는 중 이탈해도 서버 기한을 연장하거나 무시하지 않는다', async () => {
  const response = json({ data: { turnId, status: 'PROCESSING' } }, 200, { 'Retry-After': '6' });
  let resolve!: (body: string) => void;
  jest.spyOn(response, 'text').mockImplementation(() => new Promise<string>(done => { resolve = done; }));
  const api = setup(async () => response);
  await advance(3000);
  api.flow.setInactive(true);
  api.flow.setInactive(false);
  api.fetchImpl.mockResolvedValueOnce(success());
  resolve(await success().text());
  await advance(3999);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  expect(api.complete).not.toHaveBeenCalled();
  await advance(1);
  expect(api.complete).toHaveBeenCalledTimes(1);
  expect(api.fetchImpl).toHaveBeenCalledTimes(2);
});

it('비활성 시간도 기존 조회 창에 포함하고 반복 복귀로 기한을 늘리지 않는다', async () => {
  const api = setup(async () => processing());
  await advance(1500);
  api.flow.setInactive(true);
  await advance(30000);
  api.flow.setInactive(false);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  expect(api.view().dialog).toBe('unknown');
});

it.each(['PROCESSING', '404', '지연'])('오류 후 수동 GET의 %s 응답은 자동 반복을 재개하지 않는다', async mode => {
  let count = 0;
  const api = setup(async () => {
    if (!count++) throw Error('offline');
    if (mode === '404') return json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'fixture', requestId: childId } }, 404);
    if (mode === '지연') return new Promise<Response>(() => {});
    return processing();
  });
  await advance(1000);
  expect(api.view().dialog).toBe('network');
  api.view().onCheck();
  await advance(30000);
  expect(api.view().dialog).toBe('unknown');
  expect(api.fetchImpl).toHaveBeenCalledTimes(2);
  if (mode === '지연') expect(api.fetchImpl.mock.calls[1][1].signal?.aborted).toBe(true);
  api.fetchImpl.mockResolvedValueOnce(success());
  api.view().onCheck();
  await advance(0);
  expect(api.complete).toHaveBeenCalledTimes(1);
});

it('비활성 복귀도 최근 GET에서 2초를 지키며 이전 결과를 적용하지 않는다', async () => {
  let finish!: (value: Response) => void;
  const api = setup(async () => new Promise<Response>(resolve => { finish = resolve; }));
  await advance(1000);
  api.flow.setInactive(true);
  api.flow.setInactive(false);
  finish(success());
  await advance(1999);
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
  expect(api.complete).not.toHaveBeenCalled();
  api.fetchImpl.mockResolvedValueOnce(processing());
  await advance(1);
  expect(api.fetchImpl).toHaveBeenCalledTimes(2);
  expect(api.state.until).toBe(30000);
});

it.each(['지연', '유실', '충돌'])('409 본문 %s 중에는 가리고 확정된 키 충돌만 수동 확인으로 전환한다', async mode => {
  const response = json({ error: { code: 'IDEMPOTENCY_CONFLICT', requestId: childId, message: 'fixture' } }, 409);
  if (mode !== '충돌') jest.spyOn(response, 'text').mockImplementation(() =>
    mode === '유실' ? Promise.reject(Error('lost')) : new Promise<string>(() => {}));
  const api = setup(async () => response);
  await advance(1000);
  expect(api.protect).toHaveBeenCalledTimes(1);
  api.flow.setInactive(true);
  api.flow.setInactive(false);
  await advance(30000);
  expect(api.close).toHaveBeenCalledTimes(mode === '충돌' ? 0 : 1);
  expect(api.view().dialog).toBe(mode === '충돌' ? 'unknown' : undefined);
  expect(api.complete).not.toHaveBeenCalled();
  expect(api.fetchImpl).toHaveBeenCalledTimes(1);
});

it.each(['홈으로', '비활성'])('수동 GET 중 %s 이탈 후 같은 대화에 돌아와도 다음 사용자 확인 전 추가 GET은 0건이다', async reason => {
  let finish!: (value: Response) => void;
  const state: RecoveryState = { target: { ...target, turnId }, dialog: 'unknown' };
  const previous = setup(async () => new Promise<Response>(resolve => { finish = resolve; }), state);
  previous.view().onCheck();
  await advance(10);
  expect(previous.fetchImpl).toHaveBeenCalledTimes(1);
  if (reason === '홈으로') previous.flow.stop();
  else previous.flow.setInactive(true);
  expect(previous.fetchImpl.mock.calls[0][1].signal?.aborted).toBe(true);
  const active = reason === '홈으로' ? setup(async () => success(), state) : previous;
  active.flow.setInactive(false);
  finish(success());
  await advance(5000);
  expect(previous.complete).not.toHaveBeenCalled();
  expect(active.fetchImpl).toHaveBeenCalledTimes(reason === '홈으로' ? 0 : 1);
  expect(active.view().dialog).toBe('unknown');
  active.fetchImpl.mockResolvedValueOnce(success());
  active.view().onCheck();
  await advance(0);
  expect(active.complete).toHaveBeenCalledTimes(1);
});

import { expect, it, jest } from '@jest/globals';
import { createApiClient, type ApiFetch } from '../api/client';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { requestTurnStatus, type TurnTarget } from './turnRecoveryRequest';

const conversationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const clientRequestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const turnId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const key = { childId, conversationId, clientRequestId };
const target = { ...key, turnId };
const root = '/children/' + childId + '/conversations/' + conversationId;
const statusUrl = '/api/v1' + root + '/turns/' + turnId;
const turn = { turnId, status: 'SUCCEEDED', sequence: 2, replyTextVisibility: 'REDACTED', replyText: '대체문' };
const data = { turn, audio: null };
const receipt = { turnId, clientRequestId, status: 'PROCESSING', statusUrl };
const response = (value: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const error = (status: number, code: string, headers = {}) =>
  response({ error: { code, requestId: turnId, message: 'fixture' } }, status, headers);

function setup(value: Response | Promise<Response>) {
  const fetchImpl = jest.fn<ApiFetch>(async () => value);
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!result.ok) throw Error('config');
  const controls = { signal: new AbortController().signal, current: () => true,
    protect: jest.fn(), receiveProtectedAuthResult: jest.fn(async () => false) };
  const client = result.value;
  return { client, fetchImpl, controls, run: (owner: TurnTarget = target) => requestTurnStatus(client, owner, controls) };
}

it.each<[TurnTarget, string]>([[key, '/turn-requests/' + clientRequestId], [target, '/turns/' + turnId]])(
  '기존 요청 소유자 %j는 인증 GET 하나로만 확인한다', async (owner, suffix) => {
    const { run, fetchImpl } = setup(response({ data: receipt }));
    expect(await run(owner)).toMatchObject({ kind: 'processing', target });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://example.invalid/api/v1' + root + suffix);
    expect(init).toMatchObject({ method: 'GET', credentials: 'include' });
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get('Cache-Control')).toBe('no-store');
  });

it.each([{ ...data, childId: turnId }, { ...data, status: 'PROCESSING' }, { ...data, clientRequestId: turnId },
  { ...data, turn: { ...turn, clientRequestId: conversationId } }, { ...data, turn: { ...turn, turnId: childId } },
  { ...receipt, statusUrl: 'https://example.invalid' + statusUrl }, { ...receipt, statusUrl: statusUrl + '?a' },
  { ...receipt, turnId: conversationId }, { ...receipt, status: 'unknown' }, { ...receipt, conversationId: turnId },
  { ...data, turn: { ...turn, sequence: -1 } }])('모순된 응답을 채택하지 않는다 %j', async value => {
  expect(await setup(response({ data: value })).run()).toEqual({ kind: 'unknown' });
});

it('상세 결과는 기존 처리 번호를 대조하고 키 조회에서 반환된 다른 키도 거부한다', async () => {
  expect(await setup(response({ data })).run({ ...target, sequence: 1 })).toEqual({ kind: 'unknown' });
  expect(await setup(response({ data: { ...receipt, clientRequestId: turnId } })).run(key)).toEqual({ kind: 'unknown' });
  expect(await setup(response({ data })).run()).toMatchObject({ kind: 'final', turn: { status: 'SUCCEEDED' }, data });
});

it.each<[number, string, string]>([[401, 'AUTHENTICATION_REQUIRED', 'closed'], [403, 'SERVICE_HOURS_CLOSED', 'closed'],
  [409, 'CONVERSATION_ENDED', 'ended'], [409, 'CONVERSATION_CLOSING', 'closed'],
  [409, 'IDEMPOTENCY_CONFLICT', 'unknown'], [404, 'RESOURCE_NOT_FOUND', 'missing']])(
  '%i %s 조회 결과', async (status, code, kind) => {
    const { controls, run } = setup(error(status, code));
    expect(await run(key)).toEqual({ kind });
    expect(controls.receiveProtectedAuthResult).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });

it('만료된 문맥의 응답과 잘못된 소유자로 조회한 응답은 적용하지 않는다', async () => {
  const api = setup(response({ data }));
  expect(await api.run({ ...key, clientRequestId: 'bad' })).toEqual({ kind: 'unknown' });
  expect(api.fetchImpl).not.toHaveBeenCalled();
  const late = api.run();
  api.client.discardRequestContexts();
  expect(await late).toEqual({ kind: 'stale' });
});

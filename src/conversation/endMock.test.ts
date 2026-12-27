import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../api/client';
import { registerExampleHandlers } from '../api/mockAuthMe';
import { MOCK_CHILD_ID as childId } from '../home/homeFixture';
import { requestEnd } from './endRequest';
import * as preview from './reply/replyPreview';
import { voiceFileFixture } from './voiceFileFixture';

const day = '2026-12-27T10:00:00.100+09:00';
const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const nextId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const uploadId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const root = '/children/' + childId;
const base = root + '/conversations';
const env = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'];
const saved = env.map(key => process.env[key]);

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse(day) });
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  env.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

async function setup() {
  const mock = registerExampleHandlers('childRegistered');
  const post = (path: string, body?: BodyInit) => mock({ method: 'POST', path, body });
  const get = (path: string) => mock({ method: 'GET', path });
  const home = async () => (await (await get(root + '/home')).json()).data;
  const start = (clientRequestId: string) => post(base, JSON.stringify({ clientRequestId }));
  const first = await start(requestId);
  const id: string = (await first.json()).data.conversationId;
  const path = base + '/' + id;
  const end = () => post(path + '/end');
  const send = (target = path) => {
    const form = new FormData();
    form.append('clientRequestId', uploadId);
    form.append('audio', new File([voiceFileFixture().slice().buffer], 'voice.m4a', { type: 'audio/mp4' }));
    return post(target + '/turns', form);
  };
  return { mock, id, path, post, get, end, send, home, start };
}

async function expectEndedKey(response: Response) {
  expect(response.status).toBe(409);
  expect(response.headers.get('Location')).toBeNull();
  const body = await response.json();
  expect(body).toMatchObject({ error: { code: 'CONVERSATION_ENDED' } });
  expect(body).not.toHaveProperty('data');
  expect(body.error).not.toHaveProperty('activeConversationId');
}

it('종료한 시작 키는 영수증 만료 전후 모두 거절하고 새 키로만 다시 시작한다', async () => {
  const { id, end, start, home } = await setup();
  expect((await end()).status).toBe(200);
  await expectEndedKey(await start(requestId.toUpperCase()));
  expect((await home()).activeConversationId).toBeNull();
  await jest.advanceTimersByTimeAsync(600000);
  expect((await end()).status).toBe(403);
  await expectEndedKey(await start(requestId));
  expect((await home()).activeConversationId).toBeNull();
  const next = await start(nextId);
  expect(next.status).toBe(201);
  expect((await next.json()).data.conversationId).not.toBe(id);
});

it('이전 시작 키로 새 ACTIVE를 노출하거나 교체하지 않고 같은 키와 미사용 키를 구분한다', async () => {
  const { end, start, home } = await setup();
  await end();
  const next = await start(nextId);
  const { data } = await next.json();
  await expectEndedKey(await start(requestId));
  expect((await home()).activeConversationId).toBe(data.conversationId);
  const replay = await start(nextId.toUpperCase());
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({ data });
  const conflict = await start(uploadId);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toMatchObject({
    error: { code: 'ACTIVE_CONVERSATION_EXISTS', activeConversationId: data.conversationId },
  });
});

it('자정부터는 이용 시간 안내가 우선이고 다음 날 8시에도 전날 시작 키를 재사용할 수 없다', async () => {
  const { start, home, id } = await setup();
  for (const time of ['00:00:00.000', '07:59:59.999']) {
    jest.setSystemTime(Date.parse('2026-12-28T' + time + '+09:00'));
    const response = await start(requestId);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_HOURS_CLOSED' } });
  }
  jest.advanceTimersByTime(1);
  await expectEndedKey(await start(requestId));
  expect((await home()).activeConversationId).toBeNull();
  const next = await start(nextId);
  expect(next.status).toBe(201);
  expect((await next.json()).data.conversationId).not.toBe(id);
});

it('다른 대화가 CLOSING이어도 이전에 종료된 대화의 키는 ENDED로 거절한다', async () => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'delayed';
  const { end, start, post, send } = await setup();
  await end();
  const path = base + '/' + (await (await start(nextId)).json()).data.conversationId;
  const upload = send(path);
  await jest.advanceTimersByTimeAsync(700);
  expect((await upload).status).toBe(202);
  expect((await post(path + '/end')).status).toBe(202);
  await expectEndedKey(await start(requestId));
  expect(await (await start(nextId)).json()).toMatchObject({ error: { code: 'CONVERSATION_CLOSING' } });
  await jest.advanceTimersByTimeAsync(1000);
  await expectEndedKey(await start(nextId));
  await expectEndedKey(await start(requestId));
});

it.each(['기본', 'voice', 'walkthrough'])('%s에서 종료한 뒤 새 대화를 만들어도 예전 종료 확인이 새 대화를 지우지 않는다', async mode => {
  if (mode !== '기본') process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  if (mode === 'walkthrough') process.env.EXPO_PUBLIC_TURN_PREVIEW = 'walkthrough';
  const { id, end, post, start, home } = await setup();
  const response = await end();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const receipt = await response.json();
  expect(receipt).toEqual({ data: { conversationId: id, status: 'ENDED', endedAt: day, summaryStatus: 'EMPTY' } });
  expect(await home()).toMatchObject({ activeConversationId: null, availability: { canEnter: true } });
  const next = await start(nextId);
  expect(next.status).toBe(201);
  const { data: { conversationId } } = await next.json();
  expect(conversationId).not.toEqual(id);
  await jest.advanceTimersByTimeAsync(2000);
  expect(await (await end()).json()).toEqual(receipt);
  expect((await home()).activeConversationId).toBe(conversationId);
  expect(await (await post(base + '/' + conversationId + '/resume')).json()).toMatchObject({
    data: { status: 'ACTIVE', turns: [], processingTurnId: null },
  });
});

it.each(['delayed', 'walkthrough'])('%s 처리 중 종료는 202로 접수하고 실제 종료 후 600초 미만에만 같은 결과를 돌려준다', async mode => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = mode;
  const { id, send, end, home, path, post, get, start } = await setup();
  const upload = send();
  await jest.advanceTimersByTimeAsync(700);
  const accepted = await upload;
  expect(accepted.status).toBe(202);
  const turn = path + '/turns/' + (await accepted.json()).data.turnId;
  const closing = await end();
  expect(closing.status).toBe(202);
  expect(closing.headers.get('Retry-After')).toBe('1');
  expect(await closing.json()).toEqual({ data: { conversationId: id, status: 'CLOSING' } });
  expect(await home()).toMatchObject({ activeConversationId: null, availability: { canEnter: false, reason: 'CONVERSATION_CLOSING' } });
  for (const blocked of [await start(requestId), await start(nextId), await post(path + '/resume'), await get(turn), await get(turn + '/audio')]) {
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ error: { code: 'CONVERSATION_CLOSING' } });
  }
  await jest.advanceTimersByTimeAsync(999);
  expect((await end()).status).toBe(202);
  await jest.advanceTimersByTimeAsync(1);
  const receipt = await end();
  expect(receipt.status).toBe(200);
  const data = await receipt.json();
  expect(data).toEqual({ data: { conversationId: id, status: 'ENDED', endedAt: '2026-12-27T10:00:01.800+09:00', summaryStatus: 'PENDING' } });
  expect(await home()).toMatchObject({ activeConversationId: null, availability: { canEnter: true } });
  expect(await (await get(turn)).json()).toMatchObject({ error: { code: 'CONVERSATION_ENDED' } });
  await expectEndedKey(await start(requestId));
  await jest.advanceTimersByTimeAsync(599999);
  expect(await (await end()).json()).toEqual(data);
  await jest.advanceTimersByTimeAsync(1);
  const denied = await end();
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({ error: { code: 'CHILD_SESSION_REQUIRED' } });
  await jest.advanceTimersByTimeAsync(1);
  await expectEndedKey(await start(requestId));
  expect((await end()).status).toBe(403);
});

it('종료 전에 보내고 늦게 도착한 업로드가 새 대화로 넘어가지 않는다', async () => {
  const { send, end, start, post } = await setup();
  const upload = send();
  await jest.advanceTimersByTimeAsync(100);
  expect((await end()).status).toBe(200);
  const next = await start(nextId);
  const { data: { conversationId } } = await next.json();
  await jest.advanceTimersByTimeAsync(600);
  expect(await (await upload).json()).toMatchObject({ error: { code: 'CONVERSATION_ENDED' } });
  expect(await (await post(base + '/' + conversationId + '/resume')).json()).toMatchObject({ data: { turns: [] } });
});

it('음성 파일을 읽는 중에 종료하면 지연된 바이너리를 전달하지 않는다', async () => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  const { send, end, path, get } = await setup();
  const upload = send();
  await jest.advanceTimersByTimeAsync(700);
  const turn = (await (await upload).json()).data.turn;
  let release!: () => void;
  jest.spyOn(preview, 'previewAudio').mockImplementation(() => new Promise(resolve => {
    release = () => resolve(new Response(new Uint8Array([1]).buffer));
  }));
  const pending = get(path + '/turns/' + turn.turnId + '/audio');
  expect((await end()).status).toBe(200);
  release();
  expect(await (await pending).json()).toMatchObject({ error: { code: 'CONVERSATION_ENDED' } });
});

it('잘못된 본문·대화 ID·새 로그인에는 원래 세션의 종료 권한을 넘기지 않는다', async () => {
  const { post, path, id, end, home, start } = await setup();
  expect((await post(path + '/end', '{}')).status).toBe(400);
  expect((await post(base + '/' + nextId + '/end')).status).toBe(403);
  expect((await home()).activeConversationId).toBe(id);
  expect((await end()).status).toBe(200);
  const other = registerExampleHandlers('childRegistered');
  expect((await other({ method: 'POST', path: path + '/end' })).status).toBe(403);
  await post('/auth/logout');
  expect((await end()).status).toBe(401);
  expect((await start(requestId)).status).toBe(401);
});

it.each(['유실', '지연', '잘못된 응답'])('종료 접수 뒤 %s을 주입해도 기존 종료 시각을 유지하고 같은 요청만 수동으로 확인한다', async mode => {
  const { mock, id, home } = await setup();
  const apiBaseUrl = 'https://fixture.invalid/api/v1';
  let count = 0;
  const fetchImpl: ApiFetch = async (url, init) => {
    const path = url.slice(apiBaseUrl.length);
    const response = await mock({ method: init.method!, path });
    if (path.endsWith('/end') && ++count === 1) {
      if (mode === '유실') throw new TypeError();
      if (mode === '지연') await new Promise(resolve => setTimeout(resolve, 1500));
      else return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return response;
  };
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl }, { fetchImpl });
  if (!result.ok) throw Error('configuration');
  const check = () => requestEnd(result.value, childId, id, { signal: new AbortController().signal, current: () => true });
  const pending = check();
  await jest.advanceTimersByTimeAsync(2000);
  expect((await pending).kind).toBe(mode === '유실' ? 'lost' : mode === '지연' ? 'ended' : 'unavailable');
  expect(count).toBe(1);
  expect((await home()).activeConversationId).toBeNull();
  expect(await check()).toEqual({ kind: 'ended', endedAt: day, summaryStatus: 'EMPTY' });
  expect(count).toBe(2);
});

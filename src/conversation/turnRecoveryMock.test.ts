import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { registerExampleHandlers } from '../api/mockAuthMe';
import { MOCK_CHILD_ID } from '../home/homeFixture';
import { parseTurn } from './conversationData';
import { voiceFileFixture } from './voiceFileFixture';

const base = '/children/' + MOCK_CHILD_ID + '/conversations';
const clientRequestId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const key = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const example = {
  childText: '토끼가 사는 집이야. 창문도 있어!', childTextVisibility: 'VISIBLE',
  replyText: '토끼가 창밖으로 뭘 볼 수 있을까?', replyTextVisibility: 'VISIBLE',
};
const blank = { childText: null, childTextVisibility: 'OMITTED', replyText: null, replyTextVisibility: 'OMITTED' };

const keys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_TURN_PREVIEW', 'EXPO_PUBLIC_REPLY_PREVIEW'];
const saved = keys.map(name => process.env[name]);

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-26T13:00:00+09:00') });
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
});
afterEach(() => {
  jest.useRealTimers();
  keys.forEach((name, index) => {
    if (saved[index] === undefined) delete process.env[name];
    else process.env[name] = saved[index];
  });
});

async function setup() {
  const mock = registerExampleHandlers('childRegistered');
  const created = await mock({ method: 'POST', path: base, body: JSON.stringify({ clientRequestId: key }) });
  const { data } = await created.json();
  const root = base + '/' + data.conversationId;
  function post(id: string) {
    const form = new FormData();
    form.append('audio', new File([voiceFileFixture().slice().buffer], 'voice.m4a', { type: 'audio/mp4' }));
    form.append('clientRequestId', id);
    return mock({ method: 'POST', path: root + '/turns', body: form });
  }
  const posting = post(clientRequestId);
  const resume = async () => (await mock({ method: 'POST', path: root + '/resume' })).json();
  const get = (suffix: string) => mock({ method: 'GET', path: root + suffix });
  return { get, post, posting, resume, mock };
}

it.each(['기본', 'voice', 'walkthrough만', 'test'])('%s Mock에서 700ms 전 이탈한 원래 키로 같은 결과만 조회한다', async mode => {
  if (mode === 'voice' || mode === 'test') process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  if (mode === 'walkthrough만' || mode === 'test') process.env.EXPO_PUBLIC_TURN_PREVIEW = 'walkthrough';
  if (mode === 'test') process.env.EXPO_PUBLIC_APP_ENV = 'test';
  const { get, posting, resume, mock } = await setup();
  await jest.advanceTimersByTimeAsync(200);
  expect((await resume()).data.turns).toHaveLength(0);
  expect((await get('/turn-requests/' + clientRequestId)).status).toBe(404);
  await jest.advanceTimersByTimeAsync(500);
  const posted = await posting;
  expect(posted.status).toBe(201);
  const { data } = await posted.json();
  expect(data.turn).toMatchObject({ status: 'SUCCEEDED', clientRequestId, sequence: 1 });
  expect(data.turn).toMatchObject(mode === 'voice' ? example : blank);
  if (mode !== 'voice') {
    expect(data.audio).toBeNull();
    expect((await get('/turns/' + data.turn.turnId + '/audio')).status).toBe(404);
  }
  const byKey = await get('/turn-requests/' + clientRequestId);
  expect(await byKey.json()).toEqual({ data });
  expect(await (await get('/turns/' + data.turn.turnId)).json()).toEqual({ data });
  expect((await resume()).data.turns).toEqual([data.turn]);
  expect((await get('/turn-requests/' + key)).status).toBe(404);
  await mock({ method: 'POST', path: '/auth/logout' });
  expect((await get('/turn-requests/' + clientRequestId)).status).toBe(401);
});

it('지연 모드에서 복원된 발화 ID는 처리 중이고 완료한 뒤만 음성 정보를 받는다', async () => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'delayed';
  const { get, posting, resume } = await setup();
  await jest.advanceTimersByTimeAsync(700);
  const response = await posting;
  expect(response.status).toBe(202);
  const { data: { turnId } } = await response.json();
  expect((await resume()).data.processingTurnId).toBe(turnId);
  expect((await get('/turns/' + turnId + '/audio')).status).toBe(404);
  expect(await (await get('/turn-requests/' + clientRequestId)).json()).toMatchObject({
    data: { turn: { status: 'PROCESSING', turnId, ...blank }, audio: null },
  });
  expect(await (await get('/turns/' + turnId)).json()).toMatchObject({
    data: { turn: { status: 'SUCCEEDED', turnId, ...example }, audio: { contentType: 'audio/mp4' } },
  });
  expect((await resume()).data).toMatchObject({ processingTurnId: null, turns: [{ turnId, ...example }] });
});

it('walkthrough 여섯 발화에서 성공한 다섯 쌍만 아이·도담이 순서로 복원한다', async () => {
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = 'voice';
  process.env.EXPO_PUBLIC_TURN_PREVIEW = 'walkthrough';
  const { get, posting, post, resume } = await setup();
  for (let sequence = 1; sequence <= 6; sequence++) {
    const id = sequence === 1 ? clientRequestId : clientRequestId.slice(0, -1) + sequence;
    const sent = (sequence === 1 ? posting : post(id)).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(700);
    expect((await sent)?.status).toBe(sequence === 2 ? undefined : sequence === 6 ? 201 : 202);
    const lookup = () => get('/turn-requests/' + id);
    if (sequence === 1) expect((await (await lookup()).json()).data.turn).toMatchObject({ ...blank, status: 'PROCESSING' });
    if (sequence === 2) expect((await lookup()).status).toBe(404);
    if (sequence === 3) await expect(lookup()).rejects.toThrow(TypeError);
    if (sequence === 5) {
      expect((await lookup()).status).toBe(429);
      await jest.advanceTimersByTimeAsync(3000);
    }
    if (sequence < 6) expect((await resume()).data.turns.at(-1)).toMatchObject({ ...blank, status: 'PROCESSING' });
    const { data } = await (await lookup()).json();
    expect(data.turn).toMatchObject(sequence === 4
      ? { ...blank, sequence, status: 'FAILED', errorCode: 'STT_NO_SPEECH' }
      : { ...example, sequence, status: 'SUCCEEDED' });
    expect((await (await lookup()).json()).data.turn).toEqual(data.turn);
  }
  const { data: { turns } } = await resume();
  expect(turns).toHaveLength(6);
  expect((await resume()).data.turns).toEqual(turns);
  const messages = turns.flatMap((turn: unknown) => parseTurn(turn)?.messages);
  expect(messages).toMatchObject(Array.from({ length: 5 }, () => [
    { role: 'child', text: example.childText }, { role: 'dodam', text: example.replyText },
  ]).flat());
});

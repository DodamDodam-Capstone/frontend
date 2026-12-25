import { describe, expect, it, jest } from '@jest/globals';

import { createApiClient, type ApiFetch } from '../../api/client';
import { audioPath, ownsReply, parseReply, unavailable } from './replyData';
import { requestReplyAudio } from './replyRequest';

const owner = {
  childId: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
  clientRequestId: '33333333-3333-4333-8333-333333333333',
  turnId: '44444444-4444-4444-8444-444444444444',
};
const { turnId, conversationId, childId } = owner;
const conversation = { conversationId, turns: [], processingTurnId: null };
const path = audioPath(owner, turnId);
const turn = { turnId, status: 'SUCCEEDED', sequence: 1, childTextVisibility: 'VISIBLE', childText: '질문',
  replyTextVisibility: 'VISIBLE', replyText: '답변' };
const meta = { contentType: 'audio/wav', expiresAt: '2099-01-01T12:00:00+09:00', url: path };
const read = (audio: unknown) => parseReply({ turn, audio }, owner, conversation);

describe('SCRUM-140 발화 결과', () => {
  const visibility = ['VISIBLE', 'REDACTED', 'OMITTED'];
  it.each(visibility.flatMap(child => visibility.map(reply => [child, reply])))('%s × %s 노출 범위를 따로 적용한다', (child, reply) => {
    const result = parseReply({ turn: { ...turn, childTextVisibility: child, replyTextVisibility: reply,
      childText: child === 'REDACTED' ? '대체 질문' : '질문', replyText: reply === 'REDACTED' ? '대체 답변' : '답변' },
    audio: null }, owner, conversation);
    expect(result?.turns[0].messages.map(message => message.text)).toEqual([
      ...(child === 'OMITTED' ? [] : [child === 'REDACTED' ? '대체 질문' : '질문']),
      ...(reply === 'OMITTED' ? [] : [reply === 'REDACTED' ? '대체 답변' : '답변']),
    ]);
    expect(result?.state).toEqual({ phase: 'done' });
    expect(unavailable(result!.turns[0]).notice).toBe('지금은 소리를 들을 수 없어.' + (reply === 'OMITTED' ? '' : ' 글로 읽어 줘.'));
  });
  it('조회 소유자와 현재 아이·대화·처리 중인 발화가 다르면 거절한다', () => {
    expect(ownsReply(owner, childId, conversation)).toBe(true);
    expect(ownsReply(owner, turnId, conversation)).toBe(false);
    expect(ownsReply(owner, childId, { ...conversation, processingTurnId: childId })).toBe(false);
    for (const field of ['childId', 'conversationId', 'turnId', 'clientRequestId']) {
      expect(parseReply({ turn, [field]: '55555555-5555-4555-8555-555555555555' }, owner, conversation)).toBeUndefined();
    }
    expect(parseReply({ turn: { ...turn, status: 'PROCESSING' } }, owner, conversation)).toBeUndefined();
    expect(parseReply({ turn, audio: null }, owner, { ...conversation, turns: read(null)!.turns })).toBeUndefined();
  });
  it('허용된 답변이 있는 실패만 글 안내를 한다', () => {
    const failed = { ...turn, status: 'FAILED', errorCode: 'AI_UPSTREAM_FAILED' };
    const data = { turn: failed, audio: { url: path } };
    expect(parseReply(data, owner, conversation)?.state).toEqual({ phase: 'done', notice: '목소리 대신 글로 읽어 줘.' });
    expect(parseReply(data, owner, conversation)?.audio).toBeUndefined();
    expect(parseReply({ ...data, turn: { ...failed, replyTextVisibility: 'OMITTED' } }, owner, conversation)?.state)
      .toEqual({ phase: 'done', failure: 'failed' });
  });
  it.each([['AI_TIMEOUT', 'timeout'], ['STT_NO_SPEECH', 'noSpeech'], ['unknown', 'failed']])(
    '%s는 답변이 있어도 음성 실패로 판정하지 않는다', (errorCode, failure) => {
      expect(parseReply({ turn: { ...turn, status: 'FAILED', errorCode }, audio: meta }, owner, conversation)?.state)
        .toEqual({ phase: 'done', failure });
    });
  it('발화별 경로만 채택하고 유효 기한을 검증한다', () => {
    for (const url of [path, '/api/v1' + path]) expect(read({ ...meta, url })?.audio).toMatchObject({ path });
    const future = new Date(Date.now() + 60000).toISOString();
    expect(read({ ...meta, expiresAt: future })?.audio?.expiresAt).toBe(Date.parse(future));
    for (const url of ['https://other.invalid' + path, path + '?key', path + '#', '/a/..' + path,
      path.replace(turnId, childId), path.replace(conversationId, turnId), path.replace(childId, turnId), '/%2f' + path]) {
      expect(read({ ...meta, url })?.audio).toBeUndefined();
    }
    for (const contentType of [undefined, 'audio/unknown', 'audio/wav\n', 'not-a-mime']) {
      expect(read({ ...meta, contentType })?.audio).toBeUndefined();
    }
    for (const expiresAt of [undefined, meta.expiresAt + '\n', null, '', '2099-02-30T12:00:00Z', new Date(Date.now() - 1).toISOString()]) {
      expect(read({ ...meta, expiresAt })?.audio).toBeUndefined();
    }
  });
});

function setup(response: Response, extension = 'wav', authenticated = true) {
  const fetchImpl = jest.fn<ApiFetch>(async () => response);
  const base = 'https://example.invalid/api/v1';
  const config = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: base }, { fetchImpl });
  if (!config.ok) throw Error();
  const aborter = new AbortController();
  const receiveProtectedAuthResult = jest.fn(async () => authenticated);
  const controls = { current: () => true, signal: aborter.signal, receiveProtectedAuthResult };
  const get = () => requestReplyAudio(config.value, { path, extension, expiresAt: Date.parse(meta.expiresAt) }, controls);
  return { fetchImpl, base, get, aborter, receiveProtectedAuthResult };
}

describe('SCRUM-140 인증 GET', () => {
  it.each([['audio/wav', 'wav'], ['audio/mpeg', 'mp3'], ['audio/mp4; codecs=mp4a', 'm4a'], ['audio/aac', 'aac']])(
    '%s 요청은 인증·저장 금지·단일 호출을 지킨다', async (type, extension) => {
      const { fetchImpl, base, get } = setup(new Response(new Uint8Array([1, 2]).buffer, { headers: { 'Content-Type': type } }), extension);
      expect(await get()).toMatchObject({ kind: 'ready', media: { extension, bytes: new Uint8Array([1, 2]) } });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe(base + path);
      expect(init).toMatchObject({ credentials: 'include', cache: 'no-store', method: 'GET', redirect: 'error' });
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).get('Cache-Control')).toBe('no-store');
    });
  it.each([
    [401, 'AUTHENTICATION_REQUIRED', 'ignored'], [403, 'CHILD_SESSION_REQUIRED', 'closed'],
    [403, 'SERVICE_HOURS_CLOSED', 'closed'], [409, 'CONVERSATION_ENDED', 'ended'],
    [409, 'CONVERSATION_CLOSING', 'closed'], [404, 'RESOURCE_NOT_FOUND', 'missing'],
    [410, 'AUDIO_EXPIRED', 'expired'], [429, 'RATE_LIMITED', 'unavailable'], [503, 'AUTH_STATE_UNAVAILABLE', 'unavailable'],
  ] as [number, string, string][])('%i %s를 구분하고 재요청하지 않는다', async (status, code, kind) => {
    const { get, fetchImpl, receiveProtectedAuthResult } = setup(new Response(JSON.stringify({
      error: { code, requestId: turnId, fields: [], message: 'test' },
    }), { status, headers: { 'Content-Type': 'application/json' } }));
    expect(await get()).toEqual({ kind });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(receiveProtectedAuthResult).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });
  it.each([401, 403])('비정상 %i도 대화 화면을 닫는다', async status => {
    expect(await setup(new Response('bad', { status }), 'wav', false).get()).toEqual({ kind: 'closed' });
  });
  it('별칭은 허용하지만 다른 포맷이면 차단한다', async () => {
    const response = () => new Response(new Uint8Array([1]).buffer, { headers: { 'Content-Type': 'audio/x-wav' } });
    expect((await setup(response()).get()).kind).toBe('ready');
    expect((await setup(response(), 'mp3').get()).kind).toBe('unavailable');
  });
  it('본문을 읽는 중 취소하면 늦은 바이트를 폐기한다', async () => {
    const response = new Response(null, { headers: { 'Content-Type': 'audio/wav' } });
    const { get, aborter } = setup(response);
    const bytes = new Uint8Array([1]);
    jest.spyOn(response, 'arrayBuffer').mockImplementation(async () => { aborter.abort(); return bytes.buffer; });
    expect(await get()).toEqual({ kind: 'ignored' });
    expect(bytes[0]).toBe(0);
  });
  it.each(['audio/unknown', 'application/json', 'text/html'])('%s는 재생하지 않는다', async type => {
    expect(await setup(new Response('test', { headers: { 'Content-Type': type } })).get()).toEqual({ kind: 'unavailable' });
  });
});

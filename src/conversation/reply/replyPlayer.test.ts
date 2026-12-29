import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { Asset } from 'expo-asset';
import { createAudioPlayer, getRecordingPermissionsAsync, setAudioModeAsync, setIsAudioActiveAsync, type AudioStatus } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { useMouthFrame, type SubscribeSpeechLevel } from '../../characterMotion/speechMotion';
import { cleanReplyCache, playGreeting, playReply } from './replyPlayer';

jest.mock('expo-asset', () => ({ Asset: { fromModule: jest.fn() } }));
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn(), getRecordingPermissionsAsync: jest.fn(), setAudioModeAsync: jest.fn(), setIsAudioActiveAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: { cache: { list: jest.fn() } } }));

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.restoreAllMocks(); jest.resetAllMocks(); jest.useRealTimers(); });

function setup() {
  const aborter = new AbortController();
  const current = jest.fn(() => true);
  const playing = jest.fn();
  const media = { bytes: new Uint8Array([12, 13]), extension: 'wav' };
  const file = { create: jest.fn(), write: jest.fn(), delete: jest.fn(), uri: 'file:///cache/test.wav' };
  const listener = { remove: jest.fn() };
  let notify: (status: AudioStatus) => void;
  const player = {
    currentStatus: { isLoaded: false },
    play: jest.fn(), pause: jest.fn(), remove: jest.fn(), release: jest.fn(),
    addListener: jest.fn((_: string, receive: typeof notify) => { notify = receive; return listener; }),
  };
  (File as unknown as jest.Mock<() => typeof file>).mockReturnValue(file);
  jest.mocked(setAudioModeAsync).mockResolvedValue();
  jest.mocked(setIsAudioActiveAsync).mockResolvedValue();
  jest.mocked(createAudioPlayer).mockReturnValue(player as unknown as ReturnType<typeof createAudioPlayer>);
  const start = () => playReply(media, { current, signal: aborter.signal, playing });
  const send = (state: Partial<AudioStatus>) => notify({ isLoaded: true, ...state } as AudioStatus);
  function released() {
    for (const event of [listener.remove, player.pause, player.remove, player.release, file.delete]) {
      expect(event).toHaveBeenCalledTimes(1);
    }
    expect(Array.from(media.bytes)).toEqual([0, 0]);
  }
  const greet = () => playGreeting({ current, signal: aborter.signal, playing });
  return { start, greet, listener, player, send, released, playing, aborter, file, current, media };
}

it('준비 및 버퍼링 중에는 스피커 표시를 감추고 실제 재생 중에만 표시한다', async () => {
  const { start, player, send, playing, released } = setup();
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  expect(player.play).not.toHaveBeenCalled();
  send({});
  send({});
  expect(player.play).toHaveBeenCalledTimes(1);
  send({ playing: true, isBuffering: true });
  expect(playing).not.toHaveBeenCalled();
  send({ playing: true });
  send({ playing: true, isBuffering: true });
  send({ playing: true });
  expect(playing.mock.calls).toEqual([[true], [false], [true]]);
  send({ didJustFinish: true });
  send({ playing: true });
  expect(await result).toBe('finished');
  released();
});

it.each(['mode', 'create', 'write', 'player'])('%s 직후 만료되면 재생하지 않고 생성한 파일만 제거한다', async stage => {
  const { start, player, aborter, file } = setup();
  if (stage === 'create') file.create.mockImplementation(() => aborter.abort());
  if (stage === 'write') file.write.mockImplementation(() => aborter.abort());
  if (stage === 'player') jest.mocked(createAudioPlayer).mockImplementation(() => {
    aborter.abort();
    return player as unknown as ReturnType<typeof createAudioPlayer>;
  });
  const result = start();
  if (stage === 'mode') aborter.abort();
  expect(await result).toBe('cancelled');
  expect(file.delete).toHaveBeenCalledTimes(stage === 'mode' ? 0 : 1);
  expect(player.play).not.toHaveBeenCalled();
  expect(player.release).toHaveBeenCalledTimes(stage === 'player' ? 1 : 0);
});

it.each(['abort', 'stale', 'reset', 'error', 'timeout'])('%s 중단 뒤 지연된 이벤트와 해제 예외를 무시한다', async stage => {
  const { start, player, aborter, send, current, released } = setup();
  player.remove.mockImplementation(() => { throw Error(); });
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  if (stage === 'abort') aborter.abort();
  if (stage === 'stale') current.mockReturnValue(false);
  if (stage === 'reset') send({ mediaServicesDidReset: true });
  if (stage === 'error') send({ error: 'invalid' });
  if (stage === 'timeout') jest.advanceTimersByTime(10001);
  send({});
  expect(await result).toBe(['abort', 'stale'].includes(stage) ? 'cancelled' : 'failed');
  expect(player.play).not.toHaveBeenCalled();
  released();
});

it('재생 중 이탈 시 같은 호출 스택에서 정리하며 지연된 이벤트로 다시 시작하지 않는다', async () => {
  const { start, player, aborter, send, released } = setup();
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ playing: true });
  aborter.abort();
  released();
  send({});
  expect(player.play).toHaveBeenCalledTimes(1);
  expect(await result).toBe('cancelled');
});

it('오디오 모드 설정이 지연돼도 취소 즉시 바이트를 폐기한다', async () => {
  const { start, aborter, media } = setup();
  let resume!: () => void;
  jest.mocked(setAudioModeAsync).mockReturnValue(new Promise(resolve => { resume = resolve; }));
  const result = start();
  aborter.abort();
  expect(Array.from(media.bytes)).toEqual([0, 0]);
  expect(await result).toBe('cancelled');
  resume();
  expect(File).not.toHaveBeenCalled();
});

it('재생 도중 버퍼링에서 멈춘 플레이어는 정리한다', async () => {
  const { start, send, released } = setup();
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ playing: true });
  send({ playing: true, isBuffering: true });
  jest.advanceTimersByTime(10001);
  expect(await result).toBe('failed');
  released();
});

it('파일 삭제가 일시적으로 실패해도 다른 자원 정리 후 한 번 더 삭제한다', async () => {
  const { start, file, player, aborter } = setup();
  file.delete.mockImplementationOnce(() => { throw Error(); });
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  aborter.abort();
  expect(file.delete).toHaveBeenCalledTimes(1);
  expect(player.release).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(0);
  expect(file.delete).toHaveBeenCalledTimes(2);
  expect(await result).toBe('cancelled');
});

it('이전 실행의 전용 파일만 정리하고 디렉터리·다른 파일·사용 중 음원은 건드리지 않는다', async () => {
  const { start, file, aborter } = setup();
  const name = 'dodam-reply-22222222-2222-4222-8222-222222222222.wav';
  const item = (filename: string, uri = 'file:///cache/' + filename) => Object.assign(Object.create(File.prototype), {
    uri, name: filename, delete: jest.fn(),
  });
  const orphan = item(name);
  const open = item(name, file.uri);
  const unrelated = item('recording.m4a');
  const similar = item('dodam-reply-x.wav');
  const directory = { name, delete: jest.fn() };
  const result = start();
  await jest.advanceTimersByTimeAsync(0);
  jest.mocked(Paths.cache.list).mockReturnValue([orphan, open, unrelated, similar, directory as unknown as File]);
  cleanReplyCache();
  expect(orphan.delete).toHaveBeenCalledTimes(1);
  for (const other of [open, unrelated, similar, directory]) expect(other.delete).not.toHaveBeenCalled();
  aborter.abort();
  await result;
});

const envKeys = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_REPLY_PREVIEW'] as const;
const envBefore = envKeys.map(key => process.env[key]);
afterEach(() => {
  envKeys.forEach((key, index) => {
    if (envBefore[index] === undefined) delete process.env[key];
    else process.env[key] = envBefore[index];
  });
});

function greeting(uri = 'file:///app/fixed.m4a', mode = '') {
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_REPLY_PREVIEW = mode;
  jest.mocked(Asset.fromModule).mockReturnValue({ uri } as Asset);
  return setup();
}

it.each([
  ['file:///app/fixed.m4a', ''], ['raw_greeting', 'voice'], ['http://127.0.0.1:8081/assets/fixed.m4a', 'voice'],
])('공통 인사 %s는 번들 자산을 직접 한 번 재생하고 파일을 생성하거나 삭제하지 않는다', async (uri, mode) => {
  const { greet, send, playing, player, listener } = greeting(uri, mode);
  const result = greet();
  await jest.advanceTimersByTimeAsync(0);
  expect(createAudioPlayer).toHaveBeenCalledWith({ uri }, {
    downloadFirst: false, updateInterval: 100, keepAudioSessionActive: Platform.OS === 'ios',
  });
  expect(playing).not.toHaveBeenCalled();
  send({});
  send({ playing: true });
  send({ playing: true });
  expect(playing.mock.calls).toEqual([[true]]);
  send({ didJustFinish: true });
  expect(await result).toBe('finished');
  expect(player.play).toHaveBeenCalledTimes(1);
  expect(listener.remove).toHaveBeenCalledTimes(1);
  expect(player.release).toHaveBeenCalledTimes(1);
  expect(File).not.toHaveBeenCalled();
});

it.each(['mode', 'loading', 'playing', 'interrupt', 'inactive'])('고정 인사 %s에서 재생이 멈추거나 이탈하면 해제하고 늦은 이벤트를 무시한다', async step => {
  const { greet, send, player, aborter, current } = greeting();
  let settle!: () => void;
  if (step === 'mode') jest.mocked(setAudioModeAsync).mockImplementation(() => new Promise(resolve => { settle = resolve; }));
  const result = greet();
  await jest.advanceTimersByTimeAsync(0);
  if (step === 'playing' || step === 'interrupt') {
    send({});
    send({ playing: true });
  }
  if (step === 'interrupt') aborter.abort();
  if (step === 'inactive') { current.mockReturnValue(false); send({}); }
  await jest.advanceTimersByTimeAsync(20001);
  if (step === 'mode') settle();
  else send({});
  expect(await result).toBe(step === 'interrupt' || step === 'inactive' ? 'cancelled' : 'failed');
  expect(player.play).toHaveBeenCalledTimes(step === 'playing' || step === 'interrupt' ? 1 : 0);
  expect(player.release).toHaveBeenCalledTimes(step === 'mode' ? 0 : 1);
  expect(File).not.toHaveBeenCalled();
});

it.each([['test', 'mock', ''], ['production', 'real', 'voice'], ['development', 'real', 'voice'],
  ['development', 'mock', 'audio'], ['development', 'mock', 'silent']])(
  '%s %s %s에서 공통 인사 음원이나 오디오 세션을 열지 않는다', async (env, api, mode) => {
    const { greet } = greeting(undefined, mode);
    process.env.EXPO_PUBLIC_APP_ENV = env;
    process.env.EXPO_PUBLIC_API_MODE = api;
    expect(await greet()).toBe('cancelled');
    expect(Asset.fromModule).not.toHaveBeenCalled();
    expect(setAudioModeAsync).not.toHaveBeenCalled();
    expect(createAudioPlayer).not.toHaveBeenCalled();
  });

it('외부 주소로 해석된 인사 자산은 재생하지 않는다', async () => {
  const { greet } = greeting('https://example.invalid/fixed.m4a');
  expect(await greet()).toBe('failed');
  expect(createAudioPlayer).not.toHaveBeenCalled();
  expect(File).not.toHaveBeenCalled();
});

it.each(['인사', '답변'])('iOS %s 직후 입력을 열어도 이전 재생이 100ms 뒤 녹음을 끊지 않는다', async kind => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { greet, start, send, player } = greeting();
  let active = true;
  // Expo 57 iOS는 완료와 pause 양쪽에서 재생기 목록만 확인하고 세션 해제를 예약한다.
  const onPauseOrFinish = () => {
    if (!jest.mocked(createAudioPlayer).mock.calls[0][1]?.keepAudioSessionActive) {
      setTimeout(() => { active = false; }, 100);
    }
  };
  player.pause.mockImplementation(onPauseOrFinish);
  jest.mocked(setIsAudioActiveAsync).mockImplementation(async value => { active = value; });
  const result = kind === '인사' ? greet() : start();
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ playing: true });
  onPauseOrFinish();
  send({ didJustFinish: true });
  expect(await result).toBe('finished');
  active = true; // 녹음기 prepare가 동일한 AVAudioSession을 활성화한다.
  await jest.advanceTimersByTimeAsync(101);
  expect(active).toBe(true);
  expect(setIsAudioActiveAsync).toHaveBeenCalledTimes(1);
  expect(setIsAudioActiveAsync).toHaveBeenCalledWith(false);
});

it.each(['완료', '이탈'])('iOS %s 시 네이티브 해제 한 번만 요청하고 실제 완료까지 기다린다', async reason => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { greet, send, player, aborter } = greeting();
  let release!: () => void;
  jest.mocked(setIsAudioActiveAsync).mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const settled = jest.fn();
  const result = greet().then(settled);
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ playing: true });
  if (reason === '이탈') aborter.abort();
  else send({ didJustFinish: true });
  expect(player.release).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(0);
  expect(settled).not.toHaveBeenCalled();
  release();
  await result;
  expect(setIsAudioActiveAsync).toHaveBeenCalledTimes(1);
  expect(settled).toHaveBeenCalledWith(reason === '이탈' ? 'cancelled' : 'finished');
});

it.each(['failure', 'timeout'])('iOS 세션 해제 %s도 인사 완료를 영구 차단하지 않는다', async reason => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { greet, send } = greeting();
  jest.mocked(setIsAudioActiveAsync).mockImplementation(async () => {
    if (reason === 'failure') throw Error();
    return new Promise<void>(() => {});
  });
  const result = greet();
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ didJustFinish: true });
  await jest.advanceTimersByTimeAsync(10001);
  expect(await result).toBe('finished');
  expect(setIsAudioActiveAsync).toHaveBeenCalledTimes(1);
});

it('Android는 기존에 사용하던 네이티브 오디오 포커스 정책을 유지한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { greet, send } = greeting('raw_greeting');
  const result = greet();
  await jest.advanceTimersByTimeAsync(0);
  send({});
  send({ didJustFinish: true });
  expect(await result).toBe('finished');
  expect(setIsAudioActiveAsync).not.toHaveBeenCalled();
});

function sampledPlayer() {
  const api = greeting();
  const setSampling = jest.fn();
  const remove = jest.fn();
  const samples: ((value: { channels: { frames: number[] }[] }) => void)[] = [];
  Object.assign(api.player, { isAudioSamplingSupported: true, setAudioSamplingEnabled: setSampling });
  const attach = api.player.addListener.getMockImplementation()!;
  api.player.addListener.mockImplementation((event, fn) => {
    if (event !== 'audioSampleUpdate') return attach(event, fn);
    samples.push(fn as unknown as typeof samples[number]);
    return { remove };
  });
  const subscribe = () => api.playing.mock.calls.at(-1)![1] as SubscribeSpeechLevel;
  return { ...api, samples, setSampling, remove, subscribe };
}

it.each(['인사', '답변'])('%s 실제 재생 구간별 첫 채널 RMS만 전달하고 버퍼링과 이탈 때 즉시 닫는다', async kind => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const api = sampledPlayer();
  const done = kind === '인사' ? api.greet() : api.start();
  await jest.advanceTimersByTimeAsync(0);
  api.send({});
  expect(api.playing).not.toHaveBeenCalled();
  api.send({ playing: true });
  const receive = jest.fn();
  const first = api.subscribe();
  const off = first(receive);
  expect(api.setSampling).toHaveBeenCalledWith(true);
  const sample = { channels: [{ frames: [0.3, -0.4] }, { frames: [1] }] };
  api.samples[0](sample);
  expect(receive).toHaveBeenCalledWith({ rms: Math.sqrt(0.125), receivedAt: performance.now() });
  api.samples[0]({ channels: [] });
  api.samples[0]({ channels: [{ frames: [NaN] }] });
  api.send({ playing: true, isBuffering: true });
  expect(api.remove).toHaveBeenCalledTimes(1);
  expect(api.setSampling).toHaveBeenLastCalledWith(false);
  api.send({ playing: true });
  api.subscribe()(receive);
  off();
  first(receive);
  api.samples[0](sample);
  expect(receive).toHaveBeenCalledTimes(1);
  api.samples[1](sample);
  api.aborter.abort();
  api.samples[1](sample);
  expect(receive).toHaveBeenCalledTimes(2);
  expect(api.remove).toHaveBeenCalledTimes(2);
  expect(api.setSampling.mock.calls).toEqual([[true], [false], [true], [false]]);
  expect(await done).toBe('cancelled');
});

it.each(['거부', '지연', '실패', '허용'])('Android 샘플 권한 %s 중에도 재생을 막거나 권한을 요청하지 않는다', async kind => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const api = sampledPlayer();
  type Permission = Awaited<ReturnType<typeof getRecordingPermissionsAsync>>;
  const grant = Promise.withResolvers<Permission>();
  jest.mocked(getRecordingPermissionsAsync).mockReturnValue(grant.promise);
  const done = api.start();
  await jest.advanceTimersByTimeAsync(0);
  api.send({});
  api.send({ playing: true });
  const receive = jest.fn();
  if (kind === '실패') api.setSampling.mockImplementation(() => { throw Error(); });
  api.subscribe()(receive);
  if (kind === '지연') api.send({ didJustFinish: true });
  grant.resolve({ granted: kind !== '거부' } as Permission);
  await jest.advanceTimersByTimeAsync(0);
  expect(api.samples).toHaveLength(kind === '허용' || kind === '실패' ? 1 : 0);
  api.samples[0]?.({ channels: [{ frames: [1] }] });
  expect(receive).toHaveBeenCalledTimes(kind === '허용' ? 1 : 0);
  api.send({ didJustFinish: true });
  expect(await done).toBe('finished');
  expect(api.player.play).toHaveBeenCalledTimes(1);
  expect(api.remove).toHaveBeenCalledTimes(api.samples.length);
});

it.each(['인사', '답변'])('Android %s의 큰 파형에서도 강약에 따라 입이 좁아지고 짧은 쉼 뒤 실제 무음에서 닫힌다', async kind => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const api = sampledPlayer();
  jest.mocked(getRecordingPermissionsAsync).mockResolvedValue({ granted: true } as Awaited<ReturnType<typeof getRecordingPermissionsAsync>>);
  const done = kind === '인사' ? api.greet() : api.start();
  await jest.advanceTimersByTimeAsync(0);
  api.send({});
  api.send({ playing: true });
  const subscribe = api.subscribe();
  const { result } = await renderHook(() => useMouthFrame(true, subscribe));
  const feed = async (level: number, count: number) => {
    for (let i = 0; i < count; i++) {
      api.samples[0]({ channels: [{ frames: [level, -level] }, { frames: [1] }] });
      await act(() => jest.advanceTimersByTime(100));
    }
  };
  await feed(0.55, 3);
  expect(result.current).toBe(3);
  await feed(0.4, 3);
  expect(result.current).toBe(2);
  await feed(0.3, 3);
  expect(result.current).toBe(1);
  await feed(0, 1);
  expect(result.current).toBe(1);
  await feed(0.5, 2);
  expect(result.current).toBe(3);
  await feed(0, 4);
  expect(result.current).toBe(0);
  api.send({ didJustFinish: true });
  expect(await done).toBe('finished');
});

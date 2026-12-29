import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Platform } from 'react-native';
import type { RecordingStatus } from 'expo-audio';
import { createVoiceRecorder } from './voiceRecorder';
import { voiceFileFixture as mockBytes } from './voiceFileFixture';

const uri = 'file:///cache/Audio/recording-aabbcc.m4a';
const mockRemove = jest.fn();
const mockDelete = jest.fn();
const mockMode = jest.fn<() => Promise<void>>();
const mockPrepare = jest.fn<() => Promise<void>>();
const mockStop = jest.fn<() => Promise<unknown>>();
const mockRead = jest.fn<() => Promise<Uint8Array>>();
const mockStatus = jest.fn<() => { mediaServicesDidReset: boolean; canRecord: boolean; isRecording: boolean; metering?: number }>();
const mockOptions = jest.fn();
const mockRelease = jest.fn();
const mockStart = jest.fn();
let mockEvent: (event: Partial<RecordingStatus>) => void;
const mockNative = {
  uri, id: 'recorder', prepareToRecordAsync: mockPrepare,
  isRecording: false, record: mockStart, stop: mockStop, release: mockRelease,
  getStatus: mockStatus,
  addListener(_: string, listener: typeof mockEvent) {
    mockEvent = listener;
    return { remove: mockRemove };
  },
};
jest.mock('expo-audio', () => ({
  AudioModule: { AudioRecorder: function (options: unknown) { mockOptions(options); return mockNative; } },
  RecordingPresets: { HIGH_QUALITY: { numberOfChannels: 2 } },
  setAudioModeAsync: mockMode,
}));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    exists = true;
    delete = mockDelete;
    size = 149;
    bytes = mockRead;
  },
}));

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  mockRead.mockResolvedValue(mockBytes());
  mockStatus.mockImplementation(() => ({ canRecord: mockNative.isRecording, isRecording: mockNative.isRecording, mediaServicesDidReset: false }));
  mockNative.uri = uri;
  mockNative.isRecording = false;
  mockStart.mockImplementation(() => { mockNative.isRecording = true; });
  mockStop.mockImplementation(async () => { mockNative.isRecording = false; });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it('기존 상태 검사에서 녹음 중인 레벨만 전달하고 정지를 시작하면 전달을 멈춘다', async () => {
  const receive = jest.fn();
  const recorder = createVoiceRecorder(receive);
  await recorder.start(() => true, jest.fn());
  expect(mockOptions).toHaveBeenCalledWith(expect.objectContaining({
    isMeteringEnabled: true, numberOfChannels: 1, directory: 'cache',
  }));
  mockStatus.mockReturnValueOnce({ canRecord: true, isRecording: true, mediaServicesDidReset: false, metering: -23 });
  jest.advanceTimersByTime(500);
  expect(mockStatus).toHaveBeenCalledTimes(2);
  expect(receive.mock.calls).toEqual([[-23], [undefined]]);
  const result = recorder.stop();
  jest.advanceTimersByTime(250);
  const saved = await result;
  saved.file.dispose();
  jest.advanceTimersByTime(250);
  expect(receive).toHaveBeenCalledTimes(2);
});

it('파형 표시 오류는 녹음과 수동 정지를 막지 않는다', async () => {
  const receive = jest.fn(() => { throw Error('display'); });
  const recorder = createVoiceRecorder(receive);
  const onFinish = jest.fn();
  await recorder.start(() => true, onFinish);
  jest.advanceTimersByTime(500);
  expect(receive).toHaveBeenCalledTimes(1);
  expect(onFinish).not.toHaveBeenCalled();
  const saved = await recorder.stop();
  expect(saved.automatic).toBe(false);
  saved.file.dispose();
});

it('수동 정지 중 자동 완료 이벤트와 중복 정지가 겹치면 한 번만 보존한다', async () => {
  const recorder = createVoiceRecorder();
  const onFinish = jest.fn();
  await recorder.start(() => true, onFinish);
  jest.advanceTimersByTime(29899);
  mockStop.mockImplementationOnce(async () => {
    jest.advanceTimersByTime(1);
    mockNative.isRecording = false;
    mockEvent({ isFinished: true, url: uri });
  });
  const pending = recorder.stop();
  expect(recorder.stop()).toBe(pending);
  const saved = await pending;
  expect(mockStart).toHaveBeenCalledWith({ forDuration: 29.9 });
  expect(saved.automatic).toBe(true);
  expect(await saved.file.bytes()).toEqual(mockBytes());
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(onFinish).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockRelease).toHaveBeenCalledTimes(1);
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(mockMode).toHaveBeenLastCalledWith(expect.objectContaining({ allowsRecording: false }));
});

it('자동 정지는 다시 stop하지 않고 완료를 한 번만 알린다', async () => {
  const recorder = createVoiceRecorder();
  const onFinish = jest.fn();
  await recorder.start(() => true, onFinish);
  jest.advanceTimersByTime(29899);
  mockNative.isRecording = false;
  jest.advanceTimersByTime(1);
  mockEvent({ isFinished: true, url: uri });
  mockEvent({ isFinished: true, url: uri });
  expect(onFinish).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledWith(false);
  expect((await recorder.stop()).automatic).toBe(true);
  expect(mockStop).not.toHaveBeenCalled();
});

it.each([{ hasError: true }, { mediaServicesDidReset: true }, { isFinished: true, url: uri }])(
  '녹음 오류 또는 조기 종료는 전송하지 않고 폐기한다 %o', async event => {
    const recorder = createVoiceRecorder();
    const onFinish = jest.fn();
    await recorder.start(() => true, onFinish);
    mockEvent(event);
    expect(onFinish).toHaveBeenCalledWith(true);
    recorder.discard();
    await expect(recorder.stop()).rejects.toThrow();
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

it('권한·화면 변경으로 준비 중 폐기하면 실제 녹음 없이 파일을 정리한다', async () => {
  const recorder = createVoiceRecorder();
  mockPrepare.mockImplementationOnce(async () => recorder.discard());
  await expect(recorder.start(() => true, jest.fn())).rejects.toThrow();
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it('녹음기 캐시 밖의 경로를 읽거나 삭제하지 않는다', async () => {
  mockNative.uri = 'file:///documents/recording-aabbcc.m4a';
  const recorder = createVoiceRecorder();
  await expect(recorder.start(() => true, jest.fn())).rejects.toThrow('format');
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
});

it('정지 오류여도 네이티브 세션과 임시 파일을 정리한다', async () => {
  mockStop.mockRejectedValueOnce(new Error('stop'));
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  await expect(recorder.stop()).rejects.toThrow();
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockRelease).toHaveBeenCalledTimes(1);
});

it.each(['late', 'absent', 'slow read'])('정지 완료 시점과 파일 읽기 시점을 구분한다 %s', async order => {
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  jest.advanceTimersByTime(29899);
  mockStop.mockImplementationOnce(async () => {
    if (order !== 'slow read') jest.advanceTimersByTime(1);
    mockNative.isRecording = false;
  });
  mockRead.mockImplementationOnce(async () => {
    if (order === 'late') mockEvent({ isFinished: true, url: uri });
    jest.advanceTimersByTime(50);
    return mockBytes();
  });
  expect((await recorder.stop()).automatic).toBe(order !== 'slow read');
});

describe.each(['ios', 'android'] as const)('%s 자동 정지', os => {
  beforeEach(() => { jest.replaceProperty(Platform, 'OS', os); });

  it.each([29899, 29900, 29999])('완료 이벤트 %dms를 네이티브 정지 기한과 대조한다', async elapsed => {
    const recorder = createVoiceRecorder();
    const notify = jest.fn();
    await recorder.start(() => true, notify);
    jest.advanceTimersByTime(elapsed);
    mockNative.isRecording = false;
    mockEvent({ isFinished: true, url: uri });
    if (elapsed < 29900) {
      recorder.discard();
      await expect(recorder.stop()).rejects.toThrow('recordingError');
    } else {
      await expect(recorder.stop()).resolves.toMatchObject({ automatic: true });
    }
    expect(mockStart).toHaveBeenCalledWith({ forDuration: 29.9 });
    expect(notify).toHaveBeenCalledWith(elapsed < 29900);
    expect(mockStop).not.toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });

  it.each([29899, 29900])('완료 통지 전 %dms 탭을 정지가 끝난 시각으로 판정한다', async elapsed => {
    const recorder = createVoiceRecorder();
    await recorder.start(() => true, jest.fn());
    jest.advanceTimersByTime(elapsed);
    mockStop.mockImplementationOnce(async () => {
      mockNative.isRecording = false;
      return { url: uri };
    });
    const result = recorder.stop();
    expect(recorder.stop()).toBe(result);
    await expect(result).resolves.toMatchObject({ automatic: elapsed === 29900 });
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ticks: 29999, timescale: 1000, valid: true },
    { ticks: 30000, timescale: 1000, valid: true },
    { ticks: 30001, timescale: 1000, valid: false },
    { ticks: 1323000, timescale: 44100, valid: true },
    { ticks: 1323008, timescale: 44100, valid: false },
  ])('정지 경합 뒤 $ticks/$timescale 초 파일에 30초 상한을 적용한다', async ({ ticks, timescale, valid }) => {
    const recorder = createVoiceRecorder();
    await recorder.start(() => true, jest.fn());
    jest.advanceTimersByTime(29899);
    mockStop.mockImplementationOnce(async () => {
      jest.advanceTimersByTime(1);
      mockNative.isRecording = false;
      return { url: uri };
    });
    mockRead.mockImplementationOnce(async () => {
      mockEvent({ isFinished: true, url: uri });
      return mockBytes({ ticks, timescale });
    });
    if (!valid) await expect(recorder.stop()).rejects.toThrow('tooLong');
    else await expect(recorder.stop()).resolves.toMatchObject({ automatic: true, file: { duration: ticks / timescale } });
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockDelete).toHaveBeenCalledTimes(1);
  });
});

it('Android stop이 url 없는 상태로 끝나면 뒤늦은 오류 이벤트 전에도 실패한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  mockStop.mockImplementationOnce(async () => {
    mockNative.isRecording = false;
    return { canRecord: false, isRecording: false, durationMillis: 1500 };
  });
  await expect(recorder.stop()).rejects.toThrow('recordingError');
  mockEvent({ hasError: true, isFinished: true });
  expect(mockRead).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it('iOS 일시정지가 기한 직전 발생하고 감시가 기한을 넘겨 실행돼도 오류다', async () => {
  const recorder = createVoiceRecorder();
  const notify = jest.fn();
  await recorder.start(() => true, notify);
  jest.advanceTimersByTime(29899);
  mockNative.isRecording = false;
  mockStatus.mockReturnValue({ canRecord: true, isRecording: false, mediaServicesDidReset: false });
  jest.advanceTimersByTime(101);
  try { expect(notify).toHaveBeenCalledWith(true); }
  finally { recorder.discard(); await recorder.stop().catch(() => undefined); }
});

it('미디어 초기화 후 첫 경로 삭제가 실패해도 두 번째 파일과 세션을 정리한다', async () => {
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  mockNative.uri = 'file:///cache/Audio/recording-ccdd.m4a';
  mockDelete.mockImplementationOnce(() => { throw Error('delete'); });
  mockEvent({ mediaServicesDidReset: true, isFinished: true });
  recorder.discard();
  await expect(recorder.stop()).rejects.toThrow();
  expect(mockDelete).toHaveBeenCalledTimes(2);
  expect(mockRelease).toHaveBeenCalledTimes(1);
  expect(mockMode).toHaveBeenLastCalledWith(expect.objectContaining({ allowsRecording: false }));
});

it.each([true, false])('자동 정지 이벤트보다 탭이 먼저 왔을 때 완료 성공=%s를 기다린다', async success => {
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  jest.advanceTimersByTime(29900);
  mockNative.isRecording = false;
  const stopping = recorder.stop();
  await jest.advanceTimersByTimeAsync(10);
  expect(mockRead).not.toHaveBeenCalled();
  mockEvent({ isFinished: true, url: success ? uri : null, hasError: !success });
  if (success) await expect(stopping).resolves.toMatchObject({ automatic: true });
  else await expect(stopping).rejects.toThrow('recordingError');
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it('Android는 원래 파일 URL이 있는 정지 상태만 수동 전송 대상으로 인정한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const recorder = createVoiceRecorder();
  await recorder.start(() => true, jest.fn());
  mockStop.mockImplementationOnce(async () => {
    mockNative.isRecording = false;
    return { canRecord: false, isRecording: false, durationMillis: 1000, url: uri };
  });
  await expect(recorder.stop()).resolves.toMatchObject({ automatic: false });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

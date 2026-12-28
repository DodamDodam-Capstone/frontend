import type { AudioRecorder, RecordingStatus } from 'expo-audio';
import { Platform } from 'react-native';

import { checkVoiceSize, createVoiceFile, MAX_VOICE_SECONDS, VoiceFileError, type VoiceFile } from './voiceFile';

// 녹음 세션은 프로세스 공용이다. 이전 세션의 해제가 끝나기 전에 새 세션을 덮어쓰지 않는다.
let inUse = false;

function recordingFile(uri: string | null) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 권한 확인 전에는 네이티브 파일 모듈을 열지 않는다.
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const root = Paths.cache.uri.replace(/\/?$/, '/');
  if (!uri?.startsWith(root) || !/^(ExpoAudio|Audio)\/recording-[\da-f-]+\.m4a$/i.test(uri.slice(root.length))) {
    throw new VoiceFileError('format');
  }
  return new File(uri);
}

export function createVoiceRecorder(onMetering?: (db: number | undefined) => void) {
  let recorder: AudioRecorder | undefined;
  let subscription: { remove: () => void } | undefined;
  let preparing: Promise<void> | undefined;
  let finishing: Promise<{ file: VoiceFile; automatic: boolean }> | undefined;
  let resetMode: (() => Promise<void>) | undefined;
  let discarded = false;
  let interrupted = false;
  let completed = false;
  let deadline = Infinity;
  let notifyTerminal: (() => void) | undefined;
  let monitor: ReturnType<typeof setInterval> | undefined;
  let original: string | null = null;

  async function release() {
    if (!resetMode) return;
    const reset = resetMode;
    resetMode = undefined;
    clearInterval(monitor);
    const files = new Set([original]);
    let failure: unknown;
    function safely(action: () => void) {
      try { action(); } catch (error) { failure ??= error; }
    }
    safely(() => subscription?.remove());
    safely(() => files.add(recorder?.uri ?? null));
    safely(() => recorder?.release());
    recorder = undefined;
    for (const uri of files) {
      if (!uri) continue;
      safely(() => {
        const file = recordingFile(uri);
        if (file.exists) file.delete();
      });
    }
    try { await reset(); } finally { inUse = false; }
    if (failure) throw failure instanceof VoiceFileError ? failure : new VoiceFileError('recordingError');
  }

  async function prepare(current: () => boolean, onFinish: (interrupted: boolean) => void) {
    let notified = false;
    function notify(error: boolean) {
      if (notified || finishing || discarded) return;
      notified = true;
      onFinish(error);
    }
    if (discarded || inUse || !current()) throw new VoiceFileError('recordingError');
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 마이크를 사용할 때만 Expo Audio를 초기화한다.
    const { AudioModule, RecordingPresets, setAudioModeAsync } = require('expo-audio') as typeof import('expo-audio');
    inUse = true;
    resetMode = () => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false });
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: false,
        shouldPlayInBackground: false });
      if (discarded || !current()) throw new VoiceFileError('recordingError');
      const { ios, android, web: _web, ...base } = RecordingPresets.HIGH_QUALITY;
      const native = new AudioModule.AudioRecorder({
        ...base, ...(Platform.OS === 'ios' ? ios : android), directory: 'cache', numberOfChannels: 1,
        isMeteringEnabled: true,
      });
      recorder = native;
      subscription = native.addListener('recordingStatusUpdate', (event: RecordingStatus) => {
        if (recorder !== native || discarded || (event.id && event.id !== native.id)) return;
        if (event.hasError || event.mediaServicesDidReset || (event.isFinished && event.url !== original)) {
          interrupted = true;
        } else if (!event.isFinished || completed) return;
        completed = true;
        notifyTerminal?.();
        notify(interrupted || performance.now() < deadline);
      });
      await native.prepareToRecordAsync();
      original = native.uri;
      recordingFile(original);
      if (discarded || !current()) throw new VoiceFileError('recordingError');
      // iOS와 Android 모두 AAC 프레임 경계와 정지 지연을 위해 100ms 일찍 멈춘다.
      // 네이티브 예약과 탭 경합 판정에는 같은 기한을 쓰고 완성 파일의 30초 상한은 유지한다.
      const durationMs = MAX_VOICE_SECONDS * 1000 - 100;
      deadline = performance.now() + durationMs;
      native.record({ forDuration: durationMs / 1000 });
      if (!native.isRecording || interrupted) throw new VoiceFileError('recordingError');
      // 네이티브 일시정지는 완료 이벤트가 없을 수 있다. 대화 이탈 시에는 전송하지 않는다.
      monitor = setInterval(() => {
        if (discarded || completed || finishing) return;
        try {
          const status = native.getStatus();
          // iOS의 pause는 녹음 가능 상태를 유지한다. 시계만으로 자동 완료를 판정하지 않는다.
          if (!current()) return discard();
          if (status.mediaServicesDidReset || (!status.isRecording && status.canRecord)
            || (!native.isRecording && !status.isRecording && performance.now() < deadline)) {
            interrupted = true;
            notify(true);
          } else if (performance.now() >= deadline) {
            // 네이티브 타이머를 일시정지했다가 다시 켠 경우에도 녹음이 계속되지 않게 한다.
            notify(false);
          } else if (status.isRecording && !notified) {
            // 기존 상태 검사에서 dB 값만 전달한다. 표시 오류가 녹음을 중단하지 않게 한다.
            try { onMetering?.(status.metering); } catch { onMetering = undefined; }
          }
        } catch {
          interrupted = true;
          notify(true);
        }
      }, 250);
    } catch (error) {
      await release();
      throw error;
    }
  }

  async function finish() {
    await preparing;
    const native = recorder;
    if (!native) throw new VoiceFileError('recordingError');
    clearInterval(monitor);
    let automatic = performance.now() >= deadline;
    let bytes: Uint8Array;
    try {
      const status = native.getStatus();
      if (native.isRecording) {
        const stopped: unknown = await native.stop();
        // SDK 57 Android는 stop 실패도 resolve한다. 뒤늦은 오류 이벤트보다 먼저 URL을 검사한다.
        if (Platform.OS === 'android' && (!stopped || typeof stopped !== 'object'
          || !('url' in stopped) || stopped.url !== original)) throw new VoiceFileError('recordingError');
        // 완료 콜백이 파일 읽기보다 늦어도 네이티브 정지가 기한에 걸치면 별도 보내기를 기다린다.
        automatic ||= performance.now() >= deadline;
      } else {
        if (!automatic || discarded || (status.canRecord && !status.isRecording)) throw new VoiceFileError('recordingError');
        // 자동 정지 뒤 JS 완료 이벤트보다 터치가 먼저 도착해도 성공 이벤트를 확인한 파일만 보존한다.
        if (!completed) {
          await new Promise<void>(resolve => {
            const timeout = setTimeout(resolve, 1000);
            notifyTerminal = () => { clearTimeout(timeout); resolve(); };
          });
          notifyTerminal = undefined;
          if (!completed) throw new VoiceFileError('recordingError');
        }
      }
      if (status.mediaServicesDidReset) throw new VoiceFileError('recordingError');
      if (discarded || interrupted || native.uri !== original || native.isRecording) throw new VoiceFileError('recordingError');
      const file = recordingFile(original);
      const size = file.size;
      checkVoiceSize(size);
      bytes = await file.bytes();
      if (bytes.byteLength !== size || interrupted || discarded) throw new VoiceFileError('recordingError');
    } finally {
      await release();
    }
    if (discarded) throw new VoiceFileError('recordingError');
    return { file: createVoiceFile(bytes), automatic };
  }

  function stop() {
    finishing ??= finish();
    return finishing;
  }

  function discard() {
    discarded = true;
    notifyTerminal?.();
    if (preparing) void stop().catch(() => undefined);
  }

  return {
    start(current: () => boolean, onFinish: (interrupted: boolean) => void) {
      preparing ??= prepare(current, onFinish);
      return preparing;
    },
    stop,
    discard,
  };
}

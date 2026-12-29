import type { AudioPlayer, AudioStatus } from 'expo-audio';
import type { File } from 'expo-file-system';
import { uuid } from 'expo-modules-core';
import { Platform } from 'react-native';

import type { SubscribeSpeechLevel } from '../../characterMotion/speechMotion';
import { greetingAsset, greetingEnabled } from './replyPreview';
import type { ReplyMedia } from './replyRequest';

type Controls = { current: () => boolean; signal: AbortSignal; playing: (active: boolean, subscribeLevel?: SubscribeSpeechLevel) => void };
type Outcome = 'finished' | 'failed' | 'cancelled';

function clean(action: () => void) {
  try { action(); } catch { /* 네이티브 자원 하나가 이미 해제되어도 다음 정리는 계속한다. */ }
}

// 한 재생 구간에서만 유효하다. 원본 샘플은 저장하지 않고 첫 채널의 음량만 전달한다.
function speechSource(player: AudioPlayer, current: () => boolean) {
  let closed = false;
  let unsubscribe: (() => void) | undefined;
  const subscribe: SubscribeSpeechLevel = receive => {
    if (closed || !current()) return () => {};
    unsubscribe?.();
    let listener: { remove: () => void } | undefined;
    const valid = () => !closed && unsubscribe === dispose && current();
    function dispose() {
      if (unsubscribe !== dispose) return;
      unsubscribe = undefined;
      if (listener) {
        clean(() => listener?.remove());
        clean(() => player.setAudioSamplingEnabled(false));
      }
    }
    unsubscribe = dispose;
    async function start() {
      try {
        if (Platform.OS === 'android') {
          // 권한창을 띄우지 않는다. 확인이 늦어져도 실제 재생은 기다리지 않는다.
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- 재생 중에만 권한 상태를 읽는다.
          const audio: typeof import('expo-audio') = require('expo-audio');
          if (!(await audio.getRecordingPermissionsAsync()).granted || !valid()) return;
        }
        listener = player.addListener('audioSampleUpdate', sample => {
          if (!valid()) return;
          const receivedAt = performance.now();
          const frames = sample?.channels?.[0]?.frames;
          if (!frames?.length) return;
          let sum = 0;
          for (const frame of frames) sum += frame * frame;
          const rms = Math.sqrt(sum / frames.length);
          if (!Number.isFinite(rms)) return;
          // Android Visualizer의 정규화된 파형은 약한 소리도 크게 잡힌다.
          // RMS 0.3/0.4/0.5를 공통 입 모양의 약/중/강 범위로 펼치고 0은 그대로 둔다.
          const level = Platform.OS === 'android' ? 0.25 * Math.min(1, rms / 0.5) ** 4 : rms;
          receive({ rms: level, receivedAt });
        });
        player.setAudioSamplingEnabled(true);
      } catch {
        dispose();
      }
    }
    void start();
    return dispose;
  };
  return { subscribe, close() { closed = true; unsubscribe?.(); } };
}

const inUse = new Set<string>();
const owned = /^dodam-reply-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(wav|mp3|m4a|aac)$/i;

function removeFile(file: File) {
  try {
    file.delete();
  } catch {
    // 네이티브 디코더가 파일을 놓는 시점이 늦을 수 있다. 바이트나 플레이어를 붙잡지 않는다.
    setTimeout(() => clean(() => file.delete()), 0);
  }
}

export function cleanReplyCache() {
  clean(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 시작 시 캐시 조회가 불가능해도 앱 진입을 막지 않는다.
    const { File, Paths }: typeof import('expo-file-system') = require('expo-file-system');
    for (const item of Paths.cache.list()) {
      if (item instanceof File && owned.test(item.name) && !inUse.has(item.uri)) removeFile(item);
    }
  });
}

export function playReply(media: ReplyMedia, controls: Controls) {
  return play(media, controls);
}

export async function playGreeting(controls: Controls): Promise<Outcome> {
  if (!greetingEnabled()) return 'cancelled';
  return play(undefined, controls);
}

// 공통 인사는 번들 자산을 직접 재생한다. 인증된 답변만 임시 파일을 생성하고 삭제한다.
async function play(media: ReplyMedia | undefined, controls: Controls): Promise<Outcome> {
  const { signal, current, playing } = controls;
  const valid = () => !signal.aborted && current();
  let file: File | undefined;
  let player: AudioPlayer | undefined;
  let deactivate: (() => Promise<void>) | undefined;
  let subscription: { remove: () => void } | undefined;
  let finished = false;
  let requested = false;
  let audible = false;
  let speech: ReturnType<typeof speechSource> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let greetingTimeout: ReturnType<typeof setTimeout> | undefined;
  let complete: (outcome: Outcome) => void;
  const done = new Promise<Outcome>(resolve => { complete = resolve; });

  function finish(outcome: Outcome) {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', cancel);
    clearTimeout(timeout);
    clearTimeout(greetingTimeout);
    speech?.close();
    clean(() => subscription?.remove());
    clean(() => player?.pause());
    clean(() => player?.remove());
    clean(() => player?.release());
    if (file) {
      inUse.delete(file.uri);
      removeFile(file);
    }
    media?.bytes.fill(0);
    if (!requested || !deactivate) return complete(outcome);
    // iOS에서는 실제 해제가 끝나면 즉시 녹음을 허용한다. 네이티브 응답 누락에도 입력은 복구한다.
    if (audible && valid()) clean(() => playing(false));
    const guard = setTimeout(() => complete(outcome), 10000);
    const released = () => { clearTimeout(guard); complete(outcome); };
    try { void deactivate().then(released, released); } catch { released(); }
  }
  function cancel() { finish('cancelled'); }

  function watchLoading() {
    clearTimeout(timeout);
    timeout = setTimeout(() => finish('failed'), 10000);
  }

  function status(value: AudioStatus) {
    if (finished) return;
    if (!valid()) return cancel();
    if (value.error || value.mediaServicesDidReset || value.playbackState === 'failed') return finish('failed');
    if (value.didJustFinish || value.playbackState === 'ended') return finish('finished');
    if (!requested) {
      if (!value.isLoaded || value.isBuffering) return;
      requested = true;
      try { player?.play(); } catch { finish('failed'); }
      return;
    }
    const active = value.isLoaded && value.playing === true && !value.isBuffering;
    if (audible && !active && !value.isBuffering) return finish('finished');
    if (active !== audible) {
      audible = active;
      if (active) clearTimeout(timeout);
      else watchLoading();
      speech?.close();
      speech = undefined;
      if (active && player) {
        try {
          if (player.isAudioSamplingSupported) speech = speechSource(player, valid);
        } catch { /* 음량을 제공하지 않는 기기에서도 음성은 계속 재생한다. */ }
      }
      if (speech) playing(true, speech.subscribe);
      else playing(active);
    }
  }

  try {
    if (!valid()) return 'cancelled';
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 음성 없는 방문에서는 네이티브 플레이어를 초기화하지 않는다.
    const { createAudioPlayer, setAudioModeAsync, setIsAudioActiveAsync }: typeof import('expo-audio') = require('expo-audio');
    signal.addEventListener('abort', cancel);
    // 약 5초인 고정 인사는 재생 시작 후 완료 이벤트가 누락돼도 입력을 되돌린다.
    if (!media) greetingTimeout = setTimeout(() => finish('failed'), 20000);
    watchLoading();
    const mode = setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldPlayInBackground: false,
      allowsBackgroundRecording: false });
    const stopped = await Promise.race([mode, done]);
    if (stopped) return stopped;
    signal.removeEventListener('abort', cancel);
    if (!valid()) return 'cancelled';
    let uri: string;
    if (media) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- 답변을 재생할 때만 임시 파일 저장소를 연다.
      const { File, Paths }: typeof import('expo-file-system') = require('expo-file-system');
      const local = new File(Paths.cache, 'dodam-reply-' + uuid.v4() + '.' + media.extension);
      local.create();
      file = local;
      inUse.add(local.uri);
      if (!valid()) return 'cancelled';
      file.write(media.bytes);
      media.bytes.fill(0);
      uri = file.uri;
    } else {
      const asset = greetingAsset();
      uri = asset.localUri ?? asset.uri;
    }
    if (!valid()) return 'cancelled';
    // Expo 57 iOS는 완료와 pause 때 100ms 뒤에 녹음기 상태를 보지 않고 세션을 끈다.
    // 인사와 답변 모두 이 예약을 막고, 직접 재생을 요청한 경우에만 한 번 해제한다.
    const keepAudioSessionActive = Platform.OS === 'ios';
    if (keepAudioSessionActive) deactivate = () => setIsAudioActiveAsync(false);
    player = createAudioPlayer({ uri }, { downloadFirst: false, updateInterval: 100, keepAudioSessionActive });
    if (!valid()) return 'cancelled';
    // 디코더가 로딩 중 멈춰도 입력을 영구 차단하지 않는 로컬 준비 감시다.
    watchLoading();
    signal.addEventListener('abort', cancel);
    subscription = player.addListener('playbackStatusUpdate', status);
    if (finished) clean(() => subscription?.remove());
    else status(player.currentStatus);
    return await done;
  } catch {
    return valid() ? 'failed' : 'cancelled';
  } finally {
    cancel();
  }
}

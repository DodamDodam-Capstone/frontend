import { Image as ExpoImage } from 'expo-image';
import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

import durations from '../../assets/images/conversation-motion/durations-ms.json';
import { useMouthFrame, type SubscribeSpeechLevel } from './speechMotion';

const sources = {
  home: require('../../assets/images/home/dodami-greeting-idle-loop.webp'),
  'listening-enter': require('../../assets/images/conversation-motion/dodami-listening-enter.webp'),
  'listening-hold': require('../../assets/images/conversation-motion/dodami-listening-hold.webp'),
  'listening-exit': require('../../assets/images/conversation-motion/dodami-listening-exit.webp'),
  'thinking-enter': require('../../assets/images/conversation-motion/dodami-thinking-enter.webp'),
  'thinking-hold': require('../../assets/images/conversation-motion/dodami-thinking-hold.webp'),
  'thinking-exit': require('../../assets/images/conversation-motion/dodami-thinking-exit.webp'),
  speaking: require('../../assets/images/conversation-motion/speaking/dodami-speaking-breath.webp'),
  farewell: require('../../assets/images/conversation-motion/dodami-farewell.webp'),
};
const staticSources = {
  neutral: require('../../assets/images/conversation-motion/dodami-neutral.png'),
  'home-static': require('../../assets/images/home/character.png'),
};
const mouthSources = [
  require('../../assets/images/conversation-motion/speaking/dodami-mouth-f88.png'),
  require('../../assets/images/conversation-motion/speaking/dodami-mouth-f87.png'),
  require('../../assets/images/conversation-motion/speaking/dodami-mouth-f86.png'),
  require('../../assets/images/conversation-motion/speaking/dodami-mouth-f85.png'),
];

export type CharacterMotionState = 'neutral' | 'home' | 'listening' | 'thinking' | 'speaking' | 'ending';

type Props = {
  state: CharacterMotionState;
  size: number;
  active?: boolean;
  pauseHome?: boolean;
  holdHome?: boolean;
  reduceMotion?: boolean;
  speech?: { playing: boolean; subscribeLevel?: SubscribeSpeechLevel };
  onEnd?: (completed?: boolean) => void;
  onAssetError?: () => void;
  accessibilityLabel?: string;
};

type Clip = keyof typeof sources | keyof typeof staticSources;
type Layer = { clip: keyof typeof sources; identity: number };
type Request = { state: CharacterMotionState; reduceMotion: boolean; playing: boolean };
type EndResult = 'completed' | 'skipped';
type Playback = Request & {
  clip: Clip;
  identity: number;
  previous?: Layer;
  restartingHome?: boolean;
  preparedAt?: number;
  displayedAt?: number;
  ending: boolean;
  failedClip?: Clip;
  endResult?: EndResult;
  errorCount: number;
  endCount: number;
};
type Event =
  | { type: 'deactivate'; restartingHome: boolean }
  | { type: 'request'; request: Request }
  | { type: 'prepare' | 'display'; identity: number; now: number }
  | { type: 'finish' | 'error' | 'expire'; identity: number };

const clipDurations: Partial<Record<Clip, number>> = durations;
// 듣기 진입과 홈 WebP의 처음 두 프레임(42ms + 41ms)은 기본 자세와 거의 같다.
const neutralLeadInMs = 83;
const afterEnter = {
  'listening-enter': { pose: 'listening', hold: 'listening-hold', exit: 'listening-exit' },
  'thinking-enter': { pose: 'thinking', hold: 'thinking-hold', exit: 'thinking-exit' },
} as const;
const afterHold = {
  'listening-hold': afterEnter['listening-enter'],
  'thinking-hold': afterEnter['thinking-enter'],
} as const;

function requestedClip(request: Request, ending: boolean): Clip {
  if (request.reduceMotion) return request.state === 'home' && !ending ? 'home-static' : 'neutral';
  if (ending) return 'farewell';
  switch (request.state) {
    case 'listening': return 'listening-enter';
    case 'thinking': return 'thinking-enter';
    case 'speaking': return request.playing ? 'speaking' : 'neutral';
    case 'ending': return 'farewell';
    default: return request.state;
  }
}

function show(playback: Playback, clip: Clip): Playback {
  if (playback.clip === clip) return playback;
  // 유지 이미지가 뜨기 전에 이탈해도 한 번 재생된 진입의 마지막 프레임을 그대로 둔다.
  const current = playback.clip;
  let previous: Layer | undefined;
  if (current === 'listening-enter' || current === 'thinking-enter' ||
      current === 'listening-hold' || current === 'thinking-hold') {
    const pose = current === 'listening-enter' || current === 'thinking-enter' ? afterEnter[current] : afterHold[current];
    if (clip === pose.hold || clip === pose.exit) {
      previous = playback.displayedAt === undefined ? playback.previous : { clip: current, identity: playback.identity };
    }
  }
  return { ...playback, clip, previous, identity: playback.identity + 1, preparedAt: undefined, displayedAt: undefined };
}

function complete(playback: Playback, endResult: EndResult): Playback {
  return show({
    ...playback,
    endResult,
    ending: false,
    endCount: playback.endCount + 1,
  }, 'neutral');
}

function updatePlayback(playback: Playback, event: Event): Playback {
  if (event.type === 'deactivate') {
    return {
      ...initialPlayback({ state: 'neutral', playing: false, reduceMotion: false }),
      restartingHome: event.restartingHome,
      identity: playback.identity + 1, endCount: playback.endCount, errorCount: playback.errorCount,
    };
  }
  if (event.type === 'request') {
    const request = event.request;
    const stateChanged = request.state !== playback.state;
    const next = { ...playback, ...request };
    if (next.endResult) {
      if (!stateChanged || request.state === 'ending' || next.failedClip) return next;
      next.endResult = undefined;
    }
    next.ending ||= request.state === 'ending';
    const { ending } = next;
    if (ending && (next.reduceMotion || next.failedClip)) return complete(next, 'skipped');
    if (next.failedClip || next.reduceMotion) {
      return show(next, !ending && next.state === 'home' ? 'home-static' : 'neutral');
    }
    // 짧은 답변도 첫 소리부터 보여 준다. 종료가 확정된 뒤의 재생 이벤트는 무시한다.
    if (!ending && request.state === 'speaking' && request.playing) return show(next, 'speaking');
    if (ending && (next.clip === 'listening-exit' || next.clip === 'thinking-exit')) return next;
    if (next.displayedAt !== undefined && clipDurations[next.clip] !== undefined) return next;
    if (next.clip === 'listening-hold' || next.clip === 'thinking-hold') {
      const pose = afterHold[next.clip];
      return ending || next.state !== pose.pose ? show(next, pose.exit) : next;
    }
    return show(next, requestedClip(next, ending));
  }

  if (playback.endResult || event.identity !== playback.identity) return playback;
  if (event.type === 'expire') {
    if (!playback.ending || playback.displayedAt !== undefined) return playback;
    return playback.clip === 'farewell' ? complete(playback, 'skipped') : show(playback, 'farewell');
  }
  if (event.type === 'prepare') {
    if (playback.preparedAt !== undefined || playback.displayedAt !== undefined) return playback;
    return { ...playback, preparedAt: event.now };
  }
  if (event.type === 'display') {
    if (playback.displayedAt !== undefined) return playback;
    return { ...playback, previous: undefined, restartingHome: false, preparedAt: undefined, displayedAt: event.now };
  }
  const { ending } = playback;
  if (event.type === 'error') {
    const failed = { ...playback, restartingHome: false, failedClip: playback.clip, errorCount: playback.errorCount + 1 };
    if (ending) return complete(failed, 'skipped');
    return show(failed, playback.clip === 'home' ? 'home-static' : 'neutral');
  }
  if (playback.clip === 'farewell') return complete(playback, 'completed');
  if (playback.clip === 'listening-enter' || playback.clip === 'thinking-enter') {
    const pose = afterEnter[playback.clip];
    return show(playback, ending || playback.state !== pose.pose ? pose.exit : pose.hold);
  }
  return show(playback, requestedClip(playback, ending));
}

function initialPlayback(request: Request): Playback {
  return {
    ...request,
    clip: requestedClip(request, false),
    identity: 0,
    ending: false,
    errorCount: 0,
    endCount: 0,
  };
}

function placeholderFor(clip: keyof typeof sources) {
  switch (clip) {
    case 'home': return staticSources['home-static'];
    case 'listening-hold':
    case 'listening-exit': return sources['listening-hold'];
    case 'thinking-hold':
    case 'thinking-exit': return sources['thinking-hold'];
    default: return staticSources.neutral;
  }
}

function MotionLayers({ state, size, active: enabled = true, pauseHome = false, holdHome = false,
  reduceMotion = false, speech, onEnd, onAssetError }: Props) {
  const active = enabled && !holdHome;
  const playing = speech?.playing ?? false;
  const [playback, dispatch] = useReducer(updatePlayback, { state, reduceMotion, playing }, initialPlayback);
  const { clip, preparedAt, displayedAt, ending, endCount, errorCount, identity, restartingHome } = playback;
  const notified = useRef({ end: 0, error: 0 });
  const homeImage = useRef<ExpoImage>(null);
  const paused = useRef(false);
  const [neutralReady, setNeutralReady] = useState(false);
  const [loadedMouths, setLoadedMouths] = useState(0);

  // 홈 WebP의 마지막 프레임을 보존한다. 늦게 표시된 이미지도 대화 중에는 즉시 멈춘다.
  useLayoutEffect(() => {
    const image = homeImage.current;
    if (clip !== 'home' || displayedAt === undefined || !image) {
      paused.current = false;
      return;
    }
    if (paused.current === pauseHome) return;
    paused.current = pauseHome;
    const operation = pauseHome ? image.stopAnimating() : image.startAnimating();
    void operation.catch(() => dispatch({ type: 'error', identity }));
  }, [clip, displayedAt, identity, pauseHome]);

  useLayoutEffect(() => {
    dispatch(active ? { type: 'request', request: { state, reduceMotion, playing } }
      : { type: 'deactivate', restartingHome: holdHome });
  }, [active, state, reduceMotion, playing, holdHome]);

  useLayoutEffect(() => {
    // Android의 onDisplay는 WebP 첫 비트맵보다 먼저 올 수 있다. 디코딩 중에도 기존 자세를 유지한다.
    if (preparedAt === undefined || !active || reduceMotion) return;
    const earliest = preparedAt + (clip === 'listening-enter' || restartingHome ? neutralLeadInMs : 0);
    let cancelled = false;
    let frames = 0;
    const reveal = () => {
      if (cancelled) return;
      frames += 1;
      if (frames < 2 || performance.now() < earliest) {
        handle = requestAnimationFrame(reveal);
        return;
      }
      dispatch({ type: 'display', identity, now: preparedAt });
    };
    let handle = requestAnimationFrame(reveal);
    return () => {
      cancelled = true;
      cancelAnimationFrame(handle);
    };
  }, [active, clip, identity, preparedAt, reduceMotion, restartingHome]);

  useLayoutEffect(() => {
    const duration = clipDurations[clip];
    if (duration === undefined || displayedAt === undefined) return;
    const timer = setTimeout(() => dispatch({ type: 'finish', identity }), Math.max(0, duration - (performance.now() - displayedAt)));
    return () => clearTimeout(timer);
  }, [clip, displayedAt, identity]);

  useLayoutEffect(() => {
    if (!ending || displayedAt !== undefined) return;
    const timer = setTimeout(() => dispatch({ type: 'expire', identity }), 5000);
    return () => clearTimeout(timer);
  }, [ending, displayedAt, identity]);

  useLayoutEffect(() => {
    if (errorCount > notified.current.error) {
      notified.current.error = errorCount;
      onAssetError?.();
    }
    if (endCount > notified.current.end) {
      notified.current.end = endCount;
      if (playback.endResult === 'completed') onEnd?.();
      else onEnd?.(false);
    }
  }, [endCount, errorCount, onAssetError, onEnd, playback.endResult]);

  const speaking = active && state === 'speaking' && playing && !reduceMotion && !playback.endResult && !ending;
  const syncMouth = speaking && (clip === 'speaking' || playback.failedClip === 'speaking');
  const frame = useMouthFrame(syncMouth, speech?.subscribeLevel);
  const poster = state === 'home' ? 'home-static' : 'neutral';
  // Android WebP는 재개 시 처음부터 재생된다. 작별 복귀에는 대화 중 미리 준비한 기본 자세를 새 첫 화면까지 유지한다.
  const neutralHome = state === 'home' && Platform.OS === 'android' && !reduceMotion && (pauseHome || holdHome || restartingHome);
  const animated = active && !reduceMotion && clip !== 'neutral' && clip !== 'home-static';
  const displayed = animated && displayedAt !== undefined;
  // 말하기 WebP는 입이 비어 있다. 선택한 입이 준비되기 전에는 미소 또는 기본 자세를 유지한다.
  const loaded = (index: number) => (loadedMouths & (1 << index)) !== 0;
  const mouth = !loaded(frame) && loaded(0) ? 0 : frame;
  const fallback = playback.failedClip === 'speaking';
  const mouthRequested = syncMouth && (displayed || fallback);
  const showMouth = mouthRequested && loaded(mouth) && (!fallback || neutralReady);
  const showBody = displayed && (clip !== 'speaking' || showMouth);
  const previous = animated ? playback.previous : undefined;
  const layers: Layer[] = animated ? [{ clip, identity }] : [];
  if (previous) layers.unshift(previous);

  // 새 WebP의 placeholder도 비동기로 표시된다. 기본 이미지는 키 교체와 비활성화 중에도 마운트를 유지한다.
  return <>
    <Image
      source={staticSources[neutralHome ? 'neutral' : poster]}
      testID={`character-motion-${poster}`}
      resizeMode="contain"
      fadeDuration={0}
      onLoad={poster === 'neutral' ? () => setNeutralReady(true) : undefined}
      style={[styles.body, (showBody || !!previous) && styles.hidden]}
    />
    {layers.map(layer => <ExpoImage
      key={layer.identity}
      ref={layer.clip === 'home' ? homeImage : undefined}
      source={sources[layer.clip]}
      testID={`character-motion-${layer.clip}`}
      contentFit="contain"
      placeholder={placeholderFor(layer.clip)}
      placeholderContentFit="contain"
      autoplay={layer.clip === 'home' ? !pauseHome : !layer.clip.endsWith('-hold')}
      useAppleWebpCodec={false}
      onDisplay={() => dispatch({
        type: Platform.OS === 'android' ? 'prepare' : 'display', identity: layer.identity, now: performance.now(),
      })}
      onError={() => dispatch({ type: 'error', identity: layer.identity })}
      style={[StyleSheet.absoluteFill, layer !== previous && !showBody && styles.hidden]}
    />)}
    {poster === 'neutral' && mouthSources.map((source, index) => <Image
      key={index}
      source={source}
      testID={mouthRequested && index === mouth ? `character-motion-mouth-${index}` : undefined}
      onLoad={() => setLoadedMouths(mask => mask | (1 << index))}
      accessible={false}
      fadeDuration={0}
      style={{
        position: 'absolute',
        opacity: showMouth && mouth === index ? 1 : 0,
        left: size * 456 / 1024,
        top: size * 378 / 1024,
        width: size * 112 / 1024,
        height: size * 60 / 1024,
      }}
    />)}
  </>;
}

export function CharacterMotionPlayer({ accessibilityLabel = '도담이', ...props }: Props) {
  return <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}
    style={{ width: props.size, height: props.size }}>
    <MotionLayers {...props} />
  </View>;
}

const styles = StyleSheet.create({
  body: { width: '100%', height: '100%' },
  hidden: { opacity: 0 },
});

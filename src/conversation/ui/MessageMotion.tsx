import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, ScrollView } from 'react-native';

import { useEntranceMotion } from '../../components/useEntranceMotion';

type Props = {
  children: ReactNode;
  animate: boolean;
  reduceMotion: boolean;
  role: 'child' | 'dodam';
};

export function MessageMotion({ children, animate, reduceMotion, role }: Props) {
  // 같은 키의 문구가 갱신되거나 다음 행이 추가되어도 최초 진입만 재생한다.
  const [enter] = useState(animate && !reduceMotion);
  const motion = useEntranceMotion('message', {
    enabled: enter, reduceMotion, duration: 200, fromOpacity: 0, fromY: 7, fromX: role === 'child' ? 2 : -2,
  });
  return <Animated.View style={motion}>{children}</Animated.View>;
}

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;
const nearBottom = 48;

export function useHistoryScroll(reduceMotion: boolean) {
  const ref = useRef<ScrollView>(null);
  const history = useRef({
    width: 0, height: 0, viewport: 0, follow: true, auto: false,
    gesture: 'idle' as 'idle' | 'drag' | 'released' | 'momentum',
  });
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(release.current), []);

  function followEnd(animated: boolean) {
    const state = history.current;
    const { height, viewport, follow, gesture } = state;
    if (follow && gesture === 'idle' && height > viewport) {
      state.auto = animated && !reduceMotion;
      ref.current?.scrollToEnd({ animated: state.auto });
    }
  }

  function onLayout({ nativeEvent: { layout } }: LayoutChangeEvent) {
    const state = history.current;
    const resized = state.viewport > 0 && layout.height !== state.viewport;
    state.viewport = layout.height;
    if (resized) followEnd(false);
  }

  function onContentSizeChange(width: number, height: number) {
    const state = history.current;
    if (height === state.height && width === state.width) return;
    const appended = state.height > 0 && height > state.height && width === state.width;
    state.width = width;
    state.height = height;
    followEnd(appended);
  }

  function readPosition({ nativeEvent }: ScrollEvent) {
    const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
    if (!contentOffset) return;
    const state = history.current;
    const bottom = (contentSize?.height ?? state.height) - (layoutMeasurement?.height ?? state.viewport);
    state.follow = bottom - contentOffset.y <= nearBottom;
  }

  function onScrollBeginDrag(event: ScrollEvent) {
    clearTimeout(release.current);
    readPosition(event);
    history.current.auto = false;
    history.current.gesture = 'drag';
  }

  function onScrollEndDrag(event: ScrollEvent) {
    const state = history.current;
    readPosition(event);
    const { velocity, targetContentOffset, contentOffset } = event.nativeEvent;
    if (!velocity?.y && (!targetContentOffset || targetContentOffset.y === contentOffset?.y)) {
      state.gesture = 'idle';
      return;
    }
    // 짧은 플릭은 관성 시작 이벤트 없이 끝날 수도 있다.
    state.gesture = 'released';
    release.current = setTimeout(() => { state.gesture = 'idle'; }, 100);
  }

  function onMomentumScrollBegin() {
    const state = history.current;
    if (state.auto || state.gesture === 'drag') return;
    clearTimeout(release.current);
    state.gesture = 'momentum';
  }

  function onMomentumScrollEnd(event: ScrollEvent) {
    const state = history.current;
    if (state.gesture === 'drag') return;
    if (state.auto) {
      if (event.nativeEvent.contentSize?.height === state.height) state.auto = false;
      return;
    }
    clearTimeout(release.current);
    readPosition(event);
    state.gesture = 'idle';
  }

  function onScroll(event: ScrollEvent) {
    // 자동 스크롤 중간 프레임이 다음 말풍선의 자동 따라가기를 끊지 않도록 한다.
    const state = history.current;
    if (!state.auto && (state.gesture !== 'idle' || !state.follow)) readPosition(event);
  }

  return {
    ref, onLayout, onContentSizeChange, onScroll, onScrollBeginDrag, onScrollEndDrag,
    onMomentumScrollBegin, onMomentumScrollEnd, scrollEventThrottle: 16,
  };
}

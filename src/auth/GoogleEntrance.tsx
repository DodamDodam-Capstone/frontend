import { createContext, type ReactNode, useLayoutEffect, useState } from 'react';
import { Animated, AppState, Easing, useAnimatedValue } from 'react-native';

export const EntryFocusDeferred = createContext(false);

// 방문마다 한 번만 실행한다. 홈 조회 중에는 로딩 화면을 그대로 표시한다.
export function GoogleEntrance({ children, ready = true, reduceMotion }: {
  children: ReactNode; ready?: boolean; reduceMotion: boolean;
}) {
  const [pending, setPending] = useState(() => !reduceMotion && AppState.currentState === 'active');
  const opacity = useAnimatedValue(0.24);
  const interrupted = reduceMotion || AppState.currentState !== 'active';
  if (pending && interrupted) setPending(false);
  const entering = pending && ready && !interrupted;

  useLayoutEffect(() => {
    if (!pending) return;
    let current = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') setPending(false);
    });
    const fade = ready ? Animated.timing(opacity, {
      toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    }) : undefined;
    fade?.start(() => { if (current) setPending(false); });
    return () => {
      current = false;
      subscription.remove();
      fade?.stop();
    };
  }, [opacity, pending, ready]);

  return <Animated.View style={{ flex: 1, opacity: entering ? opacity : 1 }}
    pointerEvents={entering ? 'none' : 'auto'} accessibilityElementsHidden={entering}
    importantForAccessibility={entering ? 'no-hide-descendants' : 'auto'}>
    <EntryFocusDeferred.Provider value={entering}>{children}</EntryFocusDeferred.Provider>
  </Animated.View>;
}

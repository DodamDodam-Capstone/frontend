import { useLayoutEffect, useState } from 'react';
import { Animated, Easing, Platform, StatusBar, useAnimatedValue } from 'react-native';

export const conversationDuration = 350;

// 홈에서 재생 중인 이미지와 도착 후 이미지가 같은 발 위치·중심을 사용한다.
// 답변 길이를 아직 몰라도 세 줄과 꼬리가 들어갈 자리를 먼저 확보한다.
export function conversationLayout(width: number, height: number, fontScale: number) {
  const scale = Math.min(width / 1280, height / 800);
  const preferred = Math.min(0.69 * height, 610 * scale);
  const feet = height * 482 / 800 + preferred / 2;
  const top = Math.max(32 * scale, Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 24);
  const large = fontScale > 1.2;
  const homeHeight = Math.max(48, (30 * fontScale + 12) * scale);
  const safeTop = large ? top + homeHeight + 8 : top;
  const gap = 30 * scale;
  const reserve = Math.ceil((3 * 34 * Math.max(1, fontScale) + 30) * scale);
  const size = Math.max(0, Math.min(preferred, feet - safeTop - reserve - gap));
  const centerX = width * 396 / 1280;
  const centerY = feet - size / 2;
  return {
    width, height, scale, size, centerX, centerY, top, large, feet, gap, safeTop,
    panelLeft: width * 694 / 1280, right: width * 52 / 1280,
    translateX: centerX - width / 2 - 0.5 * scale,
    translateY: centerY - height / 2 - 35.5 * scale,
    zoom: size / (441 * scale),
  };
}

export type ConversationLayout = ReturnType<typeof conversationLayout>;

// 요청 단계와 독립적으로 홈을 떠나는 한 번만 실행한다. 재시도는 같은 장면을 유지한다.
export function useConversationEntrance(enter: boolean, reduced: boolean, layout: ConversationLayout, onReturnComplete?: () => void) {
  const progress = useAnimatedValue(0);
  const [complete, setComplete] = useState(false);
  // 홈으로 돌아온 뒤의 다음 진입만 새로 재생한다. 동작 줄이기를 해제해도 현재 대화는 그대로 둔다.
  if (!enter && complete) setComplete(false);
  if (enter && reduced && !complete) setComplete(true);
  useLayoutEffect(() => {
    if (reduced || (!onReturnComplete && (!enter || complete))) {
      progress.setValue(enter ? 1 : 0);
      return;
    }
    let current = true;
    const animation = Animated.timing(progress, {
      toValue: onReturnComplete ? 0 : 1, duration: conversationDuration, easing: Easing.inOut(Easing.ease),
      useNativeDriver: true, isInteraction: false,
    });
    animation.start(() => {
      if (!current) return;
      if (onReturnComplete) onReturnComplete();
      else setComplete(true);
    });
    return () => {
      current = false;
      animation.stop();
    };
  }, [complete, enter, onReturnComplete, progress, reduced]);

  const opening = enter && !complete && !reduced ? progress : undefined;
  const closing = onReturnComplete && !reduced ? progress : undefined;
  const moving = opening ?? closing;
  const { width, height, translateX, translateY, zoom } = layout;
  const interpolate = (from: number, to: number) => moving
    ? moving.interpolate({ inputRange: [0, 1], outputRange: [from, to] }) : to;
  const roomScale = Math.max(width / 1280, height / 890);
  return {
    opening,
    closing,
    menu: moving && { opacity: moving.interpolate({ inputRange: [0, 0.45, 1], outputRange: [1, 0, 0] }) },
    // 홈의 방과 재생 중인 WebP를 그대로 이동한다. 두 번째 캐릭터는 동시에 보이지 않는다.
    room: enter || closing ? { transform: [
      { translateX: interpolate(0, -117 * roomScale) },
      { translateY: interpolate(0, 13 * roomScale) },
      { scaleX: interpolate(1, 1654 * roomScale / width) },
      { scaleY: interpolate(1, 1034 * roomScale / height) },
    ] } : undefined,
    actor: moving && { transform: [
      { translateX: interpolate(0, translateX) },
      { translateY: interpolate(0, translateY) },
      { scale: interpolate(1, zoom) },
    ] },
  };
}

import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, render } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, AppState, type AppStateStatus, Text } from 'react-native';

import { CheckBounce, LoadingDots } from './AuthMotion';

const initialState = AppState.currentState;

beforeEach(() => {
  AppState.currentState = 'active';
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  AppState.currentState = initialState;
  jest.restoreAllMocks();
});

function trackMotion() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const change = (state: AppStateStatus) => act(() => {
    AppState.currentState = state;
    listeners.forEach(listener => listener(state));
  });
  const animation = { start: jest.fn<Animated.CompositeAnimation['start']>(), stop: jest.fn(), reset: jest.fn() };
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue(animation);
  const loop = jest.spyOn(Animated, 'loop').mockReturnValue(animation);
  return { change, listeners, animation, timing, loop };
}

function check(active: boolean) {
  return <CheckBounce active={active}><Text>선택 표시</Text></CheckBounce>;
}

test('로딩은 앱이 활성화된 동안만 반복하고 화면을 닫으면 중단한다', async () => {
  const { change, listeners, animation, timing, loop } = trackMotion();
  AppState.currentState = 'background';
  const view = await render(<LoadingDots />);
  expect(loop).not.toHaveBeenCalled();
  await change('active');
  expect(timing).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({ useNativeDriver: true, isInteraction: false }));
  expect(loop).toHaveBeenCalledTimes(1);
  expect(animation.start).toHaveBeenCalledTimes(1);
  await change('inactive');
  expect(animation.stop).toHaveBeenCalledTimes(1);
  await change('active');
  expect(animation.start).toHaveBeenCalledTimes(2);
  await view.unmount();
  expect(animation.stop).toHaveBeenCalledTimes(2);
  expect(listeners.size).toBe(0);
});

test('체크는 새로 선택할 때만 한 번 튀고 앱 복귀나 재렌더에서는 반복하지 않는다', async () => {
  const { change, animation, loop } = trackMotion();
  const view = await render(check(true));
  await view.rerender(check(false));
  expect(animation.start).not.toHaveBeenCalled();
  await view.rerender(check(true));
  await view.rerender(check(true));
  await change('background');
  expect(animation.stop).toHaveBeenCalledTimes(1);
  await change('active');
  expect(animation.start).toHaveBeenCalledTimes(1);
  await view.rerender(check(false));
  await view.rerender(check(true));
  expect(animation.start).toHaveBeenCalledTimes(2);
  expect(loop).not.toHaveBeenCalled();
  await view.unmount();
  expect(animation.stop).toHaveBeenCalledTimes(2);
});

test('동작 줄이기에서는 로딩과 체크를 정적으로 표시한다', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const { timing } = trackMotion();
  const content = (active: boolean) => <><LoadingDots />{check(active)}</>;
  const view = await render(content(false));
  await view.rerender(content(true));
  expect(view.getByText('선택 표시')).toBeVisible();
  expect(timing).not.toHaveBeenCalled();
});

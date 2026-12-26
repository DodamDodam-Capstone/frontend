import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, ScrollView, Text } from 'react-native';

import { ConversationHistory } from './ConversationHistory';
import { MessageMotion, useHistoryScroll } from './MessageMotion';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function bubble(key: string, animate: boolean, reduceMotion = false, text = '새 문장') {
  return (
    <MessageMotion key={key} animate={animate} reduceMotion={reduceMotion} role="child">
      <Text>{text}</Text>
    </MessageMotion>
  );
}

function trackEntrance() {
  const animation = { start: jest.fn<Animated.CompositeAnimation['start']>(), stop: jest.fn(), reset: jest.fn() };
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue(animation);
  return { timing, ...animation };
}

test('복원한 말풍선은 그대로 두고 새 키만 한 번 등장하며 같은 키의 문구 변경은 재생하지 않는다', async () => {
  const { timing, start, stop } = trackEntrance();
  const view = await render(bubble('history', false));
  await view.rerender(bubble('history', true));
  expect(start).not.toHaveBeenCalled();
  await view.rerender(bubble('new', true));
  expect(timing).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({ duration: 200, useNativeDriver: true, isInteraction: false }));
  await view.rerender(bubble('new', false, false, '완성된 문장'));
  expect(screen.getByText('완성된 문장')).toBeOnTheScreen();
  expect(start).toHaveBeenCalledTimes(1);
  expect(stop).not.toHaveBeenCalled();
  await view.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
});

test('동작 줄이기를 켜면 진입을 멈추고 해제해도 기존 문장을 다시 재생하지 않는다', async () => {
  const { start, stop } = trackEntrance();
  const view = await render(bubble('one', true));
  await view.rerender(bubble('one', true, true));
  expect(stop).toHaveBeenCalledTimes(1);
  await view.rerender(bubble('one', true));
  await view.rerender(bubble('two', true, true));
  await view.rerender(bubble('two', true));
  expect(start).toHaveBeenCalledTimes(1);
});

function History({ reduced = false }) {
  const scroll = useHistoryScroll(reduced);
  return <ScrollView {...scroll} testID="history" />;
}

async function history() {
  const end = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => {});
  end.mockClear();
  const view = await render(<History />);
  const list = screen.getByTestId('history');
  const resize = (height: number, width = 500) => fireEvent(list, 'contentSizeChange', width, height);
  const layout = (height: number) => fireEvent(list, 'layout', { nativeEvent: { layout: { height } } });
  const move = (name: string, y: number, height = 1000, velocity = 0) => fireEvent(list, name, {
    nativeEvent: {
      contentSize: { width: 500, height }, contentOffset: { x: 0, y },
      layoutMeasurement: { width: 500, height: 400 }, velocity: { x: 0, y: velocity },
    },
  });
  return { view, end, resize, layout, move };
}

test('복원 시 즉시 이동하고 중복 측정은 무시하며 새 행만 부드럽게 따라간다', async () => {
  const { end, layout, resize, view, move } = await history();
  await resize(1000);
  await layout(400);
  await resize(1000);
  await layout(400);
  expect(end.mock.calls).toEqual([[{ animated: false }]]);
  await resize(1080);
  await move('scroll', 610, 1080);
  await resize(1160);
  await resize(1160);
  expect(end.mock.calls.slice(1)).toEqual([[{ animated: true }], [{ animated: true }]]);
  await view.rerender(<History reduced />);
  await resize(1240);
  expect(end).toHaveBeenLastCalledWith({ animated: false });
});

test('표시 영역에 모두 들어오면 스크롤하지 않고 폭이나 높이 변경은 즉시 맞춘다', async () => {
  const { end, layout, resize } = await history();
  await layout(400);
  await resize(100);
  await resize(400);
  expect(end).not.toHaveBeenCalled();
  await resize(800, 350);
  await layout(320);
  await layout(320);
  expect(end.mock.calls).toEqual([[{ animated: false }], [{ animated: false }]]);
});

test('과거 대화를 드래그하거나 관성으로 읽을 때 위치를 유지하고 하단 근처 복귀 후 다시 따라간다', async () => {
  const { end, layout, resize, move } = await history();
  await layout(400);
  await resize(1000);
  end.mockClear();
  await move('scrollBeginDrag', 600);
  await move('scroll', 570);
  await resize(1080);
  await move('scrollEndDrag', 650, 1080, -1);
  await move('momentumScrollBegin', 650, 1080);
  await resize(1160);
  await move('momentumScrollEnd', 200, 1160);
  await resize(1240);
  expect(end).not.toHaveBeenCalled();
  await move('scrollBeginDrag', 200, 1240);
  await move('scrollEndDrag', 800, 1240);
  await resize(1320);
  expect(end.mock.calls).toEqual([[{ animated: true }]]);
});

test('관성이 시작되지 않은 짧은 플릭의 대기 타이머가 다음 드래그를 해제하지 않는다', async () => {
  jest.useFakeTimers();
  const { end, layout, resize, move } = await history();
  await layout(400);
  await resize(1000);
  end.mockClear();
  await move('scrollBeginDrag', 590);
  await move('scrollEndDrag', 600, 1000, 1);
  await move('scrollBeginDrag', 600);
  await act(() => { jest.advanceTimersByTime(300); });
  await resize(1080);
  expect(end).not.toHaveBeenCalled();
});

test('전사 안내가 본문으로 바뀌어도 다시 나타나지 않고 다음 도담이 답변만 등장한다', async () => {
  const { start } = trackEntrance();
  const child = { id: 'first', role: 'child' as const, text: '내 이야기' };
  const reply = { id: 'second', role: 'dodam' as const, text: '반가워' };
  const view = await render(<ConversationHistory messages={[]} scale={1} />);
  await view.rerender(<ConversationHistory messages={[]} scale={1} transcribing />);
  const afterPending = start.mock.calls.length;
  expect(afterPending).toBeGreaterThan(0);
  await view.rerender(<ConversationHistory messages={[child]} scale={1} />);
  expect(start).toHaveBeenCalledTimes(afterPending);
  await view.rerender(<ConversationHistory messages={[child, reply]} scale={1} />);
  expect(start).toHaveBeenCalledTimes(afterPending + 1);
  await view.rerender(<ConversationHistory messages={[child, reply]} scale={0.9} />);
  expect(start).toHaveBeenCalledTimes(afterPending + 1);
});

test('속도가 0으로 전달되어도 실제 관성 이동 중에는 하단으로 끌어당기지 않는다', async () => {
  const { end, layout, resize, move } = await history();
  await layout(400);
  await resize(1000);
  await move('scrollBeginDrag', 600);
  await move('scrollEndDrag', 590);
  await move('momentumScrollBegin', 590);
  await resize(1080);
  expect(end).toHaveBeenCalledTimes(1);
  await move('momentumScrollEnd', 680, 1080);
  await resize(1160);
  expect(end).toHaveBeenLastCalledWith({ animated: true });
});

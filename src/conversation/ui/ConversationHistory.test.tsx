import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, ScrollView, StyleSheet } from 'react-native';

import { ConversationHistory } from './ConversationHistory';

test('전사 안내는 진행 상태로만 읽고 실제 아이 문장이 같은 말풍선을 이어받는다', async () => {
  const label = '내 말을 글로 옮기는 중';
  const first = { id: '1', role: 'dodam', text: '안녕' } as const;
  const child = { id: '2', role: 'child', text: '오늘 숲에 갔어' } as const;
  const timing = jest.spyOn(Animated, 'timing');
  try {
    await render(<ConversationHistory scale={1} messages={[first]} reduceMotion />);
    await screen.rerender(<ConversationHistory scale={1} messages={[first]} reduceMotion transcribing />);
    const progress = screen.getByRole('progressbar', { name: label });
    expect(progress).toBeBusy();
    expect(progress.parent).toHaveStyle({ justifyContent: 'flex-end' });
    expect(progress).toHaveStyle({ backgroundColor: '#FFF2DB' });
    expect(screen.queryByLabelText(/^아이, /)).toBeNull();
    expect(screen.getByText(label)).toHaveStyle({ flexShrink: 1 });
    await screen.rerender(<ConversationHistory scale={1} messages={[first, child]} reduceMotion />);
    expect(screen.getByLabelText('아이, ' + child.text)).toBe(progress);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(label, { includeHiddenElements: true })).toBeNull();
    expect(timing).not.toHaveBeenCalled();
  } finally { timing.mockRestore(); }
});

test('복원된 아이 문장과 같은 ID 수정은 그대로 두고 새로 추가한 문장에만 등장 효과를 준다', async () => {
  const child = { id: 'a', role: 'child', text: '가을' } as const;
  const reply = { id: 'b', role: 'dodam', text: '나도 좋아해' } as const;
  const start = jest.fn<Animated.CompositeAnimation['start']>();
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({ start, stop: jest.fn(), reset: jest.fn() });
  try {
    await render(<ConversationHistory scale={1} messages={[child]} />);
    expect(start).not.toHaveBeenCalled();
    await screen.rerender(<ConversationHistory scale={1} messages={[child, reply]} />);
    expect(start).toHaveBeenCalledTimes(1);
    const existing = screen.getByLabelText('도담이, ' + reply.text);
    await screen.rerender(<ConversationHistory scale={0.9} messages={[child, { ...reply, text: '그래' }]} />);
    expect(screen.getByLabelText('도담이, 그래')).toBe(existing);
    expect(start).toHaveBeenCalledTimes(1);
  } finally { timing.mockRestore(); }
});

test('첫 인사 다음에 복원 문장을 순서대로 읽고 처음에만 마지막으로 스크롤한다', async () => {
  const scroll = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => {});
  try {
    const messages = Array.from({ length: 40 }, (_, i) => ({
      id: 'line' + i, role: i % 2 ? 'dodam' as const : 'child' as const, text: '이야기 ' + i,
    }));
    const greeting = '별이야, 오늘 만나서 반가워!';
    await render(<ConversationHistory messages={messages} greeting={greeting} scale={1} />);
    const labels = screen.getAllByLabelText(/^(도담이|아이), /).map(node => node.props.accessibilityLabel);
    expect(labels).toEqual(['도담이, ' + greeting, ...messages.map((item, i) => (i % 2 ? '도담이, ' : '아이, ') + item.text)]);
    const list = screen.getByTestId('conversation-history');
    await fireEvent(list, 'contentSizeChange', 530, 3400);
    expect(scroll).toHaveBeenCalledWith({ animated: false });
    scroll.mockClear();
    await fireEvent(list, 'scrollBeginDrag', { nativeEvent: {} });
    await fireEvent(list, 'contentSizeChange', 530, 3500);
    expect(scroll).not.toHaveBeenCalled();
  } finally { scroll.mockRestore(); }
});

test('도담이와 아이 말풍선은 색과 좌우 정렬로 구분하고 프로필을 포함해 장식 테두리를 두지 않는다', async () => {
  await render(<ConversationHistory scale={1} messages={[
    { id: '1', role: 'child', text: '안녕' }, { id: '2', role: 'dodam', text: '반가워' },
  ]} />);
  const child = screen.getByLabelText('아이, 안녕');
  const dodam = screen.getByLabelText('도담이, 반가워');
  expect(child).toHaveStyle({ backgroundColor: '#FFF2DB' });
  expect(child.parent).toHaveStyle({ justifyContent: 'flex-end' });
  expect(dodam).toHaveStyle({ backgroundColor: '#F1F7DC' });
  const outlines = screen.container.queryAll(element => StyleSheet.flatten(element.props.style)?.borderWidth > 0);
  expect(outlines).toHaveLength(0);
});

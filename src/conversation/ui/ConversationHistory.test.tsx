import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView, StyleSheet } from 'react-native';

import { ConversationHistory } from './ConversationHistory';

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

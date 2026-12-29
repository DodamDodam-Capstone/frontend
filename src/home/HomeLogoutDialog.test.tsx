import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions } from 'react-native';

import { HomeLogoutDialog } from './HomeLogoutDialog';

afterEach(() => { jest.restoreAllMocks(); });

test.each<['failed' | 'connection' | 'limited', string, string]>([
  ['failed', '로그아웃하지 못했어요', '잠시 후 다시 시도해 주세요.'],
  ['connection', '로그아웃하지 못했어요', '인터넷 연결을 확인해 주세요.'],
  ['limited', '요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.'],
])('%s 로그아웃 오류는 확인 한 개만 제공하고 배경 탭은 무시한다', async (kind, title, description) => {
  const onDismiss = jest.fn();
  await render(<HomeLogoutDialog kind={kind} onDismiss={onDismiss} />);
  expect(screen.getByRole('alert')).toHaveTextContent(title);
  expect(screen.getByText(description)).toBeVisible();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  const confirm = screen.getByRole('button', { name: '확인' });
  expect(confirm).toHaveStyle({ alignSelf: 'flex-end', minHeight: 48, minWidth: 68 });
  const [overlay, card] = screen.container.queryAll(view => view.props.accessibilityViewIsModal);
  expect(card).toHaveStyle({ maxWidth: 320 });
  await fireEvent.press(overlay);
  expect(onDismiss).not.toHaveBeenCalled();
  await fireEvent.press(confirm);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test('150%에서도 제목에 초점을 주고 Android 뒤로 가기는 안내만 닫는다', async () => {
  jest.useFakeTimers();
  const window = Dimensions.get('window');
  try {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    const remove = jest.fn();
    const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    const onDismiss = jest.fn();
    await act(() => Dimensions.set({ window: { ...window, width: 1180, height: 771, fontScale: 1.5 } }));
    await render(<HomeLogoutDialog kind="limited" onDismiss={onDismiss} />);
    await act(() => { jest.advanceTimersByTime(32); });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    expect(screen.getByRole('button', { name: '확인' })).toBeEnabled();
    expect(back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    await screen.unmount();
    expect(remove).toHaveBeenCalled();
  } finally {
    await act(() => Dimensions.set({ window }));
    jest.useRealTimers();
  }
});

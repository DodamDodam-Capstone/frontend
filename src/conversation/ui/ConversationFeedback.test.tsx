import { expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ConversationFeedback, type Failure } from './ConversationFeedback';

test.each([
  ['startFailed', '이야기를 시작하지 못했어요', '다시 시도'],
  ['retryStart', '지금은 이어갈 이야기가 없어요', '다시 시도'],
  ['uncertain', '시작했는지 확인하지 못했어요', '다시 확인'],
  ['restoreFailed', '이야기를 불러오지 못했어요', '다시 불러오기'],
] satisfies [Failure, string, string][])('%s 안내에서만 해당 복구 동작과 홈 이동을 제공한다', async (phase, title, action) => {
  const onRetry = jest.fn();
  const onHome = jest.fn();
  await render(<ConversationFeedback {...{ phase, onRetry, onHome }} />);
  expect(screen.getByRole('header')).toHaveTextContent(title);
  expect(screen.queryByText(/인터넷 연결/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: action }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(onHome).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '홈으로' }));
  expect(onHome).toHaveBeenCalledTimes(1);
});

test('복원 중 확인된 연결 문제만 연결 안내를 표시한다', async () => {
  await render(<ConversationFeedback phase="restoreFailed" connection onHome={jest.fn()} onRetry={jest.fn()} />);
  expect(screen.getByText('인터넷 연결을 확인해 주세요.')).toBeOnTheScreen();
});

test('단조 시계 기한 전에는 홈만 허용하고 기한에 도달해도 자동 요청하지 않는다', async () => {
  jest.useFakeTimers();
  try {
    const onRetry = jest.fn();
    await render(<ConversationFeedback phase="uncertain" limited onHome={jest.fn()} onRetry={onRetry}
      retryAt={performance.now() + 1500} />);
    const retry = screen.getByRole('button', { name: '2초 후 다시 확인' });
    expect(retry).toBeDisabled();
    await fireEvent.press(retry);
    expect(screen.getByRole('button', { name: '홈으로' })).toBeEnabled();
    await act(() => { jest.advanceTimersByTime(1499); });
    expect(screen.getByRole('button', { name: '1초 후 다시 확인' })).toBeDisabled();
    await act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByRole('header')).toHaveTextContent('다시 확인할 수 있어요');
    expect(onRetry).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test.each([undefined, NaN, Infinity, -1])('유효하지 않은 기한 %s에는 초를 표시하지 않는다', async retryAt => {
  const onRetry = jest.fn();
  await render(<ConversationFeedback phase="uncertain" limited retryAt={retryAt} onHome={jest.fn()} onRetry={onRetry} />);
  expect(screen.getByRole('header')).toHaveTextContent('요청이 많아요');
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(screen.queryByText(/초 후/)).toBeNull();
  expect(onRetry).not.toHaveBeenCalled();
});

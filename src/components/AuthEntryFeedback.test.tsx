import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AuthEntryFeedback } from './AuthEntryFeedback';

test('시작과 세션 대기 화면에는 진행 상태만 안내한다', async () => {
  await render(<AuthEntryFeedback kind="loading" message="로그인 상태 확인 중" />);
  expect(screen.getByRole('progressbar', { name: '로그인 상태 확인 중' })).toBeBusy();
  expect(screen.getByText('잠시만 기다려 주세요')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

test('오류 화면은 제한을 지키고 사용자가 요청할 때만 재시도한다', async () => {
  const onRetry = jest.fn();
  await render(<AuthEntryFeedback kind="error" message="잠시 기다려 주세요." onRetry={onRetry} disabled />);
  expect(screen.getByRole('alert')).toHaveTextContent('잠시 기다려 주세요.');
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  await screen.rerender(<AuthEntryFeedback kind="error" onRetry={onRetry} />);
  expect(onRetry).not.toHaveBeenCalled();
  expect(screen.getByText('연결이 원활하지 않아요')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

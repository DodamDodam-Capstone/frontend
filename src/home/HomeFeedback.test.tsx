import { expect, jest, test } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';

import { HomeFeedback } from './HomeFeedback';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const props = { onRetry: jest.fn(), onLogout: jest.fn(), logoutDisabled: false };

test('홈 최초 조회는 세 점만 표시하고 실패 원인을 추측하지 않는다', async () => {
  await render(<HomeFeedback {...props} kind="loading" />);
  expect(screen.getByRole('progressbar')).toBeBusy();
  expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  await screen.rerender(<HomeFeedback {...props} kind="unknown" />);
  expect(screen.queryByText(/인터넷 연결/)).not.toBeOnTheScreen();
  await screen.rerender(<HomeFeedback {...props} kind="connection" />);
  expect(screen.getByRole('alert')).toHaveTextContent(/인터넷 연결/);
  await screen.rerender(<HomeFeedback {...props} kind="child" />);
  expect(screen.getByRole('header')).toHaveTextContent('아이의 홈 정보를 확인할 수 없어요');
  expect(screen.queryByText(/등록/)).not.toBeOnTheScreen();
});

test('단조 시계로 제한을 풀고 수동 재시도와 로그아웃을 분리한다', async () => {
  jest.useFakeTimers();
  try {
    const onRetry = jest.fn();
    const user = userEvent.setup();
    await render(<HomeFeedback {...props} kind="limited" onRetry={onRetry} retryAt={performance.now() + 1500} />);
    expect(screen.getByRole('button', { name: '2초 후 다시 시도 가능' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
    await act(async () => { jest.advanceTimersByTime(1499); });
    expect(screen.getByRole('button', { name: '1초 후 다시 시도 가능' })).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(screen.getByRole('header')).toHaveTextContent('다시 시도할 수 있어요');
    expect(onRetry).not.toHaveBeenCalled();
    await user.press(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test('대기 시간 미수신 시 임의 카운트 없이 홈만 재시도한다', async () => {
  await render(<HomeFeedback {...props} kind="limited" logoutDisabled />);
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeEnabled();
  expect(screen.getByRole('header')).toHaveTextContent('요청이 많아요');
});

test('홈 조회 실패에서 로그아웃 대기 중에도 직접 홈 조회가 가능하다', async () => {
  jest.useFakeTimers();
  try {
    const logoutButtonRef = { current: null };
    const onLogout = jest.fn();
    const onRetry = jest.fn();
    await render(<HomeFeedback {...props} kind="connection" onRetry={onRetry} onLogout={onLogout}
      logoutButtonRef={logoutButtonRef} logoutRetryAt={Date.now() + 500} />);
    expect(logoutButtonRef.current).toBeTruthy();
    expect(screen.getByRole('button', { name: '1초 후 로그아웃 가능' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeEnabled();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await act(() => { jest.advanceTimersByTime(500); });
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
    expect(onLogout).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

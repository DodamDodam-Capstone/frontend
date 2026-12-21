import { expect, it, jest } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';

import { Dimensions } from 'react-native';

import { RegistrationDialog } from './RegistrationDialog';

it('keeps the two exit actions distinct and shows logout failure in the same dialog', async () => {
  const user = userEvent.setup();
  const onPrimary = jest.fn(), onLogout = jest.fn();
  await render(<RegistrationDialog kind="exit" onPrimary={onPrimary} onLogout={onLogout} logoutFeedback="로그아웃 실패" />);
  expect(screen.getByRole('alert')).toHaveTextContent('로그아웃 실패');
  await user.press(screen.getByRole('button', { name: '계속 등록하기' }));
  expect(onLogout).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(onPrimary).toHaveBeenCalledTimes(1);
  expect(onLogout).toHaveBeenCalledTimes(1);
});

it('requires a manual query, locks while checking and only offers continuation for confirmed empty', async () => {
  const onPrimary = jest.fn();
  await render(<RegistrationDialog kind="uncertain" onPrimary={onPrimary} />);
  expect(screen.getByRole('button', { name: '등록 결과 확인하기' })).toBeEnabled();
  await screen.rerender(<RegistrationDialog kind="checking" onPrimary={onPrimary} />);
  expect(screen.getByRole('progressbar')).toBeBusy();
  expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  await screen.rerender(<RegistrationDialog kind="unresolved" onPrimary={onPrimary} />);
  expect(screen.getByRole('button', { name: '다시 확인' })).toBeEnabled();
  expect(onPrimary).not.toHaveBeenCalled();
  await screen.rerender(<RegistrationDialog kind="empty" onPrimary={onPrimary} />);
  await userEvent.setup().press(screen.getByRole('button', { name: '아이 등록 계속하기' }));
  expect(onPrimary).toHaveBeenCalledTimes(1);
});

it.each(['limited', 'failed'] as const)('allows dismissing %s without waiting for registration', async kind => {
  await render(<RegistrationDialog kind={kind} retryAt={Date.now() + 30000} onPrimary={jest.fn()} />);
  expect(screen.getByRole('button', { name: '확인' })).toBeEnabled();
});

it('150% 글자 확대에서는 계속 등록하기를 위에 두고 두 버튼을 쌓는다', async () => {
  const window = Dimensions.get('window');
  try {
    await act(() => Dimensions.set({ window: { ...window, width: 1180, height: 820, fontScale: 1.5 } }));
    await render(<RegistrationDialog kind="exit" onPrimary={jest.fn()} onLogout={jest.fn()} />);
    const [primary, secondary] = screen.getAllByRole('button');
    expect(primary).toHaveAccessibleName('계속 등록하기');
    expect(secondary).toHaveAccessibleName('로그아웃');
    expect(secondary).toHaveStyle({ backgroundColor: '#F1ECE4', minHeight: 64 });
  } finally { await act(() => Dimensions.set({ window })); }
});

it('조회 실패 원인을 추정하지 않고 연결이 확인된 경우에만 해당 안내를 표시한다', async () => {
  const onPrimary = jest.fn();
  await render(<RegistrationDialog kind="unresolved" onPrimary={onPrimary} />);
  expect(screen.queryByText(/인터넷 연결/)).not.toBeOnTheScreen();
  await screen.rerender(<RegistrationDialog kind="unresolved" onPrimary={onPrimary}
    message="인터넷 연결을 확인한 뒤 다시 확인해 주세요." />);
  expect(screen.getByText('인터넷 연결을 확인한 뒤 다시 확인해 주세요.')).toBeVisible();
  expect(onPrimary).not.toHaveBeenCalled();
});

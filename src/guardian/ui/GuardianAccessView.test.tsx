import { afterEach, expect, jest, test } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions } from 'react-native';

import { GuardianAccessView, type GuardianAccessViewProps } from './GuardianAccessView';

const props = (stage: GuardianAccessViewProps['stage']) => ({
  stage, onSubmit: jest.fn(), onClose: jest.fn(), onConfirm: jest.fn(), onLock: jest.fn(),
});
const button = (name: string) => screen.getByRole('button', { name });
const count = (n: number) => screen.getByLabelText(`PIN 4자리 중 ${n}자리 입력`);
const press = async (name: string) => userEvent.setup().press(button(name));
const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('네 번째 입력에서 한 번 제출하고, 확인 중에는 원문 없이 네 점과 닫기만 유지한다', async () => {
  const p = props('pin');
  await render(<GuardianAccessView {...p} />);
  expect(screen.getByRole('header')).toHaveTextContent('보호자 PIN을 입력해 주세요');
  expect(screen.queryByText(/잊으셨나요/)).toBeNull();
  await press('0');
  await press('3');
  await press('한 자리 지우기');
  expect(count(1)).toBeVisible();
  await press('1');
  await press('2');
  expect(p.onSubmit).not.toHaveBeenCalled();
  await press('3');
  expect(p.onSubmit).toHaveBeenCalledTimes(1);
  expect(p.onSubmit).toHaveBeenCalledWith('0123');
  await screen.rerender(<GuardianAccessView {...p} stage="checking" />);
  expect(count(4)).toBeVisible();
  expect(screen.queryByText('0123')).toBeNull();
  expect(screen.queryByLabelText(/0123/)).toBeNull();
  expect(screen.getByRole('progressbar')).toHaveTextContent('PIN을 확인하고 있어요.');
  expect(screen.getByRole('progressbar')).toBeBusy();
  expect(button('한 자리 지우기')).toBeDisabled();
  expect(button('1')).toBeDisabled();
  await press('닫기');
  expect(p.onClose).toHaveBeenCalledTimes(1);
});

test('불일치와 기한 없는 제한에서 직접 입력하면 오류를 지우고 삭제해도 되살리지 않는다', async () => {
  const p = props('invalid');
  await render(<GuardianAccessView {...p} />);
  expect(screen.getByRole('alert')).toHaveTextContent('PIN이 맞지 않아요. 다시 입력해 주세요.');
  expect(count(0)).toBeVisible();
  await press('0');
  expect(screen.queryByRole('alert')).toBeNull();
  await press('한 자리 지우기');
  expect(screen.queryByRole('alert')).toBeNull();
  await screen.rerender(<GuardianAccessView {...p} stage="limited" />);
  expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 후 다시 입력해 주세요.');
  expect(screen.queryByText(/초 후/)).toBeNull();
  await press('8');
  expect(count(1)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(p.onSubmit).not.toHaveBeenCalled();
});

test('서버 기한을 화면 재진입 뒤에도 그대로 표시하고 만료 시 입력만 허용한다', async () => {
  jest.useFakeTimers();
  const p = { ...props('limited'), retryAt: Date.now() + 2350 };
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  await render(<GuardianAccessView {...p} />);
  expect(screen.getByText('3초 후에 다시 입력할 수 있어요.')).toBeVisible();
  expect(button('닫기')).toBeEnabled();
  await advance(32);
  focus.mockClear();
  await advance(318);
  expect(screen.getByText('2초 후에 다시 입력할 수 있어요.')).toBeVisible();
  expect(focus).not.toHaveBeenCalled();
  await screen.unmount();
  await advance(1000);
  await render(<GuardianAccessView {...p} />);
  await advance(999);
  expect(screen.getByText('1초 후에 다시 입력할 수 있어요.')).toBeVisible();
  expect(button('1')).toBeDisabled();
  await advance(1);
  expect(screen.queryByText(/초 후/)).toBeNull();
  expect(button('1')).toBeEnabled();
  expect(p.onSubmit).not.toHaveBeenCalled();
  expect(p.onConfirm).not.toHaveBeenCalled();
});

test('만료된 기록을 제거하고 확대 화면에서 닫기와 숫자 키를 유지한다', async () => {
  const original = Dimensions.get('window');
  const p = props('records');
  try {
    await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
    await render(<GuardianAccessView {...p} />);
    expect(screen.getByRole('header')).toHaveTextContent('대화 기록');
    expect(screen.queryByText(/아직 종료된 대화가 없어요/)).toBeNull();
    await screen.rerender(<GuardianAccessView {...p} stage="expired" />);
    expect(screen.queryByText(/대화 기록/)).toBeNull();
    expect(screen.getByRole('header')).toHaveTextContent('PIN을 다시 입력해 주세요');
    expect(screen.getByText('보호자 인증이 만료됐어요.')).toBeVisible();
    expect(button('닫기')).toHaveStyle({ width: 48, height: 48 });
    expect(button('2')).toHaveStyle({ minHeight: 81 });
    expect(count(0)).toHaveStyle({ marginTop: 24 });
    await press('2');
    await screen.rerender(<GuardianAccessView {...p} stage="invalid" />);
    expect(count(0)).toHaveStyle({ marginTop: 24 });
    expect(button('2')).toHaveStyle({ minHeight: 81 });
    await screen.unmount();
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test('잠금이 제한된 동안 가림과 비활성을 유지하고 기한이 지나도 자동으로 재요청하지 않는다', async () => {
  jest.useFakeTimers();
  const p = props('lockFailed');
  await render(<GuardianAccessView {...p} retryAt={Date.now() + 1000} />);
  expect(button('1초 후 다시 시도')).toBeDisabled();
  await advance(999);
  expect(screen.queryByText('대화 기록')).toBeNull();
  expect(button('1초 후 다시 시도')).toBeDisabled();
  await advance(1);
  expect(button('다시 시도')).toBeEnabled();
  expect(p.onConfirm).not.toHaveBeenCalled();
  expect(p.onLock).not.toHaveBeenCalled();
  expect(p.onSubmit).not.toHaveBeenCalled();
});

test('확인 도중 뒤로 가면 닫기만 호출하고, 일반 입력 화면에는 이전 숫자가 남지 않는다', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const p = props('checking');
  await render(<GuardianAccessView {...p} />);
  expect(back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  expect(p.onClose).toHaveBeenCalledTimes(1);
  expect(p.onConfirm).not.toHaveBeenCalled();
  await screen.rerender(<GuardianAccessView {...p} stage="pin" />);
  expect(count(0)).toBeVisible();
  expect(button('한 자리 지우기')).toBeDisabled();
});

test('연결 오류와 접근 권한 오류를 구분해 지정된 단일 동작만 제공한다', async () => {
  const p = props('network');
  await render(<GuardianAccessView {...p} />);
  expect(screen.getByRole('alert')).toHaveTextContent('PIN을 확인하지 못했어요');
  expect(screen.getByText('잠시 후 다시 시도해 주세요.')).toBeVisible();
  await press('다시 입력하기');
  await screen.rerender(<GuardianAccessView {...p} stage="forbidden" />);
  expect(screen.getByRole('alert')).toHaveTextContent('보호자 모드를 열 수 없어요');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await press('아이 홈으로');
  expect(p.onConfirm).toHaveBeenCalledTimes(2);
  expect(p.onSubmit).not.toHaveBeenCalled();
});

test('기록의 뒤로 가기와 아이 모드는 잠금으로만 연결하고, 잠금 중·실패 시 우회하지 않는다', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const goBack = () => back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 });
  const p = props('records');
  await render(<GuardianAccessView {...p} />);
  expect(goBack()).toBe(true);
  expect(p.onLock).toHaveBeenCalledTimes(1);
  await press('아이 모드로 돌아가기');
  expect(p.onLock).toHaveBeenCalledTimes(2);
  await screen.rerender(<GuardianAccessView {...p} stage="locking" />);
  expect(screen.getByRole('progressbar')).toHaveTextContent('아이 모드로 돌아가고 있어요.');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/대화 기록/)).toBeNull();
  expect(goBack()).toBe(true);
  await screen.rerender(<GuardianAccessView {...p} stage="lockFailed" />);
  expect(goBack()).toBe(true);
  expect(screen.queryByText('대화 기록')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('아이 모드로 돌아가지 못했어요');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(p.onConfirm).not.toHaveBeenCalled();
  expect(p.onClose).not.toHaveBeenCalled();
  await press('다시 시도');
  expect(p.onConfirm).toHaveBeenCalledTimes(1);
  expect(p.onLock).toHaveBeenCalledTimes(2);
});

import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions } from 'react-native';

import { GuardianSetupView, type GuardianSetupViewProps } from './GuardianSetupView';

function setup(stage: GuardianSetupViewProps['stage'] = 'request') {
  return {
    stage, email: 'gu***@example.com', code: '', busy: false,
    onCodeChange: jest.fn(), onIssue: jest.fn(), onVerify: jest.fn(),
    onSave: jest.fn(), onClose: jest.fn(), onConfirm: jest.fn(),
  };
}
const button = (name: string) => screen.getByRole('button', { name });
const input = () => screen.getByLabelText('인증번호 6자리');

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('메일은 직접 요청하고, 발송 실패와 만료 뒤 새 번호 발급 실패를 구분한다', async () => {
  const props = setup();
  await render(<GuardianSetupView {...props} />);
  expect(screen.getByText(props.email)).toBeVisible();
  expect(props.onIssue).not.toHaveBeenCalled();
  await fireEvent.press(button('인증번호 받기'));
  await screen.rerender(<GuardianSetupView {...props} issue="delivery" />);
  expect(screen.getByRole('alert')).toHaveTextContent('메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(button('인증번호 받기')).toBeEnabled();
  await screen.rerender(<GuardianSetupView {...props} stage="code" issue="codeExpired" />);
  expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
  expect(screen.getByText('인증번호 입력 시간이 지났어요.')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('새 인증번호를 받아주세요.');
  await fireEvent.press(button('새 인증번호 받기'));
  await screen.rerender(<GuardianSetupView {...props} stage="code" issue="reissueFailed" />);
  expect(screen.getByRole('alert')).toHaveTextContent('메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(button('새 인증번호 받기')).toBeEnabled();
  expect(props.onIssue).toHaveBeenCalledTimes(2);
});

test('유효 시간 중 재전송에 실패해도 만료로 안내하지 않고 새 번호 요청만 허용한다', async () => {
  const props = setup('code');
  await render(<GuardianSetupView {...props} code="012345" expiresAt={Date.now() + 60000} />);
  await fireEvent.press(button('인증번호 재전송'));
  await screen.rerender(<GuardianSetupView {...props} issue="reissueFailed" />);
  expect(screen.queryByText('인증번호 입력 시간이 지났어요.')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
  expect(button('새 인증번호 받기')).toBeEnabled();
  expect(props.onIssue).toHaveBeenCalledTimes(1);
});

test('기한 없는 재전송 제한은 입력과 잔여 시간을 유지하고 기존 번호를 확인할 수 있다', async () => {
  jest.useFakeTimers();
  const props = { ...setup('code'), expiresAt: Date.now() + 60000, code: '012345' };
  await render(<GuardianSetupView {...props} />);
  await fireEvent.press(button('인증번호 재전송'));
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  await screen.rerender(<GuardianSetupView {...props} issue="limited" />);
  await act(() => { jest.advanceTimersByTime(1000); });
  expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.');
  expect(screen.queryByText(/초 후|시간이 지났어요/)).toBeNull();
  expect(screen.getByText('00:59')).toBeVisible();
  expect(input()).toHaveDisplayValue(props.code);
  expect(button('인증번호 재전송')).toBeEnabled();
  expect(focus.mock.calls.at(-1)?.[0]).toHaveProperty('props.accessibilityLabel', '인증번호 재전송');
  focus.mockClear();
  await fireEvent(input(), 'focus');
  await act(() => { jest.advanceTimersByTime(32); });
  expect(focus).not.toHaveBeenCalled();
  expect(props.onIssue).toHaveBeenCalledTimes(1);
  await fireEvent.press(button('인증번호 확인'));
  expect(props.onVerify).toHaveBeenCalledTimes(1);
  await act(() => { jest.advanceTimersByTime(59000); });
  expect(screen.getByText('인증번호 입력 시간이 지났어요.')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('새 인증번호를 받아주세요.');
});

test('인증번호는 숫자 6자리만 확인하고 필드 오류와 연결 오류 위치를 분리한다', async () => {
  const props = { ...setup('code'), expiresAt: Date.now() + 90000 };
  await render(<GuardianSetupView {...props} code="012" issue="resendNetwork" />);
  expect(input()).toHaveDisplayValue('012');
  expect(button('인증번호 확인')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
  await fireEvent.changeText(input(), '123x');
  await fireEvent.changeText(input(), '1234567');
  expect(props.onCodeChange).not.toHaveBeenCalled();
  await fireEvent.changeText(input(), '012345');
  expect(props.onCodeChange).toHaveBeenCalledWith('012345');
  await screen.rerender(<GuardianSetupView {...props} code="012345" issue="code" />);
  expect(screen.getByRole('alert')).toHaveTextContent('인증번호 6자리를 다시 확인해 주세요.');
  const order = () => screen.getAllByRole(/alert|button/).map(n => n.props.accessibilityRole);
  expect(order()).toEqual(['button', 'alert', 'button', 'button']);
  await screen.rerender(<GuardianSetupView {...props} code="012345" issue="network" />);
  expect(order()).toEqual(['button', 'button', 'alert', 'button']);
  expect(input()).toHaveDisplayValue('012345');
  await fireEvent.press(button('인증번호 확인'));
  expect(props.onVerify).toHaveBeenCalledTimes(1);
  await screen.rerender(<GuardianSetupView {...props} code="012345" busy />);
  expect(button('인증번호 확인')).toBeDisabled();
  expect(button('인증번호 재전송')).toBeDisabled();
  expect(input()).toBeDisabled();
});

test('재전송과 확인 제한은 독립적이며 해제되어도 자동 호출하지 않는다', async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const props = { ...setup('code'), expiresAt: now + 60000, code: '012345' };
  await render(<GuardianSetupView {...props} issueRetryAt={now + 2000} />);
  expect(button('인증번호 재전송')).toBeDisabled();
  expect(screen.getByText('2초 후 재전송')).toBeVisible();
  expect(button('인증번호 확인')).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(2000); });
  expect(button('인증번호 재전송')).toBeEnabled();
  await screen.rerender(<GuardianSetupView {...props} verifyRetryAt={now + 3500} />);
  expect(button('2초 후 확인 가능')).toBeDisabled();
  expect(button('인증번호 재전송')).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(1500); });
  expect(button('인증번호 확인')).toBeEnabled();
  expect(props.onVerify).not.toHaveBeenCalled();
  expect(props.onIssue).not.toHaveBeenCalled();
  await act(() => { jest.advanceTimersByTime(56500); });
  expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
  expect(screen.queryByRole('button', { name: '인증번호 확인' })).toBeNull();
  expect(button('새 인증번호 받기')).toBeEnabled();
  expect(screen.getByText('새 인증번호를 받아주세요.')).toBeVisible();
  expect(props.onIssue).not.toHaveBeenCalled();
});

test('확인 제한 안내만 하단 문구를 바꾸고 새 번호 발급에 성공하면 스팸함 안내로 돌아간다', async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const props = { ...setup('code'), expiresAt: now + 60000, code: '012345' };
  const hint = '번호가 계속 맞지 않으면 ‘인증번호 재전송’을 눌러 주세요.';
  const original = '메일이 보이지 않으면 스팸함도 확인해 주세요.';
  await render(<GuardianSetupView {...props} issue="limited" />);
  expect(screen.getByText(original)).toBeVisible();
  expect(screen.queryByText(hint)).toBeNull();
  await screen.rerender(<GuardianSetupView {...props} showResendHint verifyRetryAt={now + 2000} />);
  expect(screen.queryByText(original)).toBeNull();
  expect(screen.getByText(hint)).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('2초 후 확인 가능')).toBeDisabled();
  expect(button('인증번호 재전송')).toBeEnabled();
  await act(() => { jest.advanceTimersByTime(2000); });
  expect(button('인증번호 확인')).toBeEnabled();
  expect(screen.getByText(hint)).toBeVisible();
  expect(input()).toHaveDisplayValue(props.code);
  expect(props.onIssue).not.toHaveBeenCalled();
  expect(props.onVerify).not.toHaveBeenCalled();
  await screen.rerender(<GuardianSetupView {...props} showResendHint issue="limited" />);
  expect(screen.getByRole('alert')).toHaveTextContent(/요청이 많아요/);
  expect(screen.getByText(hint)).toBeVisible();
  await fireEvent.press(button('인증번호 재전송'));
  await screen.rerender(<GuardianSetupView {...props} code="" showResendHint={false} expiresAt={now + 62000} />);
  expect(screen.getByText(original)).toBeVisible();
  expect(screen.queryByText(hint)).toBeNull();
  expect(props.onIssue).toHaveBeenCalledTimes(1);
});

test('연결 오류는 유효한 번호만 유지하고, 확인과 재전송 실패 시 각각의 재시도 동작에 초점을 준다', async () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  const props = setup('code');
  const live = { ...props, code: '012345', expiresAt: Date.now() + 90000 };
  const nextFrame = () => act(() => { jest.advanceTimersByTime(32); });
  await render(<GuardianSetupView {...live} issue="network" />);
  await nextFrame();
  expect(input()).toHaveDisplayValue(live.code);
  expect(screen.getByText('01:30')).toBeVisible();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus.mock.calls[0][0]).toHaveProperty('props.accessibilityLabel', '인증번호 확인');
  await screen.rerender(<GuardianSetupView {...live} issue="resendNetwork" />);
  await nextFrame();
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus.mock.calls[1][0]).toHaveProperty('props.accessibilityLabel', '인증번호 재전송');
  expect(button('인증번호 확인')).toBeEnabled();
  await screen.rerender(<GuardianSetupView {...props} issue="resendNetwork" />);
  await nextFrame();
  expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
  expect(screen.queryByText('인증번호 입력 시간이 지났어요.')).toBeNull();
  expect(screen.getByText('인터넷 연결을 확인해 주세요.')).toBeVisible();
  expect(button('새 인증번호 받기')).toBeEnabled();
  expect(focus).toHaveBeenCalledTimes(3);
  expect(focus.mock.calls[2][0]).toHaveProperty('props.accessibilityLabel', '새 인증번호 받기');
  await screen.rerender(<GuardianSetupView {...props} issue="codeExpired" />);
  await nextFrame();
  expect(focus).toHaveBeenCalledTimes(4);
  expect(focus.mock.calls[3][0]).toHaveProperty('props.accessibilityLabel', '새 인증번호 받기');
  expect(screen.getByText('새 인증번호를 받아주세요.')).toBeVisible();
  expect(props.onIssue).not.toHaveBeenCalled();
});

test('보안 확인은 메일 요청과 입력 카드 안에서만 안내하고 자동 발송하지 않는다', async () => {
  jest.useFakeTimers();
  const props = setup();
  const message = '보안 확인이 필요해요. 잠시 후 다시 시도해 주세요.';
  await render(<GuardianSetupView {...props} issue="security" />);
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(button('인증번호 받기')).toBeEnabled();
  expect(props.onIssue).not.toHaveBeenCalled();
  const live = { ...props, stage: 'code' as const, code: '012345', expiresAt: Date.now() + 60000 };
  await screen.rerender(<GuardianSetupView {...live} />);
  await fireEvent.press(button('인증번호 재전송'));
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  await screen.rerender(<GuardianSetupView {...live} issue="security" />);
  await act(() => { jest.advanceTimersByTime(32); });
  expect(focus.mock.calls.at(-1)?.[0]).toHaveProperty('props.accessibilityLabel', '인증번호 재전송');
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(input()).toHaveDisplayValue(live.code);
  expect(button('인증번호 확인')).toBeEnabled();
  expect(props.onIssue).toHaveBeenCalledTimes(1);
  expect(props.onVerify).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '확인' })).toBeNull();
});

test.each<[GuardianSetupViewProps['stage'], string, string]>([
  ['complete', '보호자 PIN을 설정했어요', '확인'],
  ['expired', '이메일 인증이 만료됐어요', '다시 인증하기'],
  ['forbidden', 'PIN을 설정할 수 없어요', '확인'],
  ['failed', 'PIN을 저장하지 못했어요', '확인'],
  ['limited', '요청이 많아요', '확인'],
  ['unknown', '저장 결과를 확인할 수 없어요', '홈으로'],
  ['alreadySet', '보호자 PIN이 이미 설정되어 있어요', '확인'],
])('%s는 한 가지 명시적 동작만 제공한다', async (stage, title, action) => {
  const props = setup(stage);
  await render(<GuardianSetupView {...props} />);
  expect(screen.getByText(title)).toBeVisible();
  if (stage === 'complete' || stage === 'alreadySet') {
    expect(screen.getByText('보호자 모드에 들어가려면 PIN을 다시 입력해 주세요.')).toBeVisible();
  }
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await fireEvent.press(button(action));
  expect(props.onConfirm).toHaveBeenCalledTimes(1);
  expect(props.onClose).not.toHaveBeenCalled();
  expect(props.onSave).not.toHaveBeenCalled();
  expect(props.onIssue).not.toHaveBeenCalled();
});

test('150% 확대에서 제목 초점, 뒤로 닫기, PIN 폐기 및 저장 중 조작 차단', async () => {
  jest.useFakeTimers();
  const window = Dimensions.get('window');
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const goBack = () => back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 });
  const props = setup('pin');
  try {
    await act(() => Dimensions.set({ window: { ...window, width: 1180, height: 771, fontScale: 1.5 } }));
    await render(<GuardianSetupView {...props} />);
    await act(() => { jest.advanceTimersByTime(32); });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    await fireEvent.press(button('0'));
    expect(goBack()).toBe(true);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await screen.rerender(<GuardianSetupView {...props} stage="expired" />);
    await screen.rerender(<GuardianSetupView {...props} />);
    expect(screen.getByLabelText('PIN 4자리 중 0자리 입력')).toBeVisible();
    await screen.rerender(<GuardianSetupView {...props} stage="saving" busy />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('progressbar')).toBeBusy();
    expect(goBack()).toBe(true);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onConfirm).not.toHaveBeenCalled();
    await screen.unmount();
  } finally { await act(() => Dimensions.set({ window })); }
});

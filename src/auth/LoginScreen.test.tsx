import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { LoginScreen, type LoginFeedback } from './LoginScreen';

const email = ' guardian+login@example.com ';
const password = ' ';

afterEach(() => { jest.useRealTimers(); });

async function enterCredentials() {
  await fireEvent.changeText(screen.getByLabelText('이메일'), email);
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), password);
}

test('Google 제어기가 없는 폼에서는 이메일 가입만 허용한다', async () => {
  const submit = jest.fn<() => Promise<LoginFeedback | undefined>>();
  const openSignup = jest.fn();
  await render(<LoginScreen submit={submit} retryAt={undefined} openSignup={openSignup} />);

  expect(screen.getByRole('header', { name: '보호자 로그인' })).toBeVisible();
  const [formScroll] = screen.container.queryAll(view => view.props.automaticallyAdjustKeyboardInsets === true);
  expect(formScroll).toHaveProp('bounces', false);
  expect(formScroll).not.toHaveProp('scrollEnabled', false);
  expect(screen.getByLabelText('이메일')).toHaveProp('keyboardType', 'email-address');
  expect(screen.getByLabelText('비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '이메일로 회원 가입' }));
  expect(openSignup).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Google로 로그인' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: /카카오|kakao/i })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

test('처리 중 버튼과 키보드 제출이 겹쳐도 공백 비밀번호를 한 번만 전달한다', async () => {
  let finish!: (feedback: LoginFeedback) => void;
  const held = new Promise<LoginFeedback>((resolve) => { finish = resolve; });
  const submit = jest.fn(() => held);
  await render(<LoginScreen submit={submit} retryAt={undefined} />);
  await enterCredentials();
  const button = screen.getByRole('button', { name: '로그인' });
  const input = screen.getByLabelText('비밀번호');

  await fireEvent(button, 'press');
  expect(button).toBeBusy();
  await fireEvent(input, 'submitEditing');
  await fireEvent.press(button);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(email, password);

  await act(() => { finish({ message: '이메일 또는 비밀번호를 확인해 주세요.' }); });
  expect(screen.getByRole('alert')).toHaveTextContent('이메일 또는 비밀번호를 확인해 주세요.');
  expect(button).toBeEnabled();
});

test('입력별 오류를 보이게 하고 그 입력을 고치면 해당 오류를 지운다', async () => {
  const submit = jest.fn(async () => ({ message: '입력을 확인해 주세요.', fields: { email: '이메일을 입력해 주세요.' } }));
  await render(<LoginScreen submit={submit} retryAt={undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));

  const input = screen.getByLabelText('이메일');
  expect(input).toHaveProp('accessibilityHint', '오류: 이메일을 입력해 주세요.');
  await fireEvent(input, 'focus');
  expect(input).toHaveStyle({ borderColor: '#BC135D', borderWidth: 2 });
  await fireEvent.changeText(input, email);
  expect(input).not.toHaveStyle({ borderColor: '#BC135D' });
  expect(input).not.toHaveProp('accessibilityHint', '오류: 이메일을 입력해 주세요.');
});

test('재시도 기한이 지나도 사용자 조작까지 제출하지 않는다', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-23T04:00:00Z'));
  const submit = jest.fn(async () => undefined);
  await render(<LoginScreen submit={submit} retryAt={Date.now() + 1_000} />);
  await enterCredentials();

  const button = screen.getByRole('button', { name: '로그인' });
  expect(button).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 1초 후에 다시 시도해 주세요.');
  await fireEvent(screen.getByLabelText('비밀번호'), 'submitEditing');
  await act(() => { jest.advanceTimersByTime(1_000); });
  expect(button).toBeEnabled();
  expect(submit).not.toHaveBeenCalled();

  await fireEvent(screen.getByLabelText('비밀번호'), 'submitEditing');
  expect(submit).toHaveBeenCalledTimes(1);
});

test('화면이 교체된 뒤 도착한 이전 오류와 비밀번호를 새 폼에 표시하지 않는다', async () => {
  let finish!: (feedback: LoginFeedback) => void;
  const submit = jest.fn(() => new Promise<LoginFeedback>((resolve) => { finish = resolve; }));
  await render(<LoginScreen key="first" submit={submit} retryAt={undefined} />);
  await enterCredentials();
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));

  await screen.rerender(<LoginScreen key="second" submit={submit} retryAt={undefined} />);
  await act(() => { finish({ message: '이전 화면의 오류' }); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
});

test('계정 재확인 뒤 다시 열린 폼은 전달받은 안내만 표시하고 입력을 복원하지 않는다', async () => {
  const submit = jest.fn(async () => undefined);
  await render(<LoginScreen submit={submit} retryAt={undefined}
    initialFeedback={{ message: '로그인이 완료되지 않았어요. 다시 시도해 주세요.' }} />);

  expect(screen.getByRole('alert')).toHaveTextContent('로그인이 완료되지 않았어요. 다시 시도해 주세요.');
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  await fireEvent.changeText(screen.getByLabelText('이메일'), email);
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each([
  ['틀린 계정', { kind: 'credentials', message: '입력한 이메일과 비밀번호를 확인해 주세요.' }, '입력한 이메일과 비밀번호를 확인해 주세요.'],
  ['두 입력이 비어 있음', {
    kind: 'credentials', message: '이메일과 비밀번호를 입력해 주세요.',
    fields: { email: '이메일을 입력해 주세요.', password: '비밀번호를 입력해 주세요.' },
  }, '이메일과 비밀번호를 입력해 주세요.'],
  ['비밀번호만 비어 있음', {
    kind: 'credentials', message: '입력한 이메일과 비밀번호를 확인해 주세요.',
    fields: { password: '비밀번호를 입력해 주세요.' },
  }, '비밀번호를 입력해 주세요.'],
] satisfies [string, LoginFeedback, string][])('%s 안내는 비밀번호 찾기와 같은 줄에 한 번만 표시한다', async (_case, feedback, message) => {
  const submit = jest.fn(async () => feedback);
  await render(<LoginScreen submit={submit} retryAt={undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));

  const alert = await screen.findByRole('alert');
  const reset = screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' });
  expect(alert).toHaveTextContent(message);
  expect(alert).toHaveStyle({ fontSize: 15, lineHeight: 20, color: '#BC135D' });
  expect(alert.parent?.parent).toBe(reset.parent);
  expect(reset.parent).toHaveStyle({ flexDirection: 'row', alignItems: 'center' });
  expect(screen.queryByText(/^오류:/)).not.toBeOnTheScreen();
});

test('로그인 요청 제한에 대기 시각이 없으면 임의 카운트다운을 만들지 않는다', async () => {
  const submit = jest.fn(async () => ({ message: '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.' }));
  await render(<LoginScreen submit={submit} retryAt={undefined} />);
  const button = screen.getByRole('button', { name: '로그인' });
  await fireEvent.press(button);
  expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 후 다시 시도해 주세요.');
  expect(button).toBeEnabled();
  expect(submit).toHaveBeenCalledTimes(1);
});

test('로그인 준비 연결 오류는 폼에서 한 번 안내하고 사용자가 직접 재시도한다', async () => {
  const submit = jest.fn(async () => undefined);
  const retrySecurity = jest.fn(async () => {});
  await render(<LoginScreen submit={submit} retryAt={undefined} retrySecurity={retrySecurity} />);
  await enterCredentials();
  expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
  expect(screen.getByRole('button', { name: '로그인' })).toBeDisabled();
  expect(retrySecurity).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '보안 확인 다시 시도' }));
  expect(retrySecurity).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

test('외부 인증 준비 중에는 이메일·가입·Google과 키보드 중복 입력을 차단한다', async () => {
  const submit = jest.fn(async () => undefined);
  const openSignup = jest.fn();
  const start = jest.fn();
  const props = { submit, openSignup, retryAt: undefined };
  const google = { start, retry: jest.fn(), busy: false };
  await render(<LoginScreen {...props} google={google} />);
  await enterCredentials();
  const button = screen.getByRole('button', { name: 'Google로 로그인' });
  expect(button).toHaveStyle({ minHeight: 56, backgroundColor: '#F2F2F2', borderRadius: 28 });
  await fireEvent.press(button);
  await fireEvent.press(button);
  await fireEvent.press(screen.getByRole('button', { name: '이메일로 회원 가입' }));
  await fireEvent(screen.getByLabelText('비밀번호'), 'submitEditing');
  expect(start).toHaveBeenCalledTimes(1);
  expect(start).toHaveBeenCalledWith({ email, password });
  expect(openSignup).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  await screen.rerender(<LoginScreen {...props} google={{ ...google, busy: true }} />);
  expect(button).toBeBusy();
  expect(button).toBeDisabled();
  expect(screen.getByRole('button', { name: '이메일로 회원 가입' })).toBeDisabled();
  const login = screen.getByRole('button', { name: '로그인' });
  expect(login).toBeDisabled();
  expect(login).toHaveStyle({ backgroundColor: '#75CC3F' });
  for (const label of ['이메일', '비밀번호']) {
    const field = screen.getByLabelText(label);
    expect(field).toHaveProp('editable', false);
    expect(field).toBeDisabled();
    expect(field).toHaveStyle({ backgroundColor: '#FFFFFF', color: '#1F1103' });
  }
  await fireEvent.press(login);
  expect(submit).not.toHaveBeenCalled();
});

test('Google 로그인 실패에만 채움 없는 오류 아이콘을 표시한다', async () => {
  const feedback = '이미 가입한 이메일이에요. 기존 방법으로 로그인해 주세요.';
  await render(<LoginScreen submit={jest.fn(async () => undefined)} retryAt={undefined}
    google={{ busy: false, feedback, start: jest.fn(), retry: jest.fn() }} />);
  expect(screen.getByRole('alert')).toHaveTextContent(feedback);
  const mark = screen.getByText('!', { includeHiddenElements: true });
  expect(mark).toHaveStyle({ color: '#BC135D' });
  expect(mark.parent).toHaveStyle({ width: 19, height: 19, borderColor: '#BC135D', borderWidth: 1.5 });
  expect(mark.parent).not.toHaveStyle({ backgroundColor: '#BC135D' });
});

test('복귀 확인 실패 시 배경은 비활성화하고 기한 뒤 수동 다시 확인만 허용한다', async () => {
  jest.useFakeTimers();
  const retry = jest.fn();
  const submit = jest.fn(async () => undefined);
  await render(<LoginScreen submit={submit} retryAt={undefined}
    google={{ busy: false, recovery: 'unavailable', retryAt: Date.now() + 2000, start: jest.fn(), retry }} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  const countdown = screen.getByRole('button', { name: '다시 확인 (2초)' });
  expect(countdown).toBeDisabled();
  expect(countdown).toHaveStyle({ paddingHorizontal: 13 });
  expect(screen.queryByLabelText('비밀번호')).toBeNull();
  await act(() => { jest.advanceTimersByTime(2000); });
  expect(retry).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

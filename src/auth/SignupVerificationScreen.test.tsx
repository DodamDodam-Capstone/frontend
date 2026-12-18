import { expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';

import { Platform } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { createEmailVerification, type EmailVerificationFlow } from './emailVerification';
import { SignupVerificationScreen } from './SignupVerificationScreen';

function harness() {
  type Snapshot = ReturnType<EmailVerificationFlow['getSnapshot']>;
  let state: Snapshot = { step: 'form', email: '', busy: false };
  const listeners = new Set<() => void>();
  function update(patch: Partial<Snapshot>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }
  const flow = {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setEmail: (email: string) => update({ email, step: 'form', signupStatus: undefined }),
    clearInvalidEmail: () => { if (state.emailFormatError) update({ email: '', emailFormatError: undefined }); },
    openEmail: () => update({ step: 'email' }),
    issue: jest.fn(async () => update({ step: 'code', challengeId: 'challenge', expiresAt: Date.now() + 60_000 })),
    verify: jest.fn(async (_code: string) => update({ step: 'success', expiresAt: undefined, tokenExpiresAt: Date.now() + 60_000 })),
    finish: () => update({ step: 'verified' }),
    closeDialog: () => update({ step: 'form' }),
    syncTime: jest.fn<() => void>(),
    submitSignup: jest.fn(async (_password: string, _confirmation: string) => {}),
  };
  return { flow, update };
}

test('잘못된 이메일을 유지하고 수정할 때만 오류 표시를 지운다', async () => {
  const fetchImpl = jest.fn<ApiFetch>();
  const api = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!api.ok) throw new Error('Invalid test config');
  const flow = createEmailVerification(api.value, 'SIGNUP');
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  const email = () => screen.getByLabelText('이메일');
  const verify = () => screen.getByRole('button', { name: '인증하기' });
  const invalid = '이메일 주소를 확인해 주세요.';

  await fireEvent.changeText(email(), 'guardian@');
  await fireEvent.press(verify());
  expect(screen.getByRole('alert')).toHaveTextContent(invalid);
  expect(email()).toHaveStyle({ borderWidth: 2, borderColor: '#BC135D' });
  expect(fetchImpl).not.toHaveBeenCalled();
  await fireEvent(email(), 'focus');
  expect(email()).toHaveDisplayValue('guardian@');
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.changeText(email(), 'guardian@example.test');
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.setup().press(email());
  expect(email()).toHaveDisplayValue('guardian@example.test');
  await fireEvent.press(verify());
  expect(screen.getByRole('header', { name: '이메일 인증' })).toBeVisible();
});

test('주소 확인과 발송을 분리하고 선행 0을 보존한 인증 결과를 가입 화면으로 넘긴다', async () => {
  const { flow } = harness();
  const back = jest.fn();
  await render(<SignupVerificationScreen flow={flow} onBack={back} />);
  expect(screen.getByRole('header', { name: '보호자 계정 만들기' })).toBeVisible();
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  expect(screen.getByLabelText('비밀번호')).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'guardian@example.org');
  await fireEvent.press(screen.getByRole('button', { name: '인증하기' }));
  expect(flow.issue).not.toHaveBeenCalled();
  expect(screen.getByRole('header', { name: '이메일 인증' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
  expect(screen.getByText('이메일로 받은 인증번호 6자리를 입력해 주세요.')).toBeVisible();
  const input = screen.getByLabelText('인증번호 6자리');
  await fireEvent.changeText(input, '01234');
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeDisabled();
  await fireEvent.changeText(input, '012345');
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(flow.verify).toHaveBeenCalledWith('012345');
  expect(screen.getByRole('header', { name: '이메일 인증 완료' })).toBeVisible();
  expect(flow.submitSignup).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 설정하기' }));
  expect(screen.getByText('이메일 인증이 완료되었어요.')).toBeVisible();
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  expect(screen.getByLabelText('비밀번호')).toBeEnabled();
  expect(flow.submitSignup).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(back).toHaveBeenCalledTimes(1);
});

test('비밀번호를 보안 입력하며 확인 오류와 이메일 변경에 따른 초기화를 표시한다', async () => {
  const { flow, update } = harness();
  update({ step: 'verified', email: 'guardian@example.test', tokenExpiresAt: Date.now() + 60_000 });
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  const password = screen.getByLabelText('비밀번호');
  expect(password).toHaveProp('secureTextEntry', true);
  expect(password).toHaveProp('submitBehavior', 'submit');
  const original = ' 한🙂' + 'a'.repeat(11) + ' ';
  await fireEvent.changeText(password, original);
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), original.trim());
  expect(screen.getByText(/비밀번호가 일치하지 않아요/)).toBeVisible();
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('비밀번호 확인'), original);
  await fireEvent.press(screen.getByRole('button', { name: '계정 만들기' }));
  expect(flow.submitSignup).toHaveBeenCalledWith(original, original);
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'another@example.test');
  expect(screen.getByLabelText('비밀번호')).toHaveDisplayValue('');
  expect(screen.getByLabelText('비밀번호 확인')).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
});

test('iOS 가입 폼은 키보드 영역을 조정하고 내용이 다 보이면 튕기지 않는다', async () => {
  const { flow } = harness();
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  const formScroll = screen.getByTestId('signup-form-scroll');
  expect(formScroll).toHaveProp('automaticallyAdjustKeyboardInsets', true);
  expect(formScroll).toHaveProp('bounces', false);
  expect(formScroll).not.toHaveProp('scrollEnabled', false);
});

test('Android 가입 폼에는 iOS 키보드 인셋을 적용하지 않는다', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const { flow } = harness();
    await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
    expect(screen.getByTestId('signup-form-scroll')).toHaveProp('automaticallyAdjustKeyboardInsets', false);
  } finally {
    platform.restore();
  }
});

test('기한과 요청 제한에 맞춰 확인·재전송을 막고 새 요청 ID에서 이전 입력을 지운다', async () => {
  const { flow, update } = harness();
  update({ step: 'code', email: 'guardian@example.org', challengeId: 'old', expiresAt: Date.now() + 60_000 });
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  await fireEvent.changeText(screen.getByLabelText('인증번호 6자리'), '012345');
  await act(() => update({ challengeId: 'new', expiresAt: Date.now() + 30_000 }));
  expect(screen.getByLabelText('인증번호 6자리')).toHaveDisplayValue('');
  await fireEvent.changeText(screen.getByLabelText('인증번호 6자리'), '123456');
  await act(() => update({ issueRetryAt: Date.now() + 5_000, message: '잠시 기다려 주세요.' }));
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
  expect(screen.getByRole('alert')).toHaveTextContent('잠시 기다려 주세요.');
  await act(() => update({ message: undefined }));
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await act(() => update({ issueRetryAt: undefined, verifyRetryAt: Date.now() + 4_000, message: '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: /초 후 확인 가능/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeEnabled();
  await act(() => update({ verifyRetryAt: undefined, expiresAt: Date.now() - 10 }));
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeEnabled();
});

test('초안 복원 후 여섯 칸 오류를 편집으로 해제하고 같은 입력에서 재시도한다', async () => {
  const { flow, update } = harness();
  const setCodeDraft = (codeDraft: string) => update({ codeDraft, fieldCodeError: false, message: undefined });
  update({ step: 'code', challengeId: 'one', codeDraft: '012345', fieldCodeError: true,
    message: '인증번호 6자리를 다시 확인해 주세요.', expiresAt: Date.now() + 60_000 });
  await render(<SignupVerificationScreen flow={{ ...flow, setCodeDraft }} onBack={jest.fn()} />);
  const code = screen.getByLabelText('인증번호 6자리');
  expect(code).toHaveDisplayValue('012345');
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.changeText(code, '012346');
  expect(screen.queryByRole('alert')).toBeNull();
  await act(() => update({ message: '인터넷 연결을 확인해 주세요.' }));
  expect(screen.getByLabelText('인증번호 6자리')).toBe(code);
  expect(code).toHaveDisplayValue('012346');
  expect(flow.verify).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(flow.verify).toHaveBeenCalledWith('012346');
});

test('만료 시 이메일을 유지하고 새 번호를 직접 요청한다', async () => {
  const { flow, update } = harness();
  update({ step: 'email', email: 'guardian@example.test', reissue: true, message: '새 인증번호를 받아주세요.' });
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  expect(screen.getByText('guardian@example.test')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('새 인증번호를 받아주세요.');
  expect(flow.issue).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '새 인증번호 받기' }));
  expect(flow.issue).toHaveBeenCalledTimes(1);
});

test('Android는 실제 OTP 입력을 보존하고 번호 칸에 네이티브 장식을 겹쳐 그리지 않는다', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const { flow, update } = harness();
    update({ step: 'code', email: 'guardian@example.org', challengeId: 'active', expiresAt: Date.now() + 60_000 });
    await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
    const input = screen.getByLabelText('인증번호 6자리');
    expect(input).toHaveProp('keyboardType', 'number-pad');
    expect(input).toHaveProp('underlineColorAndroid', 'transparent');
    expect(input).toHaveStyle({ fontSize: 1, color: 'transparent' });
    await fireEvent.changeText(input, '012345');
    await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
    expect(flow.verify).toHaveBeenCalledWith('012345');
  } finally {
    platform.restore();
  }
});

test('iPad는 이메일용 키보드에서 숫자·기호 키보드로 전환하고 인증번호에 숫자만 받는다', async () => {
  if (Platform.OS !== 'ios') throw new Error('iOS 테스트 환경이 필요합니다.');
  const tablet = jest.spyOn(Platform, 'isPad', 'get').mockReturnValue(true);
  try {
    const { flow } = harness();
    await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
    const email = screen.getByLabelText('이메일');
    expect(email).toHaveProp('keyboardType', 'email-address');
    await fireEvent.changeText(email, 'guardian@example.org');
    await fireEvent.press(screen.getByRole('button', { name: '인증하기' }));
    await fireEvent.press(screen.getByRole('button', { name: '인증번호 받기' }));
    const code = screen.getByLabelText('인증번호 6자리');
    expect(code).toHaveProp('keyboardType', 'numbers-and-punctuation');
    expect(code).toHaveProp('textContentType', 'oneTimeCode');
    await fireEvent.changeText(code, '01');
    await fireEvent.changeText(code, '01#');
    expect(code).toHaveDisplayValue('01');
    expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeDisabled();
    await fireEvent.changeText(code, '012345');
    await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
    expect(flow.verify).toHaveBeenCalledWith('012345');
  } finally {
    tablet.mockRestore();
  }
});

test('중복 계정은 이메일 변경 또는 로그인으로 이동할 수 있다', async () => {
  const { flow, update } = harness();
  update({ signupStatus: 'exists', email: 'guardian@example.test' });
  const back = jest.fn();
  await render(<SignupVerificationScreen flow={flow} onBack={back} />);
  expect(screen.getByRole('alert')).toHaveTextContent('이미 가입한 이메일이에요.');
  expect(screen.getByRole('button', { name: '로그인하기' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: '다른 이메일 사용' }));
  expect(screen.getByLabelText('이메일')).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: '인증하기' })).toBeEnabled();
  expect(back).not.toHaveBeenCalled();
});

test('가입 결과 미확정 시 비밀번호를 없애고 로그인만 제공한다', async () => {
  const { flow, update } = harness();
  update({ step: 'verified', email: 'guardian@example.test', tokenExpiresAt: Date.now() + 60_000 });
  const back = jest.fn();
  await render(<SignupVerificationScreen flow={flow} onBack={back} />);
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'test-only-password');
  await act(() => update({ step: 'form', signupStatus: 'uncertain' }));
  expect(screen.getByLabelText('비밀번호', { includeHiddenElements: true })).toHaveDisplayValue('');
  expect(screen.getByRole('alert')).toHaveTextContent('회원가입 결과를 확인할 수 없어요');
  expect(screen.getByText(/가입할 때 입력한 정보로 로그인해 주세요/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '닫기' })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '로그인하기' }));
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(back).toHaveBeenCalledTimes(1);
});

test.each([true, false])('발송 실패 안내는 재발급 여부(%s)에 맞는 동작만 제공한다', async reissue => {
  const { flow, update } = harness();
  update({ step: 'email', email: 'guardian@example.test', reissue,
    message: '메일을 보낼 수 없어요. 잠시 후 새 번호를 요청해 주세요.' });
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  expect(screen.getByRole('alert')).toHaveTextContent('메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(flow.issue).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: reissue ? '새 인증번호 받기' : '인증번호 받기' }));
  expect(flow.issue).toHaveBeenCalledTimes(1);
});

test('제한 시간 경계에서 버튼만 전환하고 연결 오류를 숨기거나 재전송하지 않는다', async () => {
  jest.useFakeTimers();
  try {
    const { flow, update } = harness();
    update({ step: 'code', challengeId: 'active', codeDraft: '012345', expiresAt: Date.now() + 60_000,
      issueRetryAt: Date.now() + 1000, verifyRetryAt: Date.now() + 2000,
      message: '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.' });
    await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
    const resend = () => screen.getByRole('button', { name: '인증번호 재전송' });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(() => { jest.advanceTimersByTime(999); });
    expect(resend()).toBeDisabled();
    await act(() => { jest.advanceTimersByTime(1); });
    expect(resend()).toBeEnabled();
    expect(screen.getByRole('button', { name: '1초 후 확인 가능' })).toBeDisabled();
    await act(() => update({ message: '인터넷 연결을 확인해 주세요.' }));
    expect(screen.getByRole('alert')).toHaveTextContent('인터넷 연결을 확인해 주세요.');
    await act(() => { jest.advanceTimersByTime(1000); });
    expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
    expect(flow.issue).not.toHaveBeenCalled();
    expect(flow.verify).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test.each([undefined, '1.5'])('재전송 대기 중 확인 429에 유효한 기한이 없으면 확인 오류를 표시한다 (%s)', async header => {
  const id = '88888888-8888-4888-8888-888888888888';
  const expiresAt = new Date(Date.now() + 9 * 3600_000 + 120_000).toISOString().replace('Z', '+09:00');
  const json = (body: unknown, status = 200, retry?: string) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...(retry ? { 'Retry-After': retry } : {}) },
  });
  const limit = { error: { code: 'RATE_LIMITED', message: 'limit', requestId: id } };
  const replies = [json({ data: { challengeId: id, expiresAt } }), json(limit, 429, '30'), json(limit, 429, header)];
  const fetchImpl = jest.fn<ApiFetch>(async url => {
    if (url.endsWith('/csrf')) return json({ token: 'sample', headerName: 'X-XSRF-TOKEN', parameterName: '_csrf' });
    const reply = replies.shift();
    if (!reply) throw new Error('Unexpected request');
    return reply;
  });
  const api = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, { fetchImpl });
  if (!api.ok) throw new Error('Invalid test config');
  const flow = createEmailVerification(api.value, 'SIGNUP');
  flow.setEmail('guardian@example.test');
  flow.openEmail();
  await flow.issue();
  flow.setCodeDraft('012345');
  await flow.issue();
  await render(<SignupVerificationScreen flow={flow} onBack={jest.fn()} />);
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeDisabled();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '인증번호 확인' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.');
  expect(screen.getByRole('button', { name: '인증번호 확인' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '인증번호 재전송' })).toBeDisabled();
  expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(3);
});

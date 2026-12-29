import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Linking, Platform } from 'react-native';

import { MicrophonePermissionActions } from './MicrophonePermissionActions';
import { getMicrophonePermission, requestMicrophonePermission } from './microphonePermission';

jest.mock('./microphonePermission', () => ({
  getMicrophonePermission: jest.fn(),
  requestMicrophonePermission: jest.fn(),
}));

const check = jest.mocked(getMicrophonePermission);
const request = jest.mocked(requestMicrophonePermission);
const setupLabel = '권한 설정 시작하기';
const skipLabel = '다음에 할래요';
const press = (name: string) => fireEvent.press(screen.getByRole(
  name === '마이크 권한' ? 'checkbox' : 'button', { name },
));

function mockAppState() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (...states: AppStateStatus[]) => act(() => {
    for (const state of states) {
      for (const listener of listeners) listener(state);
    }
  });
}

afterEach(() => {
  jest.restoreAllMocks();
  check.mockReset();
  request.mockReset();
});

test('전체 생략은 초기 상태 조회 외 추가 조회나 권한 요청을 하지 않는다', async () => {
  check.mockResolvedValue('requestable');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(skipLabel);
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledTimes(1);
});

function expectStaticCards() {
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  for (const name of ['카메라/사진', '알림']) {
    const card = screen.getByRole('text', { name });
    expect(card).not.toHaveProp('accessibilityState');
    expect(card).not.toHaveProp('onPress');
    const icons = card.queryAll(node => node.props.source !== undefined);
    expect(icons.map(icon => icon.props.source)).toContainEqual(expect.objectContaining({
      testUri: expect.stringContaining('check-active.png'),
    }));
  }
}

test('P0 카메라/사진과 알림은 초록 표시만 고정하고 탭·권한·설정 동작을 노출하지 않는다', async () => {
  const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  const complete = jest.fn();
  check.mockResolvedValue('requestable');
  await render(<MicrophonePermissionActions onComplete={complete} />);
  expectStaticCards();
  for (const name of ['카메라/사진', '알림']) await fireEvent.press(screen.getByRole('text', { name }));
  expectStaticCards();
  expect(screen.getByRole('button', { name: setupLabel })).toBeEnabled();
  expect(screen.queryByRole('header')).toBeNull();
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(settings).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

function modalDismiss() {
  const [modal] = screen.container.queryAll(node => node.type === 'Modal');
  return modal.props.onDismiss as () => void;
}

test('iPad에서 마이크만 건너뛰면 뒤늦게 닫힘 이벤트가 와도 요청하거나 다음 창을 열지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  check.mockResolvedValue('requestable');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press('마이크 권한');
  const dismiss = modalDismiss();
  await press('건너뛰기');
  await act(() => { dismiss(); });
  expect(screen.queryByRole('header')).toBeNull();
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expectStaticCards();
  expect(screen.getByRole('button', { name: '시작하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: skipLabel })).toBeNull();
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  await press('시작하기');
  expect(complete).toHaveBeenCalledTimes(1);
});

test('iPad에서 생략한 안내의 닫힘 이벤트는 재선택한 안내의 계속 동작을 실행하지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  check.mockResolvedValue('requestable');
  request.mockResolvedValue('denied');
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(setupLabel);
  const skippedDismiss = modalDismiss();
  await press('건너뛰기');
  await press('마이크 권한');
  const acceptedDismiss = modalDismiss();
  await press('계속');
  await act(() => { skippedDismiss(); });
  expect(request).not.toHaveBeenCalled();
  await act(() => { acceptedDismiss(); });
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(screen.getByRole('button', { name: '시작하기' })).toBeEnabled();
  expect(screen.queryByRole('header')).toBeNull();
});

test.each(['ios', 'android'] as const)('%s 권한 화면 진입 시 한 번만 읽고 허용된 마이크를 자동 표시한다', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  check.mockResolvedValue('granted');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(screen.queryByRole('header')).toBeNull();
  expect(screen.getByRole('button', { name: '시작하기' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: skipLabel })).toBeNull();
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

test.each(['requestable', 'blocked', 'denied'] as const)('기존 권한 %s는 미진행으로 두고 복귀 시 허용·철회를 반영한다', async status => {
  const change = mockAppState();
  check.mockResolvedValueOnce(status).mockResolvedValueOnce('granted').mockResolvedValueOnce('blocked');
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  expect(screen.getByRole('button', { name: setupLabel })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  await change('background', 'active', 'active');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  await change('background', 'active');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(screen.getByRole('button', { name: setupLabel })).toBeEnabled();
  expectStaticCards();
  expect(screen.queryByRole('header')).toBeNull();
  expect(check).toHaveBeenCalledTimes(3);
  expect(request).not.toHaveBeenCalled();
});

test('개별 생략 뒤 설정에서 허용하면 재선택 없이 체크하고 다른 카드 상태는 유지한다', async () => {
  const change = mockAppState();
  check.mockResolvedValueOnce('requestable').mockResolvedValue('granted');
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(setupLabel);
  await press('건너뛰기');
  await change('background', 'active');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expectStaticCards();
  expect(request).not.toHaveBeenCalled();
});

test('자동 조회 실패는 조작을 막지 않고 직접 선택한 조회 실패만 재시도를 안내한다', async () => {
  check.mockRejectedValue(new Error());
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  expect(screen.queryByRole('header')).toBeNull();
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  await press(setupLabel);
  expect(screen.getByText(/마이크 권한을 확인할 수 없어요/)).toBeVisible();
  expect(check).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

function holdRead() {
  let resolve!: (status: Awaited<ReturnType<typeof getMicrophonePermission>>) => void;
  check.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  return (status: Parameters<typeof resolve>[0]) => act(() => resolve(status));
}

test.each(['마이크 권한', setupLabel])('초기 조회 중 %s 선택은 한 번의 조회를 공유하고 계속 전에는 요청하지 않는다', async target => {
  const release = holdRead();
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(target);
  expect(check).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('header')).toBeNull();
  await release('requestable');
  expect(screen.getByRole('header', { name: '마이크 권한' })).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

test('초기 조회 중 직접 선택한 뒤에도 전체 생략은 기다리지 않는다', async () => {
  const release = holdRead();
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press('마이크 권한');
  expect(screen.getByRole('button', { name: skipLabel })).toBeEnabled();
  await press(skipLabel);
  expect(complete).toHaveBeenCalledTimes(1);
  await release('requestable');
  expect(screen.queryByRole('header')).toBeNull();
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});

test('설정 복귀 중 마이크를 눌러도 이전 차단 안내를 열지 않고 현재 허용을 표시한다', async () => {
  const change = mockAppState();
  jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  check.mockResolvedValueOnce('blocked');
  const release = holdRead();
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(setupLabel);
  await press('설정 열기');
  await change('background', 'active');
  await press('마이크 권한');
  expect(screen.queryByRole('header')).toBeNull();
  expect(check).toHaveBeenCalledTimes(2);
  await release('granted');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(screen.getByRole('button', { name: '시작하기' })).toBeEnabled();
  expect(request).not.toHaveBeenCalled();
});

test('허용 철회 직후 카드를 눌러 조회를 공유해도 사전 안내 생략 시 이전 체크가 남지 않는다', async () => {
  const change = mockAppState();
  check.mockResolvedValueOnce('granted');
  const release = holdRead();
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  await change('background', 'active');
  await press('마이크 권한');
  await release('requestable');
  await press('건너뛰기');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(screen.getByRole('button', { name: '시작하기' })).toBeEnabled();
  expect(check).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

test('복귀 전에 열어둔 안내를 개별 생략해도 현재 전경의 허용 조회를 반영한다', async () => {
  const change = mockAppState();
  check.mockResolvedValueOnce('blocked');
  const release = holdRead();
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(setupLabel);
  await change('background', 'active');
  await press('건너뛰기');
  await release('granted');
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(screen.queryByRole('header')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

test.each(['생략', '거부', '완료', '언마운트', '복귀'])('늦은 초기 허용 조회는 %s 이후의 선택을 덮지 않는다', async action => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const change = mockAppState();
  let grant!: (status: 'granted') => void;
  check.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; })).mockResolvedValue('requestable');
  request.mockResolvedValue('denied');
  const complete = jest.fn();
  const { unmount } = await render(<MicrophonePermissionActions onComplete={complete} />);
  if (action === '언마운트') await unmount();
  else if (action === '완료') await press(skipLabel);
  else if (action === '복귀') await change('background', 'active');
  else {
    await change('background', 'active');
    await press('마이크 권한');
    const dismiss = modalDismiss();
    await press(action === '생략' ? '건너뛰기' : '계속');
    await act(() => { dismiss(); });
  }
  await act(() => grant('granted'));
  if (action !== '언마운트') {
    expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
    expectStaticCards();
  }
  expect(request).toHaveBeenCalledTimes(action === '거부' ? 1 : 0);
  expect(complete).toHaveBeenCalledTimes(action === '완료' ? 1 : 0);
});

test('복귀 시 새로 확인한 허용을 늦은 초기 차단 응답으로 지우지 않는다', async () => {
  const change = mockAppState();
  let block!: (status: 'blocked') => void;
  check.mockImplementationOnce(() => new Promise(resolve => { block = resolve; })).mockResolvedValue('granted');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await change('background', 'active');
  await act(() => block('blocked'));
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expectStaticCards();
  await press('시작하기');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

test('시스템 선택 중 복귀해도 조회와 요청을 중복하지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const change = mockAppState();
  let grant!: (status: 'granted') => void;
  check.mockResolvedValue('requestable');
  request.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
  await render(<MicrophonePermissionActions onComplete={jest.fn()} />);
  await press(setupLabel);
  const dismiss = modalDismiss();
  await press('계속');
  await act(() => { dismiss(); });
  await change('background', 'active');
  await act(() => grant('granted'));
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(check).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(1);
});

test('iPad 최초 안내에서 계속을 누르면 해당 모달이 닫힌 뒤 한 번만 권한을 요청한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  check.mockResolvedValue('requestable');
  request.mockResolvedValue('granted');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  expect(screen.getByText(/대화 중에만 마이크가 켜져요/)).toBeVisible();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '건너뛰기' })).toBeVisible();
  expect(screen.getByRole('button', { name: '계속' })).toBeVisible();
  expect(request).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  const onDismiss = modalDismiss();
  await press('계속');
  expect(request).not.toHaveBeenCalled();
  await act(() => { onDismiss(); onDismiss(); });
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
});

test('Android 앱 안내를 취소하면 권한 요청 없이 돌아가고 이후 시스템 허용으로 완료한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  check.mockResolvedValue('requestable');
  request.mockResolvedValue('granted');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  await press('건너뛰기');
  expect(request).not.toHaveBeenCalled();
  await press('마이크 권한');
  await press('계속');
  expect(await screen.findByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

test('재요청할 수 있는 거부는 완료하지 않고 사용자 재시도에서 OS 상태를 다시 확인한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  check.mockResolvedValueOnce('requestable').mockResolvedValueOnce('granted');
  request.mockResolvedValue('denied');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  await press('계속');
  await screen.findByRole('button', { name: '시작하기' });
  expect(complete).not.toHaveBeenCalled();
  await press('마이크 권한');
  expect(screen.getByText(/마이크 사용이 허용되지 않았어요/)).toBeVisible();
  await press('다시 시도');
  expect(check).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
});

test.each(['조회', '요청'])('%s 결과가 차단이면 OS 요청을 반복하지 않고 건너뛸 수 있다', async step => {
  jest.replaceProperty(Platform, 'OS', 'android');
  check.mockResolvedValue(step === '조회' ? 'blocked' : 'requestable');
  request.mockResolvedValue('blocked');
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  if (step === '요청') {
    await press('계속');
    await screen.findByRole('button', { name: '시작하기' });
    await press('마이크 권한');
  }
  expect(await screen.findByText(/기기 설정에서 도담도담의/)).toBeVisible();
  expect(screen.getByRole('header', { name: '마이크 권한이 꺼져 있어요' })).toBeVisible();
  expect(screen.getByRole('button', { name: '건너뛰기' })).toHaveStyle({ backgroundColor: '#F1ECE4' });
  expect(request).toHaveBeenCalledTimes(step === '요청' ? 1 : 0);
  expect(complete).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
  await press('건너뛰기');
  await press('시작하기');
  expect(complete).toHaveBeenCalledTimes(1);
});

test.each(['조회', '요청'])('%s 오류는 성공으로 표시하지 않고 사용자가 건너뛸 수 있다', async step => {
  jest.replaceProperty(Platform, 'OS', 'android');
  if (step === '조회') check.mockRejectedValue(new Error());
  else check.mockResolvedValue('requestable');
  request.mockRejectedValue(new Error());
  const complete = jest.fn();
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  if (step === '요청') await press('계속');
  expect(await screen.findByText(/마이크 권한을 확인할 수 없어요/)).toBeVisible();
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
  await press('건너뛰기');
  await press('시작하기');
  expect(complete).toHaveBeenCalledTimes(1);
});

test('기기 설정에 직접 진입한 뒤 돌아오면 마이크 표시만 갱신한다', async () => {
  const changeState = mockAppState();
  const complete = jest.fn();
  check.mockResolvedValueOnce('blocked').mockResolvedValueOnce('blocked').mockResolvedValue('granted');
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  const settings = jest.spyOn(Linking, 'openSettings').mockClear().mockResolvedValue();
  await press('설정 열기');
  expect(settings).toHaveBeenCalledTimes(1);
  await changeState('inactive', 'active');
  expect(check).toHaveBeenCalledTimes(1);
  await changeState('background', 'inactive', 'active', 'active');
  expect(check).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
  await changeState('background', 'active', 'active');
  expect(complete).not.toHaveBeenCalled();
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: true })).toBeVisible();
  expect(check).toHaveBeenCalledTimes(3);
  expect(request).not.toHaveBeenCalled();
});

test('복귀 조회 도중 다시 설정으로 이동하거나 건너뛰면 늦은 허용 응답을 반영하지 않는다', async () => {
  const changeState = mockAppState();
  const complete = jest.fn();
  let firstGrant!: (value: 'granted') => void;
  let nextGrant!: (value: 'granted') => void;
  check.mockResolvedValueOnce('blocked')
    .mockImplementationOnce(() => new Promise(resolve => { firstGrant = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { nextGrant = resolve; }));
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  await press('건너뛰기');
  await changeState('background', 'active', 'background', 'active');
  expect(check).toHaveBeenCalledTimes(3);
  await act(() => firstGrant('granted'));
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
  await press('시작하기');
  await act(() => nextGrant('granted'));
  expect(screen.getByRole('checkbox', { name: '마이크 권한', checked: false })).toBeVisible();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});

test.each(['requestable', 'error'] as const)('복귀 조회 결과가 %s이면 사용자가 다시 시도할 수 있다', async result => {
  const changeState = mockAppState();
  const complete = jest.fn();
  check.mockResolvedValueOnce('blocked');
  if (result === 'error') check.mockRejectedValueOnce(new Error());
  else check.mockResolvedValueOnce(result);
  await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  await press('건너뛰기');
  await changeState('background', 'active');
  if (result === 'requestable') await press('마이크 권한');
  const message = result === 'error' ? /마이크 권한을 확인할 수 없어요/ : /마이크 사용이 허용되지 않았어요/;
  expect(screen.getByText(message)).toBeVisible();
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeVisible();
  expect(complete).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

test.each(['조회', '요청'])('%s 중에 화면을 벗어나면 늦은 허용 응답으로 온보딩을 완료하지 않는다', async step => {
  jest.replaceProperty(Platform, 'OS', 'android');
  let grant!: (value: 'granted') => void;
  const pending = new Promise<'granted'>(resolve => { grant = resolve; });
  if (step === '조회') check.mockReturnValue(pending);
  else check.mockResolvedValue('requestable');
  request.mockReturnValue(pending);
  const complete = jest.fn();
  const { unmount } = await render(<MicrophonePermissionActions onComplete={complete} />);
  await press(setupLabel);
  if (step === '요청') {
    await press('계속');
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  }
  await unmount();
  await act(() => grant('granted'));
  expect(complete).not.toHaveBeenCalled();
});

import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions, Platform } from 'react-native';

import { ConversationScreen, type ConversationScreenProps } from '../ConversationScreen';
import { type EndControls, EndFeedback } from './EndFeedback';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const original = Dimensions.get('window');
const end: EndControls = {
  phase: 'idle', onOpen: jest.fn(), onCancel: jest.fn(), onConfirm: jest.fn(),
  onCheck: jest.fn(), onHome: jest.fn(), onLogin: jest.fn(),
};
const button = (name: string) => screen.getByRole('button', { name });
const props: ConversationScreenProps = {
  phase: 'active', messages: [{ id: '1', role: 'child', text: '내 이야기' }], latestReply: '직전 답변',
  processing: false, onRetry: jest.fn(), onHome: jest.fn(), reduceMotion: true, end,
};
const voice = { onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() };
const control = (phase: EndControls['phase']) => ({ ...end, phase });
const actions = () => screen.getAllByRole('button').map(b => b.props.accessibilityLabel);
const frame = () => act(() => jest.advanceTimersByTime(32));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => Dimensions.set({ window: original }));
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each(['계속 이야기하기', 'Android 뒤로'])('%s로 종료 확인을 취소하면 녹음은 보내기 대기, 초점은 이야기 마치기로 돌아온다', async cancel => {
  if (cancel === 'Android 뒤로') jest.replaceProperty(Platform, 'OS', 'android');
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const name = '이야기 마치기';
  await act(() => Dimensions.set({ window: { ...original, width: 1280, height: 800, fontScale: 1 } }));
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);
  await render(<ConversationScreen {...props} voice={{ ...voice, phase: 'recording' }} />);
  await frame();
  focus.mockClear();
  expect(button('이야기 마치기')).toHaveStyle({ backgroundColor: '#EED9B4', width: 176, height: 96, borderRadius: 33 });
  await fireEvent.press(button(name));
  expect(end.onOpen).toHaveBeenCalledTimes(1);
  expect(props.onHome).not.toHaveBeenCalled();
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} end={control('confirm')} />);
  await frame();
  expect(screen.getByRole('header')).toHaveTextContent('우리 이제 이야기를 마칠까?');
  expect(screen.getByText('마치면 방금 녹음한 말이 사라져.')).toBeVisible();
  expect(actions()).toEqual(['계속 이야기하기', '마치고 홈으로']);
  expect(screen.queryByText('내 이야기')).toBeNull();
  expect(screen.getByTestId('conversation-history', { includeHiddenElements: true })).toHaveProp('scrollEnabled', false);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(end.onConfirm).not.toHaveBeenCalled();
  if (cancel === 'Android 뒤로') {
    expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  } else await fireEvent.press(button(cancel));
  expect(end.onCancel).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} />);
  await frame();
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus.mock.calls[1][0]).toHaveProperty('props.accessibilityLabel', name);
  expect(button('보내기')).toBeEnabled();
  expect(voice.onPress).not.toHaveBeenCalled();
  expect(screen.getByText('내 이야기')).toBeVisible();
});

test('Android 종료 확인과 취소 시 집·계속·마이크·보내기 아이콘은 유지하고 현재 버튼만 조작할 수 있다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const view = (phase: 'idle' | 'recording' | 'stopping' | 'ready', confirming = false) =>
    <ConversationScreen {...props} voice={{ ...voice, phase }} end={confirming ? control('confirm') : end} />;
  const icon = (name: string) => screen.getByTestId('conversation-' + name + '-icon', { includeHiddenElements: true });
  await render(view('idle'));
  const home = icon('end');
  const mic = icon('mic');
  await screen.rerender(view('idle', true));
  expect(icon('end')).toBe(home);
  const back = icon('continue');
  expect(back).toBeVisible();
  expect(mic).toBeOnTheScreen();
  expect(mic).not.toBeVisible();
  expect(actions()).toEqual(['계속 이야기하기', '마치고 홈으로']);
  await screen.rerender(view('idle'));
  expect(icon('mic')).toBe(mic);
  expect(mic).toBeVisible();
  expect(back).toBeOnTheScreen();
  expect(back).not.toBeVisible();
  await screen.rerender(view('recording'));
  const stop = button('멈추고 보내기');
  await fireEvent(stop, 'pressIn');
  await screen.rerender(view('stopping', true));
  expect(icon('continue')).toBe(back);
  await screen.rerender(view('ready', true));
  expect(icon('end')).toBe(home);
  expect(stop).not.toBeOnTheScreen();
  await fireEvent.press(stop);
  await screen.rerender(view('ready'));
  const send = icon('send');
  expect(send).toBeVisible();
  await screen.rerender(view('ready', true));
  expect(send).toBeOnTheScreen();
  expect(send).not.toBeVisible();
  expect(actions()).toEqual(['계속 이야기하기', '마치고 홈으로']);
  await screen.rerender(view('ready'));
  expect(icon('send')).toBe(send);
  expect(icon('end')).toBe(home);
  expect(voice.onPress).not.toHaveBeenCalled();
  await screen.rerender(view('ready', true));
  await screen.rerender(<ConversationScreen {...props} end={control('closing')} />);
  for (const image of [back, home, send]) expect(image).not.toBeOnTheScreen();
});

test('Android 집 버튼을 누른 채 뒤로 가기로 확인 화면이 열려도 손을 떼는 동작으로 종료하지 않는다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const touch = { nativeEvent: { identifier: 0, timestamp: 100 } };
  await render(<ConversationScreen {...props} />);
  await fireEvent(button('이야기 마치기'), 'touchStart', touch);
  await screen.rerender(<ConversationScreen {...props} end={control('confirm')} />);
  await fireEvent(button('마치고 홈으로'), 'press', touch);
  expect(end.onConfirm).not.toHaveBeenCalled();
  await fireEvent(button('마치고 홈으로'), 'touchStart', touch);
  await fireEvent(button('마치고 홈으로'), 'press', touch);
  expect(end.onConfirm).toHaveBeenCalledTimes(1);
});

test('종료 확인 중 녹음 실패가 늦게 오면 미전송 안내만 제거하고 질문에 다시 초점을 주지 않는다', async () => {
  const closing = control('confirm');
  const warning = '마치면 방금 녹음한 말이 사라져.';
  await render(<ConversationScreen {...props} end={closing} voice={{ ...voice, phase: 'stopping' }} />);
  await frame();
  expect(screen.getByText(warning)).toBeVisible();
  await screen.rerender(<ConversationScreen {...props} end={closing}
    voice={{ ...voice, phase: 'idle', dialog: 'recordingError' }} />);
  await frame();
  expect(screen.queryByText(warning)).toBeNull();
  expect(screen.queryByText('녹음하지 못했어요')).toBeNull();
  expect(screen.getAllByText('우리 이제 이야기를 마칠까?', { includeHiddenElements: true })).toHaveLength(1);
  expect(AccessibilityInfo.sendAccessibilityEvent).toHaveBeenCalledTimes(1);
});

test.each(['idle', 'ready'] as const)('계속 이야기하기 직후 %s에서 같은 자리를 연타해도 녹음·전송은 새 탭만 받는다', async phase => {
  const touch = (timestamp: number) => ({ nativeEvent: { identifier: 1, pageX: 860, pageY: 659, timestamp } });
  const view = <ConversationScreen {...props} voice={{ ...voice, phase }} />;
  await render(<ConversationScreen {...props} voice={{ ...voice, phase }} end={control('confirm')} />);
  await fireEvent.press(button('계속 이야기하기'), touch(1000));
  await screen.rerender(view);
  const primary = button(phase === 'ready' ? '보내기' : '눌러서 말하기');
  await fireEvent.press(primary, touch(1150));
  await fireEvent.press(primary, touch(1300));
  expect(voice.onPress).not.toHaveBeenCalled();
  await fireEvent.press(primary, touch(1800));
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test.each([
  { os: 'ios', nativeEvent: { identifier: 0 } },
  { os: 'ios', nativeEvent: {} },
  { os: 'ios', nativeEvent: { target: 42, timeStamp: 1234 } },
  { os: 'android', nativeEvent: { identifier: 0 } },
  { os: 'android', nativeEvent: { target: 42, timestamp: 1234 } },
  { os: 'android', nativeEvent: { target: 42, timeStamp: 1234, timestamp: 1234 } },
  { os: 'android', nativeEvent: { target: 42, pageX: 0, pageY: 0 } },
  { os: 'android', nativeEvent: { locationX: 0, locationY: 0 } },
] as const)('$os 터치 시각이 없거나 같은 연타도 막고 별도 접근성 활성화는 지연시키지 않는다 $nativeEvent', async ({ os, nativeEvent }) => {
  jest.replaceProperty(Platform, 'OS', os);
  const touch = { nativeEvent };
  const view = <ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} />;
  const question = <ConversationScreen {...props} end={control('confirm')} />;
  await render(view);
  await fireEvent(button('이야기 마치기'), 'press', touch);
  await screen.rerender(question);
  await fireEvent(button('마치고 홈으로'), 'press', touch);
  expect(end.onConfirm).not.toHaveBeenCalled();
  await fireEvent(button('계속 이야기하기'), 'press', touch);
  await screen.rerender(view);
  await fireEvent(button('보내기'), 'press', touch);
  expect(voice.onPress).not.toHaveBeenCalled();
  await fireEvent(button('보내기'), 'press', { type: 'click', nativeEvent: {} });
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test.each([{}, { target: 42 }, { target: 42, timeStamp: 1234 }])('Android에서 type 없는 독립 접근성 클릭은 터치 직후에도 허용한다 %j', async nativeEvent => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const click = { nativeEvent };
  const touch = { nativeEvent: { identifier: 0 } };
  const view = <ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} />;
  await render(view);
  await fireEvent(button('이야기 마치기'), 'press', touch);
  await screen.rerender(<ConversationScreen {...props} end={control('confirm')} />);
  await fireEvent(button('마치고 홈으로'), 'press', click);
  expect(end.onConfirm).toHaveBeenCalledTimes(1);
  await fireEvent(button('계속 이야기하기'), 'press', touch);
  await screen.rerender(view);
  await fireEvent(button('보내기'), 'press', click);
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test('150%에서도 두 버튼은 같은 위치를 유지하고 Android 뒤로는 취소, 종료 중에는 차단한다', async () => {
  await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const pressBack = () => back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 });
  await render(<ConversationScreen {...props} end={control('confirm')} />);
  expect(actions()).toEqual(['계속 이야기하기', '마치고 홈으로']);
  expect(pressBack()).toBe(true);
  expect(end.onCancel).toHaveBeenCalledTimes(1);
  await fireEvent.press(button('마치고 홈으로'));
  expect(end.onConfirm).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} end={control('closing')} />);
  expect(pressBack()).toBe(true);
  expect(end.onCancel).toHaveBeenCalledTimes(1);
  expect(end.onHome).not.toHaveBeenCalled();
  expect(screen.getByRole('progressbar', { name: '이야기를 마무리하고 있어요' })).toBeBusy();
  await screen.rerender(<ConversationScreen {...props} phase="checking" end={{ ...control('closing'), retryAt: 1000 }} />);
  expect(screen.getByText('마치면 홈으로 이동해요.')).toBeVisible();
  expect(screen.queryByRole('button', { includeHiddenElements: true })).toBeNull();
});

test.each(['network', 'unknown', 'limited'] as const)('139 %s 창에서 마치기와 취소는 창을 겹치지 않고 이전 확인 상태를 돌려준다', async dialog => {
  const recovery = { phase: 'thinking', dialog, onCheck: jest.fn(), retryAt: performance.now() + 3000 } as const;
  await render(<ConversationScreen {...props} recovery={recovery} />);
  const title = screen.getByRole('header').props.children;
  await fireEvent.press(button('마치기'));
  expect(end.onOpen).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} recovery={recovery} end={control('confirm')} />);
  expect(screen.queryByText(title, { includeHiddenElements: true })).toBeNull();
  expect(actions()).toHaveLength(2);
  await act(() => jest.advanceTimersByTime(1000));
  await fireEvent.press(button('계속 이야기하기'));
  await screen.rerender(<ConversationScreen {...props} recovery={recovery} />);
  expect(screen.getByRole('header')).toHaveTextContent(title);
  if (dialog === 'limited') expect(button('2초 후 다시 확인')).toBeDisabled();
  expect(button('마치기')).toBeEnabled();
  expect(recovery.onCheck).not.toHaveBeenCalled();
  expect(end.onCheck).not.toHaveBeenCalled();
});

test.each(['closing', 'lost', 'limited', 'unavailable', 'midnight', 'expired'] as const)(
  '종료 %s 상태는 전달된 이전 기록·재생·복구·입력 UI까지 즉시 제거한다', async phase => {
    await render(<ConversationScreen {...props} />);
    await screen.rerender(<ConversationScreen {...props} end={control(phase)} reply={{ phase: 'playing' }}
      transcribing recovery={{ phase: 'thinking', dialog: 'unknown', onCheck: jest.fn() }} />);
    const all = { includeHiddenElements: true };
    expect(screen.queryByTestId('conversation-history', all)).toBeNull();
    expect(screen.queryByText(/내 이야기|직전 답변|도담이가 말해요|글로 옮기는|답변을 확인하지/, all)).toBeNull();
    expect(screen.queryByRole('button', { name: '이야기 마치기', ...all })).toBeNull();
    if (phase === 'midnight') {
      expect(screen.getByText('오전 8시에 다시 만나요.')).toBeVisible();
      expect(within(screen.getByRole('alert')).queryByRole('button')).toBeNull();
      expect(screen.getByText('오전 8시에 다시 만나요.').parent?.parent).toBe(button('홈으로').parent?.parent);
      expect(button('홈으로').parent).toHaveStyle({ flex: 1, alignItems: 'center' });
      await fireEvent.press(button('홈으로'));
      expect(end.onHome).toHaveBeenCalledTimes(1);
    } else if (phase === 'expired') {
      expect(actions()).toEqual(['로그인하기']);
      await fireEvent.press(button('로그인하기'));
      expect(end.onLogin).toHaveBeenCalledTimes(1);
    }
    expect(end.onConfirm).not.toHaveBeenCalled();
    expect(end.onCheck).not.toHaveBeenCalled();
  },
);

test.each([
  ['notFound', '이야기를 찾을 수 없어요'],
  ['unconfirmed', '이야기를 확인할 수 없어요'],
] satisfies [EndControls['phase'], string][])('%s는 대화를 숨기고 홈으로만 이동하며 종료를 재요청하지 않는다', async (phase, title) => {
  const back = jest.spyOn(BackHandler, 'addEventListener');
  await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
  await render(<ConversationScreen {...props} end={control('closing')} />);
  await screen.rerender(<ConversationScreen {...props} phase="checking" end={{ ...control(phase), retryAt: performance.now() + 1500 }} />);
  expect(screen.getByRole('header', { name: title })).toBeVisible();
  expect(actions()).toEqual(['홈으로']);
  expect(screen.queryByTestId('conversation-history', { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(/내 이야기|직전 답변|고마워|마무리|다시 확인|초 후/, { includeHiddenElements: true })).toBeNull();
  expect(back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  await act(() => jest.advanceTimersByTime(3000));
  expect(end.onHome).not.toHaveBeenCalled();
  await fireEvent.press(button('홈으로'));
  expect(end.onHome).toHaveBeenCalledTimes(1);
  expect(props.onHome).not.toHaveBeenCalled();
  expect(end.onCheck).not.toHaveBeenCalled();
  expect(end.onConfirm).not.toHaveBeenCalled();
});

test('유실 시 수동 다시 확인을 누른 뒤에만 같은 종료 확인 중 안내를 표시한다', async () => {
  await render(<ConversationScreen {...props} phase="checking" end={control('unavailable')} />);
  expect(screen.getByText('마쳤는지 확인하지 못했어요')).toBeVisible();
  expect(actions()).toEqual(['다시 확인']);
  await fireEvent.press(button('다시 확인'));
  expect(end.onCheck).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} phase="checking" end={control('lost')} />);
  expect(screen.getByRole('progressbar', { name: '마쳤는지 확인하고 있어요' })).toBeBusy();
  expect(screen.queryByText(/고마워/)).toBeNull();
});

test.each(['starting', 'restoring', 'checking'] as const)('%s 2초 이후와 장기 대기에도 안내 외 터치·접근성 대상이나 예약 공간이 없다', async phase => {
  const hidden = { includeHiddenElements: true };
  await render(<ConversationScreen {...props} phase={phase} checkingStart={phase === 'checking'} />);
  const panel = screen.getByTestId('conversation-panel');
  const notice = within(panel).getByRole('progressbar');
  for (const ms of [1999, 1, 30000]) {
    await act(() => jest.advanceTimersByTime(ms));
    expect(screen.queryByRole('button', hidden)).toBeNull();
    expect(screen.queryByText('홈으로', hidden)).toBeNull();
    expect(screen.queryByLabelText('홈으로', hidden)).toBeNull();
    expect(notice.parent).toBe(panel);
    expect(notice).toHaveStyle({ flex: 1, justifyContent: 'center' });
    expect(notice).toBeBusy();
  }
  expect(props.onHome).not.toHaveBeenCalled();
  expect(end.onOpen).not.toHaveBeenCalled();
});

test.each([1, 1.5])('배율 %s에서 자정 안내 아래 홈 버튼을 즉시 제공한다', async fontScale => {
  await act(() => Dimensions.set({ window: { ...original, width: 1280, height: 800, fontScale } }));
  await render(<ConversationScreen {...props} phase="checking" end={control('midnight')} />);
  const home = button('홈으로');
  expect(home).toHaveStyle({ minWidth: 126, minHeight: 48, marginTop: 24 });
  expect(home.parent?.parent).toBe(screen.getByRole('alert').parent);
  expect(actions()).toEqual(['홈으로']);
});

test.each([
  ['limited', '요청이 많아요'],
  ['unavailable', '마쳤는지 확인하지 못했어요'],
] satisfies [EndControls['phase'], string][])('%s의 재확인 기한과 안내를 구분하고 해제 시 자동 확인하지 않는다', async (phase, title) => {
  await render(<EndFeedback end={{ ...end, phase, retryAt: performance.now() + 1100 }} />);
  expect(screen.getByRole('header')).toHaveTextContent(title);
  expect(button('2초 후 다시 확인')).toBeDisabled();
  await act(() => jest.advanceTimersByTime(1099));
  await fireEvent.press(button('1초 후 다시 확인'));
  await act(() => jest.advanceTimersByTime(1));
  expect(end.onCheck).not.toHaveBeenCalled();
  expect(screen.getByRole('header')).toHaveTextContent(title);
  await fireEvent.press(button('다시 확인'));
  expect(end.onCheck).toHaveBeenCalledTimes(1);
  expect(end.onConfirm).not.toHaveBeenCalled();
});

test.each([undefined, NaN, Infinity, -1])('종료 확인 기한 %s에는 임의의 초를 넣지 않는다', async retryAt => {
  await render(<EndFeedback end={{ ...end, phase: 'limited', retryAt }} />);
  expect(button('다시 확인')).toBeEnabled();
  expect(screen.queryByText(/초 후/)).toBeNull();
});

test.each(['error', 'timeout'])('작별 표시 %s에도 완료를 한 번만 전달하고 늦은 표시로 재생하지 않는다', async reason => {
  const complete = jest.fn();
  const hidden = { includeHiddenElements: true };
  await render(<ConversationScreen {...props} reduceMotion={false}
    end={{ ...control('closing'), onFarewellEnd: complete }} />);
  const image = screen.getByTestId('character-motion-farewell', hidden);
  const late = image.props.onDisplay;
  if (reason === 'error') await fireEvent(image, 'error');
  else await act(() => jest.advanceTimersByTime(5000));
  expect(complete).toHaveBeenCalledTimes(1);
  await act(() => { late(); jest.advanceTimersByTime(10000); });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('character-motion-farewell', hidden)).toBeNull();
  expect(screen.queryByText('내 이야기', hidden)).toBeNull();
  expect(end.onHome).not.toHaveBeenCalled();
});

test.each([true, undefined])('작별 표시 도중 자정이면 즉시 정적 자세로 바꾸고 늦은 이벤트를 버린다 (foreground=%s)', async foreground => {
  const complete = jest.fn();
  const hidden = { includeHiddenElements: true };
  const view = (controls: EndControls) =>
    <ConversationScreen {...props} phase="checking" reduceMotion={false} foreground={foreground} end={controls} />;
  await render(view({ ...control('closing'), onFarewellEnd: complete }));
  const image = screen.getByTestId('character-motion-farewell', hidden);
  const { onDisplay, onError } = image.props;
  await fireEvent(image, 'display');
  await act(() => jest.advanceTimersByTime(500));
  await screen.rerender(view(control('midnight')));
  expect(screen.queryByTestId('character-motion-farewell', hidden)).toBeNull();
  expect(screen.getByTestId('character-motion-neutral', hidden)).toBeOnTheScreen();
  await act(() => { onDisplay(); onError(); jest.advanceTimersByTime(10000); });
  expect(complete).not.toHaveBeenCalled();
  expect(end.onHome).not.toHaveBeenCalled();
  expect(screen.getByText('오늘 이야기는 여기까지예요')).toBeVisible();
  expect(button('홈으로')).toBeEnabled();
});

import { expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions, Platform } from 'react-native';

import { ConversationScreen, type ConversationScreenProps } from '../ConversationScreen';
import type { VoiceControls } from '../voiceTypes';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const props: ConversationScreenProps = {
  phase: 'active', greeting: '별이야, 오늘 만나서 반가워!', processing: false, messages: [],
  onRetry: jest.fn(), onHome: jest.fn(), reduceMotion: true,
};

function controls(phase: VoiceControls['phase'] = 'idle', dialog?: VoiceControls['dialog']): VoiceControls {
  return { phase, dialog, onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() };
}

const button = (name: string) => screen.getByRole('button', { name });

test.each([1, 1.5])('배율 %s에서 대기·녹음·전송 중 같은 위치를 사용하고 실제 녹음 중에만 안내한다', async fontScale => {
  const original = Dimensions.get('window');
  try {
    await act(() => Dimensions.set({ window: { ...original, width: 1280, height: 800, fontScale } }));
    const user = userEvent.setup();
    const voice = controls();
    const size = { width: 234, height: 124, borderRadius: 43 };
    await render(<ConversationScreen {...props} voice={voice} />);
    const history = screen.getByTestId('conversation-history');
    expect(button('눌러서 말하기')).toHaveStyle({ ...size, backgroundColor: '#90C775' });
    await user.press(button('눌러서 말하기'));
    expect(voice.onPress).toHaveBeenCalledTimes(1);
    await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'preparing' }} />);
    expect(button('준비 중')).toBeDisabled();
    expect(screen.queryByText(/듣고 있어/, { includeHiddenElements: true })).toBeNull();
    await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'recording' }} />);
    expect(screen.getByText('듣고 있어! 천천히 말해 줘.')).toBeVisible();
    expect(screen.getByText('다 말했으면 눌러 줘!')).toBeVisible();
    expect(button('멈추고 보내기')).toHaveStyle(size);
    expect(screen.getByTestId('conversation-stop', { includeHiddenElements: true })).toHaveStyle({
      width: 29, height: 29, borderRadius: 6, backgroundColor: '#386526',
    });
    expect(screen.getByTestId('character-motion-neutral', { includeHiddenElements: true })).toBeOnTheScreen();
    await user.press(button('멈추고 보내기'));
    expect(voice.onPress).toHaveBeenCalledTimes(2);
    await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'sending' }} />);
    expect(button('보내는 중')).toHaveStyle({ ...size, backgroundColor: '#CAD7BD' });
    expect(button('보내는 중')).toBeDisabled();
    expect(screen.getByText('네 이야기를 보내고 있어!')).toBeVisible();
    expect(screen.queryByText(/다 말했으면/)).toBeNull();
    expect(button('이야기 마치기')).toBeDisabled();
    expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('conversation-history')).toBe(history);
    expect(within(history).getByLabelText('도담이, ' + props.greeting)).toBeVisible();
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test('자동 정지 직전 시작한 터치가 끝나도 전송하지 않고 새 보내기 탭만 받는다', async () => {
  const voice = controls('recording');
  await render(<ConversationScreen {...props} voice={voice} />);
  const recording = button('멈추고 보내기');
  await fireEvent(recording, 'pressIn');
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'stopping' }} />);
  expect(button('준비 중')).toBeDisabled();
  expect(screen.getAllByText(props.greeting!, { includeHiddenElements: true })).toHaveLength(1);
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} />);
  expect(screen.getByText('녹음이 끝났어!')).toBeVisible();
  expect(screen.getByText('보내기 버튼을 눌러 줘.')).toBeVisible();
  expect(recording).not.toBeOnTheScreen();
  expect(button('보내기')).toBeEnabled();
  await fireEvent.press(recording);
  expect(voice.onPress).not.toHaveBeenCalled();
  await userEvent.setup().press(button('보내기'));
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test('처리 중·복구 대기·차단·계정 확인은 새 녹음과 전송을 허용하지 않는다', async () => {
  const voice = controls('pending');
  await render(<ConversationScreen {...props} voice={voice} />);
  expect(button('확인 안 됨')).toBeDisabled();
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'blocked' }} />);
  expect(button('눌러서 말하기')).toBeDisabled();
  await screen.rerender(<ConversationScreen {...props} processing voice={{ ...voice, phase: 'ready' }} />);
  expect(button('생각하는 중')).toBeDisabled();
  expect(screen.getByText('이전 이야기의 답을 기다리고 있어요.')).toBeVisible();
  await screen.rerender(<ConversationScreen {...props} phase="checking" voice={controls('ready', 'permission')} />);
  expect(screen.queryByRole('button', { includeHiddenElements: true })).toBeNull();
  expect(voice.onPress).not.toHaveBeenCalled();
});

test.each([
  ['permission', '마이크를 사용해도 될까요?', '계속'],
  ['settings', '마이크가 꺼져 있어요', '설정 열기'],
] satisfies [VoiceControls['dialog'], string, string][])('%s 선택창은 배경을 잠그고 사용자가 고른 동작만 전달한다', async (dialog, title, action) => {
  const voice = controls('idle', dialog);
  const user = userEvent.setup();
  await render(<ConversationScreen {...props} voice={voice} />);
  expect(screen.getByRole('header', { name: title })).toBeVisible();
  expect(screen.queryByRole('button', { name: '홈으로' })).toBeNull();
  expect(screen.queryByRole('button', { name: '눌러서 말하기' })).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  await user.press(button('다음에'));
  expect(voice.onDismiss).toHaveBeenCalledTimes(1);
  expect(voice.onConfirm).not.toHaveBeenCalled();
  await user.press(button(action));
  expect(voice.onConfirm).toHaveBeenCalledTimes(1);
  expect(voice.onPress).not.toHaveBeenCalled();
});

test.each([
  ['denied', '마이크가 꺼져 있어요', '말하려면 마이크를 허용해 주세요.'],
  ['recordingError', '녹음하지 못했어요', '마이크를 눌러 다시 말해 주세요.'],
  ['format', '녹음하지 못했어요', '마이크를 눌러 다시 말해 주세요.'],
  ['tooLong', '이야기가 너무 길어요', '조금씩 나눠서 말해 주세요.'],
  ['tooLarge', '녹음 파일이 너무 커요', '조금 짧게 다시 말해 주세요.'],
  ['network', '인터넷 연결을 확인해 주세요.', '잠시 후 다시 시도해 주세요.'],
  ['limited', '요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.'],
] satisfies [VoiceControls['dialog'], string, string][])('%s 안내에서 확인만 가능하며 직접 녹음하거나 보내지 않는다', async (dialog, title, description) => {
  const voice = controls('idle', dialog);
  await render(<ConversationScreen {...props} voice={voice} />);
  expect(screen.getByText(title)).toBeVisible();
  expect(screen.getByText(description)).toBeVisible();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await userEvent.setup().press(button('확인'));
  expect(voice.onConfirm).toHaveBeenCalledTimes(1);
  expect(voice.onPress).not.toHaveBeenCalled();
});

test('첫 허용 뒤 입력 대기로 돌아올 때 초점 복원은 한 번만 하며 뒤로 가기는 팝업만 닫는다', async () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const onHome = jest.fn();
  const voice = controls('idle');
  try {
    await render(<ConversationScreen {...props} onHome={onHome} voice={voice} />);
    await act(() => jest.advanceTimersByTime(32));
    focus.mockClear();
    await screen.rerender(<ConversationScreen {...props} onHome={onHome} voice={{ ...voice, dialog: 'permission' }} />);
    await act(() => jest.advanceTimersByTime(32));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
    expect(voice.onDismiss).toHaveBeenCalledTimes(1);
    expect(onHome).not.toHaveBeenCalled();
    await screen.rerender(<ConversationScreen {...props} onHome={onHome} voice={{ ...voice, phase: 'preparing' }} />);
    await act(() => jest.advanceTimersByTime(32));
    expect(focus).toHaveBeenCalledTimes(1);
    await screen.rerender(<ConversationScreen {...props} onHome={onHome} voice={voice} />);
    await act(() => jest.advanceTimersByTime(32));
    expect(focus).toHaveBeenCalledTimes(2);
    expect(button('눌러서 말하기')).toBeEnabled();
    expect(voice.onPress).not.toHaveBeenCalled();
  } finally { focus.mockRestore(); back.mockRestore(); jest.useRealTimers(); }
});

test('유효한 제한 기한에만 남은 초를 표시하고 해제 시 자동 전송하지 않는다', async () => {
  jest.useFakeTimers();
  try {
    const voice = controls('ready');
    await render(<ConversationScreen {...props} voice={{ ...voice, retryAt: performance.now() + 1500 }} />);
    expect(button('2초 후 가능')).toBeDisabled();
    expect(screen.queryByText('보내기 버튼을 눌러 줘.')).toBeNull();
    await act(() => jest.advanceTimersByTime(500));
    expect(button('1초 후 가능')).toBeDisabled();
    await act(() => jest.advanceTimersByTime(1000));
    expect(button('보내기')).toBeEnabled();
    expect(screen.getByText('보내기 버튼을 눌러 줘.')).toBeVisible();
    await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, retryAt: NaN }} />);
    expect(button('보내기')).toBeEnabled();
    expect(voice.onPress).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

test('iOS에서 같은 녹음·전송 상태를 다시 그려도 한 번씩만 알리고 대화 원문은 읽지 않는다', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockClear();
  try {
    await render(<ConversationScreen {...props} voice={controls()} />);
    for (const phase of ['preparing', 'recording', 'recording', 'stopping', 'sending', 'sending'] as const) {
      await screen.rerender(<ConversationScreen {...props} voice={controls(phase)} />);
    }
    expect(announce.mock.calls.map(call => call[0])).toEqual(['멈추고 보내기', '보내는 중']);
  } finally { announce.mockRestore(); }
});

test('CSRF 거절 뒤 확인은 안내만 닫고 기존 녹음은 보내기를 눌러야 다시 전송한다', async () => {
  const voice = controls('ready', 'sendError');
  const user = userEvent.setup();
  await render(<ConversationScreen {...props} voice={voice} />);
  expect(screen.getByText('이야기를 보내지 못했어요')).toBeVisible();
  expect(screen.getByText('보내기 버튼을 다시 눌러 주세요.')).toBeVisible();
  expect(screen.queryByText(/다시 말해/)).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await user.press(button('확인'));
  expect(voice.onConfirm).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, dialog: undefined }} />);
  expect(voice.onPress).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '눌러서 말하기' })).toBeNull();
  await user.press(button('보내기'));
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test('전송 후 응답을 잃은 경우 확인창을 닫아도 녹음이나 보내기를 허용하지 않는다', async () => {
  const voice = controls('pending', 'network');
  await render(<ConversationScreen {...props} voice={voice} />);
  expect(screen.getByText('도착했는지 확인하지 못했어요')).toBeVisible();
  expect(screen.queryByText(/다시 시도/)).toBeNull();
  await userEvent.setup().press(button('확인'));
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, dialog: undefined }} />);
  expect(button('확인 안 됨')).toBeDisabled();
  expect(voice.onPress).not.toHaveBeenCalled();
});

test('확대 시 설정 팝업과 대화 목록을 분리하고 보호 전환 시 대기하던 초점 이동을 취소한다', async () => {
  const original = Dimensions.get('window');
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  try {
    await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
    await render(<ConversationScreen {...props} voice={controls('idle', 'settings')} />);
    await act(() => jest.advanceTimersByTime(32));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('header', { name: '오늘의 이야기' })).toBeNull();
    expect(button('설정 열기')).toHaveStyle({ minHeight: 64 });
    expect(button('다음에')).toHaveStyle({ minHeight: 64 });
    await screen.rerender(<ConversationScreen {...props} voice={controls()} />);
    await screen.rerender(<ConversationScreen {...props} phase="checking" />);
    await act(() => jest.advanceTimersByTime(32));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(props.greeting!, { includeHiddenElements: true })).toBeNull();
  } finally {
    focus.mockRestore();
    jest.useRealTimers();
    await act(() => Dimensions.set({ window: original }));
  }
});

test.each(['processing', 'uncertain', undefined] as const)('pending 구분값 %s에 따라 접수 여부를 구분하고 자동 조회하지 않는다', async pendingKind => {
  const voice = { ...controls('pending'), pendingKind };
  const onRetry = jest.fn();
  await render(<ConversationScreen {...props} voice={voice} onRetry={onRetry} />);
  const accepted = pendingKind === 'processing';
  const status = button(accepted ? '생각하는 중' : '확인 안 됨');
  expect(status).toBeDisabled();
  if (accepted) expect(status).toBeBusy();
  else expect(status).not.toBeBusy();
  expect(screen.getByText(accepted ? '잠깐만, 네 이야기를 생각하고 있어.' : '도착했는지 확인하지 못했어요')).toBeVisible();
  expect(screen.queryByText(/확인하고 있어|확인하는 중|다시 확인/)).toBeNull();
  await fireEvent.press(status);
  expect(onRetry).not.toHaveBeenCalled();
  expect(voice.onPress).not.toHaveBeenCalled();
});

test('녹음 중에만 듣고 전송과 처리 대기는 같은 생각 자세로 연결한다', async () => {
  const pose = (clip: string) => screen.getByTestId('character-motion-' + clip, { includeHiddenElements: true });
  const show = (phase: VoiceControls['phase'], foreground = true) => (
    <ConversationScreen {...props} reduceMotion={false} voice={controls(phase)} foreground={foreground} />
  );
  await render(show('preparing'));
  expect(pose('neutral')).toBeOnTheScreen();
  await screen.rerender(show('recording'));
  expect(pose('listening-enter')).toHaveProp('autoplay', true);
  await screen.rerender(show('stopping'));
  expect(pose('neutral')).toBeOnTheScreen();
  await screen.rerender(show('ready'));
  expect(pose('neutral')).toBeOnTheScreen();
  await screen.rerender(show('sending'));
  const pending = pose('thinking-enter');
  await screen.rerender(<ConversationScreen {...props} reduceMotion={false} processing />);
  expect(pose('thinking-enter')).toBe(pending);
  await screen.rerender(show('sending', false));
  expect(pose('neutral')).toBeOnTheScreen();
  await screen.rerender(show('idle'));
  expect(pose('neutral')).toBeOnTheScreen();
});

test('버퍼링과 다음 답변에도 같은 스피커를 재사용하고 재생 중에는 이전 마이크 입력을 폐기한다', async () => {
  const voice = controls();
  const hidden = { includeHiddenElements: true };
  const view = (phase: 'playing' | 'loading' | 'done') =>
    <ConversationScreen {...props} voice={voice} reply={{ phase }} />;
  await render(view('playing'));
  const speaker = screen.getByTestId('reply-playing', hidden);
  for (const phase of ['loading', 'done'] as const) {
    await screen.rerender(view(phase));
    expect(speaker).toBeOnTheScreen();
    expect(speaker).not.toBeVisible();
    expect(screen.queryByTestId('reply-playing', hidden)).toBeNull();
    expect(screen.queryByLabelText('도담이가 말해요', hidden)).toBeNull();
    const previous = button(phase === 'done' ? '눌러서 말하기' : '준비 중');
    await fireEvent(previous, 'pressIn');
    await screen.rerender(view('playing'));
    expect(screen.getByTestId('reply-playing', hidden)).toBe(speaker);
    expect(speaker).toBeVisible();
    expect(screen.getAllByLabelText('도담이가 말해요')).toHaveLength(1);
    expect(button('도담이가 말해요')).toBeDisabled();
    expect(screen.queryByTestId('conversation-mic-icon', hidden)).toBeNull();
    expect(previous).not.toBeOnTheScreen();
    await fireEvent.press(previous);
    expect(voice.onPress).not.toHaveBeenCalled();
  }
  await screen.rerender(view('done'));
  await fireEvent.press(button('눌러서 말하기'));
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test('녹음·전송·생각하기를 거친 준비 중에도 미리 그려 둔 마이크를 사용하고 재생 때는 제거한다', async () => {
  const hidden = { includeHiddenElements: true };
  const voice = controls();
  const view = (phase: VoiceControls['phase'], processing = false) =>
    <ConversationScreen {...props} voice={{ ...voice, phase }} processing={processing} />;
  await render(view('idle'));
  const mic = screen.getByTestId('conversation-mic-icon', hidden);
  for (const state of [view('recording'), view('sending'), view('pending', true)]) {
    await screen.rerender(state);
    expect(mic).toBeOnTheScreen();
    expect(mic).not.toBeVisible();
    expect(mic).toHaveStyle({ position: 'absolute', opacity: 0 });
    expect(mic).toHaveProp('accessible', false);
    expect(mic).toHaveProp('pointerEvents', 'none');
    expect(screen.queryByTestId('conversation-mic-icon', hidden)).toBeNull();
  }
  await screen.rerender(<ConversationScreen {...props} voice={voice} reply={{ phase: 'loading' }} />);
  expect(screen.getByTestId('conversation-mic-icon', hidden)).toBe(mic);
  expect(mic).toBeVisible();
  expect(mic).toHaveProp('tintColor', '#72695B');
  expect(button('준비 중')).toBeDisabled();
  await fireEvent.press(button('준비 중'));
  await screen.rerender(<ConversationScreen {...props} voice={voice} reply={{ phase: 'playing' }} />);
  expect(mic).not.toBeOnTheScreen();
  expect(button('도담이가 말해요')).toBeDisabled();
  expect(voice.onPress).not.toHaveBeenCalled();
});

test('Android 준비 중에는 원본 마이크를, 입력 가능할 때는 미리 그린 녹색만 표시한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const hidden = { includeHiddenElements: true };
    const view = (phase: VoiceControls['phase']) => <ConversationScreen {...props} voice={controls(phase)} />;
    const icon = () => screen.getByTestId('conversation-mic-icon', hidden);
    await render(view('idle'));
    const green = icon();
    expect(green.props.tintColor).toBeUndefined();
    await screen.rerender(view('preparing'));
    const original = icon();
    expect(original).not.toBe(green);
    expect(original.props.tintColor).toBeUndefined();
    expect(original).toBeVisible();
    expect(green).not.toBeVisible();
    expect(green.props.tintColor).toBeUndefined();
    expect(button('준비 중')).toBeDisabled();
    for (const phase of ['recording', 'sending'] as const) {
      await screen.rerender(view(phase));
      expect(screen.queryByTestId('conversation-mic-icon', hidden)).toBeNull();
      for (const image of [green, original]) {
        expect(image).toHaveStyle({ position: 'absolute', opacity: 0 });
        expect(image).toHaveProp('accessible', false);
        expect(image).toHaveProp('pointerEvents', 'none');
      }
    }
    await screen.rerender(view('preparing'));
    expect(icon()).toBe(original);
    await screen.rerender(view('idle'));
    expect(icon()).toBe(green);
    expect(original).not.toBeVisible();
    expect(button('눌러서 말하기')).toBeEnabled();
  } finally { jest.restoreAllMocks(); }
});

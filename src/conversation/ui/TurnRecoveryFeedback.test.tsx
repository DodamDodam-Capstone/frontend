import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions, Platform } from 'react-native';

import { ConversationScreen, type ConversationScreenProps } from '../ConversationScreen';
import type { TurnRecoveryView } from '../voiceTypes';

const original = Dimensions.get('window');
const props: ConversationScreenProps = {
  phase: 'active', processing: false, messages: [{ id: '1', role: 'child', text: '이미 받은 말' }],
  onHome: jest.fn(), onRetry: jest.fn(), reduceMotion: true,
};
const onCheck = jest.fn<() => void>();
const checking: TurnRecoveryView = { phase: 'checking', onCheck };
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => Dimensions.set({ window: original }));
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  ['checking', '네 이야기가 도착했는지 확인하고 있어.', '확인하는 중'],
  ['thinking', '잠깐만, 네 이야기를 생각하고 있어.', '생각하는 중'],
  ['resuming', '조금만 기다려 줘. 답을 생각하고 있어.', '생각하는 중'],
] satisfies [TurnRecoveryView['phase'], string, string][])('%s 중에는 인사·이전 음성·녹음보다 현재 조회 상태를 우선하고 중복 낭독하지 않는다', async (phase, line, label) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const voice = { phase: 'ready', onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() } as const;
  const view = <ConversationScreen {...props} processing={phase !== 'checking'} voice={voice} recovery={{ phase, onCheck }}
    reply={{ phase: 'playing' }} greeting="첫 인사" />;
  await render(view);
  expect(screen.getByText(line)).toBeVisible();
  expect(screen.getAllByText('이미 받은 말', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getAllByText('첫 인사', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getByTestId('character-motion-neutral', { includeHiddenElements: true })).toBeOnTheScreen();
  expect(button(label)).toBeBusy();
  expect(button(label)).toBeDisabled();
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  expect(button('이야기 마치기')).toBeDisabled();
  expect(screen.queryByLabelText('도담이가 말해요')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('conversation-mic-icon', { includeHiddenElements: true })).not.toBeOnTheScreen();
  const notice = '이전 이야기의 답을 기다리고 있어요.';
  if (phase === 'resuming') {
    expect(screen.getByText(notice)).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(button(label)).toHaveProp('accessibilityLiveRegion', 'none');
  } else {
    expect(screen.queryByText(notice)).not.toBeOnTheScreen();
    expect(button(label)).toHaveProp('accessibilityLiveRegion', 'polite');
  }
  await fireEvent.press(button(label));
  await screen.rerender(<ConversationScreen {...props} recovery={{ phase, onCheck }} />);
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledTimes(1);
  expect(voice.onPress).not.toHaveBeenCalled();
  expect(onCheck).not.toHaveBeenCalled();
});

test.each([
  ['network', '도착했는지 확인하지 못했어요', '인터넷 연결을 확인해 주세요.'],
  ['unknown', '답변을 확인하지 못했어요', '잠시 후 다시 확인해 주세요.'],
] satisfies [TurnRecoveryView['dialog'], string, string][])('%s 안내는 150%%에서 배경을 가리고 조회만 다시 요청한 다음 초점을 복원한다', async (dialog, title, detail) => {
  await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 820, fontScale: 1.5 } }));
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);
  const user = userEvent.setup();
  await render(<ConversationScreen {...props} recovery={checking} />);
  await act(() => jest.advanceTimersByTime(32));
  const target = focus.mock.calls[0][0];
  focus.mockClear();
  await screen.rerender(<ConversationScreen {...props} recovery={{ ...checking, dialog }} />);
  await act(() => jest.advanceTimersByTime(32));
  expect(focus).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header')).toHaveTextContent(title);
  expect(screen.getByText(detail)).toBeVisible();
  expect(screen.queryByText('이미 받은 말')).not.toBeOnTheScreen();
  expect(screen.getAllByRole('button').map(b => b.props.accessibilityLabel)).toEqual(['다시 확인', '홈으로']);
  expect(button('다시 확인')).toHaveStyle({ minHeight: 64 });
  await user.press(button('다시 확인'));
  expect(onCheck).toHaveBeenCalledTimes(1);
  expect(props.onRetry).not.toHaveBeenCalled();
  expect(props.onHome).not.toHaveBeenCalled();
  await screen.rerender(<ConversationScreen {...props} recovery={checking} />);
  await act(() => jest.advanceTimersByTime(32));
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus.mock.calls[1][0] === target).toBe(true);
});

test.each(['thinking', 'resuming'] as const)('%s에서 통신이 끊겨도 접수된 이야기의 도착 여부를 다시 묻지 않는다', async phase => {
  await render(<ConversationScreen {...props} recovery={{ phase, dialog: 'network', onCheck }} />);
  expect(screen.getByRole('header')).toHaveTextContent('답변을 확인하지 못했어요');
  expect(screen.getByText('인터넷 연결을 확인해 주세요.')).toBeVisible();
  expect(screen.queryByText(/도착했는지/)).not.toBeOnTheScreen();
});

test('조회 제한은 마지막 1ms까지 확인만 잠그고 해제 뒤 수동으로만 재시도한다', async () => {
  const recovery = { ...checking, dialog: 'limited', retryAt: performance.now() + 1500 } as const;
  await render(<ConversationScreen {...props} recovery={recovery} />);
  expect(screen.getByRole('header')).toHaveTextContent('요청이 많아요');
  expect(screen.getByText('잠시 기다린 뒤 다시 확인해 주세요.')).toBeVisible();
  expect(button('2초 후 다시 확인')).toBeDisabled();
  expect(button('홈으로')).toBeEnabled();
  await act(() => jest.advanceTimersByTime(1499));
  await fireEvent.press(button('1초 후 다시 확인'));
  expect(onCheck).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTime(1));
  expect(button('다시 확인')).toBeEnabled();
  expect(onCheck).not.toHaveBeenCalled();
  await userEvent.setup().press(button('다시 확인'));
  expect(onCheck).toHaveBeenCalledTimes(1);
});

test.each([undefined, NaN, Infinity, -1, 0])('기한 %s에는 예시 초를 넣지 않고 홈으로 돌아갈 수 있다', async retryAt => {
  await render(<ConversationScreen {...props} recovery={{ ...checking, dialog: 'limited', retryAt }} />);
  expect(screen.queryByText(/초 후/)).not.toBeOnTheScreen();
  expect(button('다시 확인')).toBeEnabled();
  await userEvent.setup().press(button('홈으로'));
  expect(props.onHome).toHaveBeenCalledTimes(1);
  expect(onCheck).not.toHaveBeenCalled();
});

test('처리 중 복귀에서 제한 팝업의 Android 뒤로는 홈으로 이동하고 계정 확인 시 조회 UI를 제거한다', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const recovery = { phase: 'resuming', onCheck, dialog: 'limited', retryAt: performance.now() + 5000 } as const;
  await render(<ConversationScreen {...props} processing recovery={recovery} />);
  expect(back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  expect(props.onHome).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} processing recovery={recovery} phase="checking" />);
  expect(screen.queryByRole('button', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByText('이미 받은 말', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await act(() => jest.advanceTimersByTime(6000));
  expect(onCheck).not.toHaveBeenCalled();
});

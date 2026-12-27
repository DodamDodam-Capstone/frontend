import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions, Platform } from 'react-native';

import { ConversationScreen, type ConversationScreenProps } from '../ConversationScreen';

const props: ConversationScreenProps = {
  phase: 'active', serviceDate: '2026-08-05', processing: false, messages: [],
  onHome: jest.fn(), onRetry: jest.fn(), reduceMotion: true, onDismissReply: jest.fn(),
};
const notice = '지금은 소리를 들을 수 없어. 글로 읽어 줘.';
const original = Dimensions.get('window');
const resize = (width: number, height: number, fontScale: number) => act(() => {
  Dimensions.set({ window: { ...original, width, height, fontScale } });
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => Dimensions.set({ window: original }));
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each(['failed', 'timeout'] as const)('%s 팝업은 동작 지시를 빼고 닫은 뒤 제목으로 초점을 한 번 복원한다', async failure => {
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);
  const dismiss = jest.fn();
  await render(<ConversationScreen {...props} />);
  await act(() => { jest.advanceTimersByTime(32); });
  const [title] = focus.mock.calls[0];
  const heading = failure === 'failed' ? '답을 만들지 못했어요' : '답변 시간이 지났어요';
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done', failure }} onDismissReply={dismiss} />);
  await act(() => { jest.advanceTimersByTime(32); });
  expect(screen.getByRole('alert', { name: heading })).toBeVisible();
  expect(screen.queryByText(/마이크|다시 말/)).not.toBeOnTheScreen();
  expect(screen.queryByRole('header')).not.toBeOnTheScreen();
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
  focus.mockClear();
  await userEvent.setup().press(screen.getByRole('button', { name: '확인' }));
  expect(dismiss).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done' }} />);
  await act(() => { jest.advanceTimersByTime(32); });
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus.mock.calls[0][1]).toBe('focus');
  expect(focus.mock.calls[0][0] === title).toBe(true);
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
});

test('잘 듣지 못한 경우에는 활성화되지 않은 마이크 사용을 요청하지 않는다', async () => {
  await render(<ConversationScreen {...props} reply={{ phase: 'done', failure: 'noSpeech' }} />);
  expect(screen.getAllByText('잘 못 들었어.')).toHaveLength(1);
  expect(screen.queryByText(/마이크|다시 말/, { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith('잘 못 들었어.', { queue: true });
});

test.each(['failed', 'timeout'] as const)('%s 안내 확인 후 새로 누를 때만 다시 녹음한다', async failure => {
  const voice = { phase: 'idle', onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() } as const;
  const user = userEvent.setup();
  await render(<ConversationScreen {...props} voice={voice} reply={{ phase: 'done', failure }} />);
  expect(screen.getByRole('alert')).toHaveTextContent(failure === 'timeout' ? '답변 시간이 지났어요' : '답을 만들지 못했어요');
  expect(screen.getByText('마이크를 눌러 다시 말해 주세요.')).toBeVisible();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await user.press(screen.getByRole('button', { name: '확인' }));
  expect(props.onDismissReply).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, rerecord: true }} />);
  expect(screen.getByText('다시 한번 말해 줄래?')).toBeVisible();
  expect(screen.getByText('마이크를 눌러 다시 말해 줘.')).toBeVisible();
  expect(voice.onPress).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: '다시 말하기' }));
  expect(voice.onPress).toHaveBeenCalledTimes(1);
});

test('무음이 확정되면 팝업 없이 다시 말하기를 제공하고 이전 답변은 반복하지 않는다', async () => {
  const voice = { phase: 'idle', rerecord: true, onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() } as const;
  await render(<ConversationScreen {...props} voice={voice} latestReply="이전 답변" reply={{ phase: 'done', failure: 'noSpeech' }} />);
  expect(screen.getByText('잘 못 들었어. 다시 말해 줄래?')).toBeVisible();
  expect(screen.queryByText('이전 답변', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '다시 말하기' })).toBeEnabled();
  expect(screen.getByText('마이크를 눌러 다시 말해 줘.')).toBeVisible();
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledTimes(1);
  expect(voice.onPress).not.toHaveBeenCalled();
});

test.each([1, 1.5])('글자 배율 %s에서 재생 중 표시만 스피커와 한 개의 접근성 이름으로 바뀐다', async fontScale => {
  await resize(1280, 800, fontScale);
  const name = '도담이가 말해요';
  await render(<ConversationScreen {...props} reply={{ phase: 'playing' }} />);
  const control = screen.getByRole('button', { name, busy: true });
  expect(control).toBeDisabled();
  expect(control).toHaveProp('accessibilityLabel', name);
  expect(screen.getAllByLabelText(name)).toHaveLength(1);
  const words = screen.getByText(name, { includeHiddenElements: true });
  expect(words).toHaveProp('children', fontScale === 1 ? name : '도담이가\n말해요');
  if (fontScale === 1) expect(control).toHaveStyle({ width: 128, minHeight: 128 });
  expect(screen.getByTestId('reply-playing', { includeHiddenElements: true })).toHaveProp('accessible', false);
  expect(screen.queryByTestId('conversation-mic-icon', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await screen.rerender(<ConversationScreen {...props} processing />);
  expect(screen.getByRole('button', { name: '생각하는 중', busy: true })).toBeDisabled();
  expect(screen.queryByTestId('reply-playing', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done' }} />);
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  expect(screen.queryByLabelText(name)).not.toBeOnTheScreen();
});

test.each([[1180, 820], [1280, 800]])('%d×%d 글자 150%%에서 재생 중 낭독을 끼워 넣지 않고 안내는 한 번만 알린다', async (width, height) => {
  await resize(width, height, 1.5);
  const announce = jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions);
  await render(<ConversationScreen {...props} reply={{ phase: 'loading' }} />);
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'playing' }} />);
  expect(screen.getByRole('button', { name: '도담이가 말해요', busy: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: '홈으로' })).toBeEnabled();
  expect(announce).not.toHaveBeenCalled();
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done', notice }} />);
  expect(screen.getByText(notice)).toBeVisible();
  expect(screen.getByText(notice)).not.toHaveProp('numberOfLines');
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  await resize(width, height, 1);
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done', notice }} />);
  await resize(width, height, 1.5);
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(notice, { queue: true });
  await screen.rerender(<ConversationScreen {...props} reply={{ phase: 'done', failure: 'failed' }} />);
  expect(screen.getByRole('alert', { name: '답을 만들지 못했어요' })).toBeVisible();
  expect(screen.getByRole('button', { name: '확인' })).toBeEnabled();
  expect(announce).toHaveBeenCalledTimes(1);
});

test('Android 상태 안내는 live region으로만 전달한다', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await render(<ConversationScreen {...props} reply={{ phase: 'done', notice }} />);
  expect(screen.getByText(notice)).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
});

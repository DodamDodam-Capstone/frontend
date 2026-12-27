import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions } from 'react-native';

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

test.each(['홈으로', '이야기 마치기'])('%s로 확인창을 열었다 취소하면 녹음은 보내기 대기, 초점은 이전 버튼으로 돌아온다', async name => {
  await act(() => Dimensions.set({ window: { ...original, width: 1280, height: 800, fontScale: 1 } }));
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);
  await render(<ConversationScreen {...props} voice={{ ...voice, phase: 'recording' }} />);
  await frame();
  focus.mockClear();
  expect(button('이야기 마치기')).toHaveStyle({ backgroundColor: '#FFF0D2', width: 100, minHeight: 100 });
  await fireEvent.press(button(name));
  expect(end.onOpen).toHaveBeenCalledTimes(1);
  expect(props.onHome).not.toHaveBeenCalled();
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} end={control('confirm')} />);
  await frame();
  expect(screen.getByRole('header')).toHaveTextContent('이야기를 마칠까?');
  expect(screen.getByText('마치면 홈으로 돌아가요.')).toBeVisible();
  expect(actions()).toEqual(['계속 이야기하기', '마치고 홈으로']);
  expect(screen.queryByText('내 이야기')).toBeNull();
  expect(screen.getByTestId('conversation-history', { includeHiddenElements: true })).toHaveProp('scrollEnabled', false);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(end.onConfirm).not.toHaveBeenCalled();
  await fireEvent.press(button('계속 이야기하기'));
  expect(end.onCancel).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} voice={{ ...voice, phase: 'ready' }} />);
  await frame();
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focus.mock.calls[1][0]).toHaveProperty('props.accessibilityLabel', name);
  expect(button('보내기')).toBeEnabled();
  expect(voice.onPress).not.toHaveBeenCalled();
  expect(screen.getByText('내 이야기')).toBeVisible();
});

test('150%에서 확인창은 주요 버튼부터 쌓고 Android 뒤로는 취소, 종료 중에는 차단한다', async () => {
  await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const pressBack = () => back.mock.calls.at(-1)?.[1]({ type: 'hardwareBackPress', timeStamp: 0 });
  await render(<ConversationScreen {...props} end={control('confirm')} />);
  expect(actions()).toEqual(['마치고 홈으로', '계속 이야기하기']);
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

test.each(['starting', 'restoring'] as const)('%s 대화가 확정되기 전 홈으로는 종료 확인을 열지 않는다', async phase => {
  await render(<ConversationScreen {...props} phase={phase} />);
  await fireEvent.press(button('홈으로'));
  expect(props.onHome).toHaveBeenCalledTimes(1);
  expect(end.onOpen).not.toHaveBeenCalled();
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

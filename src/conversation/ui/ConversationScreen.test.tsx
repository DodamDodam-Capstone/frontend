import { expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Dimensions, Platform, StyleSheet } from 'react-native';

import { ClosingPanel, ConversationScreen, type ConversationScreenProps } from '../ConversationScreen';
import { conversationLayout } from './useConversationEntrance';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const greeting = '미연아, 오늘 만나서 반가워!';
const props: ConversationScreenProps = {
  phase: 'active', greeting, serviceDate: '2026-08-05', processing: false, messages: [],
  onHome: jest.fn(), onRetry: jest.fn(), reduceMotion: true,
};

test('아이 문장 공개 후 답변이 준비될 때까지 생각하는 중으로 유지하고 음성과 입력을 막는다', async () => {
  const voice = { onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn() };
  const child = { id: '1', role: 'child', text: '같이 놀자' } as const;
  const reply = { id: '2', role: 'dodam', text: '뭐 하고 놀까?' } as const;
  await render(<ConversationScreen {...props} transcribing voice={{ ...voice, phase: 'sending' }} />);
  const progress = screen.getByRole('progressbar', { name: '내 말을 글로 옮기는 중' });
  await screen.rerender(<ConversationScreen {...props} messages={[child]} awaitingReply
    latestReply={reply.text} voice={{ ...voice, phase: 'idle' }} reply={{ phase: 'loading' }} />);
  expect(screen.getByLabelText('아이, ' + child.text)).toBe(progress);
  expect(screen.queryByText(reply.text, { includeHiddenElements: true })).toBeNull();
  expect(screen.getByText('잠깐만, 네 이야기를 생각하고 있어.')).toBeVisible();
  expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
  expect(screen.queryByText('도담이가 말해요')).toBeNull();
  await screen.rerender(<ConversationScreen {...props} greeting={undefined} messages={[child, reply]} reply={{ phase: 'playing' }} />);
  expect(screen.getByLabelText('아이, ' + child.text)).toBe(progress);
  expect(screen.getByLabelText('도담이, ' + reply.text)).toBeVisible();
  expect(screen.queryByText('생각하는 중')).toBeNull();
});

test('150%로 글자를 키워도 전사 상태를 한 번만 표시하고 줄 수나 높이를 고정하지 않는다', async () => {
  const original = Dimensions.get('window');
  const label = '내 말을 글로 옮기는 중';
  try {
    await render(<ConversationScreen {...props} transcribing recovery={{ phase: 'thinking', onCheck: jest.fn() }} />);
    const before = screen.getByRole('progressbar', { name: label });
    await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
    expect(screen.getByRole('progressbar', { name: label })).toBe(before);
    const status = screen.getByText(label);
    expect(status.props.numberOfLines).toBeUndefined();
    expect(status.props.allowFontScaling).not.toBe(false);
    expect(StyleSheet.flatten(before.props.style).height).toBeUndefined();
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test('오류·생략·무음·복원·계정 확인 중에는 전사 중인 말풍선을 남기지 않는다', async () => {
  const onCheck = jest.fn();
  const states: Partial<ConversationScreenProps>[] = [
    { recovery: { phase: 'thinking', onCheck, dialog: 'network' } },
    { messages: [{ role: 'dodam', id: '2', text: '답변만 표시' }], reply: { phase: 'done' } },
    { reply: { phase: 'done', failure: 'noSpeech' } },
    { recovery: { phase: 'resuming', onCheck } },
    { phase: 'restoring' }, { phase: 'checking' },
  ];
  await render(<ConversationScreen {...props} transcribing recovery={{ phase: 'thinking', onCheck }} />);
  expect(screen.getByRole('progressbar', { name: '내 말을 글로 옮기는 중' })).toBeBusy();
  for (const state of states) {
    await screen.rerender(<ConversationScreen {...props} transcribing {...state} />);
    expect(screen.queryByText('내 말을 글로 옮기는 중', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByLabelText(/^아이, /, { includeHiddenElements: true })).toBeNull();
  }
});

test('새 대화의 인사는 두 곳에 표시하고 한 번만 읽는다. 검토용 마이크와 종료는 비활성이다', async () => {
  const onHome = jest.fn();
  await render(<ConversationScreen {...props} onHome={onHome} />);
  expect(screen.getByText('8월 5일 수요일')).toBeOnTheScreen();
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(2);
  expect(screen.getAllByText(greeting)).toHaveLength(1);
  expect(screen.getByRole('button', { name: '준비 중' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '이야기 마치기' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull();
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  expect(onHome).not.toHaveBeenCalled();
});

test.each([
  ['checking', false, '잠시만 기다려 주세요'],
  ['checking', true, '이야기가 시작됐는지 확인하고 있어요'],
  ['starting', false, '이야기를 준비하고 있어요'],
  ['restoring', false, '이전 이야기를 불러오고 있어요'],
] satisfies [ConversationScreenProps['phase'], boolean, string][])('%s 대기 중 이전 정보를 렌더하지 않는다 (%s)', async (phase, checkingStart, label) => {
  await render(<ConversationScreen {...props} />);
  await screen.rerender(<ConversationScreen {...props} phase={phase} checkingStart={checkingStart}
    messages={[{ id: 'a', role: 'child', text: '어제 이야기' }]} />);
  expect(screen.getByRole('progressbar', { name: label })).toBeBusy();
  expect(screen.queryByText(/미연아|어제 이야기/, { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByRole('button', { includeHiddenElements: true })).toBeNull();
  if (phase === 'checking' && !checkingStart) expect(screen.queryByText('오늘의 이야기')).toBeNull();
});

test.each(['ios', 'android'] as const)('%s 대기는 홈을 표시하지 않고 Android 뒤로만 연속 2초 뒤에 허용한다', async os => {
  jest.useFakeTimers();
  const platform = jest.replaceProperty(Platform, 'OS', os);
  const available = jest.fn();
  const view = { ...props, onHomeAvailable: available };
  const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));
  const home = () => screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true });
  const waiting = <ConversationScreen {...view} phase="starting" />;
  try {
    await render(<ConversationScreen {...view} phase="checking" />);
    await advance(3000);
    expect(home()).toBeNull();
    await screen.rerender(<ConversationScreen {...view} phase="starting" opening={new Animated.Value(0)} />);
    await advance(3000);
    expect(home()).toBeNull();
    await screen.rerender(waiting);
    await advance(1999);
    expect(home()).toBeNull();
    await screen.rerender(<ConversationScreen {...view} phase="starting" foreground={false} />);
    await advance(3000);
    expect(home()).toBeNull();
    await screen.rerender(waiting);
    await advance(1000);
    await screen.rerender(<ConversationScreen {...view} phase="restoring" />);
    await advance(999);
    expect(available).not.toHaveBeenCalledWith(true);
    expect(home()).toBeNull();
    await advance(1);
    if (os === 'android') expect(available).toHaveBeenLastCalledWith(true);
    else expect(available).not.toHaveBeenCalled();
    expect(home()).toBeNull();
    await screen.rerender(<ConversationScreen {...view} />);
    await advance(3000);
    if (os === 'android') expect(available).toHaveBeenLastCalledWith(false);
    expect(home()).toBeNull();
  } finally { platform.restore(); jest.useRealTimers(); }
});

test('이어하기는 인사를 목록에만 유지하고 왼쪽은 끝 문장과 처리 상태를 표시한다', async () => {
  const restored = { ...props, greeting: undefined, resumeGreeting: greeting, messages: [
    { id: 'a', role: 'child', text: '내 말' }, { id: 'b', role: 'dodam', text: '답변' },
  ] } as const;
  await render(<ConversationScreen {...restored} />);
  const first = screen.getByLabelText('도담이, ' + greeting);
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getAllByText('답변', { includeHiddenElements: true })).toHaveLength(2);
  await screen.rerender(<ConversationScreen {...restored} processing />);
  expect(screen.getByLabelText('도담이, ' + greeting)).toBe(first);
  expect(screen.getAllByText('답변', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getByText('이전 이야기의 답을 기다리고 있어요.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '생각하는 중' })).toBeDisabled();
});

test('오류 팝업은 배경을 막고 재시도 시 대기 상태만 표시한다', async () => {
  const onRetry = jest.fn();
  await render(<ConversationScreen {...props} phase="uncertain" onRetry={onRetry} />);
  expect(screen.queryByText('오늘의 이야기')).toBeNull();
  expect(screen.queryByText(greeting, { includeHiddenElements: true })).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(screen.getAllByRole('button', { name: '홈으로', includeHiddenElements: true })).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  await screen.rerender(<ConversationScreen {...props} phase="checking" checkingStart />);
  expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
  expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
});

test('큰 글자에서 긴 애칭의 두 인사와 버튼을 유지하고 오류의 주요 행동을 위로 배치한다', async () => {
  const original = Dimensions.get('window');
  try {
    await act(() => Dimensions.set({ window: { ...original, width: 1180, height: 771, fontScale: 1.5 } }));
    const long = '반짝이는별빛아, 오늘 만나서 반가워!';
    await render(<ConversationScreen {...props} greeting={long} />);
    expect(screen.getAllByText(long, { includeHiddenElements: true })).toHaveLength(2);
    expect(screen.getByRole('button', { name: '이야기 마치기' })).toBeDisabled();
    await screen.rerender(<ConversationScreen {...props} phase="restoreFailed" connection />);
    expect(screen.getByRole('header').props.children).toBe('이야기를 불러오지\n못했어요');
    expect(screen.getAllByRole('button').map(b => b.props.accessibilityLabel)).toEqual(['다시 불러오기', '홈으로']);
    expect(screen.queryByText(long, { includeHiddenElements: true })).toBeNull();
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test('동작 줄이기에서 정지 대기 후 대화 제목으로 초점을 옮기며 목록 갱신으로 초점을 뺏지 않는다', async () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const animation = jest.spyOn(Animated, 'loop');
  try {
    await render(<ConversationScreen {...props} phase="restoring" />);
    expect(screen.getByRole('progressbar')).toBeBusy();
    expect(animation).not.toHaveBeenCalled();
    await screen.rerender(<ConversationScreen {...props} />);
    await act(() => { jest.advanceTimersByTime(32); });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    focus.mockClear();
    await screen.rerender(<ConversationScreen {...props} processing />);
    await act(() => { jest.advanceTimersByTime(32); });
    expect(focus).not.toHaveBeenCalled();
  } finally {
    focus.mockRestore();
    animation.mockRestore();
    jest.useRealTimers();
  }
});

test('마지막 도담이 답변이 생략된 경우 예전 답을 좌측 말풍선에 복제하지 않는다', async () => {
  await render(<ConversationScreen {...props} greeting={undefined} messages={[
    { id: '1', role: 'dodam', text: '앞선 답변' },
    { id: '2', role: 'child', text: '그 다음 말' },
  ]} />);
  expect(screen.getAllByText('앞선 답변', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getAllByText('그 다음 말', { includeHiddenElements: true })).toHaveLength(1);
});

test('마지막 발화 양쪽이 모두 생략되면 앞선 답변은 목록에만 남는다', async () => {
  const restored = { ...props, greeting: undefined, messages: [
    { id: '1', role: 'dodam', text: '첫 번째 답변' },
  ] } as const;
  const count = () => screen.getAllByText('첫 번째 답변', { includeHiddenElements: true }).length;
  await render(<ConversationScreen {...restored} latestReply="첫 번째 답변" />);
  expect(count()).toBe(2);
  await screen.rerender(<ConversationScreen {...restored} latestReply={null} />);
  expect(count()).toBe(1);
  expect(screen.getByLabelText('도담이, 첫 번째 답변')).toBeOnTheScreen();
});

test('마지막 발화의 답변보다 새 대화 인사와 처리 중 안내를 우선한다', async () => {
  await render(<ConversationScreen {...props} latestReply={null} />);
  expect(screen.getAllByText(greeting, { includeHiddenElements: true })).toHaveLength(2);
  await screen.rerender(<ConversationScreen {...props} greeting={undefined} processing latestReply="앞선 답변" />);
  expect(screen.queryByText('앞선 답변', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByText(/답을 생각하고 있어/, { includeHiddenElements: true })).toBeOnTheScreen();
});

test('C안 구도와 짧은 꼬리, 홈 색상은 첫 인사·이어하기와 글자 확대 복원에 공통이다', async () => {
  const original = Dimensions.get('window');
  const resize = (width: number, height: number, fontScale: number) => act(() => Dimensions.set({
    window: { ...original, width, height, fontScale },
  }));
  const pose = () => screen.getByTestId('conversation-pose', { includeHiddenElements: true });
  try {
    await resize(1280, 800, 1);
    await render(<ConversationScreen {...props} />);
    expect(pose()).toHaveStyle({ width: 552, height: 552 });
    expect(screen.getByTestId('conversation-tail', { includeHiddenElements: true })).toHaveStyle({ width: 22, height: 14 });
    expect(screen.getByRole('header')).toHaveStyle({ color: '#354C23', fontSize: 24, lineHeight: 27 });
    expect(screen.getByText('8월 5일 수요일')).toHaveStyle({ color: '#625A49', fontSize: 16, lineHeight: 18 });
    expect(screen.getByTestId('conversation-calendar')).toHaveProp('tintColor', '#4C752E');
    expect(screen.getByTestId('conversation-calendar')).toHaveStyle({ width: 20, height: 20 });
    expect(screen.getByTestId('conversation-mic-icon')).toHaveStyle({ width: 52, height: 52 });
    expect(screen.getByTestId('conversation-end-icon')).toHaveStyle({ width: 36, height: 36 });
    expect(screen.getByTestId('conversation-panel')).toHaveStyle({ backgroundColor: '#FFFDFA', marginRight: 52 });
    expect(screen.queryByRole('button', { name: '홈으로', includeHiddenElements: true })).toBeNull();
    await resize(1180, 820, 1);
    expect(pose()).toHaveStyle({ height: 610 * 1180 / 1280 });
    await resize(1180, 820, 1.5);
    const enlarged = conversationLayout(1180, 820, 1.5);
    expect(pose()).toHaveStyle({ height: enlarged.size, width: enlarged.size });
    await resize(1280, 800, 1);
    await screen.rerender(<ConversationScreen {...props} greeting={undefined} />);
    expect(pose()).toHaveStyle({ width: 552, height: 552 });
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test.each([
  [1280, 800, 1],
  [1180, 820, 1180 / 1280],
  [1280, 720, 720 / 800],
])('%d×%d에서 헤더 바로 아래에 목록이 붙고 첫 줄 여백은 목록과 함께 스크롤된다', async (width, height, scale) => {
  const original = Dimensions.get('window');
  try {
    await act(() => Dimensions.set({ window: { ...original, width, height } }));
    await render(<ConversationScreen {...props} />);
    const list = screen.getByTestId('conversation-history');
    const siblings = list.parent!.children;
    expect(siblings[siblings.indexOf(list) - 1]).toBe(screen.getByRole('header').parent);
    expect(list.props.contentContainerStyle).toMatchObject({
      paddingTop: 21 * scale, paddingHorizontal: 28 * scale, gap: 15 * scale,
    });
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test.each([
  [1280, 800, 1], [1280, 800, 1.5], [1180, 771, 1.5], [1280, 720, 1.5],
])('%d×%d 배율 %s에서 전환 끝의 중심과 발이 대기·긴 답변·첫 인사까지 그대로다', async (width, height, fontScale) => {
  const layout = conversationLayout(width, height, fontScale);
  const { scale, zoom, translateX, translateY } = layout;
  const side = 441 * scale * zoom;
  const x = width / 2 + 0.5 * scale + translateX;
  const y = height / 2 + 35.5 * scale + translateY;
  const pose = () => screen.getByTestId('conversation-pose', { includeHiddenElements: true });
  const verify = () => {
    expect(StyleSheet.flatten(pose().props.style)).toMatchObject({ width: expect.closeTo(side, 4), height: expect.closeTo(side, 4) });
    expect(StyleSheet.flatten(pose().parent!.props.style)).toMatchObject({ left: expect.closeTo(x - side / 2, 4), top: expect.closeTo(y - side / 2, 4) });
    expect(y + side / 2).toBeCloseTo(height * 482 / 800 + Math.min(0.69 * height, 610 * scale) / 2);
  };
  if (fontScale === 1) expect(side).toBeCloseTo(552);
  else expect(y - side / 2 - layout.gap - (3 * 34 * fontScale + 28) * scale)
    .toBeGreaterThanOrEqual(layout.top);
  await render(<ConversationScreen {...props} layout={layout} phase="restoring" />);
  verify();
  await screen.rerender(<ConversationScreen {...props} layout={layout} greeting={undefined} latestReply={'긴 대답 '.repeat(30)} />);
  verify();
  const bubble = screen.getByTestId('conversation-tail', { includeHiddenElements: true }).parent!;
  expect(StyleSheet.flatten(bubble.props.style).bottom).toBeCloseTo(side + layout.gap);
  await screen.rerender(<ConversationScreen {...props} layout={layout} />);
  verify();
});

test.each([[1280, 800, 1], [1280, 800, 1.5], [1180, 771, 1.5]])(
  '%d×%d 글자 배율 %s에서 복귀 물결은 같은 두 행으로 높이를 유지하고 제목·날짜·초점을 제거한다',
  async (width, height, fontScale) => {
    const original = Dimensions.get('window');
    const layout = conversationLayout(width, height, fontScale);
    const headerMetrics = () => {
      const header = screen.getByTestId('conversation-panel-header', { includeHiddenElements: true });
      expect(header).toHaveStyle({ backgroundColor: '#EDF7DF', minHeight: 79 * layout.scale });
      const wave = screen.getByTestId('conversation-wave', { includeHiddenElements: true });
      expect(wave).toHaveStyle({ position: 'absolute', left: 0, right: 0, bottom: 0, height: 79 * layout.scale });
      expect(wave).toHaveProp('contentFit', 'fill');
      const [, title, date] = header.children;
      if (typeof title === 'string' || typeof date === 'string') throw new Error('헤더 행 누락');
      const [icon, label] = date.children;
      if (typeof icon === 'string' || typeof label === 'string') throw new Error('날짜 행 누락');
      return [header, title, date, icon, label].map(node => StyleSheet.flatten(node.props.style));
    };
    try {
      await act(() => Dimensions.set({ window: { ...original, width, height, fontScale } }));
      await render(<ConversationScreen {...props} layout={layout} />);
      const metrics = headerMetrics();
      await screen.rerender(<ClosingPanel layout={layout} />);
      const panel = screen.getByTestId('conversation-closing-panel', { includeHiddenElements: true });
      const wave = screen.getByTestId('conversation-wave', { includeHiddenElements: true });
      expect(panel.parent).toHaveStyle({ opacity: 0 });
      expect(panel.parent).toHaveProp('pointerEvents', 'none');
      expect(screen.queryByText(/\S/, { includeHiddenElements: true })).toBeNull();
      await screen.rerender(<ClosingPanel layout={layout} progress={new Animated.Value(1)} />);
      expect(screen.getByTestId('conversation-wave', { includeHiddenElements: true })).toBe(wave);
      expect(StyleSheet.flatten(panel.parent!.props.style).opacity).toBeUndefined();
      expect(headerMetrics()).toEqual(metrics);
      expect(screen.queryByRole('header', { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByText(/\S/, { includeHiddenElements: true })).toBeNull();
      expect(screen.queryByTestId('conversation-panel-header')).toBeNull();
    } finally { await act(() => Dimensions.set({ window: original })); }
  },
);

test.each([1, 1.5])('배율 %s에서 답변 처리 중에만 안내 공간을 사용하고 두 버튼을 같은 크기로 유지한다', async fontScale => {
  const original = Dimensions.get('window');
  try {
    await act(() => Dimensions.set({ window: { ...original, width: 1280, height: 800, fontScale } }));
    await render(<ConversationScreen {...props} />);
    for (const processing of [false, true, false]) {
      await screen.rerender(<ConversationScreen {...props} processing={processing} />);
      const mic = screen.getByRole('button', { name: processing ? '생각하는 중' : '준비 중' });
      const end = screen.getByRole('button', { name: '이야기 마치기' });
      expect(mic).toBeDisabled();
      expect(end).toBeDisabled();
      expect(mic).toHaveStyle({ width: 234, height: 124, borderRadius: 43 });
      expect(end).toHaveStyle({ width: 176, height: 96, borderRadius: 33, backgroundColor: '#EED9B4' });
      expect(StyleSheet.flatten(end.props.style).borderWidth).toBeUndefined();
      const controls = end.parent!;
      const footer = screen.getByTestId('conversation-actions');
      expect(controls).toHaveStyle({ gap: 26, alignItems: 'center' });
      expect(footer).toHaveStyle({ width: 436, paddingBottom: 42 });
      expect(StyleSheet.flatten(footer.props.style).marginTop).toBeUndefined();
      expect(footer.children).toHaveLength(processing ? 2 : 1);
      expect(screen.queryByText('아직 목소리를 보낼 수 없어요.', { includeHiddenElements: true })).toBeNull();
      const hint = screen.queryByText('이전 이야기의 답을 기다리고 있어요.');
      if (processing) expect(hint).toHaveProp('accessibilityLiveRegion', 'polite');
      else expect(hint).toBeNull();
    }
  } finally { await act(() => Dimensions.set({ window: original })); }
});

test('0턴 복원 안내만 왼쪽에서 한 번 읽고 인사·처리 중·복원 대기에는 숨긴다', async () => {
  const hint = '우리 이야기 이어서 해볼까?';
  const empty = { ...props, greeting: undefined, emptyResume: true, latestReply: null };
  await render(<ConversationScreen {...empty} />);
  expect(screen.getAllByText(hint, { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.getByText(hint)).toBeVisible();
  expect(screen.queryByLabelText('도담이, ' + hint)).toBeNull();
  await screen.rerender(<ConversationScreen {...empty} greeting={greeting} />);
  expect(screen.queryByText(hint, { includeHiddenElements: true })).toBeNull();
  await screen.rerender(<ConversationScreen {...empty} processing />);
  expect(screen.queryByText(hint, { includeHiddenElements: true })).toBeNull();
  await screen.rerender(<ConversationScreen {...empty} phase="restoring" />);
  expect(screen.queryByText(hint, { includeHiddenElements: true })).toBeNull();
});

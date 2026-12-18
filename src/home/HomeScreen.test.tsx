import { expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Platform, StatusBar, StyleSheet } from 'react-native';

import type { HomeData } from './homeData';
import { createHomeFixture } from './homeFixture';
import { HomeScreen } from './HomeScreen';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

const data: HomeData = {
  child: {
    childId: '22222222-2222-4222-8222-222222222222',
    name: '가상 어린이',
    nickname: '별이',
    characterId: 'test-character',
  },
  greeting: '별이, 오늘도 반가워!',
  joinedAt: '2026-08-05T10:00:00+09:00',
  daysTogether: 1,
  activeConversationId: null,
  menus: [{ code: 'TALK', status: 'AVAILABLE' }, { code: 'PLAY', status: 'COMING_SOON' }],
  availability: {
    timeZone: 'Asia/Seoul',
    serviceDate: '2026-08-05',
    serverTime: '2026-08-05T11:00:00+09:00',
    opensAt: '2026-08-05T08:00:00+09:00',
    closesAt: '2026-08-06T00:00:00+09:00',
    canEnter: true,
    reason: null,
    nextOpensAt: null,
  },
};

function homeProps() {
  return {
    data, logoutDisabled: false, reduceMotion: true, onTalk: jest.fn(), onGuardian: jest.fn(),
    onLogout: jest.fn(), onRefresh: jest.fn(),
  };
}

test('한국 날짜가 일요일에서 월요일로 바뀌면 오늘 요일에만 출석 새싹을 표시한다', async () => {
  const props = homeProps();
  const sunday = createHomeFixture({ serverTime: '2026-11-29T00:30:00+09:00' });
  await render(<HomeScreen {...props} data={sunday} talkState="outside" />);
  expect(screen.getByLabelText('오늘 일요일 출석')).toContainElement(screen.getByTestId('home-attendance-sprout'));

  const monday = createHomeFixture({ serverTime: '2026-11-30T00:30:00+09:00' });
  await screen.rerender(<HomeScreen {...props} data={monday} talkState="outside" />);
  expect(screen.queryByLabelText('오늘 일요일 출석')).not.toBeOnTheScreen();
  expect(screen.getByLabelText('오늘 월요일 출석')).toContainElement(screen.getByTestId('home-attendance-sprout'));
  expect(screen.queryByText('✓')).not.toBeOnTheScreen();
});

test('상단 카드는 상태 표시줄 기준으로 배치하고 두 버튼은 같은 높이와 좌우 여백을 사용한다', async () => {
  const props = homeProps();
  await render(<HomeScreen {...props} talkState="start" />);

  const topControls = screen.getByTestId('home-top-controls');
  const statusHeight = Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 24;
  expect(topControls.parent).toHaveStyle({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 });
  expect(topControls).toHaveStyle({ top: statusHeight + 12, position: 'absolute' });
  expect(topControls).toContainElement(screen.getByText('함께한 시간'));
  const logout = screen.getByRole('button', { name: '로그아웃' });
  const guardian = screen.getByRole('button', { name: '보호자 모드' });
  expect(topControls).toContainElement(logout);
  expect(topControls).toContainElement(guardian);
  const logoutStyle = StyleSheet.flatten(logout.props.style);
  expect(guardian).toHaveStyle({ minHeight: logoutStyle.minHeight, paddingHorizontal: logoutStyle.paddingHorizontal });
  expect(StyleSheet.flatten(guardian.props.style).minWidth).toBeUndefined();

  await fireEvent.press(guardian);
  await fireEvent.press(logout);
  expect(props.onGuardian).toHaveBeenCalledTimes(1);
  expect(props.onLogout).toHaveBeenCalledTimes(1);
});

test('서버 날짜와 함께한 날, 애칭 없는 홈 인사말을 표시하고 출석 안내에서 배경 동작을 막는다', async () => {
  const props = homeProps();
  await render(<HomeScreen {...props} talkState="start" />);

  expect(screen.getByText('안녕 오늘은 무슨 이야기를 해볼까?')).toBeVisible();
  expect(screen.queryByText(data.child.nickname, { exact: false })).not.toBeOnTheScreen();
  expect(screen.getByTestId('home-speech-bubble')).toHaveStyle({ tintColor: '#FFFFFF' });
  expect(screen.getByText('1일째')).toBeVisible();
  expect(screen.getByText('8월 5일 수요일')).toBeVisible();
  expect(screen.getByLabelText('이용시간 08:00–24:00')).toBeVisible();
  expect(screen.queryByText(data.child.name)).not.toBeOnTheScreen();
  expect(screen.getByText('도담이 꾸미기 · 준비 중')).toBeVisible();
  expect(screen.getByText('추억 다시보기 · 준비 중')).toBeVisible();
  expect(screen.getByText('같이 놀기 · 준비 중')).toBeVisible();

  await fireEvent.press(screen.getByRole('button', { name: '출석 · 준비 중' }));
  expect(screen.getByRole('header', { name: '출석 보상은 준비 중이에요!' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: '보호자 모드' })).not.toBeOnTheScreen();
  const backgroundButtons = screen.container.queryAll(element =>
    element.props.accessibilityRole === 'button' && element.props.accessibilityLabel !== '확인',
  );
  expect(backgroundButtons).toHaveLength(8);
  for (const button of backgroundButtons) {
    expect(button).toBeDisabled();
    expect(button).toHaveProp('focusable', false);
    expect(button).toHaveProp('accessible', false);
  }
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(screen.queryByRole('button', { name: '확인' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '대화하기' })).toHaveProp('focusable', true);
  expect(props.onTalk).not.toHaveBeenCalled();
  expect(props.onGuardian).not.toHaveBeenCalled();
  expect(props.onRefresh).not.toHaveBeenCalled();
});

test('출석 안내가 열리면 뒤로 가기를 처리하고 닫은 뒤 해제한다', async () => {
  const remove = jest.fn();
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
  try {
    await render(<HomeScreen {...homeProps()} talkState="start" />);
    await fireEvent.press(screen.getByRole('button', { name: '출석 · 준비 중' }));
    expect(back).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));
    const handleBack = back.mock.calls[0][1];
    await act(() => { expect(handleBack({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
    expect(screen.queryByRole('button', { name: '확인' })).not.toBeOnTheScreen();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    back.mockRestore();
  }
});

test('종료 처리 중에는 대화를 차단하고 재확인과 보호자 접근을 제공한다', async () => {
  const props = homeProps();
  await render(<HomeScreen {...props} talkState="closing" />);
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.getByText('대화를 마무리하고 있어요.')).toBeVisible();
  const character = screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' });
  expect(character).toBeDisabled();
  expect(character.props.pointerEvents).toBe('none');
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  await fireEvent.press(screen.getByRole('button', { name: '보호자 모드' }));
  expect(props.onRefresh).toHaveBeenCalledTimes(1);
  expect(props.onGuardian).toHaveBeenCalledTimes(1);
  expect(props.onTalk).not.toHaveBeenCalled();
});

test('이용시간 밖에는 다음 이용 시각을 알리고 보호자 모드는 계속 제공한다', async () => {
  const props = homeProps();
  const outside: HomeData = {
    ...data,
    availability: {
      ...data.availability,
      serverTime: '2026-08-05T07:59:00+09:00',
      canEnter: false,
      reason: 'OUTSIDE_SERVICE_HOURS',
      nextOpensAt: data.availability.opensAt,
    },
  };
  await render(<HomeScreen {...props} data={outside} talkState="outside" />);

  expect(screen.queryByText(/안녕 오늘은/)).not.toBeOnTheScreen();
  expect(screen.getByText('지금은 쉬는 시간! 아침에 이야기하자')).toBeVisible();
  expect(screen.getByText('오전 8시에 만나요')).toBeVisible();
  expect(screen.getByRole('button', { name: '대화하기' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '보호자 모드' })).toBeEnabled();
});

test.each<[string, 'button' | 'system']>([
  ['도담이 꾸미기', 'button'],
  ['추억 다시보기', 'button'],
  ['같이 놀기', 'system'],
])('%s 안내를 %s 경로로 닫으면 원래 메뉴에 포커스를 복원한다', async (menu, close) => {
  jest.useFakeTimers();
  const remove = jest.fn();
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear().mockImplementation(() => {});
  try {
    const props = homeProps();
    await render(<HomeScreen {...props} talkState="start" />);
    const name = `${menu} · 준비 중`;
    await fireEvent.press(screen.getByRole('button', { name }));
    expect(screen.getByRole('header', { name: menu })).toBeVisible();
    await act(async () => { await jest.advanceTimersByTimeAsync(20); });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus.mock.lastCall?.[1]).toBe('focus');
    focus.mockClear();

    if (close === 'system') {
      const handleBack = back.mock.calls[0][1];
      await act(() => { expect(handleBack({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
    } else {
      await fireEvent.press(screen.getByRole('button', { name: '홈으로 돌아가기' }));
    }
    const target = screen.getByRole('button', { name });
    expect(target).toBeEnabled();
    await act(async () => { await jest.advanceTimersByTimeAsync(20); });
    expect(focus).toHaveBeenCalledTimes(1);
    const focused = focus.mock.lastCall?.[0] as unknown as { props?: { accessibilityLabel?: string } };
    expect(focused?.props?.accessibilityLabel).toBe(name);
    expect(focus.mock.lastCall?.[1]).toBe('focus');
    expect(props.onRefresh).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    focus.mockRestore();
    back.mockRestore();
    jest.useRealTimers();
  }
});

test.each([
  ['도담이 캐릭터로 대화하기', null],
  ['대화하기', null],
  ['도담이 캐릭터로 이어하기', null],
  ['이어하기', null],
  ['도담이 꾸미기 · 준비 중', 'dress-up-outline.png'],
  ['추억 다시보기 · 준비 중', 'memories-outline.png'],
  ['같이 놀기 · 준비 중', 'play-outline.png'],
])('%s 터치 중에 알맞은 강조를 표시하고 취소하면 없앤다', async (label, outline) => {
  jest.useFakeTimers();
  try {
    const props = homeProps();
    const talkState = label.endsWith('이어하기') ? 'resume' : 'start';
    await render(<HomeScreen {...props} reduceMotion={false} talkState={talkState} />);
    const artwork = screen.getByRole('button', { name: label });
    const hidden = { includeHiddenElements: true };
    const motion = screen.getByTestId('character-motion-home', hidden);
    const highlightedArtwork = () => screen.container.queryAll(
      element => StyleSheet.flatten(element.props.style)?.tintColor === '#FFE7A0',
    );
    const highlightedCaptions = () => screen.container.queryAll(
      element => StyleSheet.flatten(element.props.style)?.borderColor === '#FFE7A0',
    );
    expect(highlightedArtwork()).toHaveLength(0);
    expect(highlightedCaptions()).toHaveLength(0);
    expect(screen.queryByTestId('home-character-press-glow', hidden)).not.toBeOnTheScreen();

    const touch = { persist: jest.fn(), nativeEvent: { touches: [], pageX: 0, pageY: 0 }, currentTarget: { measure: jest.fn() } };
    await fireEvent(artwork, 'responderGrant', touch);
    expect(highlightedArtwork().map(edge => edge.props.source.testUri.split('/').at(-1))).toEqual(outline ? [outline] : []);
    const captions = highlightedCaptions();
    expect(captions).toHaveLength(1);
    expect(StyleSheet.flatten(captions[0].props.style).boxShadow).toContain('0px 0px 12px');
    const glow = screen.queryByTestId('home-character-press-glow', hidden);
    if (outline) expect(glow).not.toBeOnTheScreen();
    else expect(StyleSheet.flatten(glow?.props.style)?.experimental_backgroundImage).toContain('radial-gradient');
    expect(screen.getByTestId('character-motion-home', hidden)).toBe(motion);

    await fireEvent(artwork, 'responderTerminate', touch);
    await act(() => { jest.advanceTimersByTime(150); });
    expect(highlightedArtwork()).toHaveLength(0);
    expect(highlightedCaptions()).toHaveLength(0);
    expect(screen.queryByTestId('home-character-press-glow', hidden)).not.toBeOnTheScreen();
    expect(props.onTalk).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('홈에서만 모션을 재생하고 다른 화면을 다녀오면 새로 시작한다', async () => {
  const props = { ...homeProps(), reduceMotion: false, talkState: 'start' as const };
  await render(<HomeScreen {...props} />);
  const motion = screen.getByTestId('character-motion-home', { includeHiddenElements: true });
  expect(motion).toHaveProp('autoplay', true);
  expect(screen.queryByRole('image', { name: '도담이' })).not.toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: '같이 놀기 · 준비 중' }));
  expect(screen.queryByTestId('character-motion-home', { includeHiddenElements: true })).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '홈으로 돌아가기' }));
  expect(screen.getByTestId('character-motion-home', { includeHiddenElements: true })).not.toBe(motion);
});

test('출석 안내를 열면 재생을 멈추고 닫으면 처음부터 재생한다', async () => {
  await render(<HomeScreen {...homeProps()} reduceMotion={false} talkState="start" />);
  const hidden = { includeHiddenElements: true };
  const motion = screen.getByTestId('character-motion-home', hidden);

  await fireEvent.press(screen.getByRole('button', { name: '출석 · 준비 중' }));
  expect(screen.queryByTestId('character-motion-home', hidden)).not.toBeOnTheScreen();
  expect(screen.getByTestId('character-motion-home-static', hidden)).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(screen.getByTestId('character-motion-home', hidden)).not.toBe(motion);
});

test('동작 줄이기와 에셋 로드 오류에서 정적인 도담이와 대화 버튼을 표시한다', async () => {
  const props = homeProps();
  await render(<HomeScreen {...props} talkState="start" />);
  const hidden = { includeHiddenElements: true };
  expect(screen.getByTestId('character-motion-home-static', hidden)).toBeOnTheScreen();
  expect(screen.queryByTestId('character-motion-home', hidden)).not.toBeOnTheScreen();

  await screen.rerender(<HomeScreen {...props} reduceMotion={false} talkState="start" />);
  await fireEvent(screen.getByTestId('character-motion-home', hidden), 'error');
  expect(screen.getByTestId('character-motion-home-static', hidden)).toBeOnTheScreen();
  expect(screen.queryByTestId('character-motion-home', hidden)).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' }));
  expect(props.onTalk).toHaveBeenCalledTimes(1);
});

test('시간 확인 중에는 이전 인사와 진입 버튼을 숨기고 이어하기가 확인되면 둘 다 교체한다', async () => {
  const props = homeProps();
  await render(<HomeScreen {...props} talkState="checking" />);
  expect(screen.getByRole('progressbar', { name: '이용시간 확인 중' })).toBeBusy();
  expect(screen.queryByRole('button', { name: '대화하기' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '도담이 캐릭터로 대화하기' })).toBeDisabled();
  expect(screen.queryByText(/안녕 오늘은/)).not.toBeOnTheScreen();
  await screen.rerender(<HomeScreen {...props} talkState="resume" />);
  expect(screen.getByText('우리 이야기 이어서 해볼까?')).toBeVisible();
  expect(screen.getByRole('button', { name: '이어하기' })).toBeEnabled();
});

test('홈 로그아웃은 유효한 대기 시간만 버튼에서 표시하고 자동으로 다시 요청하지 않는다', async () => {
  jest.useFakeTimers();
  try {
    const props = homeProps();
    const logoutButtonRef = { current: null };
    await render(<HomeScreen {...props} talkState="start" logoutButtonRef={logoutButtonRef} logoutRetryAt={Date.now() + 1500} />);
    expect(logoutButtonRef.current).toBeTruthy();
    expect(screen.getByRole('button', { name: '2초 후 로그아웃 가능' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '대화하기' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '보호자 모드' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    await act(() => { jest.advanceTimersByTime(1499); });
    expect(screen.getByRole('button', { name: '1초 후 로그아웃 가능' })).toBeDisabled();
    await act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
    expect(props.onLogout).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

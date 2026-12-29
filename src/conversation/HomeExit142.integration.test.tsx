import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, BackHandler, Platform, type AppStateStatus } from 'react-native';

import App from '../../App';
import * as mockApi from '../api/mockAuthMe';
import { createHomeFixture } from '../home/homeFixture';
import * as player from './reply/replyPlayer';

jest.mock('../navigation/entryPrivacy', () => ({
  EntryPrivacySurface: jest.requireActual<typeof import('react-native')>('react-native').View,
  readForegroundGeneration: () => 0,
  subscribeToTaskReentry: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: async () => 'true' },
}));
jest.mock('../components/EntrySplash', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    EntrySplash: ({ onComplete }: { onComplete: () => void }) => (
      <Pressable accessibilityRole="button" onPress={onComplete}><Text>진입</Text></Pressable>
    ),
  };
});

const now = '2026-12-28T12:00:00+09:00';
const conversationId = '33333333-3333-4333-8333-333333333333';
const originalState = AppState.currentState;
const keys = ['EXPO_PUBLIC_API_MODE', 'EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_BASE_URL',
  'EXPO_PUBLIC_REPLY_PREVIEW', 'EXPO_PUBLIC_TURN_PREVIEW'] as const;
const saved = keys.map(key => process.env[key]);

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse(now) });
  Object.assign(AppState, { currentState: 'active' });
  process.env.EXPO_PUBLIC_API_MODE = 'mock';
  process.env.EXPO_PUBLIC_APP_ENV = 'development';
  process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.example.invalid/api/v1';
  delete process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  delete process.env.EXPO_PUBLIC_TURN_PREVIEW;
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  jest.spyOn(player, 'playGreeting').mockResolvedValue('finished');
});

afterEach(() => {
  Object.assign(AppState, { currentState: originalState });
  jest.restoreAllMocks();
  jest.useRealTimers();
  keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key];
    else process.env[key] = saved[index];
  });
});

const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const button = (name: string) => screen.getByRole('button', { name });
const hidden = { includeHiddenElements: true };

function noHome() {
  expect(screen.queryByRole('button', { name: '홈으로', ...hidden })).toBeNull();
  expect(screen.queryByLabelText('홈으로', hidden)).toBeNull();
  expect(screen.queryByText('홈으로', hidden)).toBeNull();
}

// 이미 큐에 들어간 탭은 화면이 바뀐 뒤에도 도착할 수 있다. 사라진 노드에 fireEvent를
// 보내면 RNTL이 무시하므로 실제 표시 중인 Pressable의 콜백을 먼저 확보한다.
function queuedErrorHome() {
  const home = button('홈으로');
  expect(home).toBeEnabled();
  const press: () => void = home.props.onStartShouldSetResponder.testOnly_pressabilityConfig().onPress;
  return () => act(() => press());
}

function androidBack() {
  jest.replaceProperty(Platform, 'OS', 'android');
  const listeners = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return () => act(() => {
    const event = { type: 'hardwareBackPress', timeStamp: performance.now() };
    expect([...listeners].reverse().some(listener => listener(event))).toBe(true);
  });
}

function ok(data: object) {
  return new Response(JSON.stringify({ data }), { status: 200, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}

async function enter(resume: boolean, { withHistory = false, holdCheck = false } = {}) {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const standard = mockApi.registerExampleHandlers('childRegistered');
  const paths: string[] = [];
  const pending: ((success: boolean) => void)[] = [];
  jest.spyOn(mockApi, 'registerExampleHandlers').mockReturnValue(async request => {
    paths.push(request.path);
    if (resume && request.path.endsWith('/home')) return ok(createHomeFixture({ activeConversationId: conversationId }));
    const checking = holdCheck && request.path.endsWith('/home') && paths.filter(p => p.endsWith('/home')).length === 2;
    if (checking || request.path.endsWith(resume ? '/resume' : '/conversations')) {
      const success = await new Promise<boolean>(resolve => { pending.push(resolve); });
      if (!success) throw new TypeError('offline');
      if (resume) return ok({
        conversationId, status: 'ACTIVE', serviceDate: now.slice(0, 10), processingTurnId: null,
        turns: withHistory ? [{
          turnId: '66666666-6666-4666-8666-666666666666', sequence: 1, status: 'SUCCEEDED',
          childText: '작은 집', childTextVisibility: 'VISIBLE', replyText: '누구의 집일까?', replyTextVisibility: 'VISIBLE',
        }] : [],
      });
    }
    return standard(request);
  });
  await render(<App />);
  await fireEvent.press(button('진입'));
  await fireEvent.press(button(resume ? '이어하기' : '대화하기'));
  expect(screen.getByRole('progressbar')).toBeBusy();
  return {
    settle: (success: boolean) => act(() => {
      const resolve = pending.shift();
      if (!resolve) throw new Error('응답할 대화 요청이 없습니다.');
      resolve(success);
    }),
    count: (suffix: string) => paths.filter(path => path.endsWith(suffix)).length,
    change: (state: AppStateStatus) => act(() => {
      Object.assign(AppState, { currentState: state });
      for (const listener of [...listeners]) listener(state);
    }),
  };
}

function waitingOnly() {
  noHome();
  const root = screen.getByTestId('conversation-panel');
  const panel = within(root);
  const notice = panel.getByRole('progressbar');
  expect(notice).toBeBusy();
  // 헤더 밑 전체가 대기 안내다. 홈 버튼을 위한 빈 행이나 터치 영역을 남기지 않는다.
  expect(root.children).toHaveLength(2);
  expect(root.children[1]).toBe(notice);
  expect(notice).toHaveStyle({ flex: 1, alignItems: 'center', justifyContent: 'center' });
  expect(panel.queryAllByRole('button', hidden)).toHaveLength(0);
}

test.each(['대화하기', '이어하기'])('%s 대기가 2초를 넘어도 안내만 보이고 응답 후 제목으로 한 번만 초점이 이동한다', async label => {
  const resume = label === '이어하기';
  const api = await enter(resume);
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockClear();
  waitingOnly();
  await advance(1999);
  waitingOnly();
  await advance(1);
  waitingOnly();
  await advance(8000);
  waitingOnly();
  expect(focus).not.toHaveBeenCalled();
  await api.settle(true);
  await advance(32);
  expect(screen.getByRole('header', { name: '오늘의 이야기' })).toBeVisible();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  expect(button('이야기 마치기')).toBeEnabled();
  expect(screen.queryByText(/이야기를 마칠까/, hidden)).toBeNull();
  expect(screen.getByText(resume ? '우리 이야기 이어서 해볼까?' : '별이야, 오늘 만나서 반가워!')).toBeVisible();
  expect(player.playGreeting).toHaveBeenCalledTimes(resume ? 0 : 1);
  noHome();
  expect(api.count('/home')).toBe(1);
  expect(api.count('/end')).toBe(0);
});

test('2초 직전 복원된 이전 기록 위에 늦은 홈 버튼이나 추가 초점이 생기지 않는다', async () => {
  const api = await enter(true, { withHistory: true });
  await advance(1999);
  noHome();
  const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockClear();
  await api.settle(true);
  noHome();
  await advance(1);
  noHome();
  await advance(2500);
  noHome();
  expect(screen.getByLabelText('아이, 작은 집')).toBeVisible();
  expect(screen.getByLabelText('도담이, 누구의 집일까?')).toBeVisible();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(button('이야기 마치기')).toBeEnabled();
  expect(api.count('/resume')).toBe(1);
  expect(api.count('/home')).toBe(1);
});

test('복원 오류창에서만 홈을 제공하고 재시도 중 이전 오류창의 탭은 무시한다', async () => {
  const api = await enter(true);
  await advance(2000);
  waitingOnly();
  await api.settle(false);
  expect(button('다시 불러오기')).toBeEnabled();
  const oldError = queuedErrorHome();
  await fireEvent.press(button('다시 불러오기'));
  await advance(10000);
  waitingOnly();
  await oldError();
  waitingOnly();
  expect(api.count('/home')).toBe(1);
  await api.settle(false);
  expect(screen.getAllByRole('button', { name: '홈으로', ...hidden })).toHaveLength(1);
  await fireEvent.press(button('홈으로'));
  expect(button('이어하기')).toBeEnabled();
  expect(api.count('/home')).toBe(2);
  expect(api.count('/resume')).toBe(2);
  expect(api.count('/end')).toBe(0);
});

test('시작 결과 재확인도 지연 중에는 안내만 유지하고 오류가 확정된 뒤 홈을 연다', async () => {
  const api = await enter(false, { holdCheck: true });
  await api.settle(false);
  expect(button('홈으로')).toBeEnabled();
  await fireEvent.press(button('다시 확인'));
  expect(screen.getByRole('progressbar', { name: '이야기가 시작됐는지 확인하고 있어요' })).toBeBusy();
  await advance(2000);
  waitingOnly();
  await advance(8000);
  waitingOnly();
  await api.settle(false);
  expect(button('다시 확인')).toBeEnabled();
  await fireEvent.press(button('홈으로'));
  expect(button('대화하기')).toBeEnabled();
  expect(api.count('/conversations')).toBe(1);
  expect(api.count('/home')).toBe(3);
  expect(api.count('/end')).toBe(0);
});

test('Android 복원 지연은 화면 버튼 없이 2초부터 시스템 뒤로만 허용하고 늦은 응답을 폐기한다', async () => {
  const back = androidBack();
  const api = await enter(true);
  await advance(1999);
  await back();
  waitingOnly();
  expect(api.count('/home')).toBe(1);
  await advance(1);
  waitingOnly();
  await fireEvent.press(screen.getByRole('progressbar'));
  waitingOnly();
  expect(api.count('/home')).toBe(1);
  await back();
  await api.settle(true);
  expect(button('이어하기')).toBeEnabled();
  expect(screen.queryByTestId('conversation-history', hidden)).toBeNull();
  expect(api.count('/resume')).toBe(1);
  expect(api.count('/home')).toBe(2);
  expect(api.count('/end')).toBe(0);
});

test('Android 비활성·백그라운드 시간은 뒤로 허용 기한에 누적하지 않고 ACTIVE에서는 종료만 묻는다', async () => {
  const back = androidBack();
  const api = await enter(true);
  await advance(1800);
  await api.change('inactive');
  await advance(2500);
  noHome();
  await api.change('active');
  await advance(1999);
  await back();
  waitingOnly();
  expect(api.count('/home')).toBe(1);
  await api.change('background');
  await advance(2500);
  noHome();
  await api.change('active');
  expect(button('이어하기')).toBeEnabled();
  await fireEvent.press(button('이어하기'));
  await advance(1999);
  await back();
  waitingOnly();
  await advance(1);
  waitingOnly();
  await api.settle(true);
  waitingOnly();
  await api.settle(true);
  noHome();
  expect(button('이야기 마치기')).toBeEnabled();
  await back();
  expect(button('계속 이야기하기')).toBeEnabled();
  expect(button('마치고 홈으로')).toBeEnabled();
  noHome();
  await back();
  expect(button('이야기 마치기')).toBeEnabled();
  expect(api.count('/home')).toBe(2);
  expect(api.count('/resume')).toBe(2);
  expect(api.count('/end')).toBe(0);
});

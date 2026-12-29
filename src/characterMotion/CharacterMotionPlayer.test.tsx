import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { CharacterMotionPlayer, type CharacterMotionState } from './CharacterMotionPlayer';

const mockStart = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockStop = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
jest.mock('expo-image', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    Image: React.forwardRef(function MockImage(props, ref) {
      React.useImperativeHandle(ref, () => ({ startAnimating: mockStart, stopAnimating: mockStop }), []);
      return React.createElement('ExpoImage', props);
    }),
  };
});
jest.mock('./speechMotion', () => ({
  useMouthFrame: (active: boolean) => active ? 3 : 0,
}));

const body = (clip: string) => screen.getByTestId(`character-motion-${clip}`);
const display = async (clip: string) => fireEvent(body(clip), 'display');
const tick = async (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

function androidFrames() {
  jest.replaceProperty(Platform, 'OS', 'android');
  const frames: FrameRequestCallback[] = [];
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback));
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
  const run = (index: number) => act(() => { frames[index](performance.now()); });
  return { frames, cancel, run };
}

it('Android는 중복 표시 신호에도 두 프레임 뒤에 기본 자세를 몸과 입으로 함께 교체한다', async () => {
  const { frames, run } = androidFrames();
  await render(<CharacterMotionPlayer state="speaking" size={256} speech={{ playing: true }} />);
  const mouth = screen.root!.queryAll(node => node.props.accessible === false && typeof node.props.onLoad === 'function')[3];
  await fireEvent(mouth, 'load');
  await display('speaking');
  await display('speaking');
  expect(body('neutral')).toBeVisible();
  expect(body('speaking')).not.toBeVisible();
  expect(mouth).not.toBeVisible();
  expect(frames).toHaveLength(1);
  await run(0);
  expect(body('neutral')).toBeVisible();
  expect(mouth).not.toBeVisible();
  await run(1);
  expect(body('neutral')).not.toBeVisible();
  expect(body('speaking')).toBeVisible();
  expect(body('mouth-3')).toBeVisible();
});

it('Android 작별의 두 프레임 대기를 재생 시간에 더하지 않고 한 번만 종료한다', async () => {
  const { run } = androidFrames();
  const onEnd = jest.fn();
  await render(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} />);
  await display('farewell');
  await tick(16);
  await run(0);
  expect(body('neutral')).toBeVisible();
  await tick(16);
  await run(1);
  expect(body('farewell')).toBeVisible();
  await tick(3250 - 32 - 1);
  expect(onEnd).not.toHaveBeenCalled();
  await tick(1);
  expect(onEnd.mock.calls).toEqual([[]]);
});

it('Android 첫 프레임 전 중단하면 남은 프레임을 예약하지 않는다', async () => {
  const { run, cancel, frames } = androidFrames();
  const { unmount } = await render(<CharacterMotionPlayer state="listening" size={256} />);
  await display('listening-enter');
  await unmount();
  expect(cancel).toHaveBeenCalledWith(1);
  await run(0);
  expect(frames).toHaveLength(1);
});

it('Android 첫 인사 직후 듣기는 두 프레임이 지나도 83ms까지 기본 자세를 유지한다', async () => {
  const { run } = androidFrames();
  const { rerender } = await render(<CharacterMotionPlayer state="speaking" size={256} speech={{ playing: true }} />);
  await display('speaking');
  await run(0);
  await run(1);
  await fireEvent(body('mouth-3'), 'load');
  expect(body('speaking')).toBeVisible();
  await rerender(<CharacterMotionPlayer state="listening" size={256} />);
  await display('listening-enter');
  await tick(8);
  await run(2);
  await tick(8);
  await run(3);
  expect(body('neutral')).toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
  await tick(66);
  await run(4);
  expect(body('listening-enter')).not.toBeVisible();
  await tick(1);
  await run(5);
  expect(body('neutral')).not.toBeVisible();
  expect(body('listening-enter')).toBeVisible();
  await tick(958 - 83);
  expect(body('listening-hold')).toBeOnTheScreen();
});

it('Android 듣기 준비 중 말하기가 시작되면 남은 대기를 취소한다', async () => {
  const { run, cancel, frames } = androidFrames();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} />);
  await display('listening-enter');
  await run(0);
  await run(1);
  await rerender(<CharacterMotionPlayer state="speaking" size={256} speech={{ playing: true }} />);
  expect(cancel).toHaveBeenCalledWith(3);
  await run(2);
  expect(frames).toHaveLength(3);
  await display('speaking');
  await run(3);
  await run(4);
  await fireEvent(body('mouth-3'), 'load');
  expect(body('speaking')).toBeVisible();
  expect(body('mouth-3')).toBeVisible();
});

it('Android 이탈의 두 번째 프레임까지 유지 자세를 남기고 이전 표시 이벤트를 무시한다', async () => {
  const { run } = androidFrames();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} />);
  await display('listening-enter');
  await tick(100);
  await run(0);
  expect(body('neutral')).toBeVisible();
  await run(1);
  expect(body('listening-enter')).toBeVisible();
  await tick(958 - 100);
  const hold = body('listening-hold');
  await display('listening-hold');
  await run(2);
  expect(body('listening-enter')).toBeVisible();
  await run(3);
  expect(hold).toBeVisible();
  await rerender(<CharacterMotionPlayer state="neutral" size={256} />);
  await display('listening-exit');
  await run(4);
  await display('listening-hold');
  expect(body('listening-hold')).toBe(hold);
  expect(hold).toBeVisible();
  expect(body('listening-exit')).not.toBeVisible();
  await run(5);
  expect(hold).not.toBeOnTheScreen();
  expect(body('listening-exit')).toBeVisible();
});

it.each(['inactive', 'reduced', 'error', 'replace', 'unmount'] as const)('Android 준비 중 %s 시 예약을 취소하고 늦은 프레임을 무시한다', async reason => {
  const { run, cancel } = androidFrames();
  const { rerender, unmount } = await render(<CharacterMotionPlayer state="thinking" size={256} />);
  const old = body('thinking-enter').props;
  await display('thinking-enter');
  await run(0);
  if (reason === 'unmount') await unmount();
  else if (reason === 'error') await fireEvent(body('thinking-enter'), 'error');
  else await rerender(<CharacterMotionPlayer state="speaking" size={256} speech={{ playing: true }}
    active={reason !== 'inactive'} reduceMotion={reason === 'reduced'} />);
  expect(cancel).toHaveBeenCalledWith(2);
  await run(1);
  await act(() => { old.onDisplay(); });
  if (reason === 'unmount') return;
  expect(body('neutral')).toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
  if (reason === 'replace') expect(body('speaking')).not.toBeVisible();
});

it.each([
  { state: 'listening', enterMs: 958, exitMs: 1167 },
  { state: 'thinking', enterMs: 1042, exitMs: 1042 },
] as const)('times $state enter and exit from first display and holds between them', async ({ state, enterMs, exitMs }) => {
  const { rerender } = await render(<CharacterMotionPlayer state={state} size={256} />);
  await tick(10000);
  const enter = `${state}-enter`;
  await display(enter);
  await tick(enterMs - 1);
  await display(enter);
  expect(body(enter)).toBeOnTheScreen();
  await tick(2);
  expect(body(`${state}-hold`)).toBeOnTheScreen();
  await tick(10000);
  expect(body(`${state}-hold`)).toBeOnTheScreen();
  await rerender(<CharacterMotionPlayer state="neutral" size={256} />);
  const exit = `${state}-exit`;
  await display(exit);
  await tick(exitMs - 1);
  expect(body(exit)).toBeOnTheScreen();
  await tick(2);
  expect(body('neutral')).toBeOnTheScreen();
});

it.each(['listening', 'thinking'] as const)('%s 유지와 이탈 표시가 늦어지면 직전 자세만 유지한다', async state => {
  const { rerender } = await render(<CharacterMotionPlayer state={state} size={256} />);
  const enter = body(`${state}-enter`);
  await display(`${state}-enter`);
  await tick(1200);
  const hold = body(`${state}-hold`);
  expect(body(`${state}-enter`)).toBe(enter);
  expect(enter).toBeVisible();
  expect(hold).not.toBeVisible();
  expect(body('neutral')).not.toBeVisible();
  await display(`${state}-hold`);
  expect(enter).not.toBeOnTheScreen();
  expect(hold).toBeVisible();
  await rerender(<CharacterMotionPlayer state="neutral" size={256} />);
  await tick(2000);
  expect(body(`${state}-hold`)).toBe(hold);
  expect(hold).toBeVisible();
  expect(body(`${state}-exit`)).not.toBeVisible();
  expect(body('neutral')).not.toBeVisible();
  await display(`${state}-exit`);
  expect(hold).not.toBeOnTheScreen();
  expect(body(`${state}-exit`)).toBeVisible();
});

it('유지 이미지가 뜨기 전에 이탈하면 늦은 표시와 오류에도 진입 마지막 자세를 보존한다', async () => {
  const onAssetError = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} onAssetError={onAssetError} />);
  const enter = body('listening-enter');
  await display('listening-enter');
  await tick(958);
  const hold = body('listening-hold').props;
  await rerender(<CharacterMotionPlayer state="neutral" size={256} onAssetError={onAssetError} />);
  await act(() => { hold.onDisplay(); hold.onError(); enter.props.onError(); });
  expect(onAssetError).not.toHaveBeenCalled();
  expect(body('listening-enter')).toBe(enter);
  expect(enter).toBeVisible();
  expect(body('neutral')).not.toBeVisible();
  expect(body('listening-exit')).not.toBeVisible();
  await display('listening-exit');
  expect(enter).not.toBeOnTheScreen();
  expect(body('listening-exit')).toBeVisible();
});

it.each(['inactive', 'reduced', 'error', 'speech'] as const)('진입에서 바로 이탈 대기 중 %s 전환 시 이전 자세를 해제한다', async reason => {
  const { rerender } = await render(<CharacterMotionPlayer state="thinking" size={256} />);
  const enter = body('thinking-enter');
  await display('thinking-enter');
  await rerender(<CharacterMotionPlayer state="neutral" size={256} />);
  await tick(1100);
  const exit = body('thinking-exit');
  const late = exit.props.onDisplay;
  expect(body('thinking-enter')).toBe(enter);
  expect(enter).toBeVisible();
  expect(exit).not.toBeVisible();
  expect(body('neutral')).not.toBeVisible();
  if (reason === 'error') await fireEvent(exit, 'error');
  else await rerender(<CharacterMotionPlayer state={reason === 'speech' ? 'speaking' : 'neutral'}
    size={256} active={reason !== 'inactive'} reduceMotion={reason === 'reduced'} speech={{ playing: reason === 'speech' }} />);
  await act(() => { late(); });
  expect(enter).not.toBeOnTheScreen();
  expect(exit).not.toBeOnTheScreen();
  expect(body('neutral')).toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
});

it('finishes displayed enter and exit while speech has not started', async () => {
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} />);
  await display('listening-enter');
  for (const state of ['thinking', 'speaking'] as const) {
    await rerender(<CharacterMotionPlayer state={state} size={256} speech={{ playing: false }} />);
    expect(body('listening-enter')).toBeOnTheScreen();
  }
  await tick(958);
  await display('listening-exit');
  await rerender(<CharacterMotionPlayer state="thinking" size={256} />);
  expect(body('listening-exit')).toBeOnTheScreen();
  await tick(1167);
  expect(body('thinking-enter')).toBeOnTheScreen();
});

it.each<['listening' | 'thinking', 'enter' | 'hold' | 'exit']>([
  ['listening', 'enter'], ['listening', 'hold'], ['listening', 'exit'],
  ['thinking', 'enter'], ['thinking', 'hold'], ['thinking', 'exit'],
])('%s %s 중 실제 음성이 시작되면 즉시 말하고 이전 타이머와 오류를 무시한다', async (pose, part) => {
  const onAssetError = jest.fn();
  const props = (state: CharacterMotionState) => <CharacterMotionPlayer
    state={state} size={256} speech={{ playing: state === 'speaking' }} onAssetError={onAssetError}
  />;
  const { rerender } = await render(props(pose));
  await display(`${pose}-enter`);
  if (part !== 'enter') {
    await tick(1100);
    await display(`${pose}-hold`);
  }
  if (part === 'exit') {
    await rerender(props('neutral'));
    await display(`${pose}-exit`);
  }
  const previous = body(`${pose}-${part}`).props;
  await rerender(props('speaking'));
  expect(body('speaking')).toHaveProp('source', { testUri: expect.stringMatching(/dodami-speaking-breath\.webp$/) });
  await display('speaking');
  await act(() => { previous.onError(); previous.onDisplay(); });
  await tick(2200);
  expect(onAssetError).not.toHaveBeenCalled();
  expect(body('mouth-3')).toBeOnTheScreen();
  await rerender(props('neutral'));
  expect(screen.queryByTestId('character-motion-mouth-3')).toBeNull();
  expect(body('neutral')).toBeOnTheScreen();
});

it('말하기 도중 종료하면 입을 즉시 닫고 늦은 재생 요청에도 작별은 한 번만 끝낸다', async () => {
  const onEnd = jest.fn();
  const props = (state: CharacterMotionState) => <CharacterMotionPlayer
    state={state} size={256} speech={{ playing: state === 'speaking' }} onEnd={onEnd}
  />;
  const { rerender } = await render(props('speaking'));
  await display('speaking');
  await rerender(props('ending'));
  expect(screen.queryByTestId('character-motion-mouth-3')).toBeNull();
  await display('farewell');
  await rerender(props('speaking'));
  expect(body('farewell')).toBeOnTheScreen();
  await tick(3250);
  await rerender(props('ending'));
  await tick(6000);
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(body('neutral')).toBeOnTheScreen();
});

it('can replace a clip before display and rejects old callbacks when the asset returns', async () => {
  const onAssetError = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} onAssetError={onAssetError} />);
  const old = body('listening-enter').props;
  await rerender(<CharacterMotionPlayer state="thinking" size={256} onAssetError={onAssetError} />);
  expect(body('thinking-enter')).toBeOnTheScreen();
  await rerender(<CharacterMotionPlayer state="listening" size={256} onAssetError={onAssetError} />);
  await act(() => { old.onDisplay(); old.onError(); });
  await tick(1000);
  expect(body('listening-enter')).toBeOnTheScreen();
  expect(onAssetError).toHaveBeenCalledTimes(0);
});

it('latches ending through a displayed enter and exit and completes once after farewell', async () => {
  const onEnd = jest.fn();
  const props = (state: CharacterMotionState) => <CharacterMotionPlayer state={state} size={256} onEnd={onEnd} />;
  const { rerender } = await render(props('thinking'));
  await display('thinking-enter');
  await rerender(props('ending'));
  await rerender(props('speaking'));
  await tick(1042);
  await display('thinking-exit');
  await tick(1042);
  await display('farewell');
  await tick(3249);
  expect(onEnd).toHaveBeenCalledTimes(0);
  await tick(2);
  await tick(10000);
  expect(onEnd.mock.calls).toEqual([[]]);
  expect(body('neutral')).toBeOnTheScreen();
  await rerender(props('listening'));
  expect(body('listening-enter')).toBeOnTheScreen();
});

it('completes if farewell never displays within 5 seconds and when it fails', async () => {
  const onEnd = jest.fn();
  const onAssetError = jest.fn();
  const props = (active: boolean) => <CharacterMotionPlayer state="ending" size={256} active={active} onEnd={onEnd} onAssetError={onAssetError} />;
  const { rerender } = await render(props(true));
  const old = body('farewell').props;
  await tick(4999);
  expect(onEnd).toHaveBeenCalledTimes(0);
  await tick(2);
  await act(() => { old.onDisplay(); old.onError(); });
  expect(onEnd.mock.calls).toEqual([[false]]);
  expect(onAssetError).toHaveBeenCalledTimes(0);
  await rerender(props(false));
  await rerender(props(true));
  await fireEvent(body('farewell'), 'error');
  expect(onAssetError).toHaveBeenCalledTimes(1);
  expect(onEnd.mock.calls).toEqual([[false], [false]]);
  await rerender(props(false));
  await rerender(props(true));
  await display('farewell');
  await tick(3250);
  expect(onEnd.mock.calls).toEqual([[false], [false], []]);
});

it.each(['error', 'reduced'])('작별 재생 도중 %s 시 미완료를 한 번만 전달한다', async reason => {
  const onEnd = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} />);
  await display('farewell');
  await tick(3249);
  if (reason === 'error') await fireEvent(body('farewell'), 'error');
  else await rerender(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} reduceMotion />);
  expect(onEnd.mock.calls).toEqual([[false]]);
  await tick(5000);
  expect(onEnd).toHaveBeenCalledTimes(1);
});

it('removes animation on inactivity and tears down ending timers on unmount', async () => {
  const onEnd = jest.fn();
  const props = (active: boolean) => <CharacterMotionPlayer state="ending" size={256} active={active} onEnd={onEnd} />;
  const { rerender, unmount } = await render(props(true));
  await display('farewell');
  await rerender(props(false));
  expect(body('neutral')).toBeOnTheScreen();
  expect(screen.queryByTestId('character-motion-farewell')).toBeNull();
  await tick(6000);
  await rerender(props(true));
  const old = body('farewell').props;
  await display('farewell');
  await unmount();
  await act(() => { old.onDisplay(); old.onError(); });
  await tick(6000);
  expect(onEnd).toHaveBeenCalledTimes(0);
});

it('renders static home and completes ending when reduce motion is enabled', async () => {
  const onEnd = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="home" size={256} reduceMotion />);
  expect(body('home-static')).toBeOnTheScreen();
  await rerender(<CharacterMotionPlayer state="ending" size={256} reduceMotion onEnd={onEnd} />);
  expect(body('neutral')).toBeOnTheScreen();
  expect(onEnd.mock.calls).toEqual([[false]]);
  await rerender(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} />);
  expect(onEnd).toHaveBeenCalledTimes(1);
});

it('recovers from home body failure on reactivation and uses a native loop', async () => {
  const onAssetError = jest.fn();
  const props = (active: boolean) => <CharacterMotionPlayer state="home" size={256} active={active} onAssetError={onAssetError} />;
  const { rerender } = await render(props(true));
  await display('home');
  expect(body('home').props).toMatchObject({
    autoplay: true, useAppleWebpCodec: false, placeholderContentFit: 'contain',
    placeholder: { testUri: expect.stringMatching(/character.png$/) },
  });
  await tick(15127);
  expect(body('home')).toBeOnTheScreen();
  await fireEvent(body('home'), 'error');
  expect(body('home-static')).toBeOnTheScreen();
  expect(onAssetError).toHaveBeenCalledTimes(1);
  await rerender(props(false));
  await rerender(props(true));
  expect(body('home')).toBeOnTheScreen();
});

it('keeps mouth position and animation on speaking body failure, resets on stop', async () => {
  const onAssetError = jest.fn();
  const props = (playing: boolean) => <CharacterMotionPlayer state="speaking" size={256} speech={{ playing }} onAssetError={onAssetError} />;
  const { rerender } = await render(props(true));
  await fireEvent(body('speaking'), 'error');
  expect(body('neutral')).toBeOnTheScreen();
  await fireEvent(body('mouth-3'), 'load');
  expect(body('mouth-3')).not.toBeVisible();
  await fireEvent(body('neutral'), 'load');
  expect(body('neutral')).toBeVisible();
  expect(body('mouth-3')).toBeVisible();
  expect(body('mouth-3').props.fadeDuration).toBe(0);
  expect(StyleSheet.flatten(body('mouth-3').props.style)).toMatchObject({
    left: 114, top: 94.5, width: 28, height: 15,
  });
  expect(onAssetError).toHaveBeenCalledTimes(1);
  await rerender(props(false));
  expect(screen.queryByTestId('character-motion-mouth-3')).toBeNull();
});

it('두 번째 답변의 네이티브 표시가 늦어져도 입만 보이거나 두 몸이 겹치지 않는다', async () => {
  const pose = (playing: boolean) => <CharacterMotionPlayer state={playing ? 'speaking' : 'neutral'}
    size={256} speech={{ playing }} />;
  const { rerender } = await render(pose(false));
  const poster = body('neutral');
  await fireEvent(poster, 'load');
  await rerender(pose(true));
  const first = body('speaking').props;
  expect(body('neutral')).toBe(poster);
  expect(poster).toBeVisible();
  expect(body('speaking')).not.toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
  await display('speaking');
  expect(poster).toBeVisible();
  expect(body('speaking')).not.toBeVisible();
  expect(body('mouth-3')).not.toBeVisible();
  await fireEvent(body('mouth-3'), 'load');
  expect(body('mouth-3')).toBeVisible();
  expect(body('speaking')).toBeVisible();
  expect(poster).not.toBeVisible();
  await rerender(pose(false));
  await rerender(pose(true));
  await act(() => { first.onDisplay(); first.onError(); });
  expect(body('neutral')).toBe(poster);
  expect(poster).toBeVisible();
  expect(body('speaking')).not.toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
  await display('speaking');
  expect(body('mouth-3')).toBeVisible();
  expect(body('speaking')).toBeVisible();
  expect(poster).not.toBeVisible();
  await rerender(<CharacterMotionPlayer state="speaking" size={256} speech={{ playing: true }} reduceMotion />);
  expect(body('neutral')).toBe(poster);
  expect(poster).toBeVisible();
  expect(screen.queryByTestId(/^character-motion-mouth-/)).toBeNull();
});

it.each([
  { state: 'listening', clip: 'listening-enter' },
  { state: 'thinking', clip: 'thinking-enter' },
  { state: 'ending', clip: 'farewell' },
] as const)('$state 표시 전과 중단 시 같은 기본 자세를 유지한다', async ({ state, clip }) => {
  const props = (active: boolean) => <CharacterMotionPlayer state={state} size={256} active={active} />;
  const { rerender } = await render(props(true));
  const poster = body('neutral');
  expect(poster).toBeVisible();
  expect(body(clip)).not.toBeVisible();
  const old = body(clip).props;
  await display(clip);
  expect(poster).not.toBeVisible();
  expect(body(clip)).toBeVisible();
  await rerender(props(false));
  expect(body('neutral')).toBe(poster);
  expect(poster).toBeVisible();
  await rerender(props(true));
  await act(() => old.onDisplay());
  expect(poster).toBeVisible();
  expect(body(clip)).not.toBeVisible();
});

it('keeps the neutral fallback alone after a non-speaking error until reactivation', async () => {
  const onAssetError = jest.fn();
  const props = (state: CharacterMotionState, active = true) => (
    <CharacterMotionPlayer state={state} size={256} active={active} speech={{ playing: true }}
      onAssetError={onAssetError} />
  );
  const { rerender } = await render(props('listening'));
  await fireEvent(body('listening-enter'), 'error');
  expect(body('neutral')).toBeOnTheScreen();
  await rerender(props('speaking'));
  expect(body('neutral')).toBeOnTheScreen();
  expect(screen.queryByTestId('character-motion-mouth-3')).toBeNull();
  expect(onAssetError).toHaveBeenCalledTimes(1);
  await rerender(props('speaking', false));
  await rerender(props('speaking'));
  expect(body('speaking')).toBeOnTheScreen();
});

it('finishes a displayed exit even if the ending request is over five seconds old', async () => {
  const onEnd = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} onEnd={onEnd} />);
  await display('listening-enter');
  await rerender(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} />);
  await tick(958);
  expect(body('listening-exit').props.placeholder).toEqual({
    testUri: expect.stringMatching(/dodami-listening-hold.webp$/),
  });
  await tick(4000);
  await display('listening-exit');
  await tick(1166);
  expect(body('listening-exit')).toBeOnTheScreen();
  await tick(2);
  expect(body('farewell')).toBeOnTheScreen();
  await tick(4998);
  expect(onEnd).toHaveBeenCalledTimes(0);
  await tick(2);
  expect(onEnd).toHaveBeenCalledTimes(1);
});

it('moves to farewell if the exit never displays during ending', async () => {
  const onEnd = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="listening" size={256} onEnd={onEnd} />);
  await display('listening-enter');
  await rerender(<CharacterMotionPlayer state="ending" size={256} onEnd={onEnd} />);
  await tick(958);
  await tick(4999);
  expect(body('listening-exit')).toBeOnTheScreen();
  await tick(2);
  expect(body('farewell')).toBeOnTheScreen();
  expect(onEnd).toHaveBeenCalledTimes(0);
});

it('keeps a queued exit during ending when a late speech request arrives', async () => {
  const onEnd = jest.fn();
  const props = (state: CharacterMotionState) => <CharacterMotionPlayer
    state={state} size={256} speech={{ playing: state === 'speaking' }} onEnd={onEnd}
  />;
  const { rerender } = await render(props('listening'));
  await display('listening-enter');
  await tick(958);
  expect(body('listening-hold')).toBeOnTheScreen();
  await rerender(props('ending'));
  await rerender(props('speaking'));
  expect(body('listening-exit')).toBeOnTheScreen();
  await display('listening-exit');
  await tick(1167);
  await display('farewell');
  await tick(3250);
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(body('neutral')).toBeOnTheScreen();
});

it('Android 작별 복귀는 준비한 중립 자세를 유지하고 새 홈 WebP가 준비되면 교체한다', async () => {
  const { run } = androidFrames();
  mockStart.mockClear();
  const home = (pauseHome = false, holdHome = false) => (
    <CharacterMotionPlayer state="home" size={441} pauseHome={pauseHome} holdHome={holdHome} />
  );
  const { rerender } = await render(home());
  await display('home');
  await run(0);
  await run(1);
  const old = body('home').props;
  await rerender(home(true));
  const neutral = body('home-static');
  expect(neutral.props.source.testUri).toMatch(/dodami-neutral\.png$/);
  await fireEvent(neutral, 'load');
  await rerender(home(false, true));
  expect(screen.queryByTestId('character-motion-home')).toBeNull();
  expect(body('home-static')).toBe(neutral);
  expect(neutral).toBeVisible();
  await tick(350);
  await rerender(home());
  await act(() => { old.onDisplay(); old.onError(); });
  expect(mockStart).not.toHaveBeenCalled();
  expect(body('home-static')).toBe(neutral);
  expect(neutral.props.source.testUri).toMatch(/dodami-neutral\.png$/);
  expect(neutral).toBeVisible();
  expect(body('home')).not.toBeVisible();
  await display('home');
  await run(2);
  await run(3);
  expect(neutral).toBeVisible();
  await tick(83);
  await run(4);
  expect(body('home')).toBeVisible();
  expect(neutral).not.toBeVisible();
  const fresh = body('home');
  await rerender(home(true));
  await rerender(home());
  expect(body('home')).toBe(fresh);
  expect(mockStart).toHaveBeenCalledTimes(1);
});

it.each(['로딩', '첫 프레임 준비'])('Android 작별 복귀 후 홈 WebP %s 중 오류가 나면 홈 정지 이미지를 유지한다', async phase => {
  const { run } = androidFrames();
  const onAssetError = jest.fn();
  const { rerender } = await render(<CharacterMotionPlayer state="home" size={441} holdHome />);
  await rerender(<CharacterMotionPlayer state="home" size={441} onAssetError={onAssetError} />);
  expect(body('home-static').props.source.testUri).toMatch(/dodami-neutral\.png$/);
  const late = body('home').props.onDisplay;
  if (phase === '첫 프레임 준비') {
    await display('home');
    await run(0);
  }
  await fireEvent(body('home'), 'error');
  expect(body('home-static').props.source.testUri).toMatch(/character\.png$/);
  await tick(100);
  if (phase === '첫 프레임 준비') await run(1);
  await act(() => { late(); });
  expect(onAssetError).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('character-motion-home')).toBeNull();
  expect(body('home-static')).toBeVisible();
  expect(body('home-static').props.source.testUri).toMatch(/character\.png$/);
});

it.each([true, false])('keeps the same WebP paused during conversation (already displayed: %s)', async displayed => {
  mockStop.mockClear();
  mockStart.mockClear();
  const home = (pauseHome: boolean) => <CharacterMotionPlayer state="home" size={441} pauseHome={pauseHome} />;
  const { rerender } = await render(home(false));
  const image = body('home');
  if (displayed) await display('home');
  await rerender(home(true));
  expect(mockStop).toHaveBeenCalledTimes(displayed ? 1 : 0);
  if (!displayed) await display('home');
  await rerender(home(true));
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(mockStart).not.toHaveBeenCalled();
  expect(body('home')).toBe(image);
  await rerender(home(false));
  await rerender(home(false));
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(body('home')).toBe(image);
});

it('keeps home autoplay off on redisplay after resizing and resumes the same image once', async () => {
  mockStart.mockClear();
  mockStop.mockClear();
  const home = (size: number, pauseHome: boolean) => <CharacterMotionPlayer state="home" size={size} pauseHome={pauseHome} />;
  const { rerender } = await render(home(441, false));
  const image = body('home');
  const source = image.props.source;
  await display('home');
  await rerender(home(441, true));
  expect(body('home')).toHaveProp('autoplay', false);
  await rerender(home(390, true));
  await display('home');
  expect(body('home')).toBe(image);
  expect(body('home').props.source).toBe(source);
  expect(body('home')).toHaveProp('autoplay', false);
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockStop).toHaveBeenCalledTimes(1);
  await rerender(home(390, false));
  await display('home');
  expect(body('home')).toBe(image);
  expect(body('home')).toHaveProp('autoplay', true);
  expect(mockStart).toHaveBeenCalledTimes(1);
});

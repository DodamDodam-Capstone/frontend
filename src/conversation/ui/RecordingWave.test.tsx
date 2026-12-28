import { afterEach, expect, it, jest } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import { Animated } from 'react-native';

import type { VoiceControls } from '../voiceTypes';
import { RecordingWave } from './RecordingWave';

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

function setup() {
  const pulse = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() };
  const loop = jest.spyOn(Animated, 'loop').mockReturnValue(pulse);
  const timing = jest.spyOn(Animated, 'timing').mockImplementation((value, config) => ({
    start() { (value as Animated.Value).setValue(config.toValue as number); },
    stop: jest.fn(), reset: jest.fn(),
  }));
  const remove = jest.fn();
  const subscribeMetering = jest.fn<NonNullable<VoiceControls['subscribeMetering']>>(() => remove);
  const voice: VoiceControls = {
    phase: 'recording', subscribeMetering, onPress: jest.fn(), onConfirm: jest.fn(), onDismiss: jest.fn(),
  };
  const emit = (db?: number) => act(() => subscribeMetering.mock.calls[0][0](db));
  return { voice, emit, subscribeMetering, remove, pulse, loop, timing };
}

it('버튼 뒷면에 배치하고 발화 중 음량에 따라 크기를 조절하며 무음과 미지원에서 숨긴다', async () => {
  const { voice, emit, remove, pulse, timing, loop } = setup();
  const view = await render(<RecordingWave voice={voice} scale={0.5} reduceMotion={false} />);
  const wave = screen.getByTestId('recording-wave', { includeHiddenElements: true });
  expect(screen.queryByTestId('recording-wave')).toBeNull();
  expect(wave.props.pointerEvents).toBe('none');
  expect(wave).toHaveStyle({ position: 'absolute', top: -10, left: -10, width: 137, height: 82, opacity: 0 });
  for (const db of [undefined, NaN, Infinity, 1, -160, -45]) await emit(db);
  expect(loop).not.toHaveBeenCalled();
  await emit(-30);
  expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    duration: 6857, useNativeDriver: true, isInteraction: false,
  }));
  expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 0.5, duration: 200 }));
  await emit(0);
  expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 1 }));
  expect(pulse.start).toHaveBeenCalledTimes(1);
  await emit(-160);
  expect(pulse.stop).toHaveBeenCalledTimes(1);
  await emit(-25);
  await emit();
  expect(pulse.stop).toHaveBeenCalledTimes(2);
  await emit(-25);
  await view.unmount();
  expect(pulse.stop).toHaveBeenCalledTimes(3);
  expect(remove).toHaveBeenCalledTimes(1);
});

it('예시 음성의 4.8초 경계에서도 파형만 70% 속도로 진행해 쉼 뒤 위상을 이어간다', async () => {
  jest.useFakeTimers();
  const { voice, emit, timing } = setup();
  await render(<RecordingWave voice={voice} scale={1} reduceMotion={false} />);
  await emit(-20);
  await emit(-160);
  jest.advanceTimersByTime(4800);
  await emit(-20);
  const cycles = timing.mock.calls.filter(([, config]) => config.duration === 6857);
  expect(cycles).toHaveLength(2);
  expect(cycles[0][1].toValue).toBe(1);
  expect(cycles[1][1].toValue).toBeCloseTo(1.7, 4);
});

it('동작 줄이기와 녹음 종료에서 파형과 구독을 제거하고 레벨이 없으면 재생하지 않는다', async () => {
  const { voice, subscribeMetering, emit, remove, pulse } = setup();
  const element = (controls: VoiceControls, reduceMotion = false) =>
    <RecordingWave voice={controls} scale={1} reduceMotion={reduceMotion} />;
  const view = await render(element(voice, true));
  await view.rerender(element({ ...voice, subscribeMetering: undefined }));
  expect(subscribeMetering).not.toHaveBeenCalled();
  await view.rerender(element(voice));
  await emit(-20);
  await view.rerender(element(voice, true));
  expect(pulse.stop).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(view.toJSON()).toBeNull();
  await view.rerender(element(voice));
  await view.rerender(element({ ...voice, phase: 'stopping' }));
  expect(remove).toHaveBeenCalledTimes(2);
  expect(view.toJSON()).toBeNull();
});

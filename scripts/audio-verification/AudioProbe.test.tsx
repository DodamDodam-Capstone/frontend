import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { jest, expect, beforeEach, test } from '@jest/globals';
import type { RecordingStatus } from 'expo-audio';

import { getMicrophonePermission } from '../../src/onboarding/microphonePermission';
import { AudioProbe } from './AudioProbe';

const mockPlayer = { replace: jest.fn(), play: jest.fn(), pause: jest.fn() };
const mockUsePlayer = jest.fn((_source: unknown, _options?: unknown) => mockPlayer);
const mockRecorder = { prepareToRecordAsync: jest.fn(), record: jest.fn(), stop: jest.fn() };
let mockOnFinish: (status: RecordingStatus) => void;
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: jest.fn(async () => {}),
  setIsAudioActiveAsync: jest.fn(async () => {}),
  useAudioPlayer: (source: unknown, options?: unknown) => mockUsePlayer(source, options),
  useAudioRecorder: (_options: unknown, listener: typeof mockOnFinish) => {
    mockOnFinish = listener;
    return mockRecorder;
  },
}));
jest.mock('../../src/onboarding/microphonePermission');
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
beforeEach(() => { jest.clearAllMocks(); });

test('거부 상태에서 기준 음원은 재생할 수 있고 녹음은 준비되지 않는다', async () => {
  jest.mocked(getMicrophonePermission).mockResolvedValue('blocked');
  await render(<AudioProbe />);
  await press('기준 음원 재생');
  expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  await press('녹음 시작');
  expect(mockRecorder.prepareToRecordAsync).not.toHaveBeenCalled();
  expect(screen.getByText('마이크 권한이 없어 녹음을 시작하지 않았어요.')).toBeVisible();
});

test('이번 녹음의 완료 이벤트에서 받은 파일만 재생한다', async () => {
  jest.mocked(getMicrophonePermission).mockResolvedValue('granted');
  await render(<AudioProbe />);
  await press('녹음 시작');
  expect(mockRecorder.record).toHaveBeenCalledTimes(1);
  expect(mockUsePlayer).toHaveBeenCalledWith(null, { keepAudioSessionActive: true });
  await press('녹음 정지');
  expect(mockRecorder.stop).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '내 녹음 재생' })).toBeDisabled();
  const url = 'file:///Documents/ExpoAudio/recording-proof.m4a';
  await act(() => mockOnFinish({ id: '1', isFinished: true, hasError: false, error: null, url }));
  await press('내 녹음 재생');
  expect(mockPlayer.replace).toHaveBeenLastCalledWith({ uri: url });
});

test('네이티브 녹음 실패 후 빈 파일을 재생 대상으로 남기지 않는다', async () => {
  jest.mocked(getMicrophonePermission).mockResolvedValue('granted');
  await render(<AudioProbe />);
  await press('녹음 시작');
  await press('녹음 정지');
  await act(() => mockOnFinish({ id: '1', isFinished: true, hasError: true, error: 'failed', url: null }));
  expect(screen.getByText('기기가 녹음 오류를 보고했어요.')).toBeVisible();
  expect(screen.getByRole('button', { name: '내 녹음 재생' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '녹음 시작' })).toBeEnabled();
});

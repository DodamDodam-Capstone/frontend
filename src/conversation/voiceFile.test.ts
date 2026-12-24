import { expect, it } from '@jest/globals';
import { createVoiceFile, MAX_VOICE_BYTES } from './voiceFile';
import { voiceFileFixture as sample } from './voiceFileFixture';

it.each([[1, 149, 0], [29999, MAX_VOICE_BYTES - 1, 1], [30000, MAX_VOICE_BYTES, 0]])(
  '녹음 %dms %d바이트 mvhd v%d 원본 보존과 폐기', async (ms, size, version) => {
    const bytes = sample(ms, size, version);
    const file = createVoiceFile(bytes);
    expect(file.duration).toBe(ms / 1000);
    const copy = await file.bytes();
    expect(copy.length).toBe(size);
    copy.fill(0);
    expect((await file.bytes())[4]).toBe(bytes[4]);
    file.dispose();
    expect(file.size).toBe(0);
    await expect(file.bytes()).rejects.toThrow('recordingError');
  });

it('빈 파일·헤더만 있는 파일·잘못된 길이·잘린 파일·한도 초과는 전송할 수 없다', () => {
  expect(() => createVoiceFile(new Uint8Array())).toThrow('recordingError');
  expect(() => createVoiceFile(sample(1, 148))).toThrow('format');
  expect(() => createVoiceFile(sample(0, 149))).toThrow('recordingError');
  expect(() => createVoiceFile(sample(1, 180).slice(0, 150))).toThrow('format');
  expect(() => createVoiceFile(sample(30001, 149))).toThrow('tooLong');
  expect(() => createVoiceFile(sample(1, MAX_VOICE_BYTES + 1))).toThrow('tooLarge');
});

it.each([['vide', 'avc1'], ['vide', 'mp4a'], ['soun', 'alac']])('%s/%s 잘못된 트랙을 차단한다', (handler, codec) => {
  expect(() => createVoiceFile(sample(1, 149, 0, handler, codec))).toThrow('format');
});

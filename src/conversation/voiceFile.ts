// SCRUM-138 DEV 기준. 배포 환경 업로드 규격은 통합 검증에서 별도로 확인한다.
export const MAX_VOICE_SECONDS = 30;
export const MAX_VOICE_BYTES = 2 * 1024 * 1024;

export class VoiceFileError extends Error {
  constructor(readonly dialog: 'tooLong' | 'tooLarge' | 'format' | 'recordingError') {
    super(dialog);
  }
}

export function checkVoiceSize(size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new VoiceFileError('recordingError');
  if (size > MAX_VOICE_BYTES) throw new VoiceFileError('tooLarge');
}

// stop() 뒤에는 양 플랫폼 모두 녹음 시간이 초기화된다. 화면 타이머 대신
// Expo가 기록한 M4A의 mvhd 시간과 실제 미디어 데이터 존재 여부를 확인한다.
function movieDuration(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function box(name: string, start = 0, end = bytes.length) {
    for (let offset = start; offset + 8 <= end;) {
      const length = view.getUint32(offset);
      const header = length === 1 ? 16 : 8;
      if (offset + header > end) break;
      const size = length === 1 ? view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12)
        : length || end - offset;
      if (size < header || size > end - offset) break;
      const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      if (type === name && size > header) return { start: offset + header, end: offset + size };
      offset += size;
    }
    throw new VoiceFileError('format');
  }
  box('ftyp');
  box('mdat');
  const movie = box('moov');
  const track = box('trak', movie.start, movie.end);
  const media = box('mdia', track.start, track.end);
  const handler = box('hdlr', media.start, media.end);
  if (handler.start + 12 > handler.end || view.getUint32(handler.start + 8) !== 0x736f756e /* soun */) {
    throw new VoiceFileError('format');
  }
  const info = box('minf', media.start, media.end);
  const table = box('stbl', info.start, info.end);
  const description = box('stsd', table.start, table.end);
  if (description.start + 8 > description.end || view.getUint32(description.start + 4) !== 1) throw new VoiceFileError('format');
  box('mp4a', description.start + 8, description.end);
  const header = box('mvhd', movie.start, movie.end);
  const version = view.getUint8(header.start);
  const scaleOffset = header.start + (version === 1 ? 20 : 12);
  if (version > 1 || scaleOffset + (version === 1 ? 12 : 8) > header.end) throw new VoiceFileError('format');
  const scale = view.getUint32(scaleOffset);
  const ticks = version === 1 ? view.getUint32(scaleOffset + 4) * 2 ** 32 + view.getUint32(scaleOffset + 8)
    : view.getUint32(scaleOffset + 4);
  if (!scale || !ticks) throw new VoiceFileError('recordingError');
  return ticks / scale;
}

// Expo fetch는 {uri}를 직렬화하지 않는다. 최초 파일 바이트만 메모리에 두고
// 전송용 복사본을 제공한다. 복구 수신자도 같은 객체를 받으며 폐기 뒤에는 읽을 수 없다.
export function createVoiceFile(source: Uint8Array) {
  checkVoiceSize(source.byteLength);
  const duration = movieDuration(source);
  if (duration > MAX_VOICE_SECONDS) throw new VoiceFileError('tooLong');
  let data: Uint8Array | undefined = source.slice();
  return Object.freeze({
    name: 'voice.m4a', type: 'audio/mp4', duration,
    get size() { return data?.length ?? 0; },
    async bytes() {
      if (!data) throw new VoiceFileError('recordingError');
      return data.slice();
    },
    dispose() {
      data?.fill(0);
      data = undefined;
    },
  });
}

export type VoiceFile = ReturnType<typeof createVoiceFile>;

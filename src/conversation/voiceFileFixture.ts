// 녹음 원본이나 합성 음성 없이 컨테이너 구조와 경계만 재현하는 테스트 전용 자료.
export function voiceFileFixture(
  duration: number | { ticks: number; timescale: number } = 1000,
  size = 149, version = 0, handler = 'soun', codec = 'mp4a',
) {
  const { ticks, timescale } = typeof duration === 'number' ? { ticks: duration, timescale: 1000 } : duration;
  const bytes = new Uint8Array(size);
  const data = new DataView(bytes.buffer);
  function tag(offset: number, type: string) {
    bytes.set(Array.from(type, c => c.charCodeAt(0)), offset);
  }
  function header(offset: number, type: string, length: number) {
    data.setUint32(offset, length);
    tag(offset + 4, type);
  }
  header(0, 'ftyp', 12);
  tag(8, 'M4A ');
  header(12, 'moov', 128);
  header(20, 'mvhd', 40);
  bytes[28] = version;
  data.setUint32(version ? 48 : 40, timescale);
  data.setUint32(version ? 56 : 44, ticks);
  header(60, 'trak', 80);
  header(68, 'mdia', 72);
  header(76, 'hdlr', 20);
  tag(92, handler);
  header(96, 'minf', 44);
  header(104, 'stbl', 36);
  header(112, 'stsd', 28);
  data.setUint32(124, 1);
  header(128, codec, 12);
  header(140, 'mdat', size - 140);
  return bytes;
}

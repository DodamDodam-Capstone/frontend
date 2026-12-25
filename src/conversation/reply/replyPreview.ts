import { readEnvironment } from '../../config/env';
import { audioPath } from './replyData';

const fixtureMime = 'audio/mp4';
const sampleTurnId = '77777777-7777-4777-8777-777777777777';
const sampleKey = '88888888-8888-4888-8888-888888888888';

export function previewMode() {
  const env = readEnvironment();
  if (env.appEnv !== 'development' || env.apiMode !== 'mock') return;
  const mode = process.env.EXPO_PUBLIC_REPLY_PREVIEW;
  if (mode === 'voice' || mode === 'audio' || mode === 'failed' || mode === 'silent' || mode === 'expired' || mode === 'unavailable'
    || mode === 'omitted' || mode === 'failedEmpty') return mode;
}

// 자동 예시와 수동 녹음 시험은 같은 방문에서 혼용하지 않는다. 실제 녹음은 전사하지 않는다.
export function previewReply(childId: string, conversationId: string, upload?: {
  turnId: string; clientRequestId: string; sequence: number; expiresAt: number;
}) {
  const mode = previewMode();
  if (!mode || (mode === 'voice') !== !!upload) return;
  const turnId = upload?.turnId ?? sampleTurnId;
  const clientRequestId = upload?.clientRequestId ?? sampleKey;
  const owner = { childId, conversationId, turnId, clientRequestId };
  const failed = mode === 'failed' || mode === 'failedEmpty';
  const hidden = mode === 'omitted' || mode === 'failedEmpty';
  return { owner, data: {
    turn: {
      turnId, clientRequestId, sequence: upload?.sequence ?? 1, status: failed ? 'FAILED' : 'SUCCEEDED', errorCode: failed ? 'AI_UPSTREAM_FAILED' : null,
      childText: upload ? null : '토끼가 사는 집이야. 창문도 있어!', childTextVisibility: upload ? 'OMITTED' : 'VISIBLE',
      replyText: hidden ? null : '토끼가 창밖으로 뭘 볼 수 있을까?', replyTextVisibility: hidden ? 'OMITTED' : 'VISIBLE',
    },
    audio: failed || mode === 'silent' || mode === 'omitted' ? null : {
      url: '/api/v1' + audioPath(owner, turnId), contentType: fixtureMime,
      expiresAt: new Date(upload?.expiresAt ?? Date.now() + 60000).toISOString(),
    },
  } };
}

export function greetingEnabled() {
  const { appEnv, apiMode } = readEnvironment();
  const mode = previewMode();
  return appEnv === 'development' && apiMode === 'mock' && (!mode || mode === 'voice');
}

// 정식 음원이 확정되기 전까지 개발용 공통 인사와 답변 시험은 이 번들 자산만 사용한다.
export function greetingAsset() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 실제 재생을 준비할 때만 자산 모듈을 불러온다.
  const { Asset }: typeof import('expo-asset') = require('expo-asset');
  const asset = Asset.fromModule(require('../../../scripts/character-motion/fixtures/dodami-greeting-audio.m4a'));
  const uri = asset.localUri ?? asset.uri;
  // Android raw 리소스 이름, 앱 로컬 파일, 루프백 Metro 자산만 허용한다.
  if (!uri || !/^(?:file:\/|asset:\/|android\.resource:\/\/|[\w-]+$|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/)/.test(uri)) {
    throw new Error('Unsupported preview source');
  }
  return asset;
}

export async function previewAudio() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 명시적 시험 실행에서만 파일을 연다.
  const { File }: typeof import('expo-file-system') = require('expo-file-system');
  const asset = greetingAsset();
  const { localUri } = await asset.downloadAsync();
  if (!localUri) throw new Error('Preview unavailable');
  const bytes = await new File(localUri).bytes();
  return new Response(bytes.slice().buffer, { status: 200, headers: { 'Content-Type': fixtureMime, 'Cache-Control': 'no-store' } });
}

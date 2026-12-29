import type { ApiClient, ApiResult } from '../../api/client';
import { classifyRecovery } from '../../api/recovery';
import { parseApiResponse } from '../../api/response';
import { acceptAudio, audioExtension, type ReplyAudio } from './replyData';

export type ReplyMedia = { bytes: Uint8Array; extension: string };
type Outcome = { kind: 'ready'; media: ReplyMedia }
  | { kind: 'expired' | 'unavailable' | 'closed' | 'ended' | 'ignored' | 'missing' };
export type AudioControls = {
  current: () => boolean;
  signal: AbortSignal;
  onProtectedResponse?: () => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

export async function requestReplyAudio(client: ApiClient, audio: ReplyAudio, controls: AudioControls): Promise<Outcome> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && controls.current() && client.isCurrentContext(context);
  const ignored = { kind: 'ignored' } as const;
  if (!current()) return ignored;
  if (Date.now() >= audio.expiresAt) return { kind: 'expired' };
  const result = await client.request({
    path: audio.path, method: 'GET', signal: controls.signal,
    headers: { Accept: acceptAudio, 'Cache-Control': 'no-store' },
  }, current);
  if (!current() || result.kind === 'stale_response') return ignored;
  if (result.kind !== 'response') return { kind: 'unavailable' };
  if ([401, 403, 409].includes(result.response.status)) controls.onProtectedResponse?.();
  if (result.response.status === 401 && await controls.receiveProtectedAuthResult(result, current)) return ignored;
  if (!current()) return ignored;
  // 본문이 비정상인 권한 거절도 대화 노출을 끝낸다. 인증 만료 자체는 공통 처리에서 판정한다.
  if (result.response.status === 401 || result.response.status === 403) return { kind: 'closed' };
  const parsed = await parseApiResponse(result.response, { kind: 'binary', statuses: [200] });
  if (parsed.kind === 'bytes') {
    const bytes = new Uint8Array(parsed.bytes);
    const extension = audioExtension(parsed.meta.headers.contentType);
    if (current() && extension === audio.extension && Date.now() < audio.expiresAt) return { kind: 'ready', media: { bytes, extension } };
    bytes.fill(0);
  }
  if (!current()) return ignored;
  switch (classifyRecovery(parsed, 'general').kind) {
    case 'child_session_required':
    case 'service_hours_closed':
    case 'conversation_closing':
      return { kind: 'closed' };
    case 'conversation_ended':
      return { kind: 'ended' };
    case 'resource_not_found':
      return { kind: 'missing' };
    case 'audio_expired':
      return { kind: 'expired' };
    default:
      return { kind: 'unavailable' };
  }
}

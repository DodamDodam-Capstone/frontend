import { isUuid } from '../api/accountView';
import type { ApiClient, ApiResult } from '../api/client';
import type { CsrfFailure } from '../api/csrf';
import { classifyRecovery, parseRetryAfter } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';
import { MAX_VOICE_BYTES, MAX_VOICE_SECONDS, type VoiceFile } from './voiceFile';

export type VoiceUpload = Readonly<{
  childId: string;
  conversationId: string;
  clientRequestId: string;
  file: VoiceFile;
}>;

export type VoiceOutcome =
  | { kind: 'succeeded'; turnId: string }
  | { kind: 'processing'; turnId: string; statusUrl: string }
  | { kind: 'lost'; network?: true }
  | { kind: 'failed'; turnId: string; errorCode?: string }
  | { kind: 'limited'; retryAt?: number }
  | { kind: 'ignored' | 'closed' | 'network' | 'csrf_invalid' | 'validation_failed'
    | 'turn_in_progress' | 'idempotency_conflict' | 'audio_too_large' | 'audio_format_unsupported'
    | 'request_too_large' | 'unsupported_media_type' | 'stt_no_speech' | 'ai_upstream_failed' | 'ai_timeout' };

type Controls = {
  current: () => boolean;
  signal: AbortSignal;
  sent: () => void;
  onRejected?: () => void;
  acceptFinal?: (turnId: string, data: unknown) => boolean;
  onLimited: (until: number) => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readTurn(data: unknown, status: number, request: VoiceUpload, path: string): VoiceOutcome {
  const lost = { kind: 'lost' } as const;
  const matches = (value: Record<string, unknown>) => (['childId', 'conversationId', 'clientRequestId'] as const)
    .every(key => !(key in value) || (isUuid(value[key]) && value[key].toLowerCase() === request[key].toLowerCase()));
  if (!record(data) || !matches(data)) return lost;
  if (status === 202) {
    const { turnId, statusUrl } = data;
    if (!isUuid(turnId) || data.status !== 'PROCESSING' || typeof statusUrl !== 'string') return lost;
    const expected = path + '/' + turnId;
    if (statusUrl !== '/api/v1' + expected && statusUrl !== expected) return lost;
    return { kind: 'processing', turnId, statusUrl };
  }
  const turn = data.turn;
  if (!record(turn) || !matches(turn) || !isUuid(turn.turnId)) return lost;
  if (turn.status === 'SUCCEEDED') return { kind: 'succeeded', turnId: turn.turnId };
  if (status === 200 && turn.status === 'FAILED') {
    return { kind: 'failed', turnId: turn.turnId, errorCode: typeof turn.errorCode === 'string' ? turn.errorCode : undefined };
  }
  return lost;
}

function csrfLimit(failure?: CsrfFailure): VoiceOutcome | undefined {
  if (failure?.reason === 'deferred') return { kind: 'limited', retryAt: failure.retryAt };
  if (failure?.reason === 'http' && failure.sharedLimit) return { kind: 'limited', retryAt: failure.sharedLimit.retryAt };
}

function confirmedRejection(status: number, retryAt?: number): VoiceOutcome | undefined {
  switch (status) {
    case 400:
    case 422: return { kind: 'validation_failed' };
    case 401:
    case 403:
    case 404: return { kind: 'closed' };
    case 413: return { kind: 'request_too_large' };
    case 415: return { kind: 'unsupported_media_type' };
    case 429: return { kind: 'limited', retryAt };
  }
}

export async function requestVoice(client: ApiClient, request: VoiceUpload, controls: Controls): Promise<VoiceOutcome> {
  const context = client.captureCurrentContext();
  const current = () => !controls.signal.aborted && client.isCurrentContext(context) && controls.current();
  const ignored = { kind: 'ignored' } as const;
  if (!current()) return ignored;
  const { childId, conversationId, clientRequestId, file } = request;
  if (![childId, conversationId, clientRequestId].every(isUuid)
    || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_VOICE_BYTES
    || !(file.duration > 0 && file.duration <= MAX_VOICE_SECONDS) || file.type !== 'audio/mp4'
    || file.name !== 'voice.m4a') return { kind: 'validation_failed' };
  const path = '/children/' + childId + '/conversations/' + conversationId + '/turns';
  const form = new FormData();
  // Expo fetch는 bytes() 파일 파트를 직접 읽고 표준 FormData는 File만 받는다.
  if ('getParts' in form) {
    (form as unknown as { append(name: string, value: VoiceFile): void }).append('audio', file);
  } else {
    const bytes = await file.bytes();
    if (!current()) return ignored;
    form.append('audio', new File([bytes.buffer], file.name, { type: file.type }));
  }
  form.append('clientRequestId', clientRequestId);
  const body = prepareRequestBody({ kind: 'formData', value: form });
  if (!body.ok) return { kind: 'validation_failed' };
  const result = await client.request({ method: 'POST', path, ...body.value, signal: controls.signal, shareCsrfLimit: true }, () => {
    if (!current() || !file.size) return false;
    controls.sent();
    return true;
  });
  if (!current() || result.kind === 'stale_response') return ignored;
  if (result.kind === 'not_sent') {
    const failure = result.reason === 'csrf_unavailable' ? result.csrf : undefined;
    return csrfLimit(failure) ?? { kind: failure?.reason === 'network' ? 'network' : 'csrf_invalid' };
  }
  if (result.kind === 'transport_error') return { kind: 'lost', network: true };
  const { response } = result;
  // 명확한 거절 상태에서는 본문·CSRF 갱신 대기 중 이탈해도 미확인 전송으로 보관하지 않는다.
  // 409는 처리 중인 발화와 종료를 본문에서 구분해야 한다.
  let retryAt: number | undefined;
  if (response.status === 429) {
    const after = parseRetryAfter(response.headers.get('Retry-After'));
    if (after.kind === 'valid') {
      const until = performance.now() + after.seconds * 1000;
      if (Number.isSafeInteger(Math.ceil(until))) {
        retryAt = until;
        controls.onLimited(until);
      }
    }
  }
  const rejected = confirmedRejection(response.status, retryAt);
  if (rejected) controls.onRejected?.();
  if (response.status === 401) {
    if (await controls.receiveProtectedAuthResult(result, current) || !current()) return ignored;
    return { kind: 'closed' };
  }
  const parsed = await parseApiResponse(response, { kind: 'json', statuses: [200, 201, 202] });
  if (!current()) return ignored;
  if (parsed.kind === 'json') {
    const outcome = readTurn(parsed.data, response.status, request, path);
    if ((outcome.kind === 'succeeded' || outcome.kind === 'failed') && controls.acceptFinal
      && !controls.acceptFinal(outcome.turnId, parsed.data)) return { kind: 'lost' };
    return outcome;
  }
  const { kind } = classifyRecovery(parsed, 'general');
  switch (kind) {
    case 'rate_limited': return { kind: 'limited', retryAt };
    case 'csrf_invalid': {
      const recovery = await client.recoverCsrf(result.context);
      if (!current()) return ignored;
      return (recovery.kind === 'failed' && csrfLimit(recovery.failure)) || { kind };
    }
    case 'conversation_closing':
    case 'conversation_ended':
    case 'service_hours_closed':
    case 'child_session_required':
    case 'resource_not_found':
      return { kind: 'closed' };
    case 'turn_in_progress':
    case 'idempotency_conflict':
    case 'request_too_large':
    case 'audio_too_large':
    case 'unsupported_media_type':
    case 'audio_format_unsupported':
    case 'validation_failed':
    case 'stt_no_speech':
    case 'ai_upstream_failed':
    case 'ai_timeout':
      return { kind };
    default:
      return rejected ?? { kind: 'lost' };
  }
}

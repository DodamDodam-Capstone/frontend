import type { ApiClient } from '../../api/client';
import type { Conversation } from '../conversationData';
import type { VoiceControls } from '../voiceTypes';
import { ownsReply, parseReply, unavailable, type ReplyOwner, type ReplyResult, type ReplyState } from './replyData';
import { playGreeting, playReply } from './replyPlayer';
import { requestReplyAudio, type AudioControls } from './replyRequest';

export type ActiveConversation = Conversation & {
  phase: 'active'; status: 'ACTIVE'; canInput: boolean; greeting?: string; voice?: VoiceControls; reply?: ReplyState;
};

type Options = Pick<AudioControls, 'current' | 'receiveProtectedAuthResult'> & {
  client: ApiClient;
  childId: string;
  read: () => ActiveConversation | undefined;
  publish: (value: ActiveConversation) => void;
  hide: () => void;
  leave: (status: 'CLOSING' | 'ENDED') => void;
};

// iOS 오디오 세션은 화면을 넘어 공유된다. 이전 계정·발화·플레이어 대신 정리 완료 신호만 인계한다.
let releasing: Promise<void> | undefined;

function trackRelease(playback: Promise<unknown>) {
  const clear = () => { if (releasing === release) releasing = undefined; };
  const release = playback.then(clear, clear);
  releasing = release;
}

export function createReplyReceiver(options: Options) {
  let foreground = true;
  let pending: ReplyOwner | undefined;
  let playing: AbortController | undefined;
  let playback: ReturnType<typeof playReply> | undefined;
  let waiting: ActiveConversation | undefined;
  let checkingAccess = false;
  const received = new Set<string>();

  function interrupt() {
    pending = undefined;
    checkingAccess = false;
    // GET만 진행 중이면 해제할 재생기가 없으므로 본문 수신을 기다리지 않는다.
    if (playback) trackRelease(playback);
    playback = undefined;
    playing?.abort();
    playing = undefined;
  }

  function enableInput(state: ActiveConversation) {
    if (!releasing) return options.publish(state);
    const locked: ActiveConversation = { ...state, canInput: false, reply: { ...state.reply, phase: 'loading' } };
    waiting = locked;
    options.publish(locked);
    void releasing.then(() => {
      if (waiting !== locked) return;
      waiting = undefined;
      if (options.current() && options.read() === locked) options.publish(state);
    });
  }

  function stopAudio(reply: ReplyState) {
    interrupt();
    const state = options.read();
    if (state?.reply && state !== waiting && state.reply.phase !== 'done' && options.current()) {
      enableInput({ ...state, canInput: true, reply });
    }
  }

  function setForeground(active: boolean) {
    foreground = active;
    if (!active && !checkingAccess) stopAudio({ phase: 'done' });
  }

  // 화면의 애칭 인사와 발화 목록은 그대로 둔다. 답변과는 오디오 잠금과 이탈 정리만 공유한다.
  async function greet(state: ActiveConversation) {
    const attempt = new AbortController();
    playing = attempt;
    const current = () => foreground && playing === attempt && !attempt.signal.aborted && options.current();
    try {
      if (releasing) await releasing;
      if (!current()) return;
      playback = playGreeting({
        current, signal: attempt.signal,
        playing: audible => {
          if (current()) options.publish({ ...state, reply: { phase: audible ? 'playing' : 'loading' } });
        },
      });
      await playback;
    } catch {
      // 공통 인사 음원이 없어도 이미 표시한 애칭 인사로 계속할 수 있다.
    } finally {
      if (current()) options.publish({ ...state, canInput: true, reply: undefined });
      if (playing === attempt) {
        playback = undefined;
        playing = undefined;
      }
    }
  }

  // 발화 전송 또는 조회를 시작하는 쪽에서 등록하고, 그 요청의 최종 data만 돌려준다.
  // 새 호출·방문 종료 후 도착한 이전 요청은 같은 대화여도 소비하지 않는다.
  function begin(request: ReplyOwner) {
    const state = options.read();
    const owner = { ...request };
    const key = owner.clientRequestId?.toLowerCase();
    if (!foreground || !options.current() || !state || playing || (key && received.has(key))
      || (!state.canInput && !state.processingTurnId) || !ownsReply(owner, options.childId, state)) return;
    pending = owner;
    return async (data: unknown) => {
      if (pending !== owner || !foreground || !options.current() || options.read() !== state) return;
      const result = parseReply(data, owner, state);
      if (!result) return;
      pending = undefined;
      if (key) received.add(key);
      await present(state, result);
    };
  }

  // 전송 요청이 소유한 키·응답 ID와 마지막 순서를 대조한다. 원본 파일과 응답 본문은 넘기지 않는다.
  function prepareUpload(owner: ReplyOwner, data: unknown) {
    const state = options.read();
    const key = owner.clientRequestId?.toLowerCase();
    if (!foreground || !options.current() || playing || state?.voice?.phase !== 'sending'
      || !key || received.has(key) || !ownsReply(owner, options.childId, state)) return;
    const result = parseReply(data, owner, state);
    if (result) {
      pending = undefined;
      received.add(key);
    }
    return result;
  }

  async function present(state: ActiveConversation, result: ReplyResult) {
    const { turns, audio } = result;
    const attempt = audio && new AbortController();
    playing = attempt;
    const current = () => (foreground || checkingAccess) && playing === attempt && options.current();
    const show = (reply: ReplyState) => {
      if (current()) options.publish({ ...state, turns, processingTurnId: null, greeting: undefined, reply,
        canInput: reply.phase === 'done' && (!reply.failure || reply.failure === 'noSpeech') });
    };
    show(result.state);
    if (!audio || !attempt || !current()) return;

    const deadline = performance.now() + (audio.expiresAt - Date.now());
    const valid = () => current() && !checkingAccess && !attempt.signal.aborted && performance.now() < deadline && Date.now() < audio.expiresAt;
    const fallback = unavailable(turns[turns.length - 1]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearExpiry = () => clearTimeout(timer);
    attempt.signal.addEventListener('abort', clearExpiry);
    function expire() {
      if (!current() || !attempt) return;
      const left = deadline - performance.now();
      if (left > 0 && valid()) {
        timer = setTimeout(expire, Math.min(Math.ceil(left), 2147483647));
        return;
      }
      stopAudio(fallback);
    }
    expire();
    try {
      if (releasing) await releasing;
      if (!current()) return;
      const response = await requestReplyAudio(options.client, audio, {
        current, signal: attempt.signal, receiveProtectedAuthResult: options.receiveProtectedAuthResult,
        // 수신된 권한·대화 종료 응답은 음성 자체가 만료돼도 현재 문맥에서 끝까지 판정한다.
        onProtectedResponse: () => {
          clearExpiry();
          checkingAccess = true;
          options.hide();
        },
      });
      if (current() && (checkingAccess || response.kind === 'closed' || response.kind === 'ended')) {
        return options.leave(response.kind === 'ended' ? 'ENDED' : 'CLOSING');
      }
      if (!valid()) {
        if (response.kind === 'ready') response.media.bytes.fill(0);
        if (current()) expire();
        return;
      }
      if (response.kind !== 'ready') return show(fallback);
      playback = playReply(response.media, {
        current: valid, signal: attempt.signal, playing: active => show({ phase: active ? 'playing' : 'loading' }),
      });
      const outcome = await playback;
      show(outcome === 'finished' && valid() ? { phase: 'done' } : fallback);
    } catch {
      if (checkingAccess && current()) options.leave('CLOSING');
      else show(fallback);
    } finally {
      clearExpiry();
      attempt.signal.removeEventListener('abort', clearExpiry);
      if (playing === attempt) {
        checkingAccess = false;
        playback = undefined;
        playing = undefined;
      }
    }
  }

  function dismiss() {
    const state = options.read();
    if (state?.reply?.failure && options.current()) {
      options.publish({ ...state, canInput: true, reply: { phase: 'done' } });
    }
  }

  return { begin, greet, enableInput, prepareUpload, present, dismiss, interrupt, setForeground };
}

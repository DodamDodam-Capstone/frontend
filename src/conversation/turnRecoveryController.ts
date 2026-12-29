import type { ApiClient, ApiResult } from '../api/client';
import { requestTurnStatus, type TurnCheck, type TurnTarget } from './turnRecoveryRequest';
import type { TurnRecoveryView } from './voiceTypes';

// 화면을 떠나도 같은 대화의 조회 기한과 수동 확인 상태만 유지한다. 타이머와 요청은 방문별이다.
export type RecoveryState = {
  target: TurnTarget;
  receivedAt?: number;
  until?: number;
  nextAt?: number;
  dialog?: TurnRecoveryView['dialog'];
  retryAt?: number;
  manual?: boolean;
};

type Options = {
  client: ApiClient;
  state: RecoveryState;
  restored: boolean;
  current: () => boolean;
  publish: (view: TurnRecoveryView) => void;
  progress?: (result: Extract<TurnCheck, { kind: 'processing' }>) => boolean;
  recheck?: () => void;
  complete: (result: Extract<TurnCheck, { kind: 'final' }>) => boolean;
  close: (status: 'CLOSING' | 'ENDED') => void;
  protect: () => void;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
};

// SCRUM-221 FE 임시 기준. 실제 전송과 Mock 모두 같은 발화별 조회 창을 사용한다.
const timing = { first: 1000, interval: 2000, window: 30000 };

export function createTurnRecovery(options: Options) {
  const { state } = options;
  // 종료 확인 중에도 접수 또는 유실 시점부터 센다. 첫 활성화와 재방문은 기한을 갱신하지 않는다.
  const receivedAt = state.receivedAt ?? performance.now();
  state.until ??= receivedAt + timing.window;
  state.nextAt ??= receivedAt + timing.first;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  let inactive = true;
  let stopped = false;
  let protectedResponse = false;
  let view: TurnRecoveryView;

  function current() {
    return !stopped && (!inactive || protectedResponse) && options.current();
  }

  function cancel() {
    clearTimeout(timer);
    clearTimeout(limit);
    // 수동 확인 권한은 현재 방문의 GET 한 번으로 소진된다. 재방문용 시각으로 넘기지 않는다.
    if ((state.manual && !state.dialog) || protectedResponse) {
      state.dialog = (state.retryAt ?? 0) > performance.now() ? 'limited' : 'unknown';
      state.nextAt = undefined;
    } else if (request) {
      state.nextAt = performance.now() + timing.interval;
    }
    request?.abort();
    request = undefined;
  }

  function publish() {
    const next: TurnRecoveryView = {
      phase: !state.target.turnId ? 'checking' : options.restored ? 'resuming' : 'thinking',
      dialog: state.dialog, retryAt: state.retryAt,
      onCheck() {
        if (view !== next || !current() || !state.dialog || request || (state.retryAt ?? 0) > performance.now()) return;
        state.retryAt = undefined;
        state.dialog = undefined;
        state.manual = true;
        state.until = performance.now() + timing.window;
        state.nextAt = performance.now();
        schedule();
      },
    };
    view = next;
    options.publish(next);
  }

  function pause(dialog: NonNullable<TurnRecoveryView['dialog']>) {
    cancel();
    state.dialog = (state.retryAt ?? 0) > performance.now() ? 'limited' : dialog;
    if (current()) publish();
  }

  function exhausted() {
    return state.until !== undefined && performance.now() >= state.until;
  }

  function recheck() {
    stop();
    if (options.recheck) options.recheck();
    else options.close('CLOSING');
  }

  function timeout() {
    if (!current()) return;
    if (protectedResponse) recheck();
    else pause('unknown');
  }

  function schedule() {
    if (!current() || request) return;
    clearTimeout(timer);
    clearTimeout(limit);
    if (state.dialog) return publish();
    const now = performance.now();
    if (state.until === undefined || state.nextAt === undefined || exhausted()) return timeout();
    limit = setTimeout(timeout, Math.ceil(state.until - now));
    publish();
    if (!current()) return;
    const next = Math.max(state.nextAt, state.retryAt ?? 0);
    if (next >= state.until) return;
    const delay = next - now;
    if (delay > 0) timer = setTimeout(check, Math.ceil(delay));
    else void check();
  }

  async function check() {
    if (!current() || request) return;
    if (exhausted()) return timeout();
    const attempt = new AbortController();
    request = attempt;
    state.retryAt = undefined;
    state.nextAt = performance.now() + timing.interval;
    const live = () => current() && request === attempt && !attempt.signal.aborted;
    const result = await requestTurnStatus(options.client, state.target, {
      current: live, signal: attempt.signal, receiveProtectedAuthResult: options.receiveProtectedAuthResult,
      onRetryAfter(retryAt, limited) {
        state.retryAt = retryAt;
        if (limited) state.dialog = 'limited';
      },
      protect() {
        protectedResponse = true;
        options.protect();
      },
    }).catch(() => ({ kind: protectedResponse ? 'recheck' : 'unknown' } as const));
    if (!live()) return;
    request = undefined;
    if (result.kind === 'recheck') return recheck();
    if (result.kind === 'closed' || result.kind === 'ended') {
      return options.close(result.kind === 'ended' ? 'ENDED' : 'CLOSING');
    }
    if (protectedResponse) {
      protectedResponse = false;
      return pause('unknown');
    }
    if (result.kind === 'limited') return pause('limited');
    if (exhausted()) return timeout();
    switch (result.kind) {
      case 'processing':
        if (options.progress && !options.progress(result)) return pause('unknown');
        state.target = result.target;
        break;
      case 'missing':
        // 요청 키가 아직 보이지 않아도 미접수로 단정하거나 다시 전송하지 않는다.
        break;
      case 'final':
        if (!options.complete(result)) return pause('unknown');
        return stop();
      case 'network': return pause('network');
      default: return pause('unknown');
    }
    if (state.manual) return pause('unknown');
    state.nextAt = performance.now() + timing.interval;
    schedule();
  }

  function stop() {
    stopped = true;
    cancel();
  }

  return {
    stop,
    setInactive(value: boolean) {
      if (stopped || inactive === value) return;
      inactive = value;
      if (protectedResponse) return;
      if (value) cancel();
      else schedule();
    },
  };
}

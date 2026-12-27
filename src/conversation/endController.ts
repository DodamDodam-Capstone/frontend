import type { ApiClient } from '../api/client';
import { requestEnd } from './endRequest';
import type { EndControls } from './ui/EndFeedback';

// 인증된 계정·아이·이용일 범위에만 남긴다. 발화·파일·타이머는 다음 방문에 넘기지 않는다.
export type EndIntent = {
  conversationId: string;
  deadline: number;
  phase: 'closing' | 'unavailable' | 'limited' | 'notFound' | 'unconfirmed';
  retryAt?: number;
};

type Options = {
  client: ApiClient;
  childId: string;
  scope: { ending?: EndIntent };
  current: () => boolean;
  activeId: () => string | undefined;
  deadline: () => number;
  prompt: (open: boolean) => void;
  protect: () => void;
  home: (status?: 'ENDED') => void;
  login: () => void;
  recheck: () => void;
};

export function createEndController(options: Options) {
  const { scope, client, childId } = options;
  const listeners = new Set<() => void>();
  let controls: EndControls;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  let inactive = false;
  let stopped = false;

  function current() {
    return !stopped && options.current();
  }

  function publish(phase: EndControls['phase'], retryAt?: number) {
    const enabled = () => controls === next && current() && !inactive;
    const next: EndControls = {
      phase, retryAt,
      onOpen() {
        if (!enabled() || phase !== 'idle' || !options.activeId()) return;
        if (performance.now() >= options.deadline()) return midnight();
        publish('confirm');
        options.prompt(true);
      },
      onCancel() {
        if (!enabled() || phase !== 'confirm') return;
        if (performance.now() >= options.deadline()) return midnight();
        publish('idle');
        options.prompt(false);
      },
      onConfirm() {
        const conversationId = options.activeId();
        if (!enabled() || phase !== 'confirm' || !conversationId || scope.ending) return;
        const deadline = options.deadline();
        if (performance.now() >= deadline) return midnight();
        const intent: EndIntent = { conversationId, deadline, phase: 'unavailable' };
        scope.ending = intent;
        options.protect();
        void send(intent);
      },
      onCheck() {
        if (!enabled() || !scope.ending || (phase !== 'limited' && phase !== 'unavailable')
          || (retryAt !== undefined && performance.now() < retryAt)) return;
        void send(scope.ending);
      },
      onHome() {
        if (enabled() && (phase === 'midnight' || phase === 'notFound' || phase === 'unconfirmed')) finish();
      },
      onLogin() {
        if (enabled() && phase === 'expired') options.login();
      },
    };
    controls = next;
    listeners.forEach(listener => listener());
  }

  function finish(status?: 'ENDED') {
    stopped = true;
    scope.ending = undefined;
    options.home(status);
  }

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  function midnight() {
    if (!current() || controls.phase === 'expired' || controls.phase === 'midnight') return;
    cancel();
    scope.ending = undefined;
    options.protect();
    publish('midnight');
  }

  function schedule() {
    clearTimeout(timer);
    const intent = scope.ending;
    if (!current() || inactive || request || intent?.phase !== 'closing' || intent.retryAt === undefined) return;
    const remaining = intent.retryAt - performance.now();
    if (remaining <= 0) void send(intent);
    else timer = setTimeout(schedule, Math.min(Math.ceil(remaining), 2147483647));
  }

  async function send(intent: EndIntent) {
    if (!current() || inactive || request || scope.ending !== intent) return;
    if (performance.now() >= intent.deadline) return midnight();
    // 전송 중 방문을 잃으면 다음 방문에서는 사용자가 직접 같은 종료 결과를 확인한다.
    const manual = controls.phase === 'unavailable' || controls.phase === 'limited';
    intent.phase = 'unavailable';
    intent.retryAt = undefined;
    const attempt = new AbortController();
    request = attempt;
    publish(manual ? 'lost' : 'closing');
    const owns = () => current() && request === attempt && scope.ending === intent;
    const result = await requestEnd(client, childId, intent.conversationId, {
      signal: attempt.signal, current: () => owns() && performance.now() < intent.deadline,
      onRejection(phase) {
        if (owns()) intent.phase = phase;
      },
      onRetryAt(retryAt: number) {
        // 본문 검증 전에는 대기 기한만 보존한다. 이탈해도 자동 재확인 권한은 생기지 않는다.
        if (owns()) intent.retryAt = retryAt;
      },
    });
    if (!owns()) return;
    request = undefined;
    // 만료 안내는 401을 받은 방문에서만 유효하다. 인증을 다시 확인한 방문에는 수동 확인만 남긴다.
    if (result.kind === 'expired') return publish('expired');
    if (result.kind === 'recheck') {
      // 401 본문만으로 만료를 확정할 수 없으면 세션부터 재검증한다.
      // 같은 계정이어도 확인 버튼을 다시 누르기 전까지 end를 반복하지 않는다.
      return options.recheck();
    }
    if (result.kind === 'outside' || performance.now() >= intent.deadline) return midnight();
    if (result.kind === 'ended') return finish('ENDED');
    if (result.kind === 'denied') return finish();
    intent.phase = result.kind === 'lost' || result.kind === 'ignored' ? 'unavailable' : result.kind;
    if ('retryAt' in result) intent.retryAt = result.retryAt;
    publish(intent.phase, intent.retryAt);
    schedule();
  }

  publish('idle');
  return {
    getSnapshot: () => controls,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    back() {
      if (stopped || scope.ending) return true;
      if (controls.phase === 'idle' && !options.activeId()) return false;
      if (controls.phase === 'confirm') controls.onCancel();
      else controls.onOpen();
      return true;
    },
    restore() {
      const intent = scope.ending;
      if (!intent || !current()) return;
      intent.deadline = Math.min(intent.deadline, options.deadline());
      if (performance.now() >= intent.deadline) return midnight();
      options.protect();
      publish(intent.phase, intent.retryAt);
      schedule();
    },
    setInactive(value: boolean) {
      inactive = value;
      schedule();
    },
    midnight,
    stop() {
      stopped = true;
      cancel();
    },
  };
}

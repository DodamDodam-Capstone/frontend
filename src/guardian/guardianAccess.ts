import type { ApiClient, ApiResult } from '../api/client';
import { requestGuardianAccess } from './accessRequest';
import { markGuardianLock } from './guardianLock';
import type { GuardianSetup } from './guardianSetup';

type Stage = 'pin' | 'checking' | 'invalid' | 'limited' | 'network' | 'expired' | 'forbidden' | 'records' | 'locking' | 'lockFailed';
type Snapshot = Readonly<{ stage: Stage; retryAt?: number }>;
type Action = 'lock' | 'unlock';
type Write = {
  action: Action;
  followsAllUnlocks: boolean;
  status: 'pending' | 'locked' | 'finished' | 'timeout';
  done: Promise<void>;
};
type Session = {
  last?: Write;
  unansweredUnlocks: number;
  limits: Partial<Record<Action, number>>;
  onLimit?: () => void;
};
export type AccessReturn = {
  resume?: 'records' | 'pin' | 'expired' | 'lockFailed' | 'setup';
  until?: number;
  session: Session;
  requirePin: boolean;
  leavingRequiresLock: boolean;
};
type Options = {
  setup: GuardianSetup;
  unlockedUntil?: number;
  current: () => boolean;
  receiveProtectedAuthResult: (result: ApiResult, current: () => boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
  previous?: AccessReturn;
};

export type GuardianAccess = ReturnType<typeof createGuardianAccess>;

// /me 재검증을 마친 같은 계정·아이의 방문만 수신한다. PIN과 기록은 복귀 정보에 담지 않는다.
export function createGuardianAccess(client: ApiClient, options: Options) {
  const { setup, previous } = options;
  const listeners = new Set<() => void>();
  let state: Snapshot | null = null;
  let disposed = false;
  let pending: { controller: AbortController; sent: boolean } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  // 같은 계정·아이로 인계된 요청만 이 객체를 공유한다. 뒤늦은 429도 완료 신호보다 먼저 기록한다.
  const session: Session = previous?.session ?? { limits: {}, unansweredUnlocks: 0 };
  const { limits } = session;
  function activeLimit(key: Action) {
    const deadline = limits[key];
    return deadline !== undefined && deadline > Date.now() ? deadline : undefined;
  }
  let requirePin = previous?.requirePin ?? false;
  let leavingRequiresLock = previous?.leavingRequiresLock ?? false;
  let recheckSetup = false;
  const deadline = options.unlockedUntil;
  let until = setup.hasPin() && !requirePin && deadline !== undefined
    ? Math.min(deadline, previous?.until ?? deadline) : undefined;
  const current = () => !disposed && options.current();

  function show(stage?: Stage, limit?: number) {
    clearTimeout(expiry);
    state = stage ? { stage, retryAt: limit } : null;
    if (stage === 'records' && until !== undefined) {
      // 기록을 한 번이라도 열었으면 만료·재인증 오류 뒤 닫기도 명시적인 아이 모드 전환이다.
      leavingRequiresLock = true;
      expiry = setTimeout(expire, Math.max(0, until - Date.now()));
    }
    listeners.forEach(listener => listener());
  }

  function expire() {
    if (!current() || state?.stage !== 'records') return;
    requirePin = true;
    until = undefined;
    show('expired');
  }

  function prompt(stage: 'pin' | 'expired' = 'pin') {
    const deadline = activeLimit('unlock');
    if (deadline !== undefined) return show('limited', deadline);
    show(stage);
  }

  function open() {
    if (!current() || state || setup.getSnapshot()) return;
    if (!setup.hasPin()) return setup.open();
    if (until !== undefined && until > Date.now()) return show('records');
    prompt(until === undefined ? 'pin' : 'expired');
  }

  function finishLock() {
    // 먼저 보낸 해제가 서버에서 뒤늦게 적용될 수 있으면 홈만 허용한다.
    // 이후 미결 해제 없이 보낸 잠금이 확인될 때까지 재기동 후에도 PIN을 요구한다.
    if (session.last?.followsAllUnlocks) void markGuardianLock(false);
    session.last = undefined;
    limits.lock = undefined;
    leavingRequiresLock = false;
    setup.clearAuthorization();
    show();
  }

  function restoreLock() {
    const write = session.last;
    if (write?.action !== 'lock') return show('lockFailed', activeLimit('lock'));
    if (write.status === 'locked') return finishLock();
    if (write.status !== 'pending') return show('lockFailed', activeLimit('lock'));
    show('locking');
    void write.done.then(() => {
      if (current() && session.last === write && state?.stage === 'locking') restoreLock();
    });
  }

  session.onLimit = () => {
    if (!current() || pending) return;
    if (state?.stage === 'pin' || state?.stage === 'invalid' || state?.stage === 'expired' || state?.stage === 'limited') {
      if (activeLimit('unlock') !== undefined) prompt();
    } else if (state?.stage === 'lockFailed') show('lockFailed', activeLimit('lock'));
  };

  // 화면이 생기기 전 복원한다. 단순 복귀에서는 잠금 또는 해제 POST를 보내지 않는다.
  function restore() {
    if (!previous?.resume || !current() || setup.getSnapshot()) return;
    if (previous.resume === 'lockFailed') return restoreLock();
    if (!setup.hasPin()) return setup.open();
    if (previous.resume === 'records') {
      if (until !== undefined && until > Date.now()) return show('records');
      requirePin = true;
      return prompt('expired');
    }
    prompt(previous.resume === 'expired' ? 'expired' : 'pin');
  }

  async function change(action: { pin: string } | 'lock') {
    if (!current() || pending) return;
    const locking = action === 'lock';
    const key = locking ? 'lock' : 'unlock';
    const attempt = { controller: new AbortController(), sent: false };
    pending = attempt;
    until = undefined;
    requirePin = true;
    if (locking && state?.stage !== 'locking') void markGuardianLock(true);
    show(locking ? 'locking' : 'checking');
    const owns = () => current() && pending === attempt;
    const signal = attempt.controller.signal;
    // 변경 요청은 자동 반복하지 않는다. 무응답도 사용자가 복구할 수 있는 가림 상태로 전환한다.
    const abort = () => attempt.controller.abort();
    let timeout = setTimeout(abort, 30_000);
    const cancelled = new Promise<{ kind: 'network' }>(resolve => {
      signal.addEventListener('abort', () => resolve({ kind: 'network' }), { once: true });
    });
    const send = () => {
      let write: Write | undefined;
      let finish: () => void;
      return requestGuardianAccess(client, action, {
        signal, current: owns,
        sent: () => {
          attempt.sent = true;
          // 선행 요청과 CSRF를 기다린 시간 때문에 실제 전송의 대기 기한을 줄이지 않는다.
          clearTimeout(timeout);
          timeout = setTimeout(abort, 30_000);
          write = {
            action: key, status: 'pending', followsAllUnlocks: session.unansweredUnlocks === 0,
            done: new Promise<void>(resolve => { finish = resolve; }),
          };
          if (!locking) session.unansweredUnlocks++;
          session.last = write;
          signal.addEventListener('abort', () => {
            if (write?.status === 'pending') {
              write.status = 'timeout';
              finish();
            }
          }, { once: true });
        },
        locked: () => {
          if (write?.status === 'pending') write.status = 'locked';
        },
        settled: receivedHeaders => {
          if (!write) return;
          // AbortError도 서버의 거절을 뜻하지 않는다. 응답이 없는 해제는 이 세션에서 계속 미결로 본다.
          if (!locking && receivedHeaders) session.unansweredUnlocks--;
          if (write.status === 'pending') write.status = 'finished';
          finish();
        },
        activeLimit: () => activeLimit(key),
        onLimit: deadline => {
          limits[key] = Math.max(deadline, limits[key] ?? 0);
          session.onLimit?.();
        },
        receiveProtectedAuthResult: options.receiveProtectedAuthResult,
      });
    };
    const prior = session.last;
    const request = prior?.status === 'pending' ? Promise.race([prior.done, cancelled]).then(send) : send();
    const result = await Promise.race([request, cancelled]).catch(() => ({ kind: 'network' } as const));
    clearTimeout(timeout);
    if (!owns()) return;
    pending = undefined;
    if (result.kind === 'limited' && result.retryAt !== undefined) {
      limits[key] = Math.max(result.retryAt, limits[key] ?? 0);
    }
    if (result.kind === 'recheck' || result.kind === 'ignored') return options.refresh();
    if (locking) {
      if (result.kind !== 'locked') return show('lockFailed', activeLimit('lock'));
      return finishLock();
    }
    // 확인 중 닫기를 누른 경우 응답 순서가 뒤집혀 다시 열리지 않도록 해제 완료 후에만 잠근다.
    if (state?.stage === 'locking') return change('lock');
    if (attempt.sent && result.kind === 'network') leavingRequiresLock = true;
    switch (result.kind) {
      case 'unlocked':
        if (result.until <= Date.now()) return show('expired');
        requirePin = false;
        until = result.until;
        return show('records');
      case 'limited': return show('limited', limits.unlock);
      case 'missing':
        recheckSetup = true;
        return options.refresh();
      case 'invalid':
      case 'expired':
      case 'forbidden': return show(result.kind);
      default: return show('network');
    }
  }

  async function submit(pin: string) {
    if (!current() || !state || !['pin', 'expired', 'limited', 'invalid'].includes(state.stage)
      || typeof pin !== 'string' || !/^[0-9]{4}$/.test(pin) || activeLimit('unlock') !== undefined) return;
    limits.unlock = undefined;
    await change({ pin });
  }

  async function lock() {
    if (!current() || state?.stage !== 'records') return;
    await change('lock');
  }

  function close() {
    if (!current() || !state || state.stage === 'locking' || state.stage === 'lockFailed') return;
    if (state.stage === 'records') return lock();
    if (pending?.sent) {
      void markGuardianLock(true);
      return show('locking');
    }
    pending?.controller.abort();
    pending = undefined;
    if (leavingRequiresLock) return change('lock');
    show();
  }

  function confirm() {
    if (!current()) return;
    if (state?.stage === 'network') prompt();
    else if (state?.stage === 'forbidden') close();
    else if (state?.stage === 'lockFailed' && activeLimit('lock') === undefined) {
      limits.lock = undefined;
      return change('lock');
    }
  }

  function detach(): AccessReturn {
    disposed = true;
    session.onLimit = undefined;
    clearTimeout(expiry);
    // 헤더를 기다리는 전송을 취소해 완료 순서를 뒤집지 않는다. 미전송 요청만 취소한다.
    if (pending?.sent) leavingRequiresLock = true;
    else pending?.controller.abort();
    pending = undefined;
    const stage = state?.stage;
    const resume = recheckSetup ? 'setup' : stage === 'records' || stage === 'expired' ? stage
      : stage === 'locking' || stage === 'lockFailed' ? 'lockFailed' : stage ? 'pin' : undefined;
    state = null;
    listeners.clear();
    return { resume, session, until, requirePin, leavingRequiresLock };
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open, restore, submit, close, confirm, lock, expire, detach,
  };
}

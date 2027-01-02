import { Linking } from 'react-native';

import type { ApiClient } from '../api/client';
import { resolveOAuthStartUrl } from '../api/oauth';
import { resolveOAuthConfig, type EnvironmentInput } from '../config/env';

type Draft = { email: string; password: string };
type Recovery = 'offline' | 'unavailable';
export type GoogleLoginControls = {
  start: (draft: Draft) => void;
  busy: boolean;
  feedback?: string;
  restoreFocus?: boolean;
  draft?: Draft;
  recovery?: Recovery;
  retry: () => void;
  retryAt?: number;
};

const feedback = {
  unverified: '이메일이 인증된 Google 계정으로 로그인해 주세요.',
  conflict: '이미 가입한 이메일이에요. 기존 방법으로 로그인해 주세요.',
  failed: 'Google 로그인에 실패했어요. 다시 시도해 주세요.',
  signedOut: '로그인이 완료되지 않았어요. 다시 로그인해 주세요.',
  openFailed: 'Google 로그인 화면을 열지 못했어요. 다시 시도해 주세요.',
};
// 앱 활성화와 URL 이벤트의 순서 차이를 흡수하는 FE 유예 시간이다.
const RETURN_LINK_GRACE_MS = 800;
type Return = 'check' | 'cancel' | keyof typeof feedback;

// URL 원문은 보관하지 않고 허용한 복귀 신호만 전달한다. 인증 여부는 앱 쿠키로 다시 확인한다.
export function googleReturn(url: string, redirect: string): Return | undefined {
  if (url === redirect) return 'check';
  if (!url.startsWith(redirect + '?')) return;
  switch (url.slice(redirect.length)) {
    case '?reason=OAUTH_CANCELLED': return 'cancel';
    case '?reason=OAUTH_PROFILE_INCOMPLETE': return 'unverified';
    case '?reason=ACCOUNT_LINK_REQUIRED': return 'conflict';
    case '?reason=OAUTH_LOGIN_FAILED':
    default: return 'failed';
  }
}

type Attempt = {
  phase: 'preparing' | 'browser' | 'returned' | 'checking' | 'recovery';
  draft?: Draft;
  result?: Return;
  reset?: Promise<void>;
  limited?: boolean;
  departed?: boolean;
  delayedFailure?: Return;
  recovery?: Recovery;
  retryAt?: number;
};
type Host = {
  current: (visit?: number) => boolean;
  ready: () => Promise<void>;
  blocked: () => boolean;
  changed: () => void;
  login: () => void;
  loading: () => void;
  check: () => Promise<void>;
};

// 한 번의 외부 이동만 소유한다. 폼 입력은 이탈 중에만 메모리에 두며 진입 스냅샷에 넣지 않는다.
export function createGoogleLogin(client: ApiClient, environment: EnvironmentInput, host: Host) {
  const mock = environment.appEnv === 'development' && environment.apiMode === 'mock';
  const start = resolveOAuthStartUrl(environment);
  const config = resolveOAuthConfig(environment);
  const redirect = !mock && config.ok ? config.value.oauthRedirectUri : undefined;
  let attempt: Attempt | undefined;
  let form: Pick<GoogleLoginControls, 'feedback' | 'draft' | 'restoreFocus'> | undefined;
  let checkId = 0;
  let closedWithoutLink = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let mockTimer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(closeTimer);
    clearTimeout(mockTimer);
    checkId++;
    if (attempt) attempt.draft = undefined;
    attempt = undefined;
    form = undefined;
  }

  function finish(result: Exclude<Return, 'check'>) {
    const draft = result === 'cancel' || result === 'openFailed' ? attempt?.draft : undefined;
    clear();
    form = { draft, restoreFocus: result === 'cancel', feedback: result === 'cancel' ? undefined : feedback[result] };
    host.login();
  }

  // 두 조회 중 먼저 도착한 429는 다른 본문이나 앱 복귀를 기다리지 않는다.
  function limit(until?: number) {
    if (attempt?.phase !== 'checking') return;
    attempt.limited = true;
    if (until !== undefined && until > (attempt.retryAt ?? 0)) attempt.retryAt = until;
  }

  function recover(recovery: Recovery, retryAt?: number) {
    if (attempt?.phase !== 'checking') return;
    if (retryAt !== undefined) limit(retryAt);
    attempt.phase = 'recovery';
    attempt.recovery = attempt.limited ? 'unavailable' : recovery;
    host.login();
  }

  async function check(active: Attempt) {
    const id = ++checkId;
    active.phase = 'checking';
    active.draft = undefined;
    active.recovery = undefined;
    active.limited = false;
    active.retryAt = undefined;
    host.loading();
    try {
      active.reset ??= client.resetAfterOAuth();
      await active.reset;
      if (checkId === id && attempt === active && host.current() && active.phase === 'checking') await host.check();
    } catch {
      if (checkId !== id || attempt !== active || !host.current()) return;
      active.reset = undefined;
      recover('unavailable');
    }
  }

  function returned(active: Attempt, result: Return) {
    if (attempt !== active || active.phase !== 'browser') return;
    clearTimeout(closeTimer);
    active.phase = 'returned';
    active.result = result;
    if (host.current()) void resume();
  }

  function begin(visit: number, draft: Draft) {
    if (attempt || !host.current(visit) || host.blocked()) return;
    form = undefined;
    const active: Attempt = { phase: 'preparing', draft };
    attempt = active;
    host.changed();
    // DEV Mock에서만 버튼의 세 점이 한 차례 움직인 뒤 합성 세션을 만든다.
    if (mock) mockTimer = setTimeout(() => { void open(visit, active); }, 900);
    else void open(visit, active);
  }

  function inactive() {
    // iOS에서는 background를 거치지 않고 inactive 중에 복귀 링크가 올 수 있다.
    if (attempt?.phase === 'browser') {
      clearTimeout(closeTimer);
      attempt.departed = true;
    }
    if (!mock || attempt?.phase !== 'preparing') return;
    clear();
    host.changed();
  }

  async function open(visit: number, active: Attempt) {
    if (attempt !== active || !host.current(visit)) return;
    await host.ready();
    if (attempt !== active || !host.current(visit)) return;
    if (host.blocked()) {
      finish('cancel');
      return;
    }
    active.phase = 'browser';
    if (mock) {
      if (!client.signInMockGoogle) return returned(active, 'failed');
      client.signInMockGoogle();
      returned(active, 'check');
      return;
    }
    if (!start.ok || !redirect) return returned(active, 'failed');
    try {
      await Linking.openURL(start.value);
    } catch {
      returned(active, 'openFailed');
    }
  }

  function link(url: string) {
    if (!redirect || attempt?.phase !== 'browser') return;
    const result = googleReturn(url, redirect);
    if (!result) return;
    // 고정 URL에는 시도 ID가 없다. 단순 닫기 후 새 외부 전환 전에는 이전 성공도 무시한다.
    if (closedWithoutLink && !attempt.departed) return;
    if (closedWithoutLink && result !== 'check') {
      attempt.delayedFailure = result;
      return;
    }
    closedWithoutLink = false;
    returned(attempt, result);
  }

  function initial(url: string | null) {
    if (!redirect || !url || attempt) return;
    const result = googleReturn(url, redirect);
    if (!result) return;
    // 콜드 스타트에서도 링크 자체는 세션 근거가 아니다. 기존 계정 조회를 한 번만 사용한다.
    attempt = { phase: 'checking', result, reset: Promise.resolve() };
  }

  function suspend() {
    checkId++;
    clearTimeout(closeTimer);
    form = undefined;
    if (attempt?.phase === 'preparing') clear();
    if (attempt?.phase === 'browser') attempt.departed = true;
    if (attempt?.phase === 'checking' && attempt.limited) {
      attempt.phase = 'recovery';
      attempt.recovery = 'unavailable';
    }
  }

  async function resume() {
    const active = attempt;
    if (!active || !host.current()) return;
    if (active.phase === 'browser') {
      // Android에서 active가 url보다 먼저 올 수 있다. 링크가 없으면 단순 닫기로 복원한다.
      clearTimeout(closeTimer);
      active.departed = true;
      closeTimer = setTimeout(() => {
        if (attempt !== active || active.phase !== 'browser') return;
        closedWithoutLink = !active.delayedFailure;
        returned(active, active.delayedFailure ?? 'cancel');
      }, RETURN_LINK_GRACE_MS);
    } else if (active.phase === 'returned' && active.result) {
      if (active.result === 'check') await check(active);
      else finish(active.result);
    } else if (active.phase === 'checking') {
      await check(active);
    } else if (active.phase === 'recovery') host.login();
  }

  function controls(visit: number): GoogleLoginControls {
    const active = attempt;
    return {
      ...(form && host.current(visit) ? form : {}), busy: !!active && active.phase !== 'recovery',
      recovery: active?.recovery, retryAt: active?.retryAt,
      start: draft => begin(visit, draft),
      retry: () => {
        if (active && active === attempt && active.phase === 'recovery'
          && host.current(visit) && (active.retryAt ?? 0) <= Date.now()) void check(active);
      },
    };
  }

  function signedOut() {
    const result = attempt?.result;
    clear();
    if (result && result !== 'cancel') form = { feedback: feedback[result === 'check' ? 'signedOut' : result] };
  }

  return { clear, controls, link, initial, suspend, resume, limit, recover, signedOut, inactive,
    confirmingReturn: () => attempt?.phase === 'checking' && attempt.result === 'check',
    pending: () => !!attempt, checking: () => attempt?.phase === 'checking', browser: () => attempt?.phase === 'browser' };
}

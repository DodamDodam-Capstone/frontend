import { isAccountView } from '../api/accountView';
import type { ApiClient, ApiResult, AuthContext } from '../api/client';
import { csrfRetryEpoch } from '../api/csrf';
import { classifyRecovery, parseRetryAfter, readCsrfFailure, type RecoveryDecision } from '../api/recovery';
import { parseApiResponse } from '../api/response';
import { submitEmailLogin, type LoginFeedback } from '../auth/emailLogin';
import { createEmailVerification, type EmailVerificationFlow } from '../auth/emailVerification';
import { createPasswordReset } from '../auth/passwordReset';
import { createGoogleLogin } from '../auth/googleLogin';
import { readEnvironment, type EnvironmentInput } from '../config/env';
import { submitLogoutRequest, type LogoutFailure } from '../auth/logout';
import { validateChildDraft, type ChildCharacter, type ChildDraft, type ChildFieldErrors } from '../childRegistration/childRegistrationData';
import { requestChildRegistration, requestRegisteredChild } from '../childRegistration/childRegistrationRequest';
import { checkPendingVoicePermission, clearVoice } from '../conversation/voiceController';
import { retainPendingLimit, type ConversationReturn, type ConversationScope, type ConversationVisit } from '../conversation/conversationController';
import { createGuardianSetup, maskedEmail, type GuardianReturn, type GuardianSetup } from '../guardian/guardianSetup';
import { guardianDeadline } from '../guardian/accessRequest';
import { guardianLockPending } from '../guardian/guardianLock';
import { createGuardianAccess, type AccessReturn, type GuardianAccess } from '../guardian/guardianAccess';
import { ROUTES, type RoutePath } from './routes';

export type ResetEntry = {
  verification: EmailVerificationFlow;
  save: ReturnType<typeof createPasswordReset>;
  verify: (code: string) => Promise<void>;
  close: () => void;
};

type EntryError = {
  kind: 'error';
  reason: 'request_failed' | 'auth_state_unavailable' | 'rate_limited' | 'invalid_response'
    | 'csrf_unavailable' | 'registration_account_changed';
  retryAt?: number;
};
type HomeIdentity = { accountId: string; childId: string };
type RegistrationRefresh = { accountId: string; generation: number; confirmEmpty?: boolean };
export type RegistrationPhase = 'uncertain' | 'unresolved' | 'empty';
type RegistrationDraft = { accountId: string; draft: ChildDraft; confirmation: boolean; rejection?: RegistrationFeedback };
type RegistrationWrite = {
  pending: boolean;
  mayConfirmEmpty: boolean;
  rejection?: RegistrationFeedback & { retryAt?: number };
};
type EntryRoute = { kind: 'route'; route: RoutePath; child?: HomeIdentity; accountId?: string;
  guardian?: { email: string; hasPin: boolean; unlockedUntil?: number } };
type RegistrationCheck = {
  accountId: string;
  phase: RegistrationPhase;
  expectedChildId?: string;
  write?: RegistrationWrite;
};
export type RegistrationFeedback = { message: string; errors?: ChildFieldErrors; limited?: true };
type EntryAttempt = {
  aborter: AbortController;
  finishCancelled: () => void;
  context: AuthContext;
  registrationAccountId?: string;
  account?: EntryRoute | EntryError;
  accountCheck?: Promise<void>;
  csrf?: { kind: 'ready' } | { kind: 'deferred'; retryAt?: number } | EntryError;
  expired?: boolean;
};

type EntryVisit = Omit<EntryRoute, 'child' | 'accountId' | 'guardian'> & {
  childId?: string;
  visit: number;
  generation: number;
  transition?: 'registration-complete' | 'google-login';
  loginRetryAt?: number;
  loginFeedback?: LoginFeedback;
  loginBlocked?: boolean;
  signup?: EmailVerificationFlow;
  passwordReset?: ResetEntry;
  loginCsrfRecovery?: boolean;
  logoutPending?: boolean;
  logoutRetryAt?: number;
  logoutFeedback?: string;
  logoutFailure?: LogoutFailure;
  registrationCheck?: RegistrationPhase;
  registrationRetryAt?: number;
};
export type EntrySnapshot = { kind: 'loading' } | EntryVisit | EntryError;

const loading = { kind: 'loading' } as const;
const jsonResponse = { kind: 'json', statuses: [200] } as const;
function routeForAccount(value: unknown, receivedAt: number, date: string | null, sentAt: number): EntryRoute | undefined {
  if (!isAccountView(value)) return;
  const accountId = value.accountId.toLowerCase();
  if (value.childId === null) return { kind: 'route', route: ROUTES.childRegistration, accountId };
  return { kind: 'route', route: ROUTES.home, accountId, child: { accountId, childId: value.childId.toLowerCase() },
    guardian: { email: maskedEmail(value.email), hasPin: value.hasPin, unlockedUntil: guardianDeadline(value.guardianUnlockedUntil, receivedAt, date, sentAt) } };
}

function rateLimit(decision: RecoveryDecision, receivedAt: number): EntryError | undefined {
  if (decision.kind !== 'rate_limited') return;
  if (decision.retryAfter.kind === 'valid') {
    const until = receivedAt + decision.retryAfter.seconds * 1000;
    if (Number.isSafeInteger(until)) return { kind: 'error', reason: 'rate_limited', retryAt: until };
  }
  return { kind: 'error', reason: 'rate_limited' };
}

async function prepareCsrf(client: ApiClient, onGoogleLimit?: (until?: number) => void): Promise<NonNullable<EntryAttempt['csrf']>> {
  const result = await client.prepareCsrf();
  if (result.ok) return { kind: 'ready' };
  if (onGoogleLimit && result.reason === 'network') return { kind: 'error', reason: 'request_failed' };
  if (result.reason === 'deferred') return { kind: 'deferred', retryAt: result.retryAt };
  if (result.reason === 'http' && result.status === 429) {
    const receivedAt = Date.now();
    if (onGoogleLimit) {
      const after = parseRetryAfter(result.meta.headers.retryAfter);
      const until = after.kind === 'valid' ? receivedAt + after.seconds * 1000 : undefined;
      onGoogleLimit(Number.isSafeInteger(until) ? until : undefined);
    }
    const parsed = await readCsrfFailure(result);
    const limited = parsed && rateLimit(classifyRecovery(parsed, 'general'), receivedAt);
    if (limited) return limited;
  }
  return { kind: 'error', reason: 'csrf_unavailable' };
}

function combineFailures(account: EntryError | undefined, csrf: EntryError | undefined): EntryError | undefined {
  if (account?.reason !== 'rate_limited') return csrf?.reason === 'rate_limited' ? csrf : account ?? csrf;
  return (csrf?.retryAt ?? 0) > (account.retryAt ?? 0) ? csrf : account;
}

export function createEntryController(
  client: ApiClient, readForegroundGeneration: () => number, childCharacters: readonly ChildCharacter[] = [],
  environment: EnvironmentInput = readEnvironment(),
) {
  let snapshot: EntrySnapshot = loading;
  const listeners = new Set<() => void>();
  let mounted = false;
  let suspended = false;
  let mountId = 0;
  let visit = 0;
  let generation = -1;
  let lastTaskReentry = -1;
  let currentAttempt: EntryAttempt | undefined;
  let entryCsrf: Promise<void> | undefined;
  let retryAt = 0;
  let conversation: (HomeIdentity & ConversationScope & { returnIntent?: ConversationReturn }) | undefined;
  let homeIdentity: HomeIdentity | undefined;
  let guardian: GuardianSetup | undefined;
  let access: GuardianAccess | undefined;
  let guardianReturn: (HomeIdentity & GuardianReturn & { access?: AccessReturn }) | undefined;
  let homeRetry: (HomeIdentity & { retryAt: number | null }) | undefined;
  let loginPending = false;
  let loginRetryAt = 0;
  // 공개 화면을 복원할 수 있는 경우만 세션 조회 실패를 화면 안에서 처리한다.
  let entryMode: 'checking' | 'public' | 'protected' = 'checking';
  let logoutPending = false;
  let logoutAccountId: string | undefined;
  let logoutRoute: RoutePath | undefined;
  let logoutRetryAt = 0;
  let logoutFeedback: { message: string; failure: LogoutFailure } | undefined;
  let showSignedOutOnResume = false;
  let loginCsrfRecovery = false;
  let retryingLogoutCsrf = false;
  // 메일 앱을 다녀와도 같은 미인증 가입 흐름은 화면보다 오래 유지한다.
  let passwordReset: ResetEntry | undefined;
  let resetIssueAt = 0;
  let resetVerifyAt = 0;
  let resetSaveAt = 0;
  let signup: EmailVerificationFlow | undefined;
  let signupIssueRetryAt = 0;
  let signupVerifyRetryAt = 0;
  let registrationAccountId: string | undefined;
  let registrationCheck: RegistrationCheck | undefined;
  let registrationDraft: RegistrationDraft | undefined;
  let registrationOperation: object | undefined;
  let registrationRefresh: RegistrationRefresh | undefined;
  let registrationLimit: { accountId: string; retryAt: number } | undefined;

  const google = createGoogleLogin(client, environment, {
    current: owner => mounted && !suspended && isForegroundGeneration() && (owner === undefined
      || (snapshot.kind === 'route' && snapshot.route === ROUTES.login && snapshot.visit === owner)),
    ready: async () => {
      await currentAttempt?.accountCheck;
      await entryCsrf;
    },
    blocked: () => !!passwordReset || !!signup || loginPending || logoutPending || loginCsrfRecovery || loginRetryAt > Date.now(),
    changed: () => { if (snapshot.kind === 'route') setSnapshot({ ...snapshot }); },
    login: () => publish({ kind: 'route', route: ROUTES.login }),
    loading: () => { entryMode = 'checking'; discardAttempt(); },
    check: () => refresh(),
  });

  function clearRegistration() {
    registrationDraft = undefined;
    registrationCheck = undefined;
    registrationOperation = undefined;
    registrationRefresh = undefined;
    registrationLimit = undefined;
  }

  function registrationControls() {
    return { registrationCheck: registrationCheck?.phase, registrationRetryAt: registrationLimit?.retryAt };
  }

  function discardSignup(keepRetryDeadline = false) {
    const previous = signup;
    signupIssueRetryAt = keepRetryDeadline ? previous?.getSnapshot().issueRetryAt ?? 0 : 0;
    signupVerifyRetryAt = keepRetryDeadline ? previous?.getSnapshot().verifyRetryAt ?? 0 : 0;
    signup = undefined;
    previous?.reset();
  }

  function publicVerification(purpose: 'SIGNUP' | 'RESET_PASSWORD') {
    const owner = mountId;
    const current = () => purpose === 'SIGNUP' ? signup : passwordReset?.verification;
    const flow: EmailVerificationFlow = createEmailVerification(client, purpose, {
      isActive: () => mounted && !suspended && isForegroundGeneration() && current() === flow
        && snapshot.kind === 'route' && (snapshot.signup === flow || snapshot.passwordReset?.verification === flow),
      // 첫 진입 시 /me 및 CSRF 확인이 끝난 문맥에서만 공개 인증을 요청한다.
      entryAccount: () => currentAttempt?.accountCheck ?? entryCsrf,
      entryCsrf: () => entryCsrf,
      onCsrfLimited: (deadline, announce) => waitToRetryLogin(deadline, true, announce),
      onDetachedCsrfLimited: deadline => {
        if (mounted && !suspended && mountId === owner && isForegroundGeneration() && current() !== flow
          && snapshot.kind === 'route' && snapshot.route === ROUTES.login) {
          waitToRetryLogin(deadline, true, false);
        }
      },
    });
    flow.deferUntil(retryAt);
    return flow;
  }

  function discardPasswordReset(keepLimits = false) {
    const previous = passwordReset;
    passwordReset = undefined;
    if (!keepLimits) resetSaveAt = 0;
    resetIssueAt = keepLimits ? previous?.verification.getSnapshot().issueRetryAt ?? 0 : 0;
    resetVerifyAt = keepLimits ? previous?.verification.getSnapshot().verifyRetryAt ?? 0 : 0;
    previous?.verification.reset();
    previous?.save.reset();
  }

  function openPasswordReset() {
    if (!mounted || suspended || !isForegroundGeneration() || snapshot.kind !== 'route'
      || snapshot.route !== ROUTES.login || passwordReset || signup || google.pending() || loginPending || logoutPending || loginCsrfRecovery) return;
    google.clear();
    const verification = publicVerification('RESET_PASSWORD');
    verification.deferUntil(resetIssueAt, 'issue');
    verification.deferUntil(resetVerifyAt, 'verify');
    const active = () => mounted && !suspended && isForegroundGeneration() && snapshot.kind === 'route'
      && snapshot.passwordReset?.verification === verification && passwordReset?.verification === verification;
    const save = createPasswordReset(client, active, deadline => {
      if (active()) resetSaveAt = Math.max(resetSaveAt, deadline);
    }, () => entryCsrf);
    passwordReset = {
      verification, save,
      async verify(code) {
        if (!active() || save.getSnapshot().status !== 'idle') return;
        await verification.verify(code);
        if (!active() || verification.getSnapshot().step !== 'success') return;
        verification.finish();
        const expiresAt = verification.getSnapshot().tokenExpiresAt;
        const token = verification.takeToken('RESET_PASSWORD');
        if (token && expiresAt) {
          save.grant(token, expiresAt);
          save.deferUntil(Math.max(resetSaveAt, retryAt));
        }
      },
      close() {
        if (!active() || snapshot.kind !== 'route' || save.getSnapshot().status === 'saving') return;
        discardPasswordReset(true);
        setSnapshot({ ...snapshot, passwordReset: undefined });
      },
    };
    setSnapshot({ ...snapshot, passwordReset });
  }

  function openSignup() {
    if (!mounted || suspended || !isForegroundGeneration() || snapshot.kind !== 'route'
      || snapshot.route !== ROUTES.login || passwordReset || signup || google.pending() || loginPending || logoutPending || loginCsrfRecovery) return;
    google.clear();
    const flow = publicVerification('SIGNUP');
    flow.deferUntil(signupIssueRetryAt, 'issue');
    flow.deferUntil(signupVerifyRetryAt, 'verify');
    signup = flow;
    publish({ kind: 'route', route: ROUTES.login });
  }

  function closeSignup(flow: EmailVerificationFlow) {
    if (signup !== flow || snapshot.kind !== 'route' || snapshot.signup !== flow || !isForegroundGeneration()) return;
    discardSignup(true);
    publish({ kind: 'route', route: ROUTES.login });
  }

  function loginControls() {
    return {
      ...(loginRetryAt > Date.now() ? { loginRetryAt } : {}),
      ...(logoutPending || retryingLogoutCsrf ? { loginBlocked: true } : {}),
      ...(loginCsrfRecovery ? { loginCsrfRecovery: true } : {}),
    };
  }

  function logoutControls() {
    return {
      ...(logoutPending ? { logoutPending: true } : {}),
      ...(logoutRetryAt > Date.now() ? { logoutRetryAt } : {}),
      ...(logoutFeedback ? { logoutFeedback: logoutFeedback.message } : {}),
      ...(logoutFeedback && logoutRoute === ROUTES.home ? { logoutFailure: logoutFeedback.failure } : {}),
    };
  }

  function restoreRejection(accountId: string) {
    const rejection = registrationCheck?.write?.rejection;
    if (!rejection || registrationCheck?.accountId !== accountId || registrationDraft?.accountId !== accountId) return;
    if (rejection.retryAt !== undefined && rejection.retryAt > (registrationLimit?.retryAt ?? 0)) {
      registrationLimit = { accountId, retryAt: rejection.retryAt };
    }
    registrationDraft.rejection = rejection;
    registrationDraft.confirmation = !rejection.errors || Object.keys(rejection.errors).length === 0;
    registrationCheck = undefined;
  }

  function publish(next: typeof loading | EntryRoute | EntryError, transition?: EntryVisit['transition']) {
    registrationAccountId = undefined;
    if (next.kind === 'route') {
      if (logoutRoute !== next.route) logoutFeedback = undefined;
      if (logoutAccountId && logoutAccountId !== next.accountId) {
        logoutAccountId = undefined;
        logoutRetryAt = 0;
        logoutFeedback = undefined;
      }
      if (registrationCheck && registrationCheck.accountId !== next.accountId) registrationCheck = undefined;
      if (registrationLimit && registrationLimit.accountId !== next.accountId) registrationLimit = undefined;
      if (registrationDraft && registrationDraft.accountId !== next.accountId) registrationDraft = undefined;
      if (next.route === ROUTES.childRegistration && next.accountId) restoreRejection(next.accountId);
      if (registrationCheck?.expectedChildId && next.child?.childId === registrationCheck.expectedChildId) {
        if (registrationRefresh?.accountId === registrationCheck.accountId && registrationRefresh.generation === generation) {
          transition = 'registration-complete';
        }
        clearRegistration();
      }
      if (registrationCheck) {
        // 빈 목록은 같은 계정의 현재 /me도 미등록일 때만 재등록 근거가 된다.
        if (registrationCheck.write?.mayConfirmEmpty && registrationRefresh?.confirmEmpty
          && registrationRefresh.generation === generation && !next.child && registrationDraft) {
          registrationCheck.phase = 'empty';
        } else if (registrationCheck.expectedChildId || next.child || registrationCheck.phase === 'empty') {
          registrationCheck.phase = 'unresolved';
          if (next.child) registrationCheck.write = undefined;
        }
      } else if (next.child) clearRegistration();
      if (registrationCheck || next.route === ROUTES.childRegistration) {
        registrationAccountId = next.accountId;
        next = { kind: 'route', route: ROUTES.childRegistration, accountId: next.accountId };
      }
    }
    // React가 확인 중 렌더를 합쳐도 같은 경로의 이전 화면 상태를 재사용하지 않는다.
    if (next.kind === 'route' && next.route === ROUTES.login) signup?.syncTime();
    const loginState = next.kind === 'route' && next.route === ROUTES.login ? {
      ...loginControls(),
      ...(signup ? { signup } : {}),
      ...(passwordReset ? { passwordReset } : {}),
    } : undefined;
    if (next.kind === 'route' && homeRetry && (next.child?.accountId !== homeRetry.accountId
      || next.child?.childId !== homeRetry.childId)) homeRetry = undefined;
    conversation?.stop?.();
    if (next.kind === 'error' && conversation) conversation.returnIntent = undefined;
    if (next.kind === 'route' && conversation && (next.child?.accountId !== conversation.accountId
      || next.child?.childId !== conversation.childId)) {
      clearVoice(conversation.voice);
      conversation = undefined;
    }
    if (guardian && homeIdentity) {
      const checkpoint = guardian.detach();
      // 로그아웃 시도만으로 제한을 지우지 않는다. 성공·만료는 confirmSignedOut에서 폐기한다.
      const returning = access?.detach();
      guardianReturn = mounted ? { ...homeIdentity, ...checkpoint, access: returning } : undefined;
      access = undefined;
      guardian = undefined;
    }
    homeIdentity = next.kind === 'route' ? next.child : undefined;
    if (next.kind === 'route') {
      if (homeIdentity && next.guardian) {
        const owner = visit + 1;
        const previous = guardianReturn?.accountId === homeIdentity.accountId
          && guardianReturn.childId === homeIdentity.childId ? guardianReturn : undefined;
        const controls = { current: () => isHomeVisitCurrent(owner), receiveProtectedAuthResult, refresh };
        guardian = createGuardianSetup(client, { ...next.guardian, previous, ...controls });
        access = createGuardianAccess(client, { ...controls, setup: guardian, previous: previous?.access,
          unlockedUntil: next.guardian.unlockedUntil });
      }
      guardianReturn = undefined;
    }
    const controls = next.kind === 'route' ? loginState ?? logoutControls() : undefined;
    setSnapshot(next.kind === 'route' ? {
      kind: 'route', route: next.route, ...(homeIdentity ? { childId: homeIdentity.childId } : {}),
      visit: ++visit, generation, ...controls,
      ...(transition ? { transition } : {}),
      ...(next.route === ROUTES.childRegistration && (registrationCheck || registrationLimit) ? registrationControls() : {}),
    } : next);
  }

  function setSnapshot(next: EntrySnapshot) {
    if (snapshot === next) return;
    const entering = next.kind === 'route' && (snapshot.kind !== 'route' || next.visit !== snapshot.visit);
    snapshot = next;
    if (entering) access?.restore();
    for (const listener of listeners) listener();
  }

  function waitToRetryLogin(deadline: number, csrfLimited = false, announce = true) {
    loginRetryAt = Math.max(loginRetryAt, deadline);
    if (csrfLimited) {
      retryAt = Math.max(retryAt, deadline);
      signup?.deferUntil(retryAt, 'csrf', announce);
      passwordReset?.verification.deferUntil(retryAt, 'csrf', announce);
      passwordReset?.save.deferUntil(retryAt);
    }
    if (snapshot.kind === 'route' && snapshot.route === ROUTES.login && isForegroundGeneration()) {
      setSnapshot({ ...snapshot, loginRetryAt });
    }
  }

  function cancelAttempt() {
    const previous = currentAttempt;
    currentAttempt = undefined;
    previous?.aborter.abort();
    previous?.finishCancelled();
  }

  function discardAttempt() {
    cancelAttempt();
    publish(loading);
  }

  function isForegroundGeneration(): boolean {
    return generation >= 0 && generation === readForegroundGeneration();
  }

  function isCurrentAttempt(attempt: EntryAttempt): boolean {
    if (currentAttempt !== attempt) return false;
    if (!client.isCurrentContext(attempt.context)) {
      discardAttempt();
      return false;
    }
    // OS가 먼저 전환되면 늦은 429의 대기 기한과 503도 다음 복귀에 넘기지 않는다.
    if (!isForegroundGeneration()) {
      cancelAttempt();
      return false;
    }
    return true;
  }

  function receiveExpiry(context: AuthContext): boolean {
    return client.expireIfCurrent(context, () => {
      confirmSignedOut();
    });
  }

  function showPublicEntry() {
    if (snapshot.kind !== 'route' || snapshot.route !== ROUTES.login) {
      publish({ kind: 'route', route: ROUTES.login });
    }
  }

  function completeOnboarding() {
    if (!mounted || entryMode === 'protected' || google.pending()) return;
    entryMode = 'public';
    if (!suspended && isForegroundGeneration()) showPublicEntry();
  }

  function confirmSignedOut() {
    discardGuardian();
    entryMode = 'public';
    cancelAttempt();
    clearRegistration();
    logoutFeedback = undefined;
    logoutRetryAt = 0;
    homeRetry = undefined;
    conversation?.stop?.();
    clearVoice(conversation?.voice);
    conversation = undefined;
    if (suspended || !isForegroundGeneration()) {
      showSignedOutOnResume = true;
      publish(loading);
      return;
    }
    showSignedOutOnResume = false;
    if (snapshot.kind === 'route' && snapshot.route === ROUTES.login) {
      setSnapshot({
        ...snapshot, loginBlocked: undefined, loginCsrfRecovery: undefined, loginRetryAt: undefined, ...loginControls(),
      });
    } else {
      publish({ kind: 'route', route: ROUTES.login });
    }
  }

  function publishAttempt(attempt: EntryAttempt) {
    if (!isCurrentAttempt(attempt)) return;
    const account = attempt.account;
    const csrf = attempt.csrf;
    const failure = combineFailures(account?.kind === 'error' ? account : undefined, csrf?.kind === 'error' ? csrf : undefined);
    const next = failure ?? (account?.kind === 'route' && csrf?.kind === 'ready' ? account : undefined);
    if (!next) return;
    if (google.checking() && failure) {
      // 두 결과와 기한을 함께 확인한다. 401은 checkAccount가 별도로 처리한다.
      if (account && csrf) {
        retryAt = Math.max(retryAt, failure.retryAt ?? 0);
        google.recover(failure.reason === 'request_failed' ? 'offline' : 'unavailable', failure.retryAt);
      }
      return;
    }
    // 계정 응답을 기다리는 동안 CSRF 실패는 알리되, 보호 화면은 두 결과가 모두 준비된 뒤에 결정한다.
    client.commitIfCurrent(attempt.context, () => {
      retryAt = Math.max(retryAt, failure?.retryAt ?? 0);
      if (failure && entryMode === 'public') {
        // 조회 불가는 세션 만료가 아니다. 입력 중인 폼과 인증 문맥을 그대로 둔다.
        if (account) showPublicEntry();
        return;
      }
      const googleLogin = next.kind === 'route' && google.confirmingReturn();
      if (next.kind === 'route') google.clear();
      publish(next, googleLogin ? 'google-login' : undefined);
    });
  }

  async function checkAccount(attempt: EntryAttempt) {
    const sentAt = Date.now();
    const result = await client.request({ method: 'GET', path: '/auth/me', signal: attempt.aborter.signal,
      onRetryAt: until => {
        if (currentAttempt === attempt && client.isCurrentContext(attempt.context)) google.limit(until);
      },
    });
    if (!isCurrentAttempt(attempt)) return;
    if (result.kind === 'stale_response' || (result.kind === 'not_sent' && result.reason !== 'invalid_request')) {
      discardAttempt();
      return;
    }
    if (result.kind === 'not_sent') {
      attempt.account = { kind: 'error', reason: 'invalid_response' };
    } else {
      if (result.kind === 'transport_error') {
        attempt.account = { kind: 'error', reason: 'request_failed' };
      } else {
        const receivedAt = Date.now();
        if (result.response.status === 429) google.limit();
        const parsed = await parseApiResponse(result.response, jsonResponse);
        if (!isCurrentAttempt(attempt)) return;
        const decision = classifyRecovery(parsed, 'general');
        if (decision.kind === 'authentication_required') {
          // CSRF 실패나 지연은 확정된 미인증 구분을 막지 않는다.
          if (google.checking()) google.signedOut();
          attempt.expired = receiveExpiry(result.context);
          return;
        }
        const route = parsed.kind === 'json' ? routeForAccount(parsed.data, receivedAt, result.response.headers.get('Date'), sentAt) : undefined;
        if (route?.guardian?.hasPin && route.guardian.unlockedUntil !== undefined && route.guardian.unlockedUntil > Date.now()) {
          const returning = guardianReturn?.accountId === route.accountId && guardianReturn?.childId === route.child?.childId
            && guardianReturn?.access?.resume === 'records';
          if (!returning && await guardianLockPending()) route.guardian.unlockedUntil = undefined;
          if (!isCurrentAttempt(attempt)) return;
        }
        if (route && attempt.registrationAccountId && route.accountId !== attempt.registrationAccountId) {
          registrationDraft = undefined;
          if (registrationCheck) registrationCheck.write = undefined;
          attempt.account = { kind: 'error', reason: 'registration_account_changed' };
          publishAttempt(attempt);
          return;
        }
        if (route) {
          if (!google.checking()) google.clear();
          entryMode = 'protected';
          discardSignup();
          discardPasswordReset();
          if (!attempt.csrf && snapshot.kind === 'route' && snapshot.route === ROUTES.login) publish(loading);
        }
        attempt.account = route ?? rateLimit(decision, receivedAt) ?? {
          kind: 'error', reason: decision.kind === 'auth_state_unavailable' ? 'auth_state_unavailable' : 'invalid_response',
        };
      }
    }
    publishAttempt(attempt);
  }

  async function refresh(expectedRegistration?: RegistrationRefresh): Promise<void> {
    if (!mounted || suspended || (google.pending() && !google.checking())) return;
    const nextGeneration = readForegroundGeneration();
    if (logoutPending) {
      if (generation !== nextGeneration) discardAttempt();
      generation = nextGeneration;
      return;
    }
    if (nextGeneration >= 0 && (showSignedOutOnResume || loginCsrfRecovery)) {
      generation = nextGeneration;
      confirmSignedOut();
      return;
    }
    if (retryAt > Date.now()) {
      if (google.checking()) {
        google.recover('unavailable', retryAt);
        return;
      }
      if (entryMode === 'public' && nextGeneration >= 0) {
        generation = nextGeneration;
        showPublicEntry();
        return;
      }
      if (snapshot.kind !== 'error' || snapshot.retryAt !== retryAt) {
        publish({ kind: 'error', reason: 'rate_limited', retryAt });
      }
      return;
    }
    if (entryMode === 'public' && snapshot.kind === 'route' && snapshot.route === ROUTES.login) cancelAttempt();
    else discardAttempt();
    // 복귀가 먼저 처리되어도 인증 전환이 끝날 때까지 계정 조회를 보류한다.
    generation = nextGeneration;
    if (loginPending || generation < 0) return;
    const requestedGeneration = generation;
    const context = client.captureCurrentContext();
    if (!context) return;
    // 등록한 계정과의 대조는 요청을 시작한 포그라운드에서만 유지한다.
    registrationRefresh = expectedRegistration?.generation === requestedGeneration ? expectedRegistration : undefined;
    let finishCancelled!: () => void;
    const cancelled = new Promise<void>((resolve) => { finishCancelled = resolve; });
    const attempt: EntryAttempt = {
      aborter: new AbortController(), finishCancelled, context, registrationAccountId: registrationRefresh?.accountId,
    };
    currentAttempt = attempt;

    try {
      // Strict Mode에서 즉시 정리된 첫 실행은 전송하지 않는다.
      await Promise.resolve();
      if (!isCurrentAttempt(attempt)) return;
      const csrf = prepareCsrf(client, google.checking() ? until => {
        if (entryCsrf !== csrf) return;
        // 같은 /me의 401로 문맥이 닫혀도 진행 중이던 발급의 제한만 로그인 폼에 넘긴다.
        if (attempt.expired) {
          if (until && entryMode === 'public' && generation === requestedGeneration) waitToRetryLogin(until, true);
          return;
        }
        if (currentAttempt !== attempt || !client.isCurrentContext(attempt.context)) return;
        google.limit(until);
        if (until) waitToRetryLogin(until, true);
      } : undefined).then(async (result) => {
        if (result.kind === 'deferred') {
          // 보호 화면에서 받은 발급 제한은 /me의 만료·계정 변경 판정을 막거나 로그인에 이월하지 않는다.
          await attempt.accountCheck;
          if (!isCurrentAttempt(attempt)) {
            if (entryCsrf === csrf) entryCsrf = undefined;
            return;
          }
          const owner = guardianReturn?.accountId ?? conversation?.accountId;
          if (attempt.account?.kind === 'route' && owner && attempt.account.accountId !== owner) {
            client.clearCsrfLimit(attempt.context);
            result = await prepareCsrf(client);
          }
          if (result.kind === 'deferred') {
            if (entryCsrf === csrf) entryCsrf = undefined;
            const until = Math.max(retryAt, csrfRetryEpoch(result.retryAt) ?? 0);
            if (google.checking()) {
              google.recover('unavailable', until > Date.now() ? until : undefined);
              return;
            }
            publish({ kind: 'error', reason: 'rate_limited', ...(until > Date.now() ? { retryAt: until } : {}) });
            return;
          }
        }
        if (entryCsrf === csrf) {
          entryCsrf = undefined;
          // /me 401이 먼저 로그인 화면을 열어도, 이미 전송한 CSRF 조회의 대기 기한은 지킨다.
          const currentSession = client.isCurrentContext(attempt.context) || attempt.expired;
          if (currentSession && !suspended && requestedGeneration === readForegroundGeneration()
            && result.kind === 'error' && result.retryAt !== undefined) {
            waitToRetryLogin(result.retryAt, true);
          }
        }
        attempt.csrf = result;
        publishAttempt(attempt);
      });
      entryCsrf = csrf;
      const account = checkAccount(attempt);
      attempt.accountCheck = Promise.race([account, cancelled]);
      await Promise.race([Promise.all([csrf, account]), cancelled]);
    } finally {
      if (currentAttempt === attempt) currentAttempt = undefined;
    }
  }

  async function start(initial?: Promise<string | null>): Promise<void> {
    mounted = true;
    entryMode = 'checking';
    if (initial) {
      const started = mountId;
      const url = await initial.catch(() => null);
      if (!mounted || started !== mountId || currentAttempt || snapshot.kind !== 'loading') return;
      google.initial(url);
    }
    return refresh();
  }

  function suspend() {
    if (!mounted || suspended) return;
    suspended = true;
    google.suspend();
    signup?.suspend();
    passwordReset?.verification.suspend();
    passwordReset?.save.suspend();
    registrationOperation = undefined;
    // 방문은 이미 차단됐다. 문맥 폐기 전에 받은 제한만 보존하고, 복귀 시 publish가 계정·아이를 대조한다.
    const owner = homeIdentity;
    if (conversation) conversation.returnIntent = undefined;
    if (!logoutPending && owner && conversation?.accountId === owner.accountId && conversation.childId === owner.childId) {
      if (!conversation.ending && conversation.stop && !homeRetry && conversation.limit === undefined) {
        const { presented, voice } = conversation;
        if (voice?.prompt) {
          conversation.returnIntent = { kind: 'permission', conversationId: voice.conversationId,
            deadline: voice.prompt.deadline, prompt: voice.prompt };
        } else if (presented) {
          conversation.returnIntent = { kind: 'active', ...presented };
        }
      }
      retainPendingLimit(conversation, client, retryAt => {
        if (retryAt > (homeRetry?.retryAt ?? 0)) homeRetry = { ...owner, retryAt };
      });
    }
    // 전송된 등록의 거절 여부는 방문과 별개로 판정한다. 화면 갱신은 복귀 후 계정 확인까지 보류한다.
    if (!logoutPending && !retryingLogoutCsrf && !registrationCheck?.write?.pending) client.discardRequestContexts();
    cancelAttempt();
    // 복귀 전 보호 화면을 내린다. 이미 표시된 오류의 재시도는 사용자에게 맡긴다.
    if (snapshot.kind !== 'error' || snapshot.reason === 'registration_account_changed') publish(loading);
  }

  async function resume(fromInactive = false) {
    // 보존 원본은 세션 확인이 지연되거나 오류 화면이 유지되는 동안에도 보호한다.
    if (mounted && (suspended || fromInactive)) void checkPendingVoicePermission(conversation?.voice, true);
    if (!suspended) {
      if (fromInactive && google.browser()) await google.resume();
      return;
    }
    suspended = false;
    if (google.pending()) {
      generation = readForegroundGeneration();
      await google.resume();
      return;
    }
    if (snapshot.kind === 'error') {
      // 기존 오류를 자동 재조회하지 않아도 온보딩 완료는 현재 전경에서 처리한다.
      generation = readForegroundGeneration();
      if (entryMode === 'public' && generation >= 0) showPublicEntry();
      return;
    }
    await refresh();
  }

  function reenterTask(returnedGeneration: number) {
    // Android의 최근 앱에서는 Activity가 pause되지 않고 다시 맨 앞으로 올 수 있다.
    if (!mounted || suspended || returnedGeneration <= lastTaskReentry || returnedGeneration !== readForegroundGeneration()) return;
    lastTaskReentry = returnedGeneration;
    if (returnedGeneration === generation) return; // AppState 복귀가 같은 세대를 이미 조회했다.
    suspend();
    void resume();
  }

  async function retry(): Promise<void> {
    if (snapshot.kind === 'error') await refresh(registrationRefresh);
  }

  async function submitLogin(email: string, password: string): Promise<LoginFeedback | undefined> {
    if (!mounted || suspended || passwordReset || signup || google.pending() || loginPending || logoutPending || loginCsrfRecovery || !isForegroundGeneration()
      || snapshot.kind !== 'route' || snapshot.route !== ROUTES.login) return;
    const submittedVisit = snapshot.visit;
    const isSameForm = () => mounted && !suspended && isForegroundGeneration()
      && snapshot.kind === 'route' && snapshot.visit === submittedVisit;
    google.clear();
    loginPending = true;
    let result;
    try {
      // 온보딩이 먼저 끝났어도 이미 로그인된 계정의 진입이 로그인 POST보다 우선한다.
      if (currentAttempt?.accountCheck) await currentAttempt.accountCheck;
      if (entryCsrf && isSameForm()) await entryCsrf;
      if (loginRetryAt > Date.now() && isSameForm()) {
        return { message: '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.', retryAt: loginRetryAt };
      }
      if (isSameForm()) {
        result = await submitEmailLogin(client, email, password, () => isSameForm() && loginRetryAt <= Date.now());
      }
    } finally {
      loginPending = false;
    }
    if (!mounted) return;
    if (!result && entryMode === 'protected') return;
    if (result?.kind === 'accepted') entryMode = 'protected';
    if (result?.kind === 'rejected') {
      if (result.retryAt !== undefined) waitToRetryLogin(result.retryAt, result.csrfLimited);
      if (isSameForm()) return { ...result.feedback, retryAt: result.retryAt };
    } else if (result?.kind === 'accepted' && result.csrfFailed) {
      retryAt = Math.max(retryAt, result.retryAt ?? 0);
      publish(result.retryAt === undefined
        ? { kind: 'error', reason: 'csrf_unavailable' }
        : { kind: 'error', reason: 'rate_limited', retryAt });
      return;
    } else if (result?.kind === 'uncertain' && isSameForm()) {
      // POST 결과가 유실됐어도 입력을 유지하고 GET으로만 세션을 대조한다.
      await refresh();
      if (isSameForm()) return result.feedback;
      return;
    }

    // 화면이 이미 사라졌어도 현재 진입이 조회를 이어 간다. 네이티브가 먼저
    // 전환된 경우는 AppState 또는 최근 앱 이벤트가 복귀 확인을 시작한다.
    if (isForegroundGeneration()) await refresh();
  }

  async function submitLogout(): Promise<void> {
    if (!mounted || suspended || logoutPending || loginPending || guardian?.getSnapshot() || access?.getSnapshot() || !isForegroundGeneration()
      || snapshot.kind !== 'route' || snapshot.route === ROUTES.login || logoutRetryAt > Date.now()) return;
    const submittedVisit = snapshot.visit;
    const submittedMount = mountId;
    const isSameMount = () => mounted && submittedMount === mountId;
    logoutAccountId = homeIdentity?.accountId ?? registrationAccountId;
    logoutRoute = snapshot.route;
    conversation?.stop?.();
    logoutPending = true;
    logoutRetryAt = 0;
    logoutFeedback = undefined;
    const pending = { ...snapshot, logoutPending: true, logoutFeedback: undefined };
    delete pending.logoutFailure;
    delete pending.logoutRetryAt;
    delete pending.transition;
    setSnapshot(pending);
    let result;
    try {
      result = await submitLogoutRequest(client, () => {
        // 204가 확정되면 CSRF 갱신과 별개로 이전 수신자를 내린다.
        if (isSameMount()) confirmSignedOut();
      });
    } finally {
      logoutPending = false;
    }
    if (!isSameMount()) {
      if (mounted) await refresh();
      return;
    }
    if (!client.isCurrentContext(result.context)) {
      await refresh();
      return;
    }
    if (result.retryAt !== undefined) {
      if (result.kind === 'accepted') waitToRetryLogin(result.retryAt);
      else logoutRetryAt = Math.max(logoutRetryAt, result.retryAt);
      if (result.csrfLimited) retryAt = Math.max(retryAt, result.retryAt);
    }
    if (result.kind === 'accepted') {
      loginCsrfRecovery = result.csrfFailed;
      confirmSignedOut();
    } else if (result.kind === 'expired') {
      receiveExpiry(result.context!);
    } else {
      if (result.kind === 'rejected') {
        logoutFeedback = { message: result.feedback, failure: result.failure };
        if (!suspended && isForegroundGeneration() && snapshot.kind === 'route' && snapshot.visit === submittedVisit) {
          setSnapshot({ ...snapshot, logoutPending: undefined, ...logoutControls() });
          return;
        }
      }
      await refresh();
    }
  }

  async function retryLogoutCsrf(): Promise<void> {
    if (!mounted || suspended || !loginCsrfRecovery || logoutPending || retryingLogoutCsrf
      || !isForegroundGeneration() || loginRetryAt > Date.now()) return;
    const context = client.captureCurrentContext();
    const submittedMount = mountId;
    retryingLogoutCsrf = true;
    confirmSignedOut();
    let result;
    try {
      result = await prepareCsrf(client);
    } finally {
      retryingLogoutCsrf = false;
    }
    if (!mounted || submittedMount !== mountId) return;
    if (client.isCurrentContext(context)) {
      loginCsrfRecovery = result.kind !== 'ready';
      if (result.kind === 'error' && result.retryAt !== undefined) waitToRetryLogin(result.retryAt, true);
    }
    confirmSignedOut();
  }

  function stop() {
    mounted = false;
    google.clear();
    discardGuardian();
    discardSignup();
    discardPasswordReset();
    clearRegistration();
    suspended = false;
    mountId += 1;
    entryCsrf = undefined;
    logoutFeedback = undefined;
    showSignedOutOnResume = false;
    loginCsrfRecovery = false;
    homeRetry = undefined;
    conversation?.stop?.();
    clearVoice(conversation?.voice);
    conversation = undefined;
    discardAttempt();
  }

  function discardGuardian() {
    access?.detach();
    access = undefined;
    guardian?.detach();
    guardian = undefined;
    guardianReturn = undefined;
  }

  function getGuardianSetup(visit: number) {
    if (isHomeVisitCurrent(visit)) return guardian;
  }

  function getGuardianAccess(visit: number, childId: string) {
    if (isHomeVisitCurrent(visit) && homeIdentity?.childId === childId.toLowerCase()) return access;
  }

  function isHomeVisitCurrent(visit: number): boolean {
    return mounted && !suspended && !logoutPending && isForegroundGeneration()
      && snapshot.kind === 'route' && snapshot.route === ROUTES.home && snapshot.visit === visit;
  }

  function registrationVisit(visit: number) {
    if (!mounted || suspended || logoutPending || !isForegroundGeneration()) return;
    if (snapshot.kind === 'route' && snapshot.route === ROUTES.childRegistration && snapshot.visit === visit) {
      return registrationAccountId;
    }
  }

  // 입력값은 계정별로 현재 실행 중에만 보관하고 공개 진입 스냅샷에는 싣지 않는다.
  function readRegistrationDraft(visit: number) {
    const accountId = registrationVisit(visit);
    if (accountId && registrationDraft?.accountId === accountId) {
      const { draft, confirmation, rejection } = registrationDraft;
      return { draft, confirmation, ...(rejection ? { rejection } : {}) };
    }
  }

  function saveRegistrationDraft(visit: number, draft: ChildDraft, confirmation: boolean) {
    const accountId = registrationVisit(visit);
    if (accountId && !registrationCheck && !registrationOperation) registrationDraft = { accountId, draft, confirmation };
  }

  function dismissLogoutFeedback(visit: number) {
    if (!logoutFeedback || snapshot.kind !== 'route' || (!registrationVisit(visit) && !isHomeVisitCurrent(visit))) return;
    logoutFeedback = undefined;
    const next = { ...snapshot };
    delete next.logoutFeedback;
    delete next.logoutFailure;
    setSnapshot(next);
  }

  function continueRegistration(visit: number) {
    if (registrationCheck?.phase !== 'empty' || registrationOperation
      || registrationVisit(visit) !== registrationCheck.accountId || !readRegistrationDraft(visit)) return;
    registrationCheck = undefined;
    updateRegistrationControls();
  }

  function updateRegistrationControls() {
    if (snapshot.kind === 'route' && snapshot.route === ROUTES.childRegistration) {
      setSnapshot({ ...snapshot, ...registrationControls() });
    }
  }

  function finishRegistrationOperation(operation: object) {
    if (registrationOperation === operation) registrationOperation = undefined;
    // 복귀 직후 이미 목록을 확인 중이면 조회 결과를 먼저 대조한다. 아이가 확인되면 거절로 덮지 않는다.
    if (registrationOperation || !registrationCheck?.write?.rejection || snapshot.kind !== 'route') return;
    const accountId = registrationVisit(snapshot.visit);
    if (accountId === registrationCheck.accountId) publish({ kind: 'route', route: ROUTES.childRegistration, accountId });
  }

  async function submitChild(visit: number, draft: ChildDraft): Promise<RegistrationFeedback | undefined> {
    const accountId = registrationVisit(visit);
    if (!accountId || childCharacters.length === 0 || registrationCheck || registrationOperation
      || (registrationLimit?.retryAt ?? 0) > Date.now()) return;
    const input = validateChildDraft(draft, childCharacters);
    if (!input.ok) return { errors: input.errors, message: '입력한 정보를 확인해 주세요.' };
    saveRegistrationDraft(visit, input.value, true);
    const operation: RegistrationWrite = { pending: true, mayConfirmEmpty: false };
    const isPendingWrite = () => mounted && registrationCheck?.accountId === accountId && registrationCheck.write === operation;
    registrationOperation = operation;
    const isCurrent = () => registrationOperation === operation && registrationVisit(visit) === accountId;
    try {
      const result = await requestChildRegistration(client, input.value, {
        isCurrent,
        receiveProtectedAuthResult,
        isPendingWrite,
        onWriteUncertain() { if (isPendingWrite()) operation.mayConfirmEmpty = true; },
        beforeSend() {
          if (!isCurrent()) return false;
          // 서버에 도달할 수 있는 시점부터 복귀·재조회에도 중복 POST를 막는다.
          registrationCheck = { accountId, phase: 'uncertain', write: operation };
          return true;
        },
      });
      operation.pending = false;
      if (!isCurrent()) {
        if (result.kind === 'rejected' && isPendingWrite()) operation.rejection = result;
        return;
      }
      if (result.kind === 'ignored') return;
      if (result.kind === 'rejected') {
        registrationCheck = undefined;
        registrationLimit = result.retryAt === undefined ? undefined : { accountId, retryAt: result.retryAt };
        updateRegistrationControls();
        return result;
      }
      registrationCheck = {
        accountId, phase: result.reason === 'uncertain' ? 'uncertain' : 'unresolved',
        expectedChildId: result.expectedChildId?.toLowerCase(), write: operation,
      };
      updateRegistrationControls();
      if (result.reason === 'created') await refresh({ accountId, generation });
      if (result.reason === 'existing' && isCurrent()) {
        registrationOperation = undefined;
        await checkChildRegistration(visit);
      }
    } finally {
      finishRegistrationOperation(operation);
    }
  }

  async function checkChildRegistration(visit: number) {
    const check = registrationCheck;
    if (!check || check.phase === 'empty' || registrationVisit(visit) !== check.accountId || registrationOperation
      || (registrationLimit?.retryAt ?? 0) > Date.now()) return;
    const operation = {};
    registrationOperation = operation;
    const isCurrent = () => registrationOperation === operation && registrationVisit(visit) === check.accountId;
    try {
      if (!check.expectedChildId) {
        // 응답 유실·5xx가 확정된 뒤 시작한 조회만 미등록 대조에 사용한다.
        const mayConfirmEmpty = check.write?.mayConfirmEmpty && !check.write.pending;
        const result = await requestRegisteredChild(client, { isCurrent, receiveProtectedAuthResult });
        if (!isCurrent() || result.kind === 'ignored') return;
        if (result.kind === 'empty' && mayConfirmEmpty) {
          registrationCheck = { ...check, phase: 'unresolved' };
          await refresh({ accountId: check.accountId, generation, confirmEmpty: true });
          return;
        }
        if (result.kind !== 'found') {
          registrationCheck = { ...check, phase: 'unresolved' };
          if (result.kind === 'unresolved' && result.retryAt !== undefined) {
            registrationLimit = { accountId: check.accountId, retryAt: result.retryAt };
          }
          updateRegistrationControls();
          if (result.kind === 'unresolved' && result.connectionFailed) return 'connection' as const;
          return;
        }
        registrationCheck = { accountId: check.accountId, phase: 'unresolved', expectedChildId: result.childId.toLowerCase() };
      }
      await refresh({ accountId: check.accountId, generation });
    } finally {
      finishRegistrationOperation(operation);
    }
  }

  // 세션 확인 직후 홈을 읽기 전에 한 번만 꺼낸다. 실패·제한 뒤 수동 재조회에는 넘기지 않는다.
  function takeConversationReturn(visit: number): ConversationVisit | undefined {
    if (!isHomeVisitCurrent(visit) || !conversation || !homeIdentity) return;
    const { returnIntent } = conversation;
    conversation.returnIntent = undefined;
    if (homeRetry || homeIdentity.accountId !== conversation.accountId || homeIdentity.childId !== conversation.childId) return;
    if (conversation.ending) return { scope: conversation };
    if (!returnIntent || conversation.limit !== undefined || performance.now() >= returnIntent.deadline
      || conversation.voice?.conversationId !== returnIntent.conversationId) return;
    return { scope: conversation, returnIntent };
  }

  function getConversationScope(visit: number, childId: string, serviceDate: string): ConversationScope | undefined {
    if (!isHomeVisitCurrent(visit) || !homeIdentity || homeIdentity.childId !== childId.toLowerCase()) return;
    if (conversation) conversation.returnIntent = undefined;
    if (!conversation || conversation.serviceDate !== serviceDate) {
      conversation?.stop?.();
      clearVoice(conversation?.voice);
      conversation = { ...homeIdentity, serviceDate, expire: receiveExpiry };
    }
    return conversation;
  }

  function getHomeRetryAt(visit: number): number | null | undefined {
    return isHomeVisitCurrent(visit) ? homeRetry?.retryAt : undefined;
  }

  function rememberHomeRetry(visit: number, retryAt: number | null | undefined) {
    if (isHomeVisitCurrent(visit) && homeIdentity) {
      homeRetry = retryAt === undefined ? undefined : { ...homeIdentity, retryAt };
    }
  }

  async function receiveProtectedAuthResult(result: ApiResult, stillCurrent?: () => boolean): Promise<boolean> {
    if (!mounted || suspended || result.kind !== 'response' || result.response.status !== 401
      || !client.isCurrentContext(result.context) || !isForegroundGeneration()) return false;
    const receivedOnMount = mountId;
    let response: Response;
    try {
      response = result.response.clone();
    } catch {
      // 호출부에서 이미 소비한 본문으로 만료를 단정할 수 없다.
      return false;
    }
    const parsed = await parseApiResponse(response, jsonResponse);
    return mounted && !suspended && mountId === receivedOnMount && isForegroundGeneration()
      && (stillCurrent?.() ?? true) && classifyRecovery(parsed, 'general').kind === 'authentication_required'
      && receiveExpiry(result.context);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    googleControls: google.controls, receiveGoogleLink: google.link, onGoogleInactive: google.inactive,
    start, completeOnboarding, suspend, resume, reenterTask, refresh, retry, stop, receiveProtectedAuthResult, submitLogin, submitLogout, dismissLogoutFeedback, retryLogoutCsrf,
    registration: { readRegistrationDraft, saveRegistrationDraft, continueRegistration, dismissLogoutFeedback },
    openPasswordReset, openSignup, closeSignup, isHomeVisitCurrent, getGuardianSetup, getGuardianAccess, getConversationScope, takeConversationReturn, getHomeRetryAt, rememberHomeRetry, submitChild, checkChildRegistration,
  };
}

export type RegistrationActions = ReturnType<typeof createEntryController>['registration'];

import { isAccountEmail } from '../api/accountView';
import type { ApiClient, ApiResult, AuthContext } from '../api/client';
import { csrfRetryEpoch, type CsrfFailure } from '../api/csrf';
import { classifyRecovery, readCsrfFailure, retryDeadlineFromHeaders, type RecoveryDecision } from '../api/recovery';
import { prepareRequestBody } from '../api/requestBody';
import { parseApiResponse } from '../api/response';
import { validateSignupPassword } from './signupPassword';

export type VerificationPurpose = 'SIGNUP' | 'RESET_PASSWORD' | 'PIN_SETUP' | 'PIN_RESET';
export type PinSetupChallenge = { challengeId: string; expiresAt: number; showResendHint?: boolean };
type Step = 'form' | 'email' | 'code' | 'success' | 'verified';
type RateScope = 'issue' | 'verify' | 'csrf';
type SignupStatus = 'submitting' | 'complete' | 'exists' | 'uncertain';
type SignupAttempt = { controller: AbortController; mayHaveCreatedAccount: boolean; expired?: boolean };
type PinFailure = Extract<RecoveryDecision['kind'], 'authentication_required' | 'pin_setup_authorization_required'
  | 'pin_reset_authorization_required' | 'pin_already_set' | 'pin_not_set'>;
export type VerificationSnapshot = Readonly<{
  step: Step;
  email: string;
  busy: boolean;
  message?: string;
  emailFormatError?: string;
  expiresAt?: number;
  tokenExpiresAt?: number;
  issueRetryAt?: number;
  verifyRetryAt?: number;
  challengeId?: string;
  showResendHint?: boolean;
  codeDraft?: string;
  fieldCodeError?: boolean;
  reissue?: boolean;
  signupStatus?: SignupStatus;
  signupRetryAt?: number;
  signupMessage?: string;
  signupPasswordError?: string;
}>;
export type EmailVerificationFlow = ReturnType<typeof createEmailVerification>;

const issuePath = '/auth/email-verifications';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalidEmail = '이메일 주소를 확인해 주세요.';
const limited = '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.';
const uncertain = '요청 결과를 확인할 수 없어요. 인증번호를 새로 받아 주세요.';
const resetVerificationLost = '인증 결과를 확인하지 못했어요. 새 인증번호를 받아 주세요.';
const offline = '인터넷 연결을 확인해 주세요.';
const renewCode = '새 인증번호를 받아주세요.';
const expired = '인증 시간이 지났어요. 인증번호를 새로 받아 주세요.';
const security = '보안 확인이 필요해요. 잠시 후 다시 시도해 주세요.';
const signupExpired = '이메일 인증 시간이 만료되었어요. 다시 인증해 주세요.';
const verificationRequired = '이메일 인증을 확인할 수 없어요. 다시 인증해 주세요.';
const signupUncertain = '가입 결과를 확인할 수 없어요. 로그인해서 가입 여부를 확인해 주세요.';

// OpenAPI의 KST 소수 초(최대 6자리)를 양 OS에서 같은 절대 시각으로 읽는다.
function deadline(value: unknown): number | undefined {
  if (typeof value !== 'string') return;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?\+09:00$/.exec(value);
  if (!match || match[0] !== value) return;
  const fraction = (match[2] ?? '').padEnd(6, '0');
  const calendar = match[1] + '.' + fraction.slice(0, 3);
  const local = Date.parse(calendar + 'Z');
  if (!Number.isFinite(local) || new Date(local).toISOString() !== calendar + 'Z') return;
  // Date.now() 단위에서 최초로 now >= expiry가 되는 밀리초.
  return Date.parse(calendar + '+09:00') + (Number(fraction.slice(3)) > 0 ? 1 : 0);
}

// BE EmailAddress.normalize의 Java isWhitespace/isSpaceChar와 같은 바깥 공백만 처리한다.
function validEmail(value: string) {
  const trimmed = value.replace(/^[\p{Z}\u0009-\u000d\u001c-\u001f]+|[\p{Z}\u0009-\u000d\u001c-\u001f]+$/gu, '');
  return isAccountEmail(trimmed.toLowerCase());
}

function verifiedData(data: unknown, challengeId?: string) {
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 2) return;
  const fields = data as Record<string, unknown>;
  if (challengeId === undefined) {
    const id = fields.challengeId;
    const expiresAt = deadline(fields.expiresAt);
    if (typeof id === 'string' && id.length === 36 && uuid.test(id) && expiresAt !== undefined) {
      return { kind: 'challenge', challengeId: id, expiresAt } as const;
    }
  } else {
    const token = fields.verificationToken;
    const tokenExpiresAt = deadline(fields.tokenExpiresAt);
    if (typeof token === 'string' && token.length === 80 && token.slice(0, 36).toLowerCase() === challengeId.toLowerCase()
        && /^\.[A-Za-z0-9_-]{43}$/.test(token.slice(36)) && tokenExpiresAt !== undefined) {
      return { kind: 'grant', token, tokenExpiresAt } as const;
    }
  }
}

/** 한 화면 흐름이 소유한다. 가입 번호 입력은 화면 메모리에만 두고 일회성 토큰은 공개하지 않는다. */
type VerificationOptions = {
  // 세션 재확인을 마친 같은 계정·아이의 PIN_SETUP 발급 건만 복원한다. 입력값과 권한은 복원하지 않는다.
  setupChallenge?: PinSetupChallenge;
  onPinIssue?: (issue: 'network' | 'delivery' | 'limited' | 'code' | 'expired' | 'security') => void;
  receiveProtectedAuthResult?: (result: ApiResult) => Promise<boolean>;
  isActive?: () => boolean;
  entryAccount?: () => Promise<void> | undefined;
  entryCsrf?: () => Promise<void> | undefined;
  onCsrfLimited?: (deadline: number, announce?: boolean) => void;
  onDetachedCsrfLimited?: (deadline: number) => void;
  onPinUnavailable?: (reason: PinFailure) => void;
};

export function createEmailVerification(client: ApiClient, purpose: VerificationPurpose, options: VerificationOptions = {}) {
  const { receiveProtectedAuthResult, isActive = () => true } = options;
  const resetting = purpose === 'RESET_PASSWORD';
  const pin = purpose === 'PIN_SETUP' || purpose === 'PIN_RESET';
  const listeners = new Set<() => void>();
  let state: VerificationSnapshot = { email: '', step: 'form', busy: false };
  if (purpose === 'PIN_SETUP' && options.setupChallenge && options.setupChallenge.expiresAt > Date.now()) {
    state = { ...state, step: 'code', ...options.setupChallenge };
  }
  let pending: { controller: AbortController; sent: boolean } | undefined;
  let signupAttempt: SignupAttempt | undefined;
  let signupLifetime = 0;
  let scope: AuthContext | undefined;
  let token: string | undefined;

  function update(next: VerificationSnapshot) {
    state = next;
    listeners.forEach(listener => listener());
  }

  function clear(step: Step, message?: string) {
    token = undefined;
    scope = undefined;
    const reissue = !pin && (state.challengeId !== undefined || state.reissue || message === expired);
    update({ step, email: state.email, ...limits(), busy: false,
      ...(reissue ? { reissue: true } : {}), message: reissue && message === expired ? (resetting ? '인증 시간이 지났어요. 새 인증번호를 받아 주세요.' : renewCode) : message });
  }

  function limits() {
    return {
      issueRetryAt: state.issueRetryAt,
      verifyRetryAt: state.verifyRetryAt,
      ...(state.signupRetryAt !== undefined ? { signupRetryAt: state.signupRetryAt } : {}),
    };
  }

  function authorizationFailed(reason: PinFailure, message: string) {
    clear(pin ? 'form' : 'email', message);
    if (pin) options.onPinUnavailable?.(reason);
  }

  function cancelPending() {
    const prior = pending;
    pending = undefined;
    prior?.controller.abort();
  }

  function cancelSignup() {
    const previous = signupAttempt;
    signupAttempt = undefined;
    previous?.controller.abort();
  }

  function reset() {
    signupLifetime += 1;
    cancelPending();
    cancelSignup();
    scope = undefined;
    token = undefined;
    update({ email: '', step: 'form', busy: false });
  }

  function syncTime() {
    const now = Date.now();
    const issueRetryAt = (state.issueRetryAt ?? 0) > now ? state.issueRetryAt : undefined;
    const verifyRetryAt = (state.verifyRetryAt ?? 0) > now ? state.verifyRetryAt : undefined;
    const signupRetryAt = (state.signupRetryAt ?? 0) > now ? state.signupRetryAt : undefined;
    if (state.issueRetryAt !== issueRetryAt || state.verifyRetryAt !== verifyRetryAt || state.signupRetryAt !== signupRetryAt) {
      update({ ...state, issueRetryAt, verifyRetryAt,
        ...(state.signupRetryAt !== undefined ? {
          signupRetryAt,
          signupMessage: signupRetryAt === undefined && state.signupMessage === limited ? undefined : state.signupMessage,
        } : {}),
        message: !verifyRetryAt && (!issueRetryAt || (!pin && state.step === 'code'))
          && state.message === limited ? undefined : state.message });
    }
    if (scope && !client.isCurrentContext(scope)) {
      reset();
    } else if (!pending && !signupAttempt?.mayHaveCreatedAccount && ((state.expiresAt !== undefined && state.expiresAt <= now)
        || (state.tokenExpiresAt !== undefined && state.tokenExpiresAt <= now))) {
      // 전송 가드를 닫되 진행 중인 공통 CSRF 조회의 제한 응답은 받을 수 있게 한다.
      if (signupAttempt) signupAttempt.expired = true;
      signupAttempt = undefined;
      const signupGrantExpired = purpose === 'SIGNUP' && state.tokenExpiresAt !== undefined;
      clear(state.step === 'form' || state.step === 'verified' ? 'form' : 'email', signupGrantExpired ? signupExpired : expired);
    }
  }

  function setEmail(email: string) {
    if (pin || email === state.email || !isActive()) return;
    cancelPending();
    cancelSignup();
    token = undefined;
    scope = undefined;
    update({ email, busy: false, step: state.step === 'form' || state.step === 'verified' ? 'form' : 'email',
      ...limits() });
  }

  function setCodeDraft(code: string) {
    if (pin || !isActive() || pending || state.step !== 'code'
      || code === state.codeDraft || !/^[0-9]{0,6}$/.test(code)) return;
    syncTime();
    if (state.step !== 'code') return;
    update({ ...state, codeDraft: code, fieldCodeError: undefined,
      message: resetting || state.fieldCodeError ? undefined : state.message });
  }

  function clearInvalidEmail() {
    if (state.emailFormatError) update({ ...state, email: '', emailFormatError: undefined });
  }

  function openEmail() {
    if (!isActive() || pending || state.signupStatus) return;
    syncTime();
    if (state.step !== 'form' && state.step !== 'verified') return;
    if (!pin && !validEmail(state.email)) {
      update(!pin ? { ...state, emailFormatError: invalidEmail } : { ...state, message: invalidEmail });
      return;
    }
    const showIssueLimit = state.issueRetryAt && !(state.challengeId && purpose === 'SIGNUP');
    update({ ...state, step: state.challengeId ? 'code' : 'email',
      message: showIssueLimit || (state.challengeId && state.verifyRetryAt) ? limited : undefined });
  }

  function closeDialog() {
    if (!isActive()) return;
    if (state.step === 'success') { finish(); return; }
    if (state.step === 'verified' || state.step === 'form') return;
    if (pending) {
      const keepChallenge = purpose === 'SIGNUP' && !pending.sent;
      cancelPending();
      if (!keepChallenge) {
        clear('form', uncertain);
        return;
      }
    }
    update({ ...state, step: token ? 'verified' : 'form', busy: false, message: undefined,
      ...(state.codeDraft !== undefined ? { codeDraft: '', fieldCodeError: undefined } : {}) });
  }

  function finish() {
    if (!isActive()) return;
    syncTime();
    if (state.step === 'success' && token) update({ ...state, step: 'verified' });
  }

  function takeToken(expected: VerificationPurpose) {
    if (expected !== purpose || !isActive() || signupAttempt) return;
    syncTime();
    if (state.step !== 'verified' || !token) return;
    const value = token;
    clear('form');
    return value;
  }

  function canResumeUnsent(sent: boolean) {
    return !sent && (!pin || (purpose === 'PIN_SETUP' && state.step === 'code'));
  }

  function suspend() {
    signupLifetime += 1;
    if (signupAttempt) {
      const { mayHaveCreatedAccount } = signupAttempt;
      cancelSignup();
      if (mayHaveCreatedAccount) settleSignup('uncertain', signupUncertain);
      else {
        scope = undefined;
        update({ ...state, busy: false, signupStatus: undefined });
        syncTime();
      }
    } else if (pending) {
      const keepDraft = canResumeUnsent(pending.sent);
      cancelPending();
      if (keepDraft) {
        scope = undefined;
        update({ ...state, busy: false });
        syncTime();
      } else clear('email', uncertain);
    } else if (!pin) {
      // /me 재확인으로 익명 인증 문맥도 바뀐다. 같은 가입 화면 복원 여부는 진입 컨트롤러가 판정한다.
      scope = undefined;
    }
  }

  function deferUntil(deadline: number, target: RateScope = 'csrf', announce = true) {
    if (!Number.isSafeInteger(deadline) || deadline <= Date.now()) return;
    const issueRetryAt = target === 'verify' ? state.issueRetryAt : Math.max(deadline, state.issueRetryAt ?? 0);
    const verifyRetryAt = target === 'issue' ? state.verifyRetryAt : Math.max(deadline, state.verifyRetryAt ?? 0);
    const signupLimit = purpose === 'SIGNUP' && target === 'csrf'
      ? { signupRetryAt: Math.max(deadline, state.signupRetryAt ?? 0) } : {};
    const resend = !pin && target === 'issue' && state.step === 'code';
    update({ ...state, issueRetryAt, verifyRetryAt, ...signupLimit, ...(announce && !resend ? { message: limited } : {}) });
  }

  function rateLimitDeadline(decision: Extract<RecoveryDecision, { retryAfter: unknown }>, receivedAt: number) {
    if (decision.retryAfter.kind !== 'valid') return;
    const retryAt = receivedAt + decision.retryAfter.seconds * 1000;
    return Number.isSafeInteger(retryAt) ? retryAt : undefined;
  }

  function setRateLimit(decision: Extract<RecoveryDecision, { retryAfter: unknown }>, receivedAt: number,
    target: RateScope, announce = true) {
    if (pin && announce) options.onPinIssue?.('limited');
    const deadline = rateLimitDeadline(decision, receivedAt);
    if (deadline === undefined) {
      if (announce && !(purpose === 'SIGNUP' && target === 'issue' && state.step === 'code')) {
        update({ ...state, message: resetting ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : limited });
      }
      return;
    }
    deferUntil(deadline, target, announce);
    if (target === 'csrf') options.onCsrfLimited?.(deadline, announce);
  }

  async function submit(code?: string) {
    if (!isActive() || pending) return;
    syncTime();
    const verifying = code !== undefined;
    const waiting = () => ((verifying ? state.verifyRetryAt : state.issueRetryAt) ?? 0) > Date.now();
    if (waiting()) return;
    if (state.step !== 'code' && (verifying || state.step !== 'email')) return;
    const freshCsrf = (!pin || purpose === 'PIN_SETUP') && state.step === 'code';
    const id = verifying ? state.challengeId : undefined;
    if (verifying && (!id || code.length !== 6 || !/^[0-9]{6}$/.test(code))) {
      update({ ...state, fieldCodeError: purpose === 'SIGNUP', message: '이메일로 받은 숫자 6자리를 입력해 주세요.' });
      return;
    }
    if (!verifying && !pin && !validEmail(state.email)) {
      update({ ...state, message: '이메일 주소를 입력해 주세요.' });
      return;
    }

    const value = verifying ? { challengeId: id, code } : pin ? { purpose } : { purpose, email: state.email };
    const body = prepareRequestBody({ kind: 'json', value });
    if (!body.ok) return;
    const attempt = { controller: new AbortController(), sent: false };
    pending = attempt;
    update({ ...state, busy: true, fieldCodeError: undefined,
      message: !verifying && state.verifyRetryAt && state.message === limited ? limited : undefined });
    let context = client.captureCurrentContext();
    const lifetime = signupLifetime;
    const sameFlow = () => lifetime === signupLifetime && isActive() && client.isCurrentContext(context);
    const current = () => pending === attempt && sameFlow();
    const lostResult = resetting && verifying ? resetVerificationLost : uncertain;
    let responseTimer: ReturnType<typeof setTimeout> | undefined;
    function stopWaiting() {
      clearTimeout(responseTimer);
    }
    // 팝업이 닫혀도 같은 가입 흐름에는 공통 CSRF 기한만 남긴다.
    const receiveCsrfFailure = async (failure?: CsrfFailure) => {
      // 이미 공통 발급부에서 본문 판독 전 시각으로 계산한 제한은 연장하지 않는다.
      const shared = failure?.reason === 'deferred' ? failure : failure?.reason === 'http' ? failure.sharedLimit : undefined;
      if (purpose === 'PIN_SETUP' && shared) {
        if (!current()) return;
        const until = csrfRetryEpoch(shared.retryAt);
        if (until) deferUntil(until);
        options.onPinIssue?.('limited');
        return;
      }
      const receivedAt = Date.now();
      const parsed = failure && await readCsrfFailure(failure);
      const decision = parsed && classifyRecovery(parsed, 'general');
      if (!sameFlow()) {
        // 가입 화면을 떠나도 같은 인증 문맥의 공통 기한만 진입 컨트롤러에 넘긴다.
        if (!pin && decision?.kind === 'rate_limited' && client.isCurrentContext(context)) {
          const retryAt = rateLimitDeadline(decision, receivedAt);
          if (retryAt !== undefined && retryAt > Date.now()) options.onDetachedCsrfLimited?.(retryAt);
        }
        return;
      }
      if (decision?.kind === 'rate_limited' && (current() || purpose === 'SIGNUP')) {
        setRateLimit(decision, receivedAt, 'csrf', current());
      } else if (current()) {
        if (pin) options.onPinIssue?.(failure?.reason === 'network' ? 'network' : 'security');
        update({ ...state, message: !pin && failure?.reason === 'network' ? offline : security });
      }
    };
    const beforeSend = () => {
      if (!current() || waiting() || ((verifying || freshCsrf) && (state.expiresAt ?? 0) <= Date.now())) return false;
      attempt.sent = true;
      if (resetting) {
        // 발급·재발급·확인 모두 전송 뒤에는 응답이 없어도 번호가 교체되거나 소비됐을 수 있다.
        responseTimer = setTimeout(() => {
          if (!current()) return;
          cancelPending();
          clear('email', lostResult);
        }, 30_000);
        attempt.controller.signal.addEventListener('abort', stopWaiting, { once: true });
      }
      return true;
    };
    try {
      // 첫 온보딩 직후의 늦은 /me가 401이면 새 익명 문맥에서만 발송한다.
      const account = options.entryAccount?.();
      if (account) {
        await account;
        if (pending !== attempt || !isActive()) return;
        context = client.captureCurrentContext();
      }
      if (!context || waiting() || (freshCsrf && (state.expiresAt ?? 0) <= Date.now())) return;
      // 코드 화면에서는 client가 진행 중인 발급·복구를 직접 공유한다.
      const checking = freshCsrf ? undefined : options.entryCsrf?.();
      if (checking) {
        await checking;
        if (!current() || waiting()) return;
        if (verifying && (state.expiresAt ?? 0) <= Date.now()) { clear('email', expired); return; }
      }
      let receivedLimit = false;
      const result = await client.request({
        onRetryAt: resetting ? deadline => {
          // 본문을 읽는 도중 화면을 떠나도 헤더를 받은 시각의 기한을 유지한다.
          if (current()) {
            receivedLimit = true;
            deferUntil(deadline, verifying ? 'verify' : 'issue', false);
          }
        } : undefined,
        method: 'POST', path: verifying ? issuePath + '/verify' : issuePath, ...body.value,
        signal: attempt.controller.signal, freshCsrf, shareCsrfLimit: purpose === 'PIN_SETUP',
      }, beforeSend, !pin ? receiveCsrfFailure : undefined);
      if (result.kind === 'not_sent') {
        if (result.reason !== 'cancelled') {
          await receiveCsrfFailure(result.reason === 'csrf_unavailable' ? result.csrf : undefined);
        }
        return;
      }
      if (!current()) return;
      const receivedAt = Date.now();
      if (result.kind !== 'response') {
        if (pin && result.kind === 'transport_error') options.onPinIssue?.('network');
        if (resetting && !state.challengeId && result.kind === 'transport_error') {
          update({ ...state, message: offline });
          return;
        }
        // 전송 뒤에는 기존 번호가 소비되거나 교체됐을 수 있다. 같은 팝업에서 직접 새 번호를 받는다.
        clear('email', purpose === 'SIGNUP' && result.kind === 'transport_error' ? offline : lostResult);
        return;
      }
      if (purpose === 'PIN_SETUP') {
        const until = retryDeadlineFromHeaders(result.response, receivedAt);
        if (until !== undefined) deferUntil(until, verifying ? 'verify' : 'issue', false);
      }
      if (pin && result.response.status === 401 && receiveProtectedAuthResult) {
        if (await receiveProtectedAuthResult(result)) {
          if (pending === attempt) authorizationFailed('authentication_required', '다시 로그인한 뒤 인증해 주세요.');
          return;
        }
        if (!current()) return;
      }

      const parsed = await parseApiResponse(result.response, { kind: 'json', statuses: [200] });
      stopWaiting();
      if (!current()) return;
      if (parsed.kind === 'json') {
        const next = verifiedData(parsed.data, id);
        if (!next) { clear('email', lostResult); return; }
        scope = result.context;
        if (next.kind === 'challenge' && next.expiresAt > Date.now()) {
          token = undefined;
          update({ ...limits(), email: state.email, step: 'code', busy: false,
            challengeId: next.challengeId, expiresAt: next.expiresAt,
            ...(!pin ? { codeDraft: '', message: state.verifyRetryAt ? limited : undefined } : {}) });
        } else if (next.kind === 'grant' && next.tokenExpiresAt > Date.now()) {
          token = next.token;
          update({ ...limits(), email: state.email, step: 'success', busy: false, tokenExpiresAt: next.tokenExpiresAt });
        } else {
          if (pin) options.onPinIssue?.('expired');
          clear('email', expired);
        }
        return;
      }

      const decision = classifyRecovery(parsed, 'general');
      switch (decision.kind) {
        case 'rate_limited':
          // 확인 POST의 제한만 이 발급 건에 표시한다. 번호 폐기 여부는 추정하지 않는다.
          if ((purpose === 'PIN_SETUP' || resetting) && verifying) update({ ...state, showResendHint: true });
          if (!receivedLimit) setRateLimit(decision, receivedAt, verifying ? 'verify' : 'issue');
          break;
        case 'validation_failed':
          if (pin) options.onPinIssue?.(verifying ? 'code' : 'delivery');
          update({ ...state, fieldCodeError: verifying && purpose === 'SIGNUP',
            message: verifying ? '인증번호 입력을 확인해 주세요.' : invalidEmail }); break;
        case 'verification_invalid':
          if (pin) options.onPinIssue?.('code');
          update({ ...state, fieldCodeError: verifying && !pin,
            message: '인증번호를 확인하거나 새 번호를 받아 주세요.' }); break;
        case 'csrf_invalid': {
          const recovered = await client.recoverCsrf(result.context);
          await receiveCsrfFailure(recovered.kind === 'failed' ? recovered.failure : undefined);
          break;
        }
        case 'authentication_required': authorizationFailed(decision.kind, '다시 로그인한 뒤 인증해 주세요.'); break;
        case 'pin_setup_authorization_required':
        case 'pin_reset_authorization_required': authorizationFailed(decision.kind, '현재 계정에서 이메일 인증을 다시 시작해 주세요.'); break;
        case 'pin_already_set': authorizationFailed(decision.kind, '이미 보호자 PIN이 설정되어 있어요.'); break;
        case 'pin_not_set': authorizationFailed(decision.kind, '설정된 보호자 PIN이 없어요.'); break;
        case 'email_delivery_unavailable':
          if (pin) options.onPinIssue?.('delivery');
          if (resetting) {
            // 재발급 시 이전 번호는 메일 전송 전에 이미 폐기된다.
            clear('email', '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
            break;
          }
          clear('email', '메일을 보낼 수 없어요. 잠시 후 새 번호를 요청해 주세요.'); break;
        case 'auth_state_unavailable':
          if (purpose === 'PIN_SETUP') options.onPinIssue?.('security');
          if (resetting) { update({ ...state, message: security }); break; }
          clear('email', '인증 상태를 확인할 수 없어요. 잠시 후 새 번호를 요청해 주세요.'); break;
        default: clear('email', lostResult);
      }
    } catch {
      if (current()) clear('email', lostResult);
    } finally {
      stopWaiting();
      if (pending === attempt) {
        pending = undefined;
        if (state.busy) {
          // 네이티브 전경 세대가 JS suspend()보다 먼저 바뀌어도 미전송 번호는 유효하다.
          if (!client.isCurrentContext(context) || (!isActive() && !canResumeUnsent(attempt.sent))) clear('email', uncertain);
          else update({ ...state, busy: false });
        }
        syncTime();
      }
    }
  }

  function settleSignup(status: Exclude<SignupStatus, 'submitting'>, message?: string) {
    token = undefined;
    scope = undefined;
    update({ ...limits(), email: state.email, step: 'form', busy: false, signupStatus: status, signupMessage: message });
  }

  function setSignupRateLimit(decision: Extract<RecoveryDecision, { retryAfter: unknown }>, receivedAt: number, announce = true) {
    if (decision.retryAfter.kind === 'valid') {
      const retryAt = receivedAt + decision.retryAfter.seconds * 1000;
      if (Number.isSafeInteger(retryAt)) {
        deferUntil(retryAt, 'csrf', announce);
        if (announce) options.onCsrfLimited?.(retryAt);
        else options.onCsrfLimited?.(retryAt, false);
      }
    }
    if (announce) update({ ...state, signupMessage: limited });
  }

  async function submitSignup(password: string, confirmation: string) {
    if (purpose !== 'SIGNUP' || !isActive() || signupAttempt || pending) return;
    syncTime();
    const expiresAt = state.tokenExpiresAt;
    const waiting = () => (state.signupRetryAt ?? 0) > Date.now();
    if (state.step !== 'verified' || !token || expiresAt === undefined || waiting()
      || validateSignupPassword(password) || password !== confirmation) return;

    const context = client.captureCurrentContext();
    if (!context) return;
    const body = prepareRequestBody({ kind: 'json', value: { verificationToken: token, password } });
    if (!body.ok) return;
    const attempt: SignupAttempt = { controller: new AbortController(), mayHaveCreatedAccount: false };
    const lifetime = signupLifetime;
    signupAttempt = attempt;
    update({ ...state, busy: true, signupStatus: 'submitting', message: undefined,
      signupMessage: undefined, signupPasswordError: undefined });

    const sameFlow = () => lifetime === signupLifetime && isActive() && client.isCurrentContext(context);
    const current = () => signupAttempt === attempt && sameFlow();
    const beforeSend = () => {
      if (!current() || waiting() || expiresAt <= Date.now()) return false;
      attempt.mayHaveCreatedAccount = true;
      return true;
    };

    const receiveCsrfFailure = async (failure: CsrfFailure | undefined, receivedAt: number) => {
      if (!current() && !(attempt.expired && sameFlow())) return;
      const parsed = failure && await readCsrfFailure(failure);
      const decision = parsed && classifyRecovery(parsed, 'general');
      const announce = current();
      if (decision?.kind === 'rate_limited' && (announce || (attempt.expired && sameFlow()))) {
        setSignupRateLimit(decision, receivedAt, announce);
      } else if (announce && expiresAt > Date.now()) update({ ...state, signupMessage: security });
    };

    try {
      const checking = options.entryCsrf?.();
      if (checking) await checking;
      if (!current() || waiting() || expiresAt <= Date.now()) return;
      const result = await client.request({
        method: 'POST', path: '/auth/signup', ...body.value, signal: attempt.controller.signal,
      }, beforeSend);
      const receivedAt = Date.now();
      if (result.kind === 'not_sent') {
        await receiveCsrfFailure(result.reason === 'csrf_unavailable' ? result.csrf : undefined, receivedAt);
        return;
      }
      if (!current()) return;
      if (result.kind !== 'response') {
        settleSignup('uncertain', signupUncertain);
        return;
      }

      const parsed = await parseApiResponse(result.response, { kind: 'json', statuses: [201] });
      if (!current()) return;
      if (parsed.kind === 'json' && parsed.data && typeof parsed.data === 'object') {
        const { accountId } = parsed.data as Record<string, unknown>;
        if (Object.keys(parsed.data).length === 1 && typeof accountId === 'string' && accountId.length === 36 && uuid.test(accountId)) {
          settleSignup('complete');
          return;
        }
      }

      const decision = classifyRecovery(parsed, 'general');
      switch (decision.kind) {
        case 'validation_failed': {
          const fields = parsed.kind === 'http_error' ? parsed.error.fields : [];
          if (fields.some(field => field.field === 'verificationToken')) clear('form', verificationRequired);
          else if (fields.some(field => field.field === 'password')) {
            update({ ...state, signupPasswordError: '비밀번호를 확인해 주세요.' });
          } else update({ ...state, signupMessage: '가입 정보를 확인해 주세요.' });
          break;
        }
        case 'verification_invalid':
          clear('form', verificationRequired);
          break;
        case 'account_already_exists':
          settleSignup('exists', '이미 가입한 이메일이에요. 로그인하거나 다른 이메일을 사용해 주세요.');
          break;
        case 'rate_limited':
          setSignupRateLimit(decision, receivedAt);
          break;
        case 'csrf_invalid': {
          // 이 응답은 계정 생성 전에 거절됐다. CSRF만 복구하고 가입은 사용자가 다시 요청한다.
          attempt.mayHaveCreatedAccount = false;
          syncTime();
          const recovered = await client.recoverCsrf(result.context);
          await receiveCsrfFailure(recovered.kind === 'failed' ? recovered.failure : undefined, Date.now());
          break;
        }
        case 'request_too_large':
        case 'unsupported_media_type':
          update({ ...state, signupMessage: '가입 요청을 처리할 수 없어요. 잠시 후 다시 시도해 주세요.' });
          break;
        case 'auth_state_unavailable':
          settleSignup('uncertain', '서비스에 일시적인 문제가 있어요. 로그인해서 가입 여부를 확인해 주세요.');
          break;
        default:
          settleSignup('uncertain', signupUncertain);
      }
    } catch {
      if (current()) {
        if (attempt.mayHaveCreatedAccount) settleSignup('uncertain', signupUncertain);
        else update({ ...state, signupMessage: security });
      }
    } finally {
      if (signupAttempt === attempt) {
        signupAttempt = undefined;
        if (!client.isCurrentContext(context)) reset();
        else if (state.signupStatus === 'submitting') {
          // 네이티브 전경 세대가 AppState 알림보다 먼저 바뀔 수 있다.
          if (!isActive() && attempt.mayHaveCreatedAccount) settleSignup('uncertain', signupUncertain);
          else update({ ...state, busy: false, signupStatus: undefined });
        }
        syncTime();
      }
    }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setEmail, setCodeDraft, clearInvalidEmail, openEmail, closeDialog, finish, suspend, reset, syncTime, takeToken, deferUntil,
    issue: () => submit(),
    verify: (code: string) => submit(code),
    submitSignup,
  };
}

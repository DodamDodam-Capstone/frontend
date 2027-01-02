import { uuid } from 'expo-modules-core';

import { previewAudio, previewMode, previewReply } from '../conversation/reply/replyPreview';
import { isAccountEmail, isUuid } from './accountView';
import { validateSignupPassword } from '../auth/signupPassword';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import { CHILD_CHARACTERS, validateChildDraft, type ChildRegistrationInput } from '../childRegistration/childRegistrationData';
import type { ExampleTransport } from './exampleTransport';

export type ExampleScenario = 'signedIn' | 'signedOut' | 'childRegistered';
export const MOCK_NEW_CHILD_ID = '44444444-4444-4444-8444-444444444444';
type TurnPreview = 'delayed' | 'lost' | 'network' | 'noSpeech' | 'limited';
type MockTurn = {
  clientRequestId: string; turnId: string; sequence: number; expiresAt: number;
  preview?: TurnPreview; processing: boolean; checks: number;
};

function turnPreview(index: number): TurnPreview | undefined {
  if (previewMode() !== 'voice') return;
  const mode = process.env.EXPO_PUBLIC_TURN_PREVIEW;
  if (mode === 'delayed') return 'delayed';
  if (mode === 'walkthrough') return (['delayed', 'lost', 'network', 'noSpeech', 'limited'] as const)[index];
}

type MockChild = ChildRegistrationInput & { childId: string; createdAt: string };
const guardianWindow = 15 * 60_000;
const resetLifetime = 600_000;
const resetResendDelay = 60_000;
type MockReset = {
  addressKey: string;
  googleOnly: boolean;
  retryAt: number;
  expiresAt: number;
  mistakes: number;
  verified: boolean;
};
const resetToken = (id: string) => id + '.' + 'r'.repeat(43);
const kstMillis = (epoch: number) => new Date(epoch + 9 * 3600_000).toISOString().replace('Z', '+09:00');
const kstSeconds = (epoch: number) => new Date(epoch + 9 * 3600_000).toISOString().slice(0, 19) + '+09:00';

function readProfile(body: BodyInit | undefined) {
  try {
    if (typeof body !== 'string') return;
    const { name, nickname, birthDate, gender, characterId, interests = [], ...extra } = JSON.parse(body);
    if (Object.keys(extra).length > 0 || typeof name !== 'string' || typeof nickname !== 'string'
      || typeof birthDate !== 'string' || typeof characterId !== 'string'
      || !Array.isArray(interests) || interests.some(value => typeof value !== 'string')) return;
    return validateChildDraft({ name, nickname, birthDate, gender, characterId, interests }, CHILD_CHARACTERS);
  } catch {
    return;
  }
}

// 세션별 권한과 별개로 같은 합성 계정에서만 재사용한다. 운영 검증과 제한 판정은 서버가 맡는다.
export function createMockGuardianAccount() {
  let verifier: { namespace: string; value: string } | undefined;
  let mistakes: number[] = [];
  let blockedUntil = 0;
  return {
    hasPin: () => !!verifier,
    set(pin: string) {
      const namespace = uuid.v4();
      verifier = { namespace, value: uuid.v5(pin, namespace) };
    },
    check(pin: string, now: number) {
      if (!verifier) return 'missing';
      if (now < blockedUntil) return Math.ceil((blockedUntil - now) / 1000);
      if (uuid.v5(pin, verifier.namespace) === verifier.value) return 'accepted';
      mistakes = mistakes.filter(at => at > now - guardianWindow);
      mistakes.push(now);
      if (mistakes.length < 5) return 'invalid';
      blockedUntil = now + guardianWindow;
      return guardianWindow / 1000;
    },
  };
}

export function registerExampleHandlers(scenario: ExampleScenario, guardian = createMockGuardianAccount()): ExampleTransport & { signInWithGoogle?: () => void } {
  let active: { key: string; turns: MockTurn[]; data: { conversationId: string; status: 'ACTIVE'; serviceDate: string;
    startedAt: string; scheduledEndAt: string } } | undefined;
  // 종료 영수증이 만료돼도 이 Mock 세션에서는 시작 UUID의 재사용을 막는다. 발화·파일은 보관하지 않는다.
  const endedStartKeys = new Set<string>();
  const endings = new Map<string, { endedAt: number; summaryStatus: 'EMPTY' | 'PENDING'; pendingStartKey?: string }>();
  let signedIn = scenario !== 'signedOut';
  let unlockedUntil = 0;
  let verification: { id: string; expiresAt: number; mistakes: number; token?: string } | undefined;
  // 공개 재설정은 PIN 발급 건과 분리한다. 이메일·번호·토큰·새 비밀번호 원문은 보관하지 않는다.
  let resetNamespace: string | undefined;
  const resets = new Map<string, MockReset>();
  let registered: MockChild | undefined = scenario === 'childRegistered' ? {
    childId: MOCK_CHILD_ID, name: '도담친구', nickname: '별이', birthDate: '2020-02-29', gender: 'FEMALE',
    characterId: CHILD_CHARACTERS[0].id, interests: [], createdAt: '2026-10-02T09:00:00+09:00',
  } : undefined;
  const handle: ExampleTransport = async ({ method, path, body }) => {
    const hasPin = guardian.hasPin();
    const requestId = '22222222-2222-4222-8222-222222222222';
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId };
    const json = (status: number, value: unknown, extra?: Record<string, string>) => new Response(JSON.stringify(value), {
      status, headers: { ...headers, ...extra },
    });
    const error = (status: number, code: string, fields: { field: string; reason: string }[] = []) =>
      json(status, { error: { code, message: code, requestId, fields } });
    if (method === 'GET' && path === '/auth/csrf') {
      return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'mock-csrf-token' }), {
        status: 200, headers,
      });
    }
    if (method === 'POST' && path === '/auth/logout') {
      if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
      signedIn = false;
      resets.clear();
      unlockedUntil = 0;
      verification = undefined;
      active = undefined;
      endings.clear();
      endedStartKeys.clear();
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId } });
    }
    if (method === 'POST' && path === '/guardian/lock') {
      if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
      if (body !== undefined) return error(400, 'VALIDATION_FAILED');
      unlockedUntil = 0;
      verification = undefined;
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId } });
    }
    if (method === 'POST' && (path === '/auth/email-verifications' || path === '/auth/email-verifications/verify'
      || path === '/auth/password-resets'
      || path === '/guardian/unlock'
      || path === '/guardian/pin')) {
      if (!signedIn && path.startsWith('/guardian/')) return error(401, 'AUTHENTICATION_REQUIRED');
      const invalid = () => error(400, 'VALIDATION_FAILED');
      let input: Record<string, unknown>;
      try {
        if (typeof body !== 'string') return invalid();
        input = JSON.parse(body);
        if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
      } catch { return invalid(); }
      // 합성 발급 건과 설정 여부만 보관한다. 검증용 시간은 실제 응답 기한과 무관하다.
      const now = Date.now();
      if (path === '/guardian/unlock') {
        if (Object.keys(input).length !== 1 || typeof input.pin !== 'string' || !/^[0-9]{4}$/.test(input.pin)) return invalid();
        const result = guardian.check(input.pin, now);
        if (result === 'missing') return error(409, 'PIN_NOT_SET');
        if (result === 'invalid') return error(400, 'PIN_INVALID');
        if (typeof result === 'number') return json(429,
          { error: { code: 'RATE_LIMITED', message: 'RATE_LIMITED', requestId, fields: [] } }, { 'Retry-After': String(result) });
        unlockedUntil = Math.floor(now / 1000) * 1000 + 30 * 60_000;
        return json(200, { data: { guardianUnlockedUntil: kstSeconds(unlockedUntil) } });
      }
      const resetLimit = (retryAt: number) => json(429,
        { error: { code: 'RATE_LIMITED', message: 'RATE_LIMITED', requestId, fields: [] } },
        { 'Retry-After': String(Math.max(1, Math.ceil((retryAt - now) / 1000))) });
      if (path === '/auth/password-resets') {
        const { verificationToken, newPassword } = input;
        if (Object.keys(input).length !== 2 || typeof newPassword !== 'string' || validateSignupPassword(newPassword)
          || typeof verificationToken !== 'string' || verificationToken.length !== 80
          || !isUuid(verificationToken.slice(0, 36)) || !/^\.[A-Za-z0-9_-]{43}$/.test(verificationToken.slice(36))) return invalid();
        const id = verificationToken.slice(0, 36);
        const reset = resets.get(id);
        if (!reset?.verified || reset.expiresAt <= now || verificationToken !== resetToken(id)) {
          return error(400, 'VERIFICATION_INVALID');
        }
        if (reset.googleOnly) return error(409, 'PASSWORD_RESET_NOT_AVAILABLE');
        resets.delete(id);
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId } });
      }
      const until = now + 5 * 60_000;
      const deadline = kstMillis(until);
      if (path === '/auth/email-verifications') {
        if (input.purpose === 'RESET_PASSWORD') {
          const email = typeof input.email === 'string'
            ? input.email.replace(/^[\p{Z}\u0009-\u000d\u001c-\u001f]+|[\p{Z}\u0009-\u000d\u001c-\u001f]+$/gu, '').toLowerCase() : '';
          if (Object.keys(input).length !== 2 || !isAccountEmail(email)) return invalid();
          resetNamespace ??= uuid.v4();
          const addressKey = uuid.v5(email, resetNamespace);
          for (const [id, previous] of resets) {
            if (previous.expiresAt <= now) resets.delete(id);
            else if (previous.addressKey === addressKey) {
              if (previous.retryAt > now) return resetLimit(previous.retryAt);
              resets.delete(id);
            }
          }
          const challengeId = uuid.v4();
          const expiresAt = now + resetLifetime;
          resets.set(challengeId, { addressKey, googleOnly: email === 'google@example.com',
            retryAt: now + resetResendDelay, expiresAt, mistakes: 0, verified: false });
          return json(200, { data: { challengeId, expiresAt: kstMillis(expiresAt) } });
        }
        if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
        if (input.purpose !== 'PIN_SETUP' || Object.keys(input).length !== 1) return invalid();
        if (hasPin) return error(409, 'PIN_ALREADY_SET');
        verification = { id: uuid.v4(), expiresAt: until, mistakes: 0 };
        return json(200, { data: { challengeId: verification.id, expiresAt: deadline } });
      }
      if (path === '/auth/email-verifications/verify') {
        if (Object.keys(input).length !== 2 || !isUuid(input.challengeId) || typeof input.code !== 'string'
          || !/^[0-9]{6}$/.test(input.code)) return invalid();
        const reset = resets.get(input.challengeId);
        if (!signedIn || reset) {
          if (!reset || reset.verified || reset.expiresAt <= now || reset.mistakes >= 5) {
            return error(400, 'VERIFICATION_INVALID');
          }
          if (input.code !== '012345') {
            reset.mistakes += 1;
            if (reset.mistakes < 5) return error(400, 'VERIFICATION_INVALID');
            // 번호는 폐기하고 같은 주소의 남은 재발급 제한만 유지한다.
            reset.expiresAt = reset.retryAt;
            return resetLimit(reset.retryAt);
          }
          reset.verified = true;
          reset.expiresAt = now + resetLifetime;
          return json(200, { data: { verificationToken: resetToken(input.challengeId), tokenExpiresAt: kstMillis(reset.expiresAt) } });
        }
        if (hasPin) return error(409, 'PIN_ALREADY_SET');
        if (!verification || verification.token || verification.expiresAt <= now
          || input.challengeId !== verification.id) return error(400, 'VERIFICATION_INVALID');
        if (input.code !== '012345') {
          // DEV Mock에서만 확인 제한과 즉시 재발급을 체험하는 합성 사례다.
          verification.mistakes += 1;
          if (verification.mistakes < 5) return error(400, 'VERIFICATION_INVALID');
          verification = undefined;
          return json(429, { error: { code: 'RATE_LIMITED', message: 'RATE_LIMITED', requestId, fields: [] } }, { 'Retry-After': '1' });
        }
        const token = verification.id + '.' + 'm'.repeat(43);
        verification = { ...verification, token, expiresAt: until };
        return json(200, { data: { verificationToken: token, tokenExpiresAt: deadline } });
      }
      if (typeof input.pin !== 'string' || !/^[0-9]{4}$/.test(input.pin)
        || Object.keys(input).some(key => key !== 'pin' && key !== 'verificationToken')) return invalid();
      const token = input.verificationToken;
      if (Object.hasOwn(input, 'verificationToken') && (typeof token !== 'string' || token.length !== 80
        || !isUuid(token.slice(0, 36)) || !/^\.[A-Za-z0-9_-]{43}$/.test(token.slice(36)))) return invalid();
      if (hasPin) return error(409, 'PIN_ALREADY_SET');
      if (token === undefined) return error(403, 'PIN_SETUP_AUTHORIZATION_REQUIRED');
      if (!verification?.token || verification.expiresAt <= now || input.verificationToken !== verification.token) {
        return error(400, 'VERIFICATION_INVALID');
      }
      verification = undefined;
      guardian.set(input.pin);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'X-Request-ID': requestId } });
    }
    if (method === 'POST' && path === '/children') {
      if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
      const profile = readProfile(body);
      if (!profile?.ok) {
        const fields = Object.keys(profile?.errors ?? { body: true }).map(field => ({ field, reason: 'invalid' }));
        return error(400, 'VALIDATION_FAILED', fields);
      }
      if (registered) return error(409, 'CHILD_LIMIT_REACHED');
      const createdAt = `${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 19)}+09:00`;
      registered = { ...profile.value, childId: MOCK_NEW_CHILD_ID, createdAt };
      return json(201, { data: registered }, { Location: `/api/v1/children/${registered.childId}` });
    }
    if (method === 'GET' && path === '/children') {
      return signedIn ? json(200, { data: { items: registered ? [registered] : [] } }) : error(401, 'AUTHENTICATION_REQUIRED');
    }
    if (registered && path.startsWith(`/children/${registered.childId}/`)) {
      if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
      const root = '/children/' + registered.childId;
      const now = Date.now();
      let closing = false;
      for (const [id, receipt] of endings) {
        if (now < receipt.endedAt) {
          closing = true;
          continue;
        }
        if (receipt.pendingStartKey) {
          endedStartKeys.add(receipt.pendingStartKey);
          delete receipt.pendingStartKey;
        }
        if (now - receipt.endedAt >= 600_000) endings.delete(id);
      }
      const home = createHomeFixture({ ...registered, joinedAt: registered.createdAt, closing });
      const { canEnter, serviceDate, serverTime, closesAt } = home.availability;
      if (active && active.data.serviceDate !== serviceDate) {
        endedStartKeys.add(active.key);
        active = undefined;
      }
      if (method === 'GET' && path === root + '/home') {
        return json(200, { data: { ...home, activeConversationId: active?.data.conversationId ?? null } });
      }
      const start = root + '/conversations';
      if (method === 'POST' && path.startsWith(start + '/') && path.endsWith('/end')) {
        const conversationId = path.slice(start.length + 1, -'/end'.length).toLowerCase();
        if (body !== undefined || !isUuid(conversationId)) return error(400, 'VALIDATION_FAILED');
        if (active?.data.conversationId === conversationId) {
          // DEV에서 처리 중인 발화만 1초 동안 CLOSING으로 모의한다. 재확인으로 종료 시각을 늦추지 않는다.
          const processing = active.turns.some(turn => turn.processing);
          const summaryStatus = active.turns.some(turn => turn.preview !== 'noSpeech') ? 'PENDING' : 'EMPTY';
          endings.set(conversationId, { endedAt: now + (processing ? 1000 : 0), summaryStatus, pendingStartKey: active.key });
          active = undefined;
        }
        const receipt = endings.get(conversationId);
        if (!receipt) return error(403, home.availability.reason === 'OUTSIDE_SERVICE_HOURS'
          ? 'SERVICE_HOURS_CLOSED' : 'CHILD_SESSION_REQUIRED');
        if (now < receipt.endedAt) {
          return json(202, { data: { conversationId, status: 'CLOSING' } }, { 'Retry-After': '1' });
        }
        const endedAt = new Date(receipt.endedAt + 9 * 3600_000).toISOString().replace('Z', '+09:00');
        return json(200, { data: { conversationId, status: 'ENDED', endedAt, summaryStatus: receipt.summaryStatus } });
      }
      if (path.startsWith(start + '/')) {
        const id = path.slice(start.length + 1).split('/')[0].toLowerCase();
        const receipt = endings.get(id);
        if (receipt) return error(409, now < receipt.endedAt ? 'CONVERSATION_CLOSING' : 'CONVERSATION_ENDED');
        if (!active || id !== active.data.conversationId) return error(404, 'RESOURCE_NOT_FOUND');
      }
      const uploadData = (conversationId: string, item: MockTurn) => {
        const { turnId, sequence, clientRequestId } = item;
        const blank = { turnId, sequence, clientRequestId, childText: null, childTextVisibility: 'OMITTED',
          replyText: null, replyTextVisibility: 'OMITTED' };
        if (item.processing) return { turn: { ...blank, status: 'PROCESSING' }, audio: null };
        if (item.preview === 'noSpeech') return { turn: { ...blank, status: 'FAILED', errorCode: 'STT_NO_SPEECH' }, audio: null };
        const sample = previewReply(home.child.childId, conversationId, item);
        return sample?.data ?? { turn: { ...blank, status: 'SUCCEEDED' }, audio: null };
      };
      if (method === 'GET' && active && path.startsWith(start + '/')) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        const { conversationId } = active.data;
        const base = start + '/' + conversationId;
        // 응답을 받기 전에 이탈한 요청은 미리보기 설정과 무관하게 같은 인증 세션에서만 찾는다.
        if (path.startsWith(base + '/turn-requests/') || (path.startsWith(base + '/turns/') && !path.endsWith('/audio'))) {
          const found = active.turns.find(item => path === base + '/turns/' + item.turnId
            || path === base + '/turn-requests/' + item.clientRequestId);
          if (!found) return error(404, 'RESOURCE_NOT_FOUND');
          if (found.processing) {
            const first = ++found.checks === 1;
            if (first && found.preview === 'lost') return error(404, 'RESOURCE_NOT_FOUND');
            if (first && found.preview === 'network') throw new TypeError('Mock lookup unavailable');
            if (first && found.preview === 'limited') {
              return json(429, { error: { code: 'RATE_LIMITED', message: 'RATE_LIMITED', requestId, fields: [] } }, { 'Retry-After': '3' });
            }
            if (!first || found.preview !== 'delayed') {
              found.processing = false;
              found.expiresAt = Date.now() + 60000;
            }
          }
          return json(200, { data: uploadData(conversationId, found) });
        }
        if (!previewMode()) return error(404, 'RESOURCE_NOT_FOUND');
        const turn = active.turns.find(item => path === base + '/turns/' + item.turnId + '/audio');
        if (turn?.processing || turn?.preview === 'noSpeech') return error(404, 'RESOURCE_NOT_FOUND');
        const sample = previewReply(registered.childId, conversationId, turn);
        if (sample?.data.audio?.url === '/api/v1' + path) {
          if ((turn && turn.expiresAt <= Date.now()) || previewMode() === 'expired') return error(410, 'AUDIO_EXPIRED');
          if (previewMode() === 'unavailable') return error(404, 'RESOURCE_NOT_FOUND');
          const owner = active;
          const response = await previewAudio();
          if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
          return owner === active ? response : error(409, 'CONVERSATION_ENDED');
        }
      }
      if (method === 'POST' && path === start) {
        if (home.availability.reason === 'OUTSIDE_SERVICE_HOURS') return error(403, 'SERVICE_HOURS_CLOSED');
        let key: string;
        try {
          if (typeof body !== 'string') return error(400, 'VALIDATION_FAILED');
          const input = JSON.parse(body);
          if (!isUuid(input.clientRequestId) || Object.keys(input).length !== 1) return error(400, 'VALIDATION_FAILED');
          key = input.clientRequestId.toLowerCase();
        } catch {
          return error(400, 'VALIDATION_FAILED');
        }
        // Mock에서는 다른 대화의 CLOSING·ACTIVE보다 요청한 키의 종료 여부를 우선한다.
        if (endedStartKeys.has(key)) return error(409, 'CONVERSATION_ENDED');
        if (closing) return error(409, 'CONVERSATION_CLOSING');
        if (active) {
          if (active.key === key) return json(200, { data: active.data });
          const code = 'ACTIVE_CONVERSATION_EXISTS';
          return json(409, { error: { code, message: code, requestId, fields: [], activeConversationId: active.data.conversationId } });
        }
        const conversationId = uuid.v4().toLowerCase();
        active = { key, turns: [], data: { conversationId, status: 'ACTIVE', serviceDate, startedAt: serverTime, scheduledEndAt: closesAt } };
        return json(201, { data: active.data }, { Location: '/api/v1' + start + '/' + conversationId });
      }
      if (method === 'POST' && path.startsWith(start + '/') && path.endsWith('/turns')) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        if (!active || path !== start + '/' + active.data.conversationId + '/turns') return error(404, 'RESOURCE_NOT_FOUND');
        if (!(body instanceof FormData)) return error(400, 'VALIDATION_FAILED');
        const keys = body.getAll('clientRequestId');
        const parts = body.getAll('audio');
        const key = keys[0];
        const part: unknown = parts[0];
        if (keys.length !== 1 || !isUuid(key) || key === active.key || parts.length !== 1
          || !part || typeof part !== 'object' || !('type' in part) || part.type !== 'audio/mp4'
          || !('bytes' in part) || typeof part.bytes !== 'function') return error(400, 'VALIDATION_FAILED');
        // DEV 수신자는 전달된 파일만 읽는다. 원본과 발화 문구를 Mock에 저장하지 않는다.
        const owner = active;
        const bytes = await part.bytes();
        if (!(bytes instanceof Uint8Array) || !bytes.length) return error(400, 'VALIDATION_FAILED');
        // DEV에서 보내는 중 화면을 확인하기 위한 모의 응답 시간이다.
        await new Promise(resolve => setTimeout(resolve, 700));
        if (!signedIn) return error(401, 'AUTHENTICATION_REQUIRED');
        if (owner !== active) return error(409, 'CONVERSATION_ENDED');
        const saved = active.turns.find(item => item.clientRequestId === key);
        if (!saved && active.turns.some(item => item.processing)) return error(409, 'TURN_IN_PROGRESS');
        const preview = turnPreview(active.turns.length);
        const turn = saved ?? { clientRequestId: key, turnId: uuid.v4(), sequence: active.turns.length + 1,
          expiresAt: Date.now() + 60000, preview, processing: !!preview, checks: 0 };
        if (!saved) active.turns.push(turn);
        if (!saved && turn.preview === 'lost') throw new TypeError('Mock response unavailable');
        if (turn.processing) return json(202, { data: { clientRequestId: key, turnId: turn.turnId,
          status: 'PROCESSING', statusUrl: '/api/v1' + path + '/' + turn.turnId } });
        return json(saved ? 200 : 201, { data: uploadData(active.data.conversationId, turn) });
      }
      if (method === 'POST' && path.startsWith(start + '/') && path.endsWith('/resume')) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        if (body !== undefined) return error(400, 'VALIDATION_FAILED');
        if (!active || path !== start + '/' + active.data.conversationId + '/resume') return error(404, 'RESOURCE_NOT_FOUND');
        const { data, turns } = active;
        return json(200, { data: { ...data, turns: turns.map(item => uploadData(data.conversationId, item).turn),
          processingTurnId: turns.find(item => item.processing)?.turnId ?? null } });
      }
    }
    if (method !== 'GET' || path !== '/auth/me') throw new Error('Unsupported example request');

    const response = signedIn
      ? { data: {
        accountId: '11111111-1111-4111-8111-111111111111',
        email: 'guardian@example.com',
        childId: registered?.childId ?? null,
        hasPin,
        guardianUnlockedUntil: unlockedUntil > Date.now() ? kstSeconds(unlockedUntil) : null,
      } }
      : { error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', requestId, fields: [] } };

    return new Response(JSON.stringify(response), {
      status: signedIn ? 200 : 401,
      headers,
    });
  };
  return Object.assign(handle, { signInWithGoogle() {
    signedIn = true;
    resets.clear();
    verification = undefined;
    unlockedUntil = 0;
  } });
}

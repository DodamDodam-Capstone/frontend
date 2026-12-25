import { uuid } from 'expo-modules-core';

import { previewAudio, previewMode, previewReply } from '../conversation/reply/replyPreview';
import { isUuid } from './accountView';
import { createHomeFixture, MOCK_CHILD_ID } from '../home/homeFixture';
import { CHILD_CHARACTERS, validateChildDraft, type ChildRegistrationInput } from '../childRegistration/childRegistrationData';
import type { ExampleTransport } from './exampleTransport';

export type ExampleScenario = 'signedIn' | 'signedOut' | 'childRegistered';
export const MOCK_NEW_CHILD_ID = '44444444-4444-4444-8444-444444444444';
type MockTurn = { clientRequestId: string; turnId: string; sequence: number; expiresAt: number };
type MockChild = ChildRegistrationInput & { childId: string; createdAt: string };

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

export function registerExampleHandlers(scenario: ExampleScenario): ExampleTransport {
  let active: { key: string; turns: MockTurn[]; data: { conversationId: string; status: 'ACTIVE'; serviceDate: string;
    startedAt: string; scheduledEndAt: string } } | undefined;
  let signedIn = scenario !== 'signedOut';
  let registered: MockChild | undefined = scenario === 'childRegistered' ? {
    childId: MOCK_CHILD_ID, name: '도담친구', nickname: '별이', birthDate: '2020-02-29', gender: 'FEMALE',
    characterId: CHILD_CHARACTERS[0].id, interests: [], createdAt: '2026-10-02T09:00:00+09:00',
  } : undefined;
  return async ({ method, path, body }) => {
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
      const home = createHomeFixture({ ...registered, joinedAt: registered.createdAt });
      const { canEnter, serviceDate, serverTime, closesAt } = home.availability;
      if (active?.data.serviceDate !== serviceDate) active = undefined;
      if (method === 'GET' && path === root + '/home') {
        return json(200, { data: { ...home, activeConversationId: active?.data.conversationId ?? null } });
      }
      const start = root + '/conversations';
      const uploadData = (conversationId: string, item: MockTurn) => {
        const sample = previewReply(home.child.childId, conversationId, item);
        const { turnId, sequence, clientRequestId } = item;
        return sample?.data ?? { turn: { turnId, sequence, clientRequestId, status: 'SUCCEEDED',
          childText: null, childTextVisibility: 'OMITTED', replyText: null, replyTextVisibility: 'OMITTED' }, audio: null };
      };
      if (method === 'GET' && active && previewMode()) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        const { conversationId } = active.data;
        const turn = active.turns.find(item => path === start + '/' + conversationId + '/turns/' + item.turnId + '/audio');
        const sample = previewReply(registered.childId, conversationId, turn);
        if (sample?.data.audio?.url === '/api/v1' + path) {
          if ((turn && turn.expiresAt <= Date.now()) || previewMode() === 'expired') return error(410, 'AUDIO_EXPIRED');
          if (previewMode() === 'unavailable') return error(404, 'RESOURCE_NOT_FOUND');
          return previewAudio();
        }
      }
      if (method === 'POST' && path === start) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        let key: string;
        try {
          if (typeof body !== 'string') return error(400, 'VALIDATION_FAILED');
          const input = JSON.parse(body);
          if (!isUuid(input.clientRequestId) || Object.keys(input).length !== 1) return error(400, 'VALIDATION_FAILED');
          key = input.clientRequestId.toLowerCase();
        } catch {
          return error(400, 'VALIDATION_FAILED');
        }
        if (active) {
          if (active.key === key) return json(200, { data: active.data });
          const code = 'ACTIVE_CONVERSATION_EXISTS';
          return json(409, { error: { code, message: code, requestId, fields: [], activeConversationId: active.data.conversationId } });
        }
        const conversationId = '33333333-3333-4333-8333-' + serviceDate.replace(/-/g, '') + '0001';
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
        const turn = saved ?? { clientRequestId: key, turnId: uuid.v4(), sequence: active.turns.length + 1, expiresAt: Date.now() + 60000 };
        if (!saved) active.turns.push(turn);
        return json(saved ? 200 : 201, { data: uploadData(active.data.conversationId, turn) });
      }
      if (method === 'POST' && path.startsWith(start + '/') && path.endsWith('/resume')) {
        if (!canEnter) return error(403, 'SERVICE_HOURS_CLOSED');
        if (body !== undefined) return error(400, 'VALIDATION_FAILED');
        if (!active || path !== start + '/' + active.data.conversationId + '/resume') return error(404, 'RESOURCE_NOT_FOUND');
        const { data, turns } = active;
        return json(200, { data: { ...data, turns: turns.map(item => uploadData(data.conversationId, item).turn), processingTurnId: null } });
      }
    }
    if (method !== 'GET' || path !== '/auth/me') throw new Error('Unsupported example request');

    const response = signedIn
      ? { data: {
        accountId: '11111111-1111-4111-8111-111111111111',
        email: 'guardian@example.com',
        childId: registered?.childId ?? null,
        hasPin: false,
        guardianUnlockedUntil: null,
      } }
      : { error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required', requestId, fields: [] } };

    return new Response(JSON.stringify(response), {
      status: signedIn ? 200 : 401,
      headers,
    });
  };
}

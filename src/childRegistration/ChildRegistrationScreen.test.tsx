import { afterEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { createApiClient, type ApiFetch } from '../api/client';
import { createEntryController } from '../navigation/entryController';
import { EntrySessionContext } from '../navigation/entrySession';
import { ChildRegistrationScreen } from './ChildRegistrationScreen';
import { CHILD_CHARACTERS } from './childRegistrationData';

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('로그아웃 거절은 중단 팝업에서 안내하고 계속 등록하면 입력과 뒤로 가기 초점을 복원한다', async () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  const result = createApiClient({ appEnv: 'development', apiMode: 'mock', apiBaseUrl: 'https://example.invalid/api/v1' });
  if (!result.ok) throw new Error('invalid mock');
  const client = result.value;
  const entry = createEntryController(client, () => 0, CHILD_CHARACTERS);
  await entry.start();
  const state = entry.getSnapshot();
  if (state.kind !== 'route') throw new Error('missing route');
  const { visit } = state;
  const submitLogout = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  function view(logoutFeedback?: string) {
    return <EntrySessionContext.Provider value={{
      ...entry, client, submitLogout, refreshEntry: entry.refresh, childCharacters: CHILD_CHARACTERS,
    }}>
      <ChildRegistrationScreen visit={visit} registration={entry.registration}
        logoutDisabled={false} logoutFeedback={logoutFeedback} />
    </EntrySessionContext.Provider>;
  }
  const root = await render(view());
  await fireEvent.changeText(screen.getByLabelText('아이 이름'), '가상');
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  await fireEvent.press(screen.getByRole('button', { name: '로그아웃' }));
  expect(submitLogout).toHaveBeenCalledTimes(1);
  await root.rerender(view('로그아웃 실패'));
  expect(screen.getByRole('alert')).toHaveTextContent('로그아웃 실패');
  expect(screen.queryByLabelText('아이 이름')).not.toBeOnTheScreen();
  focus.mockClear();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  await act(async () => { await jest.advanceTimersByTimeAsync(20); });
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue('가상');
  const target = focus.mock.lastCall?.[0] as unknown as { props?: { accessibilityLabel?: string } };
  expect(target?.props?.accessibilityLabel).toBe('뒤로 가기');
  expect(focus.mock.lastCall?.[1]).toBe('focus');
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.queryByText('로그아웃 실패')).not.toBeOnTheScreen();
});

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const requestId = '33333333-3333-4333-8333-333333333333';
const draft = {
  name: '가상', nickname: '별이', gender: 'FEMALE' as const, birthDate: '2020-02-29', interests: [], characterId: 'dodam-girl',
};

async function registrationWith(handle: ApiFetch) {
  const result = createApiClient({ appEnv: 'test', apiMode: 'real', apiBaseUrl: 'https://example.invalid/api/v1' }, {
    fetchImpl: async (url, init) => {
      if (url.endsWith('/csrf')) return json({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'synthetic' });
      if (url.endsWith('/me')) return json({ data: {
        accountId: '11111111-1111-4111-8111-111111111111', email: 'guardian@example.com',
        childId: null, hasPin: false, guardianUnlockedUntil: null,
      } });
      return handle(url, init);
    },
  });
  if (!result.ok) throw new Error('invalid fixture');
  const client = result.value;
  const entry = createEntryController(client, () => 0, CHILD_CHARACTERS);
  await entry.start();
  function state() {
    const current = entry.getSnapshot();
    if (current.kind !== 'route') throw new Error('missing route');
    return current;
  }
  function view() {
    const { visit, logoutFeedback, logoutRetryAt, registrationCheck, registrationRetryAt } = state();
    return <EntrySessionContext.Provider value={{ ...entry, client, refreshEntry: entry.refresh, childCharacters: CHILD_CHARACTERS }}>
      <ChildRegistrationScreen key={visit} visit={visit} registration={entry.registration}
        check={registrationCheck} retryAt={registrationRetryAt} logoutDisabled={!!logoutRetryAt} logoutFeedback={logoutFeedback} />
    </EntrySessionContext.Provider>;
  }
  return { entry, state, view };
}

test('중단 팝업의 백그라운드 로그아웃 거절은 같은 계정에 한 번 표시하고 제한은 유지한다', async () => {
  let posts = 0;
  const { entry, state, view } = await registrationWith(async () => {
    posts++;
    entry.suspend();
    return json({ error: { code: 'RATE_LIMITED', requestId, message: '합성 응답' } }, 429, { 'Retry-After': '60' });
  });
  entry.registration.saveRegistrationDraft(state().visit, draft, false);
  await entry.submitLogout();
  expect(entry.getSnapshot()).toEqual({ kind: 'loading' });
  await entry.resume();
  expect(state().logoutFeedback).toContain('요청이 많아요');
  const root = await render(view());
  expect(screen.getByRole('alert')).toHaveTextContent('요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.');
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '계속 등록하기' }));
  await entry.refresh();
  await root.rerender(view());
  expect(screen.getByLabelText('아이 이름')).toHaveDisplayValue(draft.name);
  expect(state().logoutFeedback).toBeUndefined();
  await fireEvent.press(screen.getByRole('button', { name: '뒤로 가기' }));
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '로그아웃' })).toBeDisabled();
  expect(posts).toBe(1);
});

test('명시적 등록 재조회 통신 실패만 연결 안내를 표시하고 이후 응답 오류는 중립 안내로 바꾼다', async () => {
  let posts = 0;
  let reads = 0;
  const { entry, state, view } = await registrationWith(async (_, init) => {
    if (init.method === 'POST') {
      posts++;
      throw new Error('response lost');
    }
    if (++reads === 1) throw new Error('offline');
    return json({}, 503);
  });
  await entry.submitChild(state().visit, draft);
  const root = await render(view());
  expect(screen.queryByText(/인터넷 연결/)).not.toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: '등록 결과 확인하기' }));
  await root.rerender(view());
  expect(screen.getByText('인터넷 연결을 확인한 뒤 다시 확인해 주세요.')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '다시 확인' }));
  await root.rerender(view());
  expect(screen.getByText('잠시 후 다시 확인해 주세요.')).toBeVisible();
  expect(screen.queryByText(/인터넷 연결/)).not.toBeOnTheScreen();
  expect([posts, reads]).toEqual([1, 2]);
});

test('409 직후 자동 조회가 실패해도 명시적 재조회 전에는 연결 문제로 단정하지 않는다', async () => {
  const { entry, state, view } = await registrationWith(async (_, init) => {
    if (init.method === 'POST') return json({ error: { code: 'CHILD_LIMIT_REACHED', requestId, message: '합성 응답' } }, 409);
    throw new Error('offline');
  });
  await entry.submitChild(state().visit, draft);
  await render(view());
  expect(screen.getByText('잠시 후 다시 확인해 주세요.')).toBeVisible();
  expect(screen.queryByText(/인터넷 연결/)).not.toBeOnTheScreen();
});

test('백그라운드에서 등록이 제한되면 같은 확인 화면에 제한 팝업과 입력을 복원한다', async () => {
  const { entry, state, view } = await registrationWith(async () => {
    entry.suspend();
    return json({ error: { code: 'RATE_LIMITED', requestId, message: '합성 응답' } }, 429, { 'Retry-After': '60' });
  });
  await entry.submitChild(state().visit, draft);
  await entry.resume();
  await render(view());
  expect(screen.getByText('요청이 많아요')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '확인' }));
  expect(screen.getByRole('header', { name: '등록 확인' })).toBeVisible();
  expect(screen.getByRole('button', { name: /초 후 등록 가능/ })).toBeDisabled();
  expect(screen.getByText(draft.nickname)).toBeVisible();
});

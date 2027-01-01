import { createContext, useContext } from 'react';

import type { ApiClient, ApiResult } from '../api/client';
import type { LoginFeedback } from '../auth/emailLogin';
import type { ChildCharacter, ChildDraft } from '../childRegistration/childRegistrationData';
import type { ConversationScope, ConversationVisit } from '../conversation/conversationController';
import type { GuardianSetup } from '../guardian/guardianSetup';
import type { GuardianAccess } from '../guardian/guardianAccess';
import type { RegistrationFeedback } from './entryController';

type EntrySession = {
  client: ApiClient;
  receiveProtectedAuthResult: (result: ApiResult, stillCurrent?: () => boolean) => Promise<boolean>;
  getConversationScope?: (visit: number, childId: string, serviceDate: string) => ConversationScope | undefined;
  takeConversationReturn?: (visit: number) => ConversationVisit | undefined;
  isHomeVisitCurrent: (visit: number) => boolean;
  getGuardianSetup?: (visit: number) => GuardianSetup | undefined;
  getGuardianAccess?: (visit: number, childId: string) => GuardianAccess | undefined;
  // undefined는 정상 진입, null은 기한을 받지 못한 429다.
  getHomeRetryAt: (visit: number) => number | null | undefined;
  rememberHomeRetry: (visit: number, retryAt: number | null | undefined) => void;
  refreshEntry: () => Promise<void>;
  childCharacters: readonly ChildCharacter[];
  submitChild: (visit: number, draft: ChildDraft) => Promise<RegistrationFeedback | undefined>;
  checkChildRegistration: (visit: number) => Promise<'connection' | void>;
  submitLogin: (email: string, password: string) => Promise<LoginFeedback | undefined>;
  submitLogout: () => Promise<void>;
  dismissLogoutFeedback?: (visit: number) => void;
  retryLogoutCsrf: () => Promise<void>;
};

export const EntrySessionContext = createContext<EntrySession | null>(null);

export function useEntrySession(): EntrySession {
  const session = useContext(EntrySessionContext);
  if (!session) throw new Error('EntrySessionContext is required for an entry destination');
  return session;
}

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { AppState, Linking, ScrollView, StyleSheet, View } from 'react-native';

import { createApiClient } from './src/api/client';
import { SignupVerificationScreen } from './src/auth/SignupVerificationScreen';
import { CHILD_CHARACTERS } from './src/childRegistration/childRegistrationData';
import { AuthEntryFeedback } from './src/components/AuthEntryFeedback';
import { EntrySplash } from './src/components/EntrySplash';
import { ErrorMessage } from './src/components/ErrorMessage';
import { useRetryWaiting } from './src/components/useRetryWaiting';
import { useReduceMotion } from './src/components/useReduceMotion';
import { cleanReplyCache } from './src/conversation/reply/replyPlayer';
import { previewMode } from './src/conversation/reply/replyPreview';
import { readEnvironment, resolveOAuthConfig } from './src/config/env';
import { createEntryController, type EntrySnapshot } from './src/navigation/entryController';
import { EntryDestination } from './src/navigation/EntryDestination';
import { EntryPrivacySurface, readForegroundGeneration, subscribeToTaskReentry } from './src/navigation/entryPrivacy';
import { EntrySessionContext } from './src/navigation/entrySession';
import { OnboardingFlow } from './src/onboarding/OnboardingFlow';
import { colors } from './src/theme/tokens';

const onboardingKey = '@dodamdodam/onboarding-complete-v1';
type Onboarding = 'checking' | 'needed' | 'saving' | 'complete';
type EntryController = ReturnType<typeof createEntryController>;
type EntryErrorState = Extract<EntrySnapshot, { kind: 'error' }>;

function EntryFrame({ children }: { children: ReactNode }) {
  return (
    <ScrollView bounces={false} style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.content}>{children}</View>
    </ScrollView>
  );
}

function EntryError({ state, onRetry }: { state: EntryErrorState; onRetry: () => void }) {
  const waiting = useRetryWaiting(state.retryAt);
  return <AuthEntryFeedback kind="error" disabled={waiting} onRetry={onRetry}
    message={waiting ? '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.' : undefined} />;
}

function EntryContent({ controller }: { controller: EntryController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const reduceMotion = useReduceMotion();
  if (state.kind === 'route') {
    const signup = state.signup;
    return <EntryPrivacySurface key={state.visit} generation={state.generation} style={styles.screen}>
      <View style={state.logoutPending ? styles.hidden : styles.screen}
        accessibilityElementsHidden={state.logoutPending}
        importantForAccessibility={state.logoutPending ? 'no-hide-descendants' : 'auto'}>
        {signup
          ? <SignupVerificationScreen flow={signup} onBack={() => controller.closeSignup(signup)} />
          : <EntryDestination route={state.route} visit={state.visit} childId={state.childId}
            passwordReset={state.passwordReset} openPasswordReset={controller.openPasswordReset}
            google={controller.googleControls(state.visit)} openSignup={controller.openSignup} loginRetryAt={state.loginRetryAt} loginFeedback={state.loginFeedback}
            loginBlocked={state.loginBlocked} loginCsrfRecovery={state.loginCsrfRecovery}
            registration={controller.registration} registrationCheck={state.registrationCheck}
            registrationRetryAt={state.registrationRetryAt}
            animateGoogleEntry={state.transition === 'google-login'}
            animateRegistrationEntry={state.transition === 'registration-complete'} reduceMotion={reduceMotion}
            logoutPending={state.logoutPending} logoutFailure={state.logoutFailure}
            logoutRetryAt={state.logoutRetryAt} logoutFeedback={state.logoutFeedback} />}
      </View>
      {state.logoutPending && <AuthEntryFeedback kind="loading" message="로그아웃 중" />}
    </EntryPrivacySurface>;
  }

  return state.kind === 'loading'
    ? <AuthEntryFeedback kind="loading" />
    : <EntryError key={state.retryAt} state={state} onRetry={() => { void controller.retry(); }} />;
}

export default function App() {
  const [startup] = useState(() => {
    const environment = readEnvironment();
    const result = createApiClient(environment, { scenario: previewMode() ? 'childRegistered' : 'signedOut' });
    if (!result.ok) return null;
    const client = result.value;
    const childCharacters = CHILD_CHARACTERS;
    const controller = createEntryController(client, readForegroundGeneration, childCharacters, environment);
    return {
      controller,
      googleLinks: environment.apiMode === 'real' && resolveOAuthConfig(environment).ok,
      session: {
        client,
        receiveProtectedAuthResult: controller.receiveProtectedAuthResult,
        isHomeVisitCurrent: controller.isHomeVisitCurrent,
        getGuardianSetup: controller.getGuardianSetup,
        getGuardianAccess: controller.getGuardianAccess,
        getConversationScope: controller.getConversationScope,
        takeConversationReturn: controller.takeConversationReturn,
        getHomeRetryAt: controller.getHomeRetryAt,
        rememberHomeRetry: controller.rememberHomeRetry,
        refreshEntry: controller.refresh,
        childCharacters,
        submitChild: controller.submitChild,
        checkChildRegistration: controller.checkChildRegistration,
        submitLogin: controller.submitLogin,
        submitLogout: controller.submitLogout,
        dismissLogoutFeedback: controller.dismissLogoutFeedback,
        retryLogoutCsrf: controller.retryLogoutCsrf,
      },
    };
  });
  const [splashVisible, setSplashVisible] = useState(true);
  const [onboarding, setOnboarding] = useState<Onboarding>('checking');
  const saving = useRef(false);

  useEffect(() => {
    if (!startup) return;
    const { controller } = startup;
    cleanReplyCache();
    let inactive = false;
    const subscription = AppState.addEventListener('change', status => {
      if (status === 'inactive') controller.onGoogleInactive();
      if (status === 'background') controller.suspend();
      if (status === 'active') void controller.resume(inactive);
      inactive = status === 'inactive';
    });
    const taskSubscription = subscribeToTaskReentry(controller.reenterTask);
    const links = startup.googleLinks
      ? Linking.addEventListener('url', event => controller.receiveGoogleLink(event.url)) : undefined;
    void controller.start(startup.googleLinks ? Linking.getInitialURL() : undefined);
    if (AppState.currentState === 'background') controller.suspend();
    return () => {
      links?.remove();
      subscription.remove();
      taskSubscription?.remove();
      controller.stop();
    };
  }, [startup]);

  useEffect(() => {
    let active = true;
    async function readCompletion() {
      let complete = false;
      try {
        complete = await AsyncStorage.getItem(onboardingKey) === 'true';
      } catch {
        // 완료 여부를 읽을 수 없으면 이미 끝냈다고 가정하지 않는다.
      }
      if (active) setOnboarding(complete ? 'complete' : 'needed');
    }
    void readCompletion();
    return () => { active = false; };
  }, []);

  async function completeOnboarding() {
    if (saving.current) return;
    saving.current = true;
    setOnboarding('saving');
    try {
      await AsyncStorage.setItem(onboardingKey, 'true');
    } catch {
      // 쓰기 실패가 이번 실행의 진입을 막지 않는다.
    }
    startup?.controller.completeOnboarding();
    setOnboarding('complete');
  }

  let screen: ReactNode;
  if (splashVisible) {
    screen = <EntrySplash onComplete={() => setSplashVisible(false)} />;
  } else if (!startup) {
    screen = <EntryFrame><ErrorMessage message="앱 설정을 확인할 수 없어요." /></EntryFrame>;
  } else if (onboarding === 'checking' || onboarding === 'saving') {
    screen = <AuthEntryFeedback kind="loading" />;
  } else if (onboarding === 'needed') {
    screen = <OnboardingFlow onComplete={() => { void completeOnboarding(); }} />;
  } else {
    screen = <EntryContent controller={startup.controller} />;
  }

  return (
    <EntrySessionContext.Provider value={startup?.session ?? null}>
      {screen}
      {!splashVisible && <StatusBar style="dark" />}
    </EntrySessionContext.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  hidden: { display: 'none' },
  container: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  content: { width: '100%', maxWidth: 560, gap: 16 },
});

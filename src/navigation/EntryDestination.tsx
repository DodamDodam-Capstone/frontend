import { useState } from 'react';

import type { LogoutFailure } from '../auth/logout';
import type { GoogleLoginControls } from '../auth/googleLogin';
import { GoogleEntrance } from '../auth/GoogleEntrance';
import type { LoginFeedback } from '../auth/emailLogin';
import { LoginScreen } from '../auth/LoginScreen';
import { ChildRegistrationScreen } from '../childRegistration/ChildRegistrationScreen';
import { HomeEntry } from '../home/HomeEntry';
import { useRetryWaiting } from '../components/useRetryWaiting';
import type { RegistrationActions, RegistrationPhase, ResetEntry } from './entryController';
import { useEntrySession } from './entrySession';
import { HOME_DESTINATIONS, ROUTES, type RoutePath } from './routes';

export function EntryDestination({
  route, visit, childId, google, passwordReset, openPasswordReset, animateGoogleEntry, loginRetryAt, loginFeedback, loginBlocked, loginCsrfRecovery,
  logoutPending, logoutFailure, logoutRetryAt, logoutFeedback, registration, registrationCheck, registrationRetryAt, animateRegistrationEntry, reduceMotion, openSignup,
}: {
  route: RoutePath | typeof HOME_DESTINATIONS.guardian;
  visit: number;
  childId?: string;
  loginRetryAt?: number;
  google?: GoogleLoginControls;
  passwordReset?: ResetEntry;
  openPasswordReset?: () => void;
  animateGoogleEntry?: boolean;
  loginFeedback?: LoginFeedback;
  loginBlocked?: boolean;
  loginCsrfRecovery?: boolean;
  logoutPending?: boolean;
  logoutFailure?: LogoutFailure;
  logoutRetryAt?: number;
  logoutFeedback?: string;
  registration: RegistrationActions;
  registrationCheck?: RegistrationPhase;
  registrationRetryAt?: number;
  animateRegistrationEntry?: boolean;
  reduceMotion: boolean;
  openSignup: () => void;
}) {
  const { submitLogin, retryLogoutCsrf } = useEntrySession();
  const waiting = useRetryWaiting(logoutRetryAt);
  // 방문마다 새로 마운트된다. 로그아웃 중 전환 표시가 지워져도 폼과 홈은 교체하지 않는다.
  const [googleEntry] = useState(animateGoogleEntry);
  if (route === ROUTES.login) {
    return <LoginScreen passwordReset={passwordReset} openPasswordReset={openPasswordReset} google={google} submit={submitLogin} retryAt={loginRetryAt} initialFeedback={loginFeedback}
      blocked={loginBlocked} retrySecurity={loginCsrfRecovery ? retryLogoutCsrf : undefined} openSignup={openSignup} />;
  }

  if (route === ROUTES.childRegistration) {
    const form = <ChildRegistrationScreen visit={visit} registration={registration} check={registrationCheck} retryAt={registrationRetryAt}
      logoutDisabled={waiting} logoutFeedback={logoutFeedback} />;
    return googleEntry ? <GoogleEntrance reduceMotion={reduceMotion}>{form}</GoogleEntrance> : form;
  }

  return <HomeEntry visit={visit} childId={childId} openGuardianOnEntry={route === HOME_DESTINATIONS.guardian}
    logoutPending={logoutPending} logoutFailure={logoutFailure}
    logoutRetryAt={logoutRetryAt} logoutFeedback={logoutFeedback}
    animateGoogleEntry={googleEntry} animateRegistrationEntry={animateRegistrationEntry} reduceMotion={reduceMotion} />;
}

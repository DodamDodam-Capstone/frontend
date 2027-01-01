import type { LogoutFailure } from '../auth/logout';
import type { LoginFeedback } from '../auth/emailLogin';
import { LoginScreen } from '../auth/LoginScreen';
import { ChildRegistrationScreen } from '../childRegistration/ChildRegistrationScreen';
import { HomeEntry } from '../home/HomeEntry';
import { useRetryWaiting } from '../components/useRetryWaiting';
import type { RegistrationActions, RegistrationPhase } from './entryController';
import { useEntrySession } from './entrySession';
import { HOME_DESTINATIONS, ROUTES, type RoutePath } from './routes';

export function EntryDestination({
  route, visit, childId, loginRetryAt, loginFeedback, loginBlocked, loginCsrfRecovery,
  logoutPending, logoutFailure, logoutRetryAt, logoutFeedback, registration, registrationCheck, registrationRetryAt, animateRegistrationEntry, reduceMotion, openSignup,
}: {
  route: RoutePath | typeof HOME_DESTINATIONS.guardian;
  visit: number;
  childId?: string;
  loginRetryAt?: number;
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
  if (route === ROUTES.login) {
    return <LoginScreen submit={submitLogin} retryAt={loginRetryAt} initialFeedback={loginFeedback}
      blocked={loginBlocked} retrySecurity={loginCsrfRecovery ? retryLogoutCsrf : undefined} openSignup={openSignup} />;
  }

  if (route === ROUTES.childRegistration) {
    return <ChildRegistrationScreen visit={visit} registration={registration} check={registrationCheck} retryAt={registrationRetryAt}
      logoutDisabled={waiting} logoutFeedback={logoutFeedback} />;
  }

  return <HomeEntry visit={visit} childId={childId} openGuardianOnEntry={route === HOME_DESTINATIONS.guardian}
    logoutPending={logoutPending} logoutFailure={logoutFailure}
    logoutRetryAt={logoutRetryAt} logoutFeedback={logoutFeedback}
    animateRegistrationEntry={animateRegistrationEntry} reduceMotion={reduceMotion} />;
}

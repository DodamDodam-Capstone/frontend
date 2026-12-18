import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { useRetryWaiting } from '../components/useRetryWaiting';
import type { RegistrationActions, RegistrationPhase } from '../navigation/entryController';
import { useEntrySession } from '../navigation/entrySession';
import { RegistrationDialog } from './RegistrationDialog';
import { ChildRegistrationForm } from './ChildRegistrationForm';
import { CHILD_CHARACTERS, validateChildDraft, type ChildCharacter, type ChildDraft, type ChildFieldErrors } from './childRegistrationData';

function initialDraft(characters: readonly ChildCharacter[]): ChildDraft {
  return {
    name: '', nickname: '', birthDate: '', gender: '', interests: [],
    characterId: characters.find(character => character.id === CHILD_CHARACTERS[0].id)?.id ?? '',
  };
}

export function ChildRegistrationScreen({ visit, registration, check, retryAt, logoutDisabled, logoutFeedback }: {
  visit: number;
  registration: RegistrationActions;
  check?: RegistrationPhase;
  retryAt?: number;
  logoutDisabled: boolean;
  logoutFeedback?: string;
}) {
  const { childCharacters, submitChild, checkChildRegistration, submitLogout } = useEntrySession();
  const [saved] = useState(() => registration.readRegistrationDraft(visit));
  const [draft, setDraft] = useState(() => saved?.draft ?? initialDraft(childCharacters));
  const [errors, setErrors] = useState<ChildFieldErrors>(saved?.rejection?.errors ?? {});
  const [confirmation, setConfirmation] = useState(saved?.confirmation ?? false);
  const [notice, setNotice] = useState<{ kind: 'exit' | 'failed' | 'limited'; message?: string } | undefined>(() => {
    if (logoutFeedback) return { kind: 'exit' };
    if (saved?.rejection && saved.confirmation) {
      return { kind: saved.rejection.limited ? 'limited' : 'failed', message: saved.rejection.message };
    }
  });
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const backButtonRef = useRef<View>(null);
  const exitOpen = useRef(false);
  const [logoutAttempted, setLogoutAttempted] = useState(!!logoutFeedback);
  const [checkConnectionFailed, setCheckConnectionFailed] = useState(false);
  const retryWaiting = useRetryWaiting(retryAt);
  const dialog = check ? (busy ? 'checking' : check) : notice?.kind;

  useLayoutEffect(() => {
    registration.saveRegistrationDraft(visit, draft, confirmation);
  }, [registration, visit, draft, confirmation]);

  useEffect(() => {
    const restoreBack = exitOpen.current && !dialog;
    exitOpen.current = dialog === 'exit';
    if (!restoreBack) return;
    const frame = requestAnimationFrame(() => {
      const button = backButtonRef.current;
      if (button) {
        button.focus?.();
        AccessibilityInfo.sendAccessibilityEvent(button, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [dialog]);

  function change(values: Partial<ChildDraft>) {
    if (running.current || dialog) return;
    setDraft(current => ({ ...current, ...values }));
    setErrors(current => {
      const next = { ...current };
      for (const key of Object.keys(values) as (keyof ChildDraft)[]) delete next[key];
      return next;
    });
  }

  function review() {
    if (running.current || dialog) return;
    const validated = validateChildDraft(draft, childCharacters);
    if (!validated.ok) {
      setErrors(validated.errors);
      return;
    }
    setDraft(validated.value);
    setErrors({});
    setConfirmation(true);
  }

  async function submit() {
    if (running.current || dialog || !confirmation || (retryAt ?? 0) > Date.now()) return;
    running.current = true;
    setBusy(true);
    try {
      const result = await submitChild(visit, draft);
      if (!result) return;
      if (result.errors && Object.keys(result.errors).length > 0) {
        setErrors(result.errors);
        setConfirmation(false);
      } else {
        setNotice({ kind: result.limited ? 'limited' : 'failed', message: result.message });
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function primary() {
    if (running.current) return;
    if (check === 'empty') {
      registration.continueRegistration(visit);
      return;
    }
    if (!check) {
      if (dialog === 'exit') registration.dismissLogoutFeedback(visit);
      setLogoutAttempted(false);
      setNotice(undefined);
      return;
    }
    if ((retryAt ?? 0) > Date.now()) return;
    running.current = true;
    setBusy(true);
    try {
      setCheckConnectionFailed(await checkChildRegistration(visit) === 'connection');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function back() {
    if (running.current || dialog) return;
    if (confirmation) setConfirmation(false);
    else setNotice({ kind: 'exit' });
  }

  return (
    <View style={styles.screen}>
      <View style={styles.screen} pointerEvents={dialog ? 'none' : 'auto'} accessibilityElementsHidden={!!dialog}
        importantForAccessibility={dialog ? 'no-hide-descendants' : 'auto'}>
        <ChildRegistrationForm backButtonRef={backButtonRef} draft={draft} errors={errors} confirmation={confirmation} busy={busy && !dialog}
          retryWaiting={retryWaiting} retryAt={retryAt} checkOnly={false}
          charactersAvailable={childCharacters.length > 0} characters={childCharacters}
          onChange={change} onNext={review} onBack={back} onSubmit={() => { void submit(); }} />
      </View>
      {dialog && <RegistrationDialog kind={dialog} onPrimary={() => { void primary(); }}
        onLogout={dialog === 'exit' ? () => { setLogoutAttempted(true); void submitLogout(); } : undefined}
        logoutDisabled={logoutDisabled} logoutFeedback={logoutAttempted ? logoutFeedback : undefined}
        busy={busy} retryAt={retryAt} message={dialog === 'unresolved' && checkConnectionFailed
          ? '인터넷 연결을 확인한 뒤 다시 확인해 주세요.' : notice?.message} />}
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });

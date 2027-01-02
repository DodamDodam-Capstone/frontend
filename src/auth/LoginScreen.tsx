import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, BackHandler, Image, Keyboard, Pressable, ScrollView, StyleSheet, type TextInput, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { ErrorMessage } from '../components/ErrorMessage';
import { TextField } from '../components/TextField';
import { dialogStyles, FeedbackDialog } from '../components/FeedbackDialog';
import type { ResetEntry } from '../navigation/entryController';
import { PasswordResetCard } from './PasswordResetCard';
import { GoogleButton } from './GoogleButton';
import type { GoogleLoginControls } from './googleLogin';
import { AuthNotice } from './AuthNotice';
import { useVerificationClock } from './VerificationPanel';
import { colors, fonts, typography } from '../theme/tokens';
import type { LoginFeedback } from './emailLogin';

export type { LoginFeedback } from './emailLogin';

type LoginScreenProps = {
  submit: (email: string, password: string) => Promise<LoginFeedback | undefined>;
  retryAt: number | undefined;
  initialFeedback?: LoginFeedback;
  blocked?: boolean;
  retrySecurity?: () => Promise<void>;
  openSignup?: () => void;
  openPasswordReset?: () => void;
  passwordReset?: ResetEntry;
  google?: GoogleLoginControls;
};

const symbol = require('../../assets/images/login/symbol.png');
const rateLimitMessage = '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.';

function LoginFrame({ children, hidden }: { children: ReactNode; hidden?: boolean }) {
  return (
    <View style={styles.screen} aria-hidden={hidden} pointerEvents={hidden ? 'none' : 'auto'}>
      <ScrollView bounces={false} style={styles.scroll} contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View style={styles.form}>
          <View style={styles.heading}>
            <Image style={styles.symbol} source={symbol} resizeMode="contain" accessible={false} />
            <AppText accessibilityRole="header" style={styles.title}>보호자 로그인</AppText>
          </View>
          {children}
        </View>
      </ScrollView>
    </View>
  );
}

export function SignedInLoginScreen({ continueRegistration, logoutDisabled, logoutFeedback, onLogout }: {
  continueRegistration: () => void;
  logoutDisabled: boolean;
  logoutFeedback?: string;
  onLogout: () => void;
}) {
  return (
    <LoginFrame>
      <View style={styles.actions}>
        {logoutFeedback && <ErrorMessage message={logoutFeedback} />}
        <Button label="아이 등록 계속하기" onPress={continueRegistration} />
        <Button label="로그아웃" variant="secondary" disabled={logoutDisabled} onPress={onLogout} />
      </View>
    </LoginFrame>
  );
}

function GoogleRecovery({ recovery, retry, retryAt }: GoogleLoginControls) {
  const now = useVerificationClock(undefined, undefined, undefined, retryAt);
  const seconds = Math.max(0, Math.ceil(((retryAt ?? now) - now) / 1000));
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => listener.remove();
  }, []);
  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes">
    <FeedbackDialog compact wide title="로그인 상태를 확인하지 못했어요"
      description={recovery === 'offline' ? '인터넷 연결을 확인해 주세요.' : '잠시 후 다시 확인해 주세요.'}
      primary={{ label: seconds ? `다시 확인 (${seconds}초)` : '다시 확인', disabled: seconds > 0, onPress: retry }} />
  </View>;
}

export function LoginScreen({ google, submit, retryAt, initialFeedback, blocked = false, retrySecurity, openSignup, openPasswordReset, passwordReset }: LoginScreenProps) {
  const [email, setEmail] = useState(google?.draft?.email ?? '');
  const [password, setPassword] = useState(google?.draft?.password ?? '');
  const [feedback, setFeedback] = useState<LoginFeedback | undefined>(google?.feedback ? { message: google.feedback } : initialFeedback);
  const [submitting, setSubmitting] = useState(false);
  const resetButton = useRef<View>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (passwordReset || !restoreFocus.current) return;
    restoreFocus.current = false;
    const frame = requestAnimationFrame(() => {
      if (resetButton.current) AccessibilityInfo.sendAccessibilityEvent(resetButton.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [passwordReset]);
  const passwordInput = useRef<TextInput>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const openingGoogle = useRef(false);
  const now = useVerificationClock(undefined, undefined, undefined, retryAt);
  const seconds = Math.max(0, Math.ceil(((retryAt ?? now) - now) / 1000));
  const waiting = seconds > 0;
  const googleBusy = !!google?.busy;
  const locked = blocked || googleBusy || !!google?.recovery;
  const resetDisabled = !openPasswordReset || submitting || locked || !!retrySecurity;
  const signupDisabled = !openSignup || submitting || locked || !!retrySecurity;
  const googleDisabled = !google || locked || submitting || waiting || !!retrySecurity;
  const googleError = !!google?.feedback && google.feedback === feedback?.message && !waiting;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!googleBusy) openingGoogle.current = false;
  }, [googleBusy]);

  function clearFieldError(field: 'email' | 'password') {
    setFeedback((current) => {
      if (!current?.fields) return undefined;
      const fields = { ...current.fields, [field]: undefined };
      return fields.email || fields.password ? { ...current, fields } : undefined;
    });
  }

  async function submitForm() {
    if (inFlight.current || openingGoogle.current || locked || retrySecurity || (retryAt !== undefined && retryAt > Date.now())) return;
    // 버튼 탭과 키보드 제출은 React의 상태가 갱신되기 전에도 연달아 올 수 있다.
    inFlight.current = true;
    setSubmitting(true);
    setFeedback(undefined);
    Keyboard.dismiss();
    try {
      const result = await submit(email, password);
      if (!mounted.current) return;
      setFeedback(result);
      if (!result) setPassword('');
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }

  const message = waiting ? '요청이 많아요. ' + seconds + '초 후에 다시 시도해 주세요.'
    : retrySecurity ? '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
    : feedback?.retryAt !== undefined ? undefined
      : feedback?.message === rateLimitMessage ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : feedback?.message;
  const credentialError = !waiting && !retrySecurity && feedback?.kind === 'credentials' && message;
  const fieldErrors = feedback?.fields ?? (credentialError ? { email: message, password: message } : undefined);
  const inlineMessage = fieldErrors?.email && fieldErrors.password ? message : fieldErrors?.email ?? fieldErrors?.password ?? message;
  return (
    <>
      <LoginFrame hidden={!!google?.recovery || !!passwordReset}>
        <View style={styles.fields}>
          <TextField label="이메일" placeholder="이메일을 입력해주세요." value={email}
            onChangeText={(value) => { setEmail(value); clearFieldError('email'); }}
            keyboardType="email-address" autoComplete="username" autoCapitalize="none" autoCorrect={false}
            returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => { passwordInput.current?.focus(); }}
            authError error={fieldErrors?.email} showMessage={false} disabled={submitting || locked} keepColorsWhenDisabled={googleBusy} />
          <TextField ref={passwordInput} label="비밀번호" placeholder="비밀번호를 입력해주세요." value={password}
            onChangeText={(value) => { setPassword(value); clearFieldError('password'); }}
            secureTextEntry autoComplete="current-password" autoCapitalize="none" autoCorrect={false}
            returnKeyType="go" onSubmitEditing={() => { void submitForm(); }}
            authError error={fieldErrors?.password} showMessage={false} disabled={submitting || locked} keepColorsWhenDisabled={googleBusy} />
        </View>
        <View style={[styles.helpRow, !credentialError && message && styles.aboveNotice]}>
          {credentialError && inlineMessage && <AuthNotice message={inlineMessage} start />}
          <Pressable ref={resetButton} accessibilityRole="button" accessibilityState={{ disabled: resetDisabled }}
            disabled={resetDisabled} style={[styles.reset, resetDisabled && styles.unavailable]}
            onPress={() => {
              if (inFlight.current || openingGoogle.current || resetDisabled) return;
              Keyboard.dismiss();
              setPassword('');
              setFeedback(undefined);
              openPasswordReset?.();
            }}>
            <AppText style={styles.resetLabel}>비밀번호를 잊으셨나요?</AppText>
          </Pressable>
        </View>
        <View style={[styles.actions, !credentialError && message && styles.noticeActions, googleError && { gap: 12 }]}>
          {!credentialError && message && <AuthNotice message={message} countdown={waiting} google={googleError} />}
          <Button label="로그인" onPress={() => { void submitForm(); }} loading={submitting}
            disabled={waiting || locked || !!retrySecurity} keepColorsWhenDisabled={googleBusy} />
          {retrySecurity && <Button label="보안 확인 다시 시도" variant="secondary" disabled={waiting} loading={blocked}
            onPress={() => { void retrySecurity(); }} />}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: signupDisabled }} disabled={signupDisabled}
            onPress={() => { if (!inFlight.current && !openingGoogle.current && !signupDisabled) openSignup?.(); }} style={[styles.signUp, signupDisabled && styles.unavailable, googleError && { marginTop: 4 }]}>
            <AppText style={styles.signUpLabel}>이메일로 회원 가입</AppText>
          </Pressable>
        </View>
        <View style={styles.social}>
          <View style={styles.separator}>
            <View style={styles.rule} />
            <AppText style={styles.separatorLabel}>소셜 로그인</AppText>
            <View style={styles.rule} />
          </View>
          <GoogleButton busy={googleBusy} disabled={googleDisabled} restoreFocus={google?.restoreFocus}
            onPress={() => {
              if (!google || googleDisabled || inFlight.current || openingGoogle.current) return;
              openingGoogle.current = true;
              Keyboard.dismiss();
              setFeedback(undefined);
              google.start({ email, password });
            }} />
        </View>
      </LoginFrame>
      {passwordReset && <PasswordResetCard flow={passwordReset} onClose={() => {
        restoreFocus.current = true;
        passwordReset.close();
      }} onGoogle={google && !googleDisabled ? () => {
        const address = passwordReset.verification.getSnapshot().email;
        passwordReset.close();
        google.start({ email: address, password: '' });
      } : undefined} />}
      {google?.recovery && <GoogleRecovery {...google} />}
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1, backgroundColor: '#F7F2E6',
    experimental_backgroundImage: [{
      type: 'linear-gradient', direction: 'to bottom',
      colorStops: [{ color: '#F7F2E6', positions: ['0%'] }, { color: '#EAF2DE', positions: ['100%'] }],
    }],
  },
  scroll: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 24 },
  form: { alignSelf: 'center', width: '100%', maxWidth: 596 },
  heading: { alignItems: 'center', gap: 4, marginBottom: 26 },
  symbol: { width: 80, height: 68 },
  title: { ...typography.title, color: colors.textPrimary, textAlign: 'center' },
  fields: { gap: 16 },
  helpRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, marginTop: 12 },
  aboveNotice: { marginTop: 2 },
  noticeActions: { marginTop: 0 },
  reset: { minHeight: 48, maxWidth: '48%', marginLeft: 'auto', justifyContent: 'center' },
  resetLabel: {
    ...typography.label, fontFamily: fonts.regular, color: colors.textSecondary, textAlign: 'right', textDecorationLine: 'underline',
  },
  actions: { gap: 16, marginTop: 25 },
  signUp: { minHeight: 60, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceWhite, paddingVertical: 16, paddingHorizontal: 20 },
  signUpLabel: { ...typography.body, fontFamily: fonts.extraBold, color: colors.textSignUp, textAlign: 'center' },
  unavailable: { opacity: 0.65 },
  social: { gap: 16, marginTop: 22 },
  separator: { flexDirection: 'row', alignItems: 'center', gap: 30 },
  separatorLabel: { ...typography.label, fontFamily: fonts.bold, color: colors.textLabel },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.textLabel },
});

import { Image } from 'expo-image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, Pressable, ScrollView, StyleSheet, type Text, TextInput, View } from 'react-native';

import { AuthNotice } from '../../auth/AuthNotice';
import { AppText } from '../../components/AppText';
import { DialogButton, dialogStyles } from '../../components/FeedbackDialog';
import { useRetrySeconds } from '../../components/useRetrySeconds';
import { colors, fonts, typography } from '../../theme/tokens';
import type { GuardianSetupViewProps } from './GuardianSetupView';

const messages = {
  delivery: '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.',
  reissueFailed: '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.',
  network: '인터넷 연결을 확인해 주세요.',
  resendNetwork: '인터넷 연결을 확인해 주세요.',
  codeExpired: '새 인증번호를 받아주세요.',
  code: '인증번호 6자리를 다시 확인해 주세요.',
  security: '보안 확인이 필요해요. 잠시 후 다시 시도해 주세요.',
  limited: '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.',
};

const resendHint = '번호가 계속 맞지 않으면 ‘인증번호 재전송’을 눌러 주세요.';

function CodeFields({ code, onCodeChange, onVerify, busy, issue, onIssue, issueRetryAt, verifyRetryAt, expiresAt, remaining, showResendHint }:
  GuardianSetupViewProps & { remaining: number }) {
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInput>(null);
  const resendButton = useRef<View>(null);
  const verifyButton = useRef<View>(null);
  const lastAction = useRef<'verify' | 'resend'>('verify');
  const resend = useRetrySeconds(issueRetryAt);
  const verify = useRetrySeconds(verifyRetryAt);
  const invalid = issue === 'code';
  const blocked = busy || verify > 0 || !remaining || !/^[0-9]{6}$/.test(code);
  const time = String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0');

  useLayoutEffect(() => {
    if (busy) return;
    const frame = requestAnimationFrame(() => {
      // 오류 안내 이후 사용자가 직접 번호를 고치기 시작했다면 초점을 빼앗지 않는다.
      if (input.current?.isFocused?.()) return;
      const actionError = issue === 'security' || issue === 'limited';
      const resendError = issue === 'resendNetwork' || (actionError && lastAction.current === 'resend');
      const target = resendError ? resendButton.current : issue === 'network' || actionError ? verifyButton.current : input.current;
      if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [busy, issue]);

  useEffect(() => {
    if (showResendHint && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibilityWithOptions(resendHint, { queue: true });
    }
  }, [showResendHint]);

  function confirm() {
    if (blocked || !expiresAt || Date.now() >= expiresAt) return;
    lastAction.current = 'verify';
    Keyboard.dismiss();
    onVerify();
  }

  return <>
    <View style={styles.code}>
      <TextInput ref={input} accessibilityLabel="인증번호 6자리" value={code} editable={!busy && remaining > 0}
        keyboardType={Platform.OS === 'ios' && Platform.isPad ? 'numbers-and-punctuation' : 'number-pad'}
        autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
        textContentType="oneTimeCode" autoCorrect={false} maxLength={6} returnKeyType="done"
        onChangeText={value => { if (/^[0-9]{0,6}$/.test(value)) onCodeChange(value); }}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onSubmitEditing={confirm}
        caretHidden selectionColor="transparent" underlineColorAndroid="transparent" style={styles.input} />
      <View pointerEvents="none" aria-hidden style={styles.cells}>
        {Array.from({ length: 6 }, (_, i) => <View key={i} style={[styles.cell,
          focused && i === Math.min(5, code.length) && styles.focused, invalid && styles.invalid]}>
          <AppText style={styles.digit}>{code[i] ?? ''}</AppText>
        </View>)}
      </View>
    </View>
    {invalid && <View style={styles.message}><AuthNotice message={messages.code} start field /></View>}
    <View style={styles.actions}>
      <AppText style={styles.clock}>남은 시간  <AppText style={styles.time}>{time}</AppText></AppText>
      <Pressable ref={resendButton} accessibilityRole="button" accessibilityLabel="인증번호 재전송" disabled={busy || resend > 0}
        accessibilityValue={resend ? { text: resend + '초 후 재전송' } : undefined}
        onPress={() => { lastAction.current = 'resend'; Keyboard.dismiss(); onIssue(); }}
        style={({ pressed }) => [styles.resend, (busy || resend > 0) && styles.wait, pressed && styles.pressed]}>
        <AppText style={[styles.resendText, (busy || resend > 0) && styles.muted]}>
          {resend ? resend + '초 후 재전송' : '인증번호 재전송'}
        </AppText>
      </Pressable>
    </View>
    {issue && !invalid && <View style={styles.message}><AuthNotice message={messages[issue]} start field /></View>}
    <View style={styles.verify}>
      <DialogButton buttonRef={verifyButton} label={verify ? verify + '초 후 확인 가능' : '인증번호 확인'} onPress={confirm} disabled={blocked} />
    </View>
    <AppText style={styles.codeHint} accessibilityLiveRegion={showResendHint ? 'polite' : 'none'}>
      {showResendHint ? resendHint : '메일이 보이지 않으면 스팸함도 확인해 주세요.'}
    </AppText>
  </>;
}

export function GuardianEmail(props: GuardianSetupViewProps) {
  const { stage, issue, busy, email, onIssue, onClose, expiresAt, issueRetryAt } = props;
  const header = useRef<Text>(null);
  const issueButton = useRef<View>(null);
  const scroll = useRef<ScrollView>(null);
  const remaining = useRetrySeconds(expiresAt);
  const expired = issue === 'codeExpired'
    || (stage === 'code' && expiresAt !== undefined && remaining === 0);
  const code = stage === 'code' && !!expiresAt && !expired && issue !== 'reissueFailed';
  const requestIssue = expired && issue !== 'reissueFailed' ? 'codeExpired' : issue;
  const seconds = useRetrySeconds(code ? undefined : issueRetryAt);
  const description = code ? '이메일로 받은 인증번호 6자리를 입력해 주세요.'
    : expired ? '인증번호 입력 시간이 지났어요.' : '보호자 PIN을 설정하려면 이메일 인증이 필요해요.';
  const label = expired || stage === 'code' ? '새 인증번호 받기' : '인증번호 받기';

  const retry = !code && !!requestIssue;
  useLayoutEffect(() => {
    if (!code) Keyboard.dismiss();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [code]);
  useLayoutEffect(() => {
    if (busy || code) return;
    const frame = requestAnimationFrame(() => {
      const target = retry ? issueButton.current : header.current;
      if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [code, retry, busy, issue]);

  return <ScrollView ref={scroll} bounces={false} keyboardShouldPersistTaps="handled"
    style={[dialogStyles.surface, styles.panel]} contentContainerStyle={[styles.body, code && styles.codeBody]}>
    <AppText ref={header} accessibilityRole="header" style={[dialogStyles.title, styles.title]}>보호자 이메일 인증</AppText>
    <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose}
      style={({ pressed }) => [styles.close, code && styles.codeClose, pressed && styles.pressed]}>
      <Image source={require('./assets/mail-close.svg')} accessible={false} style={styles.closeIcon} />
    </Pressable>
    <AppText style={styles.description}>{description}</AppText>
    {code ? <>
      <AppText style={styles.email}>{email}</AppText>
      <CodeFields {...props} remaining={remaining} />
    </> : <>
      <View style={styles.address}>
        <View style={styles.envelope}><Image accessible={false} source={require('./assets/mail.svg')} style={styles.mail} /></View>
        <AppText style={styles.addressText}>{email}</AppText>
      </View>
      {!!requestIssue && <View style={styles.requestMessage}><AuthNotice message={messages[requestIssue]} start field /></View>}
      <View style={styles.issue}>
        <DialogButton buttonRef={issueButton} label={seconds ? seconds + '초 후 ' + label : label} disabled={busy || seconds > 0} onPress={onIssue} />
      </View>
      <AppText style={styles.hint}>가입한 이메일로 인증번호 6자리를 보내요.</AppText>
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  panel: { width: '100%', maxWidth: 516, maxHeight: '100%', flexShrink: 1, flexGrow: 0 },
  body: { padding: 22, paddingBottom: 26 },
  codeBody: { paddingBottom: 32 },
  title: { paddingRight: 44 },
  description: { marginTop: 8, color: colors.textSecondary, fontFamily: fonts.bold, fontSize: 15, lineHeight: 20, letterSpacing: -0.3 },
  close: { width: 48, height: 48, position: 'absolute', top: 10, right: 10, justifyContent: 'center', alignItems: 'center' },
  codeClose: { top: 12, right: 15 },
  closeIcon: { width: 16, height: 16 },
  address: { marginTop: 23, paddingHorizontal: 16, paddingVertical: 8, minHeight: 60, backgroundColor: colors.surfaceWhite,
    borderRadius: 15, flexDirection: 'row', gap: 12, alignItems: 'center' },
  envelope: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  mail: { width: 22, height: 18 },
  addressText: { flexShrink: 1, fontFamily: fonts.extraBold, color: '#372719', fontSize: 17, lineHeight: 22, letterSpacing: -0.25 },
  requestMessage: { marginTop: 13, marginBottom: 3 },
  issue: { marginTop: 20 },
  hint: { marginTop: 15, fontFamily: fonts.bold, textAlign: 'center', fontSize: 14, lineHeight: 22, color: colors.textSecondary },
  email: { marginTop: 8, ...typography.label, color: colors.textSecondary, lineHeight: 20 },
  code: { marginTop: 33 },
  input: { ...StyleSheet.absoluteFill, color: 'transparent', backgroundColor: 'transparent', padding: 0, fontSize: 1 },
  cells: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1, minHeight: 80, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surfaceWhite },
  digit: { fontFamily: fonts.extraBold, color: colors.textPrimary, fontSize: 25, lineHeight: 34 },
  invalid: { borderColor: colors.textError },
  focused: { borderColor: colors.primary },
  message: { marginTop: 10, marginBottom: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 16 },
  clock: { ...typography.label, fontFamily: fonts.bold, color: colors.textSecondary },
  time: { fontFamily: fonts.extraBold, color: colors.textError },
  resend: { minHeight: 48, minWidth: 144, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 14,
    justifyContent: 'center', alignItems: 'center', backgroundColor: '#EDF5E3' },
  wait: { backgroundColor: '#F1ECE4' },
  pressed: { opacity: 0.8 },
  resendText: { ...typography.label, color: '#287323' },
  muted: { color: colors.textSecondary },
  verify: { marginTop: 16 },
  codeHint: { marginTop: 20, color: colors.textSecondary, textAlign: 'center', fontFamily: fonts.bold, fontSize: 14, lineHeight: 28 },
});

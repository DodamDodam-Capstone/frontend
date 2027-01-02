import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, AppState, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { DialogButton, dialogStyles } from '../components/FeedbackDialog';
import { AuthNotice } from './AuthNotice';
import { colors, fonts, typography } from '../theme/tokens';

export function useVerificationClock(syncTime: (() => void) | undefined, expiresAt?: number, tokenExpiresAt?: number,
  issueRetryAt?: number, verifyRetryAt?: number, signupRetryAt?: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const times = [expiresAt, tokenExpiresAt, issueRetryAt, verifyRetryAt, signupRetryAt];
    if (times.every(at => at === undefined)) return;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      clearTimeout(timer);
      syncTime?.();
      const now = Date.now();
      setNow(now);
      const deadlines = times.filter((at): at is number => at !== undefined && at > now);
      if (!deadlines.length) return;
      const delay = Math.min(...deadlines) - now;
      timer = setTimeout(tick, Math.min(delay, expiresAt || issueRetryAt || verifyRetryAt ? 1_000 : 2_147_483_647));
    }
    tick();
    const listener = AppState.addEventListener('change', status => { if (status === 'active') tick(); });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [syncTime, expiresAt, tokenExpiresAt, issueRetryAt, verifyRetryAt, signupRetryAt]);
  return now;
}

type PanelProps = {
  step: 'email' | 'code' | 'success';
  email: string;
  busy: boolean;
  challengeId?: string;
  codeDraft?: string;
  onDraft?: (code: string) => void;
  fieldCodeError?: boolean;
  showResendHint?: boolean;
  reissue?: boolean;
  expiresAt?: number;
  message?: string;
  issueRetryAt?: number;
  verifyRetryAt?: number;
  now: number;
  onClose: () => void;
  onIssue: () => Promise<void>;
  onVerify: (code: string) => Promise<void>;
  onFinish: () => void;
};

export function CodeEntry({ resetPassword, email, busy, expiresAt, issueRetryAt, verifyRetryAt, message, now, onIssue, onVerify,
  challengeId, codeDraft, onDraft, fieldCodeError, showResendHint }: Omit<PanelProps, 'step' | 'onFinish' | 'onClose'> & { resetPassword?: boolean }) {
  const [localCode, setLocalCode] = useState('');
  const code = codeDraft ?? localCode;
  const verifySeconds = Math.max(0, Math.ceil(((verifyRetryAt ?? now) - now) / 1000));
  const [focused, setFocused] = useState(false);
  const seconds = Math.max(0, Math.ceil(((expiresAt ?? now) - now) / 1000));
  const retrySeconds = Math.max(0, Math.ceil(((issueRetryAt ?? now) - now) / 1000));
  const waiting = retrySeconds > 0;
  // 재전송 제한은 버튼에만 표시되므로 확인 대기 시간이 있을 때만 중복 문구를 숨긴다.
  const showMessage = message && !(verifySeconds && message === '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.');
  const blocked = busy || (resetPassword && !!fieldCodeError) || (verifyRetryAt ?? 0) > now || !challengeId || !seconds || !/^[0-9]{6}$/.test(code);
  const remaining = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  function confirm() {
    if (blocked) return;
    Keyboard.dismiss();
    void onVerify(code);
  }
  return <>
    <View style={styles.instructions}>
      <AppText style={styles.instruction}>{resetPassword ? '가입한 이메일이라면 인증번호 6자리를 받을 수 있어요.' : '이메일로 받은 인증번호 6자리를 입력해 주세요.'}</AppText>
      <AppText style={styles.email}>{email.trim()}</AppText>
    </View>
    <View style={styles.codeInput}>
      <TextInput accessibilityLabel="인증번호 6자리" value={code}
        keyboardType={Platform.OS === 'ios' && Platform.isPad ? 'numbers-and-punctuation' : 'number-pad'}
        autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
        textContentType="oneTimeCode" autoCorrect={false} maxLength={6} caretHidden selectionColor="transparent" underlineColorAndroid="transparent"
        onChangeText={value => { if (/^[0-9]{0,6}$/.test(value)) (onDraft ?? setLocalCode)(value); }}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        editable={!busy && !!seconds} onSubmitEditing={confirm} returnKeyType="done"
        style={styles.nativeInput} />
      <View style={styles.cells} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {Array.from({ length: 6 }, (_, index) => (
          <View key={index} style={[styles.cell, focused && index === Math.min(code.length, 5) && styles.focusCell, fieldCodeError && styles.errorCell]}>
            <AppText style={styles.digit}>{code[index] ?? ''}</AppText>
          </View>
        ))}
      </View>
    </View>
    {!!fieldCodeError && <View style={styles.codeNotice}><AuthNotice message={resetPassword ? "인증번호를 다시 확인해 주세요." : "인증번호 6자리를 다시 확인해 주세요."} start field /></View>}
    <View style={styles.resendRow}>
      <AppText style={styles.clock}>남은 시간 <AppText style={styles.clockValue}>{remaining}</AppText></AppText>
      <Pressable accessibilityRole="button" accessibilityLabel="인증번호 재전송" accessibilityValue={waiting ? { text: retrySeconds + '초 후 재전송' } : undefined}
        accessibilityState={{ disabled: busy || waiting }} disabled={busy || waiting}
        onPress={() => { Keyboard.dismiss(); void onIssue(); }}
        style={[styles.resend, (busy || waiting) && styles.disabled]}>
        <AppText style={[styles.resendText, (busy || waiting) && styles.waitText]}>{waiting ? retrySeconds + '초 후 재전송' : '인증번호 재전송'}</AppText>
      </Pressable>
    </View>
    {!fieldCodeError && showMessage && <View style={styles.codeNotice}><AuthNotice message={message} start field /></View>}
    <DialogButton label={verifySeconds ? verifySeconds + '초 후 확인 가능' : '인증번호 확인'} disabled={blocked} onPress={confirm} resetPassword={resetPassword} />
    <AppText style={styles.hint} accessibilityLiveRegion="polite">{resetPassword && showResendHint
      ? '번호가 계속 맞지 않으면 새 인증번호를 받아 주세요.'
      : '메일이 보이지 않으면 스팸함도 확인해 주세요.'}</AppText>
  </>;
}

export function VerificationPanel(props: PanelProps) {
  const { step, email, busy, now, issueRetryAt, message, onClose, onIssue, onFinish } = props;
  const header = useRef<Text>(null);
  const isCode = step === 'code';
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);

  // Activity/UIView의 개인정보 가림 처리를 그대로 받도록 같은 네이티브 창에 표시한다.
  return (
    <KeyboardAvoidingView style={[styles.overlay, isCode && dialogStyles.overlay]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'} accessibilityViewIsModal importantForAccessibility="yes">
      <View style={[styles.panel, isCode && styles.codePanel]}>
        <View style={isCode ? styles.codeHeader : styles.header}>
          <AppText ref={header} accessibilityRole="header" style={isCode ? dialogStyles.title : styles.title}>
            {step === 'email' ? '이메일 인증' : step === 'code' ? '인증번호 입력' : '이메일 인증 완료'}
          </AppText>
          {step !== 'success' && <Pressable accessibilityRole="button" accessibilityLabel="닫기" style={[styles.close, isCode && styles.codeClose]} onPress={onClose}>
            <Image source={require('../../assets/images/ui/close.png')} style={[styles.closeIcon, isCode && styles.codeCloseIcon]} accessible={false} />
          </Pressable>}
        </View>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={[styles.body, isCode && styles.codeBody, step === 'email' && !!message && styles.emailBody]}>
          {step === 'email' && <>
            <View style={styles.addressGroup}>
              <AppText style={styles.addressLabel}>이메일 주소</AppText>
              <View style={styles.addressBox}><AppText style={styles.addressText}>{email.trim()}</AppText></View>
            </View>
            {!!message && <AuthNotice message={message === '메일을 보낼 수 없어요. 잠시 후 새 번호를 요청해 주세요.'
              ? '메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.' : message} />}
            <Button label={busy ? '보내는 중…' : props.reissue ? '새 인증번호 받기' : '인증번호 받기'}
              loading={busy} disabled={issueRetryAt !== undefined && issueRetryAt > now} onPress={() => { void onIssue(); }} />
          </>}
          {step === 'code' && <CodeEntry key={props.challengeId} {...props} />}
          {step === 'success' && <>
            <View style={styles.successIcon} accessible={false}>
              <Image source={require('../../assets/images/signup/success-circle.png')} style={styles.successDisc} accessible={false} />
              <Image source={require('../../assets/images/signup/success-mark.png')} style={styles.successMark} accessible={false} />
            </View>
            <AppText style={styles.intro}>{'이메일 인증이 완료되었어요.\n이제 비밀번호를 설정해 주세요.'}</AppText>
            <Button label="비밀번호 설정하기" variant="onboarding" onPress={onFinish} />
          </>}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1, backgroundColor: 'rgba(0,0,0,0.70)',
    paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' },
  panel: { flexShrink: 1, marginVertical: 16, width: '100%', maxWidth: 516, maxHeight: '100%', overflow: 'hidden',
    borderRadius: 36, backgroundColor: colors.surface, borderColor: '#EFECE9', borderWidth: 1 },
  header: { flexShrink: 0, minHeight: 66, paddingHorizontal: 60, paddingVertical: 12, justifyContent: 'center',
    backgroundColor: colors.surfaceWhite, borderBottomWidth: 1, borderColor: '#EFECE9' },
  title: { ...typography.body, fontFamily: fonts.extraBold, textAlign: 'center', color: colors.textPrimary },
  close: { position: 'absolute', right: 20, top: 10, width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFECE9' },
  closeIcon: { width: 16, height: 16 },
  scroll: { flexGrow: 0 },
  body: { paddingHorizontal: 28, paddingVertical: 26, gap: 16 },
  emailBody: { gap: 14 },
  addressGroup: { gap: 8 },
  addressLabel: { ...typography.label, color: colors.textLabel },
  addressBox: { borderRadius: 12, minHeight: 48, justifyContent: 'center', backgroundColor: colors.surfaceWhite,
    borderWidth: 2, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 8 },
  addressText: { ...typography.input, color: colors.textSecondary },
  intro: { ...typography.input, fontFamily: fonts.bold, textAlign: 'center', color: colors.textLabel },
  codePanel: { ...dialogStyles.surface, marginVertical: 0, borderWidth: 0 },
  codeHeader: { paddingTop: 22, paddingLeft: 22, paddingRight: 66 },
  codeBody: { paddingHorizontal: 22, paddingTop: 7, paddingBottom: 38, gap: 16 },
  codeClose: { right: 15, top: 1, paddingTop: 14, width: 48, height: 48, backgroundColor: 'transparent', zIndex: 1 },
  codeCloseIcon: { tintColor: '#785B40' },
  instructions: { gap: 8, paddingBottom: 18 },
  instruction: { ...typography.label, fontFamily: fonts.bold, lineHeight: 20, color: colors.textSecondary },
  email: { ...typography.label, fontSize: 16, lineHeight: 20, color: colors.textSecondary },
  codeNotice: { marginTop: -6, marginBottom: 6 },
  codeInput: { minHeight: 80 },
  cells: { minHeight: 80, flexDirection: 'row', gap: 8 },
  cell: { flex: 1, minHeight: 80, alignItems: 'center', justifyContent: 'center', borderWidth: 2,
    borderRadius: 14, backgroundColor: colors.surfaceWhite, borderColor: colors.border },
  errorCell: { borderColor: colors.textError },
  focusCell: { borderColor: colors.primary },
  digit: { ...typography.body, color: colors.textPrimary, fontFamily: fonts.extraBold, fontSize: 25, lineHeight: 34 },
  nativeInput: { ...StyleSheet.absoluteFill, padding: 0, fontSize: 1, color: 'transparent', backgroundColor: 'transparent' },
  resendRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  clock: { ...typography.label, fontFamily: fonts.bold, color: colors.textSecondary },
  clockValue: { color: colors.textError, fontFamily: fonts.extraBold },
  resend: { maxWidth: '100%', justifyContent: 'center', minHeight: 48, borderRadius: 14, backgroundColor: '#EDF5E3', alignItems: 'center', minWidth: 144, paddingHorizontal: 12 },
  disabled: { backgroundColor: '#F1ECE4' },
  waitText: { color: colors.textSecondary },
  resendText: { ...typography.label, color: '#287323' },
  hint: { marginTop: 7, fontFamily: fonts.bold, fontSize: 14, lineHeight: 19, textAlign: 'center', color: colors.textSecondary },
  successIcon: { width: 101, height: 102, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  successDisc: { position: 'absolute', width: 101, height: 101.5 },
  successMark: { width: 47, height: 32 },
});

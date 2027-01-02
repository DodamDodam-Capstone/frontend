import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AccessibilityInfo, Animated, BackHandler, Easing, Image, Keyboard, KeyboardAvoidingView,
  Platform, Pressable, ScrollView, StyleSheet, type Text, type TextInput, useAnimatedValue, View,
} from 'react-native';

import { AppText } from '../components/AppText';
import { LoadingDots } from '../components/AuthMotion';
import { DialogActions, DialogButton, dialogStyles } from '../components/FeedbackDialog';
import { TextField } from '../components/TextField';
import { useReduceMotion } from '../components/useReduceMotion';
import type { ResetEntry } from '../navigation/entryController';
import { fonts, typography } from '../theme/tokens';
import { AuthNotice } from './AuthNotice';
import { validateSignupPassword } from './signupPassword';
import { CodeEntry, useVerificationClock } from './VerificationPanel';

type Props = { flow: ResetEntry; onClose: () => void; onGoogle?: () => void };
type SaveState = ReturnType<ResetEntry['save']['getSnapshot']>;
const seconds = (at: number | undefined, now: number) => Math.max(0, Math.ceil(((at ?? now) - now) / 1000));
const limited = '요청이 많아요. 잠시 후 다시 시도해 주세요.';

function Card({ title, description, onClose, children, compact, complete }: {
  title: string; description?: string; onClose?: () => void; children: ReactNode; compact?: boolean; complete?: boolean;
}) {
  const header = useRef<Text>(null);
  const reduce = useReduceMotion();
  const opacity = useAnimatedValue(1);
  const previous = useRef(title);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [title]);
  useEffect(() => {
    const changed = previous.current !== title;
    previous.current = title;
    if (changed && !reduce) {
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 180, easing: Easing.out(Easing.ease),
        useNativeDriver: true, isInteraction: false }).start();
    }
    return () => { opacity.stopAnimation(); opacity.setValue(1); };
  }, [opacity, reduce, title]);

  return <View style={[dialogStyles.surface, styles.panel, compact && styles.compact, complete && styles.done]}>
    <ScrollView ref={scroll} bounces={false}
      onContentSizeChange={() => {
        if (Keyboard.isVisible() && title === '새 비밀번호 설정') scroll.current?.scrollToEnd({ animated: !reduce });
      }} keyboardShouldPersistTaps="handled" style={styles.scroll}
      contentContainerStyle={complete ? styles.doneBody : styles.body}>
      <Animated.View style={{ opacity }}>
        {complete && <View style={styles.check} aria-hidden>
          <Image source={require('../../assets/images/signup/success-circle.png')} style={styles.disc} />
          <Image source={require('../../assets/images/signup/success-mark.png')} style={styles.mark} />
        </View>}
        <AppText ref={header} accessibilityRole="header" style={[dialogStyles.title, !!onClose && styles.inset,
          complete && styles.center]}>{title}</AppText>
        {!!description && <AppText style={[styles.description, complete && styles.center]}>{description}</AppText>}
        {children}
      </Animated.View>
      {onClose && <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
        <Image source={require('../../assets/images/ui/close.png')} style={styles.icon} accessible={false} />
      </Pressable>}
    </ScrollView>
  </View>;
}

function Notice({ message }: { message?: string }) {
  return message ? <View style={styles.notice}><AuthNotice message={message} start field /></View> : null;
}

function NewPassword({ flow, state, now, onClose }: Pick<Props, 'flow' | 'onClose'> & { state: SaveState; now: number }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [checked, setChecked] = useState(false);
  const [compared, setCompared] = useState(false);
  const second = useRef<TextInput>(null);
  const saving = state.status === 'saving';
  const wait = seconds(state.retryAt, now);
  const invalid = validateSignupPassword(password);
  const mismatch = password !== confirmation;
  const disabled = !!invalid || mismatch || !!wait || saving;
  const error = checked ? invalid : undefined;
  const confirmError = compared && mismatch ? '비밀번호가 일치하지 않아요.' : undefined;
  const warning = state.status === 'limited' && !wait ? limited
    : state.status === 'unavailable' ? '일시적인 오류가 발생했어요. 잠시 후 다시 시도해 주세요.'
    : state.status === 'security' ? '보안 확인이 필요해요. 잠시 후 다시 시도해 주세요.'
    : state.status === 'failed' ? '비밀번호를 변경하지 못했어요. 잠시 후 다시 시도해 주세요.' : undefined;
  function submit() {
    setChecked(true);
    setCompared(true);
    if (disabled) return;
    Keyboard.dismiss();
    void flow.save.submit(password, confirmation);
  }
  return <Card title="새 비밀번호 설정" description="15~128자로 입력해 주세요. 공백도 한 글자로 세요."
    onClose={saving ? undefined : onClose}>
    <View style={styles.first}>
      <TextField compact label="새 비밀번호" placeholder="새 비밀번호를 입력해 주세요." value={password}
        onChangeText={value => { setPassword(value); setChecked(false); setCompared(false); }}
        onBlur={() => setChecked(true)} onSubmitEditing={() => { setChecked(true); second.current?.focus(); }}
        returnKeyType="next" submitBehavior="submit" disabled={saving} keepColorsWhenDisabled secureTextEntry
        autoComplete="new-password" autoCapitalize="none" autoCorrect={false} authError showMessage={false} error={error} />
      <Notice message={error} />
    </View>
    <View style={styles.second}>
      <TextField compact ref={second} label="새 비밀번호 확인" placeholder="새 비밀번호를 다시 입력해 주세요." value={confirmation}
        onChangeText={value => { setConfirmation(value); setCompared(false); }} onBlur={() => setCompared(true)}
        returnKeyType="done" onSubmitEditing={submit} disabled={saving} keepColorsWhenDisabled secureTextEntry
        autoComplete="new-password" autoCapitalize="none" autoCorrect={false} authError showMessage={false} error={confirmError} />
      <Notice message={confirmError || (!error ? warning : undefined)} />
    </View>
    <View style={styles.action}>
      {saving ? <View accessible accessibilityRole="progressbar" accessibilityState={{ busy: true }}
        accessibilityLabel="저장하는 중" style={styles.saving}><LoadingDots compact /><AppText style={styles.savingLabel}>저장하는 중</AppText></View>
        : <DialogButton resetPassword label={wait ? wait + '초 후 변경 가능' : '비밀번호 변경하기'} disabled={disabled} onPress={submit} />}
    </View>
  </Card>;
}

export function PasswordResetCard({ flow, onClose, onGoogle }: Props) {
  const { verification, save } = flow;
  const email = useSyncExternalStore(verification.subscribe, verification.getSnapshot);
  const state = useSyncExternalStore(save.subscribe, save.getSnapshot);
  const now = useVerificationClock(verification.syncTime, email.expiresAt, email.tokenExpiresAt, email.issueRetryAt, email.verifyRetryAt);
  const saveNow = useVerificationClock(save.syncTime, undefined, state.expiresAt, state.retryAt);
  const saving = state.status === 'saving';
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving) onClose();
      return true;
    });
    return () => listener.remove();
  }, [saving, onClose]);

  function content() {
    if (state.status === 'complete') return <Card complete title="비밀번호를 변경했어요" description="새 비밀번호로 로그인해 주세요.">
      <View style={styles.doneAction}><DialogButton label="로그인하기" onPress={onClose} /></View>
    </Card>;
    if (state.status === 'google') return <Card compact title="Google로 가입한 계정이에요"
      description="비밀번호를 변경하지 않고 Google로 로그인해 주세요.">
      <View style={styles.google}><DialogActions wide secondary={{ label: '닫기', onPress: onClose }}
        primary={{ label: 'Google로 로그인', disabled: !onGoogle, onPress: () => onGoogle?.() }} /></View>
    </Card>;
    if (state.status === 'expired' || state.status === 'uncertain') {
      const expired = state.status === 'expired';
      return <Card compact title={expired ? '이메일 인증이 필요해요' : '변경 결과를 확인하지 못했어요'}
        description={expired ? '새 인증번호를 받아 다시 인증해 주세요.' : '새 비밀번호로 로그인해 확인해 주세요.'}>
        <Pressable accessibilityRole="button" style={styles.textAction} onPress={expired ? save.reset : onClose}>
          <AppText style={styles.textLabel}>{expired ? '다시 인증하기' : '로그인 화면으로'}</AppText>
        </Pressable>
      </Card>;
    }
    if (state.status !== 'idle') return <NewPassword flow={flow} state={state} now={saveNow} onClose={onClose} />;
    if (email.step === 'code') return <Card title="인증번호 입력" onClose={onClose}>
      <View style={styles.code}>
        <CodeEntry key={email.challengeId} {...email} resetPassword now={now} onDraft={verification.setCodeDraft}
          onIssue={verification.issue} onVerify={flow.verify} />
      </View>
    </Card>;
    const wait = seconds(email.issueRetryAt, now);
    const disabled = email.busy || !!wait || !email.email.trim();
    function issue() {
      if (disabled) return;
      Keyboard.dismiss();
      verification.openEmail();
      if (verification.getSnapshot().step === 'email') void verification.issue();
    }
    return <Card title="비밀번호 재설정" description="가입한 이메일을 입력해 주세요." onClose={onClose}>
      <View style={styles.first}>
        <TextField compact label="이메일" placeholder="이메일을 입력해 주세요." value={email.email}
          onChangeText={verification.setEmail} keyboardType="email-address" autoComplete="email" autoCapitalize="none"
          autoCorrect={false} returnKeyType="done" onSubmitEditing={issue} disabled={email.busy} keepColorsWhenDisabled
          authError showMessage={false} error={email.emailFormatError} />
        <Notice message={email.emailFormatError ?? (wait ? undefined : email.message)} />
      </View>
      <View style={styles.action}><DialogButton resetPassword disabled={disabled} onPress={issue}
        label={wait ? wait + '초 후 재전송' : email.reissue ? '새 인증번호 받기' : '인증번호 받기'} /></View>
    </Card>;
  }
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes">{content()}</KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  panel: { width: '100%', maxWidth: 516, flexShrink: 1, maxHeight: '100%' },
  compact: { maxWidth: 390 },
  done: { maxWidth: 388 },
  scroll: { flexGrow: 0 },
  body: { padding: 22 },
  doneBody: { padding: 24 },
  inset: { paddingRight: 48 },
  center: { textAlign: 'center' },
  close: { width: 48, height: 48, position: 'absolute', right: 15, top: 11, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 16, height: 16, tintColor: '#785B40' },
  description: { ...typography.label, fontFamily: fonts.bold, marginTop: 8, color: '#67594C' },
  first: { marginTop: 23 },
  second: { marginTop: 16 },
  notice: { marginTop: 10 },
  action: { marginTop: 23 },
  saving: { minHeight: 52, borderRadius: 15, backgroundColor: '#E9E3D9', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10 },
  savingLabel: { ...typography.label, fontSize: 17, color: '#746759' },
  code: { marginTop: 7, gap: 16, paddingBottom: 16 },
  check: { width: 72, height: 72, marginBottom: 20, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  disc: { ...StyleSheet.absoluteFill, width: 72, height: 72 },
  mark: { width: 34, height: 23 },
  doneAction: { marginTop: 26 },
  google: { marginTop: 23 },
  textAction: { marginTop: 8, minHeight: 48, minWidth: 150, justifyContent: 'center', alignSelf: 'flex-end', alignItems: 'center' },
  textLabel: { ...typography.label, fontSize: 16, color: '#287323' },
});

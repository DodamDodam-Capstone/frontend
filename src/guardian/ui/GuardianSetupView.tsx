import { useLayoutEffect } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';

import { dialogStyles, FeedbackDialog } from '../../components/FeedbackDialog';
import { GuardianNotice } from './GuardianNotice';
import { GuardianEmail } from './GuardianEmail';
import { SetupPin } from './GuardianPinForm';

export type GuardianSetupViewProps = {
  stage: 'request' | 'code' | 'pin' | 'saving' | 'complete' | 'expired' | 'forbidden' | 'failed' | 'limited' | 'unknown' | 'alreadySet';
  email: string;
  code: string;
  onCodeChange: (code: string) => void;
  onIssue: () => void;
  onVerify: () => void;
  onSave: (pin: string) => void;
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
  expiresAt?: number;
  issueRetryAt?: number;
  verifyRetryAt?: number;
  showResendHint?: boolean;
  issue?: 'delivery' | 'code' | 'codeExpired' | 'reissueFailed' | 'network' | 'resendNetwork' | 'security' | 'limited';
};

const pinReminder = '보호자 모드에 들어가려면\nPIN을 다시 입력해 주세요.';
const result = {
  complete: ['보호자 PIN을 설정했어요', pinReminder, '확인'],
  alreadySet: ['보호자 PIN이 이미 설정되어 있어요', pinReminder, '확인'],
  expired: ['이메일 인증이 만료됐어요', '이메일을 다시 인증해 주세요.', '다시 인증하기'],
  forbidden: ['PIN을 설정할 수 없어요', '이 계정에는 PIN을 설정할 권한이 없어요.', '확인'],
  failed: ['PIN을 저장하지 못했어요', '잠시 후 다시 시도해 주세요.', '확인'],
  limited: ['요청이 많아요', '잠시 기다린 뒤 다시 시도해 주세요.', '확인'],
  unknown: ['저장 결과를 확인할 수 없어요', '인터넷 연결을 확인한 뒤 홈에서\n보호자 모드를 다시 눌러 주세요.', '홈으로'],
} as const;

function ResultCard({ stage, onConfirm }: { stage: keyof typeof result | 'saving'; onConfirm: () => void }) {
  if (stage === 'saving') return <GuardianNotice title="보호자 PIN을 저장하고 있어요." />;
  const [title, description, label] = result[stage];
  if (stage === 'failed' || stage === 'limited' || stage === 'expired') {
    return <FeedbackDialog compact alert title={title} description={description} primary={{ label, onPress: onConfirm }} />;
  }
  return <GuardianNotice title={title} action={{ description, label, onConfirm,
    alert: stage !== 'complete' && stage !== 'alreadySet' }} />;
}

export function GuardianSetupView(props: GuardianSetupViewProps) {
  const { stage, busy, onConfirm, onClose, onSave } = props;
  const dismiss = stage === 'saving' ? undefined : onClose;

  useLayoutEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss?.();
      return true;
    });
    return () => sub.remove();
  }, [dismiss]);
  useLayoutEffect(() => {
    if (stage !== 'code') Keyboard.dismiss();
  }, [stage]);

  // 홈의 세션 보호 화면이 PIN까지 즉시 가릴 수 있도록 같은 네이티브 창 안에 표시한다.
  return <KeyboardAvoidingView style={[dialogStyles.overlay, styles.overlay]}
    behavior={Platform.OS === 'ios' ? 'padding' : 'height'} accessibilityViewIsModal
    importantForAccessibility="yes" onAccessibilityEscape={dismiss}>
    {stage === 'request' || stage === 'code' ? <GuardianEmail {...props} />
      : stage === 'pin' ? <SetupPin busy={busy} onSave={onSave} onClose={onClose} />
      : <ResultCard key={stage} stage={stage} onConfirm={onConfirm} />}
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  overlay: { backgroundColor: 'rgba(0,0,0,0.64)' },
});

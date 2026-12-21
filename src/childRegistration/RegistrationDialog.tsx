import { useEffect } from 'react';
import { BackHandler, Keyboard, View } from 'react-native';

import { logoutNotice } from '../auth/AuthNotice';
import { dialogStyles, FeedbackDialog } from '../components/FeedbackDialog';
import { useRetrySeconds } from '../components/useRetrySeconds';

const copy = {
  exit: ['아이 등록을 중단할까요?', '로그아웃하면 입력한 정보가 사라져요.', '계속 등록하기'],
  uncertain: ['아이 등록 결과를 확인해 주세요', '아이 등록이 완료됐을 수 있어요.\n먼저 등록 여부를 확인해 주세요.', '등록 결과 확인하기'],
  checking: ['아이 등록 정보를 확인하고 있어요', '', ''],
  empty: ['아직 아이가 등록되지 않았어요', '입력한 정보가 그대로 남아 있어요.\n등록 확인 화면에서 이어서 진행해 주세요.', '아이 등록 계속하기'],
  unresolved: ['아이 등록 정보를 확인하지 못했어요', '잠시 후 다시 확인해 주세요.', '다시 확인'],
  failed: ['아이 프로필을 등록하지 못했어요', '잠시 후 다시 시도해 주세요.', '확인'],
  limited: ['요청이 많아요', '잠시 기다려 주세요.', '확인'],
} as const;

type Props = {
  kind: keyof typeof copy; onPrimary: () => void; onLogout?: () => void; logoutDisabled?: boolean;
  logoutFeedback?: string; retryAt?: number; busy?: boolean; message?: string;
};

export function RegistrationDialog({ kind, onPrimary, onLogout, logoutDisabled, logoutFeedback, retryAt, busy, message }: Props) {
  const compact = kind === 'limited' || kind === 'failed';
  const [title, description, label] = copy[kind];
  const seconds = useRetrySeconds(kind === 'unresolved' || kind === 'uncertain' ? retryAt : undefined);
  useEffect(() => {
    Keyboard.dismiss();
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy && (kind === 'exit' || compact)) onPrimary();
      return true;
    });
    return () => sub.remove();
  }, [busy, compact, kind, onPrimary]);
  return <View style={dialogStyles.overlay} accessibilityViewIsModal importantForAccessibility="yes">
    <FeedbackDialog title={title} compact={compact} checking={kind === 'checking'}
      description={(kind === 'failed' || kind === 'unresolved') && message ? message : description}
      error={kind === 'exit' && logoutFeedback ? logoutNotice(logoutFeedback) : undefined}
      primary={kind === 'checking' ? undefined : {
        label: seconds ? seconds + '초 후 확인 가능' : label, onPress: onPrimary, disabled: busy || seconds > 0,
      }}
      secondary={kind === 'exit' && onLogout ? { label: '로그아웃', onPress: onLogout, disabled: logoutDisabled || busy } : undefined} />
  </View>;
}

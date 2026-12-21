import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Image, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, type Text, View } from 'react-native';

import { AppText } from '../components/AppText';
import { dialogStyles, FeedbackDialog } from '../components/FeedbackDialog';
import { CheckBounce } from '../components/AuthMotion';
import { Button } from '../components/Button';
import { colors, fonts, typography } from '../theme/tokens';
import { getMicrophonePermission, requestMicrophonePermission, type MicrophonePermission } from './microphonePermission';

const items = [
  { id: 'mic', title: '마이크 권한', description: '캐릭터와 음성으로 대화할 때 사용해요',
    icon: require('../../assets/images/onboarding/native/microphone-guide.png') },
  { id: 'camera', title: '카메라/사진', description: '오늘 있었던 일을 사진으로 보여줘요',
    icon: require('../../assets/images/onboarding/camera.png') },
  { id: 'notification', title: '알림', description: '리포트가 준비되었을 때 알려드려요',
    icon: require('../../assets/images/onboarding/bell.png') },
] as const;

const dialogs = {
  rationale: '캐릭터에게 말을 걸 때 마이크를 사용해요.\n대화 중에만 마이크가 켜져요.',
  denied: '마이크 사용이 허용되지 않았어요.\n나중에 설정할 수도 있어요.',
  blocked: '기기 설정에서 도담도담의 마이크 권한을\n켜면 도담이와 이야기할 수 있어요.',
  error: '마이크 권한을 확인할 수 없어요.\n다시 시도해 주세요.',
};
type Phase = 'guide' | 'checking' | 'dismissing' | 'requesting' | 'done' | keyof typeof dialogs;
type Mic = 'granted' | 'denied' | 'blocked' | 'skipped';

export function MicrophonePermissionActions({ onComplete, scale = 1 }: { onComplete: () => void; scale?: number }) {
  const [phase, setPhase] = useState<Phase>('guide');
  const [mic, setMic] = useState<Mic>();
  const current = useRef<Phase>('guide');
  const mounted = useRef(false);
  const foregroundRead = useRef<Promise<MicrophonePermission> | null>(null);
  const permissionVersion = useRef(0);
  const knownStatus = useRef<MicrophonePermission | undefined>(undefined);
  const title = useRef<Text>(null);
  const ios = Platform.OS === 'ios';
  const canFinish = phase === 'guide' || phase === 'checking';
  const pending = (!mic && phase === 'checking') || phase === 'dismissing' || phase === 'requesting';
  const dialog = phase === 'guide' || phase === 'done' || phase === 'checking' ||
    phase === 'dismissing' || phase === 'requesting' ? undefined : phase;
  const primary = phase === 'blocked' ? '설정 열기' : phase === 'error' || phase === 'denied' ? '다시 시도' : '계속';
  const [rationaleId, setRationaleId] = useState(0);
  const acceptedId = useRef<number | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function move(target: Phase) {
    current.current = target;
    setPhase(target);
  }

  function finish() {
    if (!mounted.current || (current.current !== 'guide' && current.current !== 'checking')) return;
    permissionVersion.current++;
    foregroundRead.current = null;
    move('done');
    onComplete();
  }

  const applyRead = useEffectEvent((status: MicrophonePermission | 'error') => {
    // 자동 조회로는 허용만 표시한다. 미결정·거부를 새로 처리한 항목으로 세지 않는다.
    if (status === 'granted') {
      setMic('granted');
      if (current.current === 'rationale' || current.current === 'blocked' ||
        current.current === 'denied' || current.current === 'error') move('guide');
      return;
    }
    if (status === 'error') {
      if (mic && mic !== 'skipped') {
        setMic(undefined);
        if (current.current === 'guide') move('error');
      }
      return;
    }
    if (mic === 'denied' || mic === 'blocked') {
      setMic(status === 'requestable' ? 'denied' : status);
    } else {
      if (mic === 'granted') setMic(undefined);
      // 같은 화면에서 첫 선택까지 이미 확인한 상태를 한 번만 재사용한다.
      if (current.current === 'guide') knownStatus.current = status;
    }
  });

  useEffect(() => {
    let background = AppState.currentState === 'background';
    async function refresh() {
      if (current.current === 'done' || current.current === 'requesting' || current.current === 'dismissing') return;
      const version = ++permissionVersion.current;
      foregroundRead.current ??= getMicrophonePermission();
      const status = await foregroundRead.current.catch(() => 'error' as const);
      if (!mounted.current || version !== permissionVersion.current || background) return;
      foregroundRead.current = null;
      applyRead(status);
    }

    if (!background) void refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        background = true;
        permissionVersion.current++;
        foregroundRead.current = null;
        knownStatus.current = undefined;
        if (current.current === 'checking') move('guide');
      } else if (state === 'active' && background) {
        background = false;
        void refresh();
      }
    });
    return () => subscription.remove();
  }, []);

  async function resolvePermission(action: 'check' | 'request') {
    const checking = action === 'check';
    if (!mounted.current || current.current !== (checking ? 'guide' : 'dismissing')) return;
    const operation = checking ? 'checking' : 'requesting';
    const version = ++permissionVersion.current;
    // 직접 선택이 같은 전경의 자동 조회를 이어받는다. 응답은 여기서 한 번만 처리한다.
    const read = foregroundRead.current;
    foregroundRead.current = null;
    const known = knownStatus.current;
    knownStatus.current = undefined;
    const stillPending = () => mounted.current && current.current === operation &&
      (action === 'request' || permissionVersion.current === version);
    move(operation);
    let result: MicrophonePermission;
    try {
      result = checking ? await (read ?? known ?? getMicrophonePermission()) : await requestMicrophonePermission();
    } catch {
      if (stillPending()) {
        if (mic === 'granted') setMic(undefined);
        move('error');
      }
      return;
    }
    if (!stillPending()) return;
    if (checking && result === 'requestable') {
      if (mic === 'granted') setMic(undefined);
      // 이전 안내의 지연된 onDismiss를 새 안내와 구분한다.
      if (ios) setRationaleId(id => id + 1);
      move('rationale');
      return;
    }
    setMic(result === 'requestable' ? 'denied' : result);
    move(checking && result === 'blocked' ? 'blocked' : 'guide');
  }

  function selectMicrophone() {
    if (current.current !== 'guide') return;
    if (!foregroundRead.current && (mic === 'blocked' || mic === 'denied')) move(mic);
    else void resolvePermission('check');
  }

  function skipItem() {
    if (!dialog || current.current !== dialog) return;
    // 안내 생략과 현재 전경의 실제 권한 동기화는 독립적이다.
    knownStatus.current = undefined;
    setMic(mic ?? 'skipped');
    move('guide');
  }

  function accept() {
    if (!dialog || current.current !== dialog) return;
    if (dialog === 'rationale') {
      if (ios) acceptedId.current = rationaleId;
      move('dismissing');
      // iOS는 네이티브 모달이 닫힌 후, Android는 다음 프레임에 시스템 창을 연다.
      if (!ios) requestAnimationFrame(() => { void resolvePermission('request'); });
      return;
    }
    move('guide');
    if (dialog === 'blocked') {
      void Linking.openSettings().catch(() => {
        if (mounted.current && current.current === 'guide') move('error');
      });
    } else void resolvePermission('check');
  }

  const textScale = Math.min(1, Math.max(0.8, scale));
  return <>
    <View accessibilityElementsHidden={!!dialog} importantForAccessibility={dialog ? 'no-hide-descendants' : 'auto'}
      style={[styles.stack, { marginTop: 38 * scale, gap: 16 * scale }]}>
      {items.map(({ id, title: name, icon, description }) => {
        // P0의 카메라/사진·알림 체크는 장식으로만 그리며 권한 상태로 노출하지 않는다.
        const checked = id !== 'mic' || mic === 'granted';
        const rowStyle = [styles.row, { padding: 12 * scale, gap: 16 * scale, minHeight: 100 * scale }];
        const checkIcon = <Image accessible={false} source={checked ? require('../../assets/images/onboarding/check-active.png')
          : require('../../assets/images/onboarding/check-empty.png')} style={{ width: 44 * scale, height: 44 * scale }} />;
        const content = <>
          <View style={[styles.iconBox, { width: 76 * scale, height: 76 * scale }]}>
            <Image accessible={false} source={icon} resizeMode="contain" style={styles.image} />
          </View>
          <View style={styles.rowCopy}>
            <AppText accessible={false} style={[styles.name, { fontSize: 20 * textScale, lineHeight: 28 * textScale }]}>{name}</AppText>
            <AppText accessible={false} style={[styles.detail, { fontSize: 17 * textScale, lineHeight: 24 * textScale }]}>{description}</AppText>
          </View>
          {id === 'mic' ? <CheckBounce active={checked}>{checkIcon}</CheckBounce> : checkIcon}
        </>;
        if (id !== 'mic') return (
          <View key={id} accessible accessibilityRole="text" accessibilityLabel={name}
            accessibilityHint={description} style={rowStyle}>{content}</View>
        );
        return (
          <Pressable key={id} accessibilityRole="checkbox" accessibilityLabel={name}
            accessibilityHint={description} accessibilityState={{ checked, disabled: phase !== 'guide' }}
            disabled={phase !== 'guide'} onPress={selectMicrophone} style={rowStyle}>{content}</Pressable>
        );
      })}
      <View style={styles.guideActions}>
        {!mic && <Pressable accessibilityRole="button" disabled={!canFinish} style={styles.skip} onPress={finish}>
          <AppText style={styles.skipLabel}>다음에 할래요</AppText>
        </Pressable>}
        <Button variant="onboarding" label={mic ? '시작하기' : '권한 설정 시작하기'} loading={pending} disabled={!canFinish}
          onPress={mic ? finish : selectMicrophone} />
      </View>
    </View>
    <Modal key={rationaleId} visible={!!dialog} animationType="none" transparent supportedOrientations={['landscape-left', 'landscape-right']}
      onRequestClose={skipItem} onDismiss={() => {
        if (!ios || acceptedId.current !== rationaleId) return;
        acceptedId.current = null;
        void resolvePermission('request');
      }}
      onShow={() => {
        if (dialog && title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
      }}>
      {dialog === 'rationale' || dialog === 'blocked' ? <View style={dialogStyles.overlay}>
        <FeedbackDialog titleRef={title} title={dialog === 'blocked' ? '마이크 권한이 꺼져 있어요' : items[0].title}
          description={dialogs[dialog]} secondary={{ label: '건너뛰기', onPress: skipItem }}
          primary={{ label: primary, onPress: accept }} />
      </View> : <View style={styles.backdrop}>
        <View accessibilityViewIsModal importantForAccessibility="yes" style={styles.card}>
          <ScrollView contentContainerStyle={styles.cardContent} bounces={false}>
            <Image source={require('../../assets/images/onboarding/native/microphone-dialog.png')}
              accessible={false} resizeMode="contain" style={styles.microphone} />
            <View style={styles.copy}>
              <AppText ref={title} accessibilityRole="header" style={styles.title}>{items[0].title}</AppText>
              <AppText style={styles.description}>{dialog && dialogs[dialog]}</AppText>
            </View>
            <View style={styles.options}>
              <Pressable accessibilityRole="button" style={styles.option} onPress={skipItem}>
                <AppText style={styles.optionLabel}>건너뛰기</AppText>
              </Pressable>
              <View style={styles.divider} />
              <Pressable accessibilityRole="button" style={styles.option} onPress={accept}>
                <AppText style={styles.optionLabel}>{primary}</AppText>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>}
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  stack: { flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 24, backgroundColor: colors.surfaceWhite },
  iconBox: { alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: '#F1F5D9' },
  image: { width: '68%', height: '64%' },
  rowCopy: { flex: 1, gap: 6 },
  name: { fontFamily: fonts.extraBold, color: colors.textPrimary },
  detail: { fontFamily: fonts.bold, color: colors.textSecondary },
  guideActions: { flexGrow: 1, justifyContent: 'flex-end', gap: 14 },
  skip: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  skipLabel: { ...typography.label, color: colors.textSecondary, textDecorationLine: 'underline' },
  backdrop: { flex: 1, padding: 16, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.70)' },
  card: { width: '100%', maxWidth: 326.5, maxHeight: '100%', flexShrink: 1, backgroundColor: '#FCFCFF', borderRadius: 28, overflow: 'hidden' },
  cardContent: { padding: 20, gap: 10, alignItems: 'center' },
  microphone: { width: 50, height: 48 },
  copy: { width: '100%', maxWidth: 273, gap: 8 },
  title: { paddingVertical: 4, fontFamily: fonts.extraBold, fontSize: 20, lineHeight: 28, color: '#000000', textAlign: 'center' },
  description: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 19.6, letterSpacing: -0.14, color: '#000000', textAlign: 'center' },
  options: { width: '100%', flexDirection: 'row', alignItems: 'center' },
  option: { flex: 1, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  optionLabel: { fontFamily: fonts.extraBold, fontSize: 20, lineHeight: 28, color: '#000000', textAlign: 'center' },
  divider: { width: 2, height: 32, borderRadius: 2, backgroundColor: '#EAEAEA' },
});

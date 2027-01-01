import { Image } from 'expo-image';
import { useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, type Text, useWindowDimensions, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { LoadingDots } from '../../components/AuthMotion';
import { colors, fonts } from '../../theme/tokens';

type PinFormProps = {
  title: string;
  description: string;
  error?: string;
  onEdit?: () => void;
  busy: boolean;
  access?: 'input' | 'checking' | 'limited';
  onClose: () => void;
  onComplete: (pin: string) => void;
};

const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['', '0', 'delete']];

// 입력 값은 폼 안에서만 조합하고, 표시·접근성에는 자릿수만 전달한다.
export function GuardianPinForm({ title, description, error, busy, access, onClose, onComplete, onEdit }: PinFormProps) {
  const draft = useRef('');
  const [count, setCount] = useState(0);
  const header = useRef<Text>(null);
  const warning = useRef<Text>(null);
  const scroll = useRef<ScrollView>(null);
  const { fontScale, width } = useWindowDimensions();
  const large = fontScale > 1.3 || width < 430;
  const checking = access === 'checking';
  // 확인 중에는 원문을 비운 뒤에도 네 점만 유지한다.
  const filled = checking ? 4 : count;
  const hasError = !!error;

  useLayoutEffect(() => () => { draft.current = ''; }, []);
  useLayoutEffect(() => {
    if (!hasError && draft.current) return;
    scroll.current?.scrollTo({ y: 0, animated: false });
    const frame = requestAnimationFrame(() => {
      const target = hasError || checking ? warning.current : header.current;
      if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [title, hasError, checking]);

  function enter(key: string) {
    if (busy) return;
    const next = key === 'delete' ? draft.current.slice(0, -1) : draft.current + key;
    if (next.length === 4) {
      draft.current = '';
      setCount(0);
      onComplete(next);
    } else {
      draft.current = next;
      if (error) onEdit?.();
      setCount(next.length);
    }
  }

  const invalid = hasError && count === 0;
  return <ScrollView ref={scroll} bounces={false} style={styles.card} contentContainerStyle={styles.body}>
    <Image source={require('./assets/pin-lock.svg')} accessible={false} style={styles.lock} />
    <AppText ref={header} accessibilityRole="header" style={[styles.title, access && large && styles.largeTitle]}>{title}</AppText>
    <View style={[styles.description, large && styles.largeDescription]}>
      {checking && <View aria-hidden style={styles.checking}><LoadingDots /></View>}
      {invalid && <Image source={require('./assets/pin-error.svg')} accessible={false} style={styles.icon} />}
      <AppText ref={warning} accessibilityRole={checking ? 'progressbar' : invalid && !busy ? 'alert' : undefined}
        accessibilityState={{ busy: checking }}
        style={[styles.subtitle, invalid && styles.error]}>{invalid ? error : description}</AppText>
    </View>
    <View accessible accessibilityLabel={`PIN 4자리 중 ${filled}자리 입력`} accessibilityLiveRegion="polite"
      style={[styles.dots, large && access && styles.largeDots]}>
      {[0, 1, 2, 3].map(i => <View key={i} style={[styles.dot, i < filled && styles.filled,
        invalid && access !== 'limited' && styles.invalid]} />)}
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="닫기" disabled={busy && !access} onPress={onClose}
      style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
      <Image source={require('./assets/close.svg')} accessible={false} style={styles.closeIcon} />
    </Pressable>
    <View style={[styles.pad, busy && access && styles.dimmed]}>
      {rows.map(row => <View key={row[1]} style={styles.row}>
        {row.map(key => !key ? <View key="blank" style={styles.key} /> :
          <Pressable key={key} accessibilityRole="button" accessibilityLabel={key === 'delete' ? '한 자리 지우기' : key}
            disabled={busy || (key === 'delete' && !count)} onPress={() => enter(key)}
            style={({ pressed }) => [styles.key, pressed && styles.pressed]}>
            {key === 'delete'
              ? <Image source={require('./assets/delete.svg')} accessible={false} style={styles.delete} />
              : <AppText style={styles.number}>{key}</AppText>}
          </Pressable>)}
      </View>)}
    </View>
  </ScrollView>;
}

export function SetupPin({ busy, onSave, onClose }: Pick<PinFormProps, 'busy' | 'onClose'> & { onSave: (pin: string) => void }) {
  const first = useRef('');
  const submitted = useRef(false);
  const [step, setStep] = useState<'first' | 'confirm' | 'mismatch'>('first');
  useLayoutEffect(() => () => { first.current = ''; }, []);

  function complete(pin: string) {
    if (busy || submitted.current) return;
    if (!first.current) {
      first.current = pin;
      setStep('confirm');
    } else if (first.current !== pin) {
      setStep('mismatch');
    } else {
      submitted.current = true;
      first.current = '';
      onSave(pin);
    }
  }
  return <GuardianPinForm busy={busy} onClose={onClose} onComplete={complete} onEdit={() => setStep('confirm')}
    title={step === 'first' ? '보호자 PIN을 만들어 주세요' : '한 번 더 입력해 주세요'}
    description={step === 'first' ? '보호자 모드에서 사용할 숫자 4자리예요' : '같은 PIN을 입력하면 설정이 완료돼요'}
    error={step === 'mismatch' ? 'PIN이 일치하지 않아요. 다시 입력해 주세요.' : undefined} />;
}

const styles = StyleSheet.create({
  card: { width: '100%', maxWidth: 448, maxHeight: '100%', flexGrow: 0, flexShrink: 1,
    backgroundColor: '#FFFAF3', borderRadius: 34, overflow: 'hidden' },
  body: { alignItems: 'center', paddingTop: 38, paddingBottom: 24 },
  lock: { width: 76, height: 76 },
  title: { marginTop: 15, paddingHorizontal: 16, color: '#33200E', fontFamily: fonts.extraBold,
    fontSize: 26, lineHeight: 36, letterSpacing: -0.98, textAlign: 'center' },
  description: { marginTop: 7, paddingHorizontal: 16, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  largeDescription: { minHeight: 72 },
  largeTitle: { maxWidth: 350 },
  largeDots: { marginTop: 24 },
  checking: { width: 30, alignItems: 'center', transform: [{ scale: 0.44 }] },
  dimmed: { opacity: 0.44 },
  subtitle: { flexShrink: 1, color: '#75604C', fontFamily: fonts.bold, fontSize: 16,
    lineHeight: 24, letterSpacing: -0.28, textAlign: 'center' },
  icon: { width: 16, height: 16 },
  error: { color: colors.textError },
  dots: { flexDirection: 'row', gap: 23, marginTop: 40, marginBottom: 34 },
  dot: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#E9DFD2' },
  filled: { backgroundColor: '#70BF3C' },
  invalid: { backgroundColor: '#F6D4DF' },
  close: { position: 'absolute', top: 14, right: 14, width: 48, height: 48, borderRadius: 24,
    justifyContent: 'center', alignItems: 'center' },
  closeIcon: { width: 23, height: 23 },
  pad: { width: '100%', paddingHorizontal: 32 },
  row: { flexDirection: 'row' },
  key: { flex: 1, minHeight: 81, alignItems: 'center', justifyContent: 'center', borderRadius: 23 },
  pressed: { backgroundColor: '#F3EADF' },
  number: { color: '#392716', fontFamily: fonts.extraBold, fontSize: 32, lineHeight: 40 },
  delete: { width: 33, height: 28 },
});

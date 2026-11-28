import {
  RecordingPresets, setAudioModeAsync, setIsAudioActiveAsync, useAudioPlayer, useAudioRecorder, type RecordingStatus,
} from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Button, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  getMicrophonePermission, requestMicrophonePermission, type MicrophonePermission,
} from '../../src/onboarding/microphonePermission';

const greeting = require('../character-motion/fixtures/dodami-greeting-audio.m4a');
const options = { ...RecordingPresets.HIGH_QUALITY, directory: 'document' as const };
const playbackMode = { allowsRecording: false, playsInSilentMode: true };
const permissionLabels = {
  granted: '허용', requestable: '요청 가능', denied: '거부', blocked: '설정에서 변경 가능',
};

// 권한을 확인한 뒤에만 마운트한다. 한 번의 시도마다 새 레코더와 새 파일을 쓴다.
function Recording({ onEnd }: { onEnd: (uri: string | null, message: string) => void }) {
  const [phase, setPhase] = useState<'preparing' | 'recording' | 'stopping'>('preparing');
  const [result, setResult] = useState<RecordingStatus | null>(null);
  const [stopped, setStopped] = useState(false);
  const stopping = useRef(false);
  const recorder = useAudioRecorder(options, (status) => {
    if (status.hasError || status.isFinished) setResult(status);
  });

  useEffect(() => {
    let mounted = true;
    async function start() {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      if (!mounted) return;
      await recorder.prepareToRecordAsync();
      if (!mounted) return;
      recorder.record();
      setPhase('recording');
    }
    void start().catch(() => {
      if (mounted) onEnd(null, '녹음을 시작할 수 없어요.');
    });
    return () => {
      mounted = false;
      void setAudioModeAsync(playbackMode).catch(() => {});
    };
  }, [onEnd, recorder]);

  useEffect(() => {
    if (result?.hasError) {
      onEnd(null, '기기가 녹음 오류를 보고했어요.');
    } else if (result?.isFinished && (stopped || !stopping.current)) {
      onEnd(result.url, result.url ? '녹음이 끝났어요.' : '녹음 파일을 확인할 수 없어요.');
    }
  }, [onEnd, result, stopped]);

  useEffect(() => {
    if (!stopped || result) return;
    const timer = setTimeout(() => onEnd(null, '기기의 파일 저장 완료 신호가 도착하지 않았어요.'), 5000);
    return () => clearTimeout(timer);
  }, [onEnd, result, stopped]);

  async function stop() {
    if (stopping.current) return;
    stopping.current = true;
    setPhase('stopping');
    try {
      await recorder.stop();
      setStopped(true);
    } catch {
      onEnd(null, '녹음을 정지할 수 없어요.');
    }
  }

  return <Button title={phase === 'recording' ? '녹음 정지' : phase === 'preparing' ? '녹음 준비 중' : '파일 저장 중'}
    disabled={phase !== 'recording'} onPress={() => { void stop(); }} />;
}

export function AudioProbe() {
  // iOS에서 기준 음원을 일시정지한 뒤 녹음 세션까지 지연 해제하지 않도록 한다.
  const player = useAudioPlayer(null, { keepAudioSessionActive: true });
  const [permission, setPermission] = useState<MicrophonePermission>();
  const [recording, setRecording] = useState(false);
  const [uri, setUri] = useState<string | null>(null);
  const [message, setMessage] = useState('기준 음원을 먼저 들어보세요.');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const syncPermission = useCallback(async () => {
    const value = await getMicrophonePermission();
    setPermission(value);
    return value;
  }, []);

  useEffect(() => {
    const refresh = () => { void syncPermission().catch(() => setPermission(undefined)); };
    refresh();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => {
      sub.remove();
      void setIsAudioActiveAsync(false).catch(() => {});
    };
  }, [syncPermission]);

  async function run(action: () => Promise<void>) {
    if (locked.current || recording) return;
    locked.current = true;
    setBusy(true);
    try { await action(); }
    catch { setMessage('오디오 작업을 완료할 수 없어요.'); }
    finally { locked.current = false; setBusy(false); }
  }

  async function start() {
    player.pause();
    setUri(null);
    if (await syncPermission() !== 'granted') {
      setMessage('마이크 권한이 없어 녹음을 시작하지 않았어요.');
      return;
    }
    await setIsAudioActiveAsync(true);
    setMessage('시험 문구를 말하고 녹음 정지를 누르세요.');
    setRecording(true);
  }

  const finish = useCallback((file: string | null, text: string) => {
    setUri(file);
    setMessage(text);
    setRecording(false);
  }, []);

  async function play(source: number | { uri: string }, label: string) {
    await setIsAudioActiveAsync(true);
    await setAudioModeAsync(playbackMode);
    player.pause();
    player.replace(source);
    player.play();
    setMessage(label);
  }

  const disabled = recording || busy;
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>마이크 · 녹음 · 재생 검증</Text>
      <Text style={styles.text}>시험 문구  “도담이 마이크 테스트입니다”</Text>
      <Text style={styles.text}>마이크 권한  {permission ? permissionLabels[permission] : '확인 중'}</Text>
      <View style={styles.row}>
        <Button title="기준 음원 재생" disabled={disabled} onPress={() => { void run(() => play(greeting, '기준 음원 재생을 요청했어요.')); }} />
        <Button title="마이크 권한 요청" disabled={disabled} onPress={() => { void run(async () => { setPermission(await requestMicrophonePermission()); }); }} />
        <Button title="앱 설정 열기" disabled={disabled} onPress={() => { void run(() => Linking.openSettings()); }} />
      </View>
      <View style={styles.row}>
        {recording ? <Recording onEnd={finish} /> : <Button title="녹음 시작" disabled={busy} onPress={() => { void run(start); }} />}
        <Button title="내 녹음 재생" disabled={disabled || !uri} onPress={() => { if (uri) void run(() => play({ uri }, '이번 녹음 재생을 요청했어요.')); }} />
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>
      {uri && <Text selectable style={styles.file}>{uri.split('/').pop()}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 18, padding: 32, backgroundColor: '#fffaf2' },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20 },
  title: { fontSize: 32, fontWeight: '700', color: '#352c22' },
  text: { fontSize: 20, color: '#352c22' },
  file: { fontSize: 15, color: '#514b43' },
});

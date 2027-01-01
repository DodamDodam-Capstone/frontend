// 권한을 부여하지 않는 단일 표시다. 계정·기한·PIN·재시도 요청은 저장하지 않는다.
const pendingKey = 'guardian.lockPending';
let pendingWrite: object | undefined;

function storage() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 저장 모듈 초기화 오류도 재인증으로 처리한다.
  return (require('@react-native-async-storage/async-storage') as typeof import('@react-native-async-storage/async-storage')).default;
}

// 저장 장치 장애가 잠금 전송이나 즉시 가림을 막아서는 안 된다.
export async function markGuardianLock(pending: boolean) {
  const write = {};
  pendingWrite = write;
  try {
    if (pending) await storage().setItem(pendingKey, '1');
    else await storage().removeItem(pendingKey);
    if (pendingWrite === write) pendingWrite = undefined;
  } catch {
    // 쓰지 못했더라도 현재 실행에서는 재인증을 요구한다.
  }
}

export async function guardianLockPending() {
  if (pendingWrite) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), 3000); });
    return await Promise.race([storage().getItem(pendingKey).then(value => value !== null), timeout]);
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

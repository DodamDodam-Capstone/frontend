import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

// 등록은 epoch, 홈은 monotonic 시각을 사용한다. 타이머는 표시만 갱신한다.
export function useRetrySeconds(retryAt: number | undefined, clock: () => number = Date.now) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!retryAt || !Number.isFinite(retryAt)) return;
    const deadline = retryAt;
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      const left = deadline - clock();
      tick(value => value + 1);
      if (left > 0) timer = setTimeout(update, (left - 1) % 1000 + 1);
    }
    update();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [clock, retryAt]);
  return retryAt && Number.isFinite(retryAt) ? Math.max(0, Math.ceil((retryAt - clock()) / 1000)) : 0;
}

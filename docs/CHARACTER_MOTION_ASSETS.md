# 도담이 기본 모션과 음성 재생

2026-11-28 KST에 [SCRUM-134](https://dodamdodam.atlassian.net/browse/SCRUM-134)의 홈·듣기·대기·말하기·종료 에셋을 확정했다. 2026-12-28 KST에 [SCRUM-142](https://dodamdodam.atlassian.net/browse/SCRUM-142)의 말하기 몸 모션으로 새 Kling 원본을 선택했다. [기존 말하기 WebP](../assets/images/conversation-motion/speaking/dodami-speaking-portrait.webp)는 비교용으로 보존한다.

## 상태별 에셋

| 상태 | 파일 | 재생 규칙 |
| --- | --- | --- |
| 홈 | [인사·Idle 반복](../assets/images/home/dodami-greeting-idle-loop.webp) | 인사 5,042ms → Idle 5,042ms 두 번을 묶어 15,126ms 단위로 반복한다. 940×940 투명 Animated WebP다. |
| 듣기 | [진입](../assets/images/conversation-motion/dodami-listening-enter.webp) · [유지](../assets/images/conversation-motion/dodami-listening-hold.webp) · [이탈](../assets/images/conversation-motion/dodami-listening-exit.webp) | 손을 귀 옆으로 올리는 958ms 동작을 한 번 재생한다. 아이가 말하는 동안 손을 귀 옆에 둔 자세를 유지한다. 음성 입력이 끝나면 1,167ms에 걸쳐 기본 자세로 돌아온다. |
| 생각하기(대기) | [진입](../assets/images/conversation-motion/dodami-thinking-enter.webp) · [유지](../assets/images/conversation-motion/dodami-thinking-hold.webp) · [이탈](../assets/images/conversation-motion/dodami-thinking-exit.webp) | 1,042ms에 걸쳐 생각하는 자세를 취하고, 아이의 발화를 전송하고 결과를 확인하는 동안 유지한다. 답변 글이 확정되어 음성 파일만 내려받는 동안에는 1,042ms에 걸쳐 기본 자세로 돌아간다. |
| 말하기 | [호흡·눈 깜빡임](../assets/images/conversation-motion/speaking/dodami-speaking-breath.webp) | 첫 인사나 답변 음성이 실제로 재생될 때만 5,000ms 몸 모션을 반복하고 재생 음량에 맞춰 입 모양을 합성한다. 첫 인사를 불러오는 동안이나 음성 버퍼링 중에는 기본 자세를 유지한다. |
| 종료 | [작별 인사](../assets/images/conversation-motion/dodami-farewell.webp) | ‘마치고 홈으로’를 누르면 음성을 멈추고 3,250ms 손 인사를 한 번 재생한다. 정상 종료 응답과 손 인사 완료를 모두 확인하면 350ms 동안 홈으로 돌아간다. |

대화 상태의 몸 에셋과 공통 기본 자세는 720×720이다. 듣기·대기의 유지 에셋은 단일 프레임 WebP다. 유지 또는 이탈 이미지가 표시될 때까지 진입의 마지막 프레임이나 이미 표시된 유지 자세를 그대로 둔다. 일반 전환은 진입을 마친 뒤 이탈한다. 단, `state="speaking"`과 `speech.playing=true`가 함께 전달되면 듣기·대기의 진입·유지·이탈을 즉시 중단하고 말하기로 전환한다. 작별 순서에 들어간 뒤에는 늦게 도착한 재생 요청을 무시한다.

[유한 클립 재생 시간](../assets/images/conversation-motion/durations-ms.json)은 첫 `onDisplay` 신호부터 센다. Android에서는 이 신호가 WebP의 첫 프레임보다 먼저 올 수 있어 `requestAnimationFrame` 콜백이 두 번 이상 실행될 때까지 기본 자세나 직전 자세를 유지한다. 듣기 진입과 작별 후 홈 WebP를 새로 시작할 때는 첫 신호 후 최소 83ms가 지나야 한다는 조건도 적용한다. 이 시간은 기본 자세와 비슷한 첫 두 프레임(42ms, 41ms)에 해당하며 듣기 진입 시간 958ms에 포함된다. 동작이 바뀌거나 중단되면 예약을 취소하고 이전 이미지의 늦은 신호를 무시한다. iOS에서는 추가 대기 없이 전환한다.

홈 모션 로딩이 실패하거나 동작 줄이기가 켜져 있거나 출석 안내가 열려 있으면 정적 홈 캐릭터를 표시한다. 대화 모션 로딩이 실패하면 공통 기본 자세를 표시한다. 말하기 몸 에셋 로딩이 실패하면 공통 기본 자세 위에 입 모양을 표시하며 음성을 이어간다. 종료 요청을 받은 뒤 모션이 실패하면 작별 완료를 한 번 통지한다. [정적 홈 캐릭터](../assets/images/home/character.png) · [대화 공통 기본 자세](../assets/images/conversation-motion/dodami-neutral.png)

## 이야기 마치기 후 홈 복귀

정상 종료 시 [홈 화면](../src/home/HomeScreen.tsx)은 수동 복귀와 같은 [350ms 역방향 전환](../src/conversation/ui/useConversationEntrance.ts)을 한 번 실행한다. 대화 내용과 종료 안내를 먼저 제거하고, 빈 패널은 오른쪽으로 밀어내며 흐리게 한다. 공부방과 도담이는 함께 원래 크기와 위치로 돌아간다.

Android에서는 멈췄던 홈 인사 자세가 잠깐 다시 보이지 않도록 작별 후 줌아웃 동안 대화 중에 미리 불러온 기본 자세를 유지한다. 줌아웃이 끝나면 홈 WebP를 처음부터 재생하고 첫 화면을 준비하는 동안에도 기본 자세를 유지한다. 메뉴 표시나 조작을 추가로 늦추지 않는다. iOS와 일반 수동 복귀에서는 기존 홈 WebP를 재사용한다.

새로 조회한 홈 메뉴는 전환 후반에 서서히 나타난다. 전환과 조회가 모두 끝나야 메뉴를 조작할 수 있다. 조회가 늦으면 이전 메뉴를 숨긴 채 공부방에서 점 세 개를 표시한다. 동작 줄이기가 켜져 있거나 계정 확인·화면 이탈·자정·종료 오류가 발생하면 정상 복귀 연출을 기다리지 않는다.

## 말하기 입 모양

새 몸 모션은 1440×1440, 24fps 원본에서 마지막 중복 자세를 제외한 120프레임을 사용한다. 영상의 소리와 파란 배경을 제외하고 고정된 입 위치에 맞춰 얼굴을 보정한 뒤 원본 미소를 지웠다. 앱은 말하기 몸의 표시 신호를 받고 입 이미지가 준비될 때까지 기본 자세만 유지한다. 준비가 끝나면 몸과 입을 동시에 표시하고 음량에 따라 아래 네 장을 교체한다. 선택한 입 이미지가 아직 준비되지 않았다면 먼저 불러온 0단계 미소를 사용한다.

로컬 검증에서 완성된 WebP의 120프레임을 디코딩해 투명 배경과 무한 반복 설정을 확인했다. 720×720 좌표에서 불투명도 50% 초과 기준 머리 상단은 y=19~20, 발끝은 y=701이다. 미소를 지우기 직전에 측정한 입 중심과 공통 기본 자세의 입 중심 간 최대 거리는 0.11px 미만이다. 기기에서는 실제 인사·답변의 첫 소리, 짧은 쉼, 재생 중단 시 입과 몸이 함께 바뀌는지 별도로 확인한다.

| 단계 | 에셋 | 사용 시점 |
| --- | --- | --- |
| 0 | [f88](../assets/images/conversation-motion/speaking/dodami-mouth-f88.png) | 기본 미소와 무음 |
| 1 | [f87](../assets/images/conversation-motion/speaking/dodami-mouth-f87.png) | 작은 소리와 발화 중 짧은 쉼 |
| 2 | [f86](../assets/images/conversation-motion/speaking/dodami-mouth-f86.png) | 중간 크기의 소리 |
| 3 | [f85](../assets/images/conversation-motion/speaking/dodami-mouth-f85.png) | 강세. 원본 입 이미지의 중앙 틈 10px 기준 |

입 모양은 112×60 RGBA PNG다. 1024×1024 기준 캔버스의 왼쪽 456px, 위 378px에 배치하며, 위치와 크기는 몸 표시 크기에 비례해 조절한다.

- [음성 재생기](../src/conversation/reply/replyPlayer.ts)는 iOS에서 첫 PCM 채널의 RMS를 그대로 사용한다. Android에서는 Visualizer가 자동 정규화한 파형의 RMS를 `0.25 * Math.min(1, rms / 0.5) ** 4`로 보정한다. 자동 정규화 때문에 보정 후에도 작은 소리와 실제 쉼을 완전히 구분하기 어렵다.
- 두 플랫폼 모두 위 입력값이 0.023 이상이면 입을 열고, 열린 상태에서는 0.016 이상이면 발화가 이어진다고 판단한다.
- 입 모양 단계는 입력값을 평활화한 뒤 정한다. 시정수는 상승 35ms, 하강 80ms다. 2단계 진입·유지 기준은 0.085·0.065이며, 3단계 기준은 0.16·0.13이다. 42ms 간격으로 목표에 가까운 인접 프레임을 한 장씩 표시한다.
- 무음이 150ms를 넘거나 샘플 중단이 250ms를 넘으면 0단계로 돌아온다. 중단 뒤 첫 샘플은 무음 초기 상태에서 평가한다. 음성 종료·일시정지·버퍼링·오류 때는 입을 즉시 기본 미소로 돌린다.

## 검증과 연결

가로 iPad 시안에서 홈 인사와 Idle 반복을 확인했다. 테스트 버튼으로 듣기와 대기를 전환하고 로컬 인사 음성으로 말하기 박자와 최대 10px 입 모양을 검토했다. 종료 동작과 홈 복귀를 확인했으며, 이 문서의 에셋은 승인한 iPad 시안과 바이트 단위로 대조했다.

공통 재생 모듈과 독립 기기 검증은 SCRUM-135가 맡는다. SCRUM-193에서는 아이 홈의 기존 캐릭터 자리에 이 모듈을 연결하고, 약 21MB인 인사·Idle 에셋의 첫 표시와 반복을 일반 앱 진입 경로에서 검증한다. 대화 상태와 답변 음성 연결은 SCRUM-142의 범위다. [SCRUM-135](https://dodamdodam.atlassian.net/browse/SCRUM-135) · [SCRUM-193](https://dodamdodam.atlassian.net/browse/SCRUM-193) · [SCRUM-142](https://dodamdodam.atlassian.net/browse/SCRUM-142)

## 공통 재생 모듈

[CharacterMotionPlayer](../src/characterMotion/CharacterMotionPlayer.tsx)는 `state`와 정사각형 표시 크기 `size`를 받는다. 상태는 `neutral`, `home`, `listening`, `thinking`, `speaking`, `ending`이다. 호출 측에서 재생을 중단하려면 `active={false}`를 준다. 다시 활성화하면 현재 상태를 새로 재생한다. 동작을 줄일 때는 `reduceMotion`을 전달한다.

말하기에는 `speech.playing`과 선택적인 `speech.subscribeLevel`을 전달한다. 구독 시 `rms` 필드에는 iOS의 첫 채널 RMS 또는 Android의 보정값을, `receivedAt`에는 `performance.now()` 기준 수신 시각을 전달한다. 구독 함수는 해제 함수를 반환한다. 샘플이 없거나 끊기면 입은 기본 미소로 돌아간다. 재생 중에는 몸 모션과 음성이 이어진다. 음원 재생과 정지는 호출 측이 담당하며, 대화를 끝낼 때는 음성을 멈추고 `ending`을 전달한다.

작별 인사를 끝까지 재생하면 `onEnd()`를 한 번 호출한다. 이미지 오류, 표시 시간 초과, 동작 줄이기로 작별을 생략하거나 중단하면 기본 자세로 돌아가고 `onEnd(false)`를 한 번 전달한다. 이때는 종료 결과를 확인한 뒤 줌아웃을 생략한다. `onAssetError`는 로딩 실패를 알린다. 화면을 해제하거나 `active`를 끄면 완료를 알리지 않고 재생과 구독을 정리한다.

### 독립 기기 검증

Expo Image가 포함된 개발 빌드를 준비한다. Metro를 실행할 임시 복사본에서만 `package.json`의 `main`을 `scripts/character-motion/preview.tsx`로 지정한다. Android 태블릿 에뮬레이터는 `-gpu host`로 구동한다.

```bash
EXPO_NO_DOTENV=1 npx --no-install expo start --dev-client --localhost --port 8082
```

다른 터미널에서 Metro 포트를 연결하고 개발 앱으로 연다.

```bash
adb reverse tcp:8082 tcp:8082
adb shell am start -a android.intent.action.VIEW \
  -d 'exp+dodamdodam://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8082' \
  dev.dodamdodamcapstone.dodamdodam
```

iPad 실기기에서는 Metro를 `--lan`으로 실행하고 기기에서 접속할 수 있는 Mac 주소를 사용하거나 [검증용 진입점](../scripts/character-motion/preview.tsx)을 iOS 개발 앱에 번들링한다.

상태 버튼과 시험 음량으로 상태 전환을 확인하고, 인사 음성 버튼으로 네이티브 샘플 수신과 입 모양을 확인한다. Android에서는 녹음 권한이 이미 허용된 상태에서 재생 음원을 샘플링한다. 권한이 없는 상태에서는 음성과 몸 모션을 재생하고 기본 미소를 표시한다. 순서대로 캡처할 때는 검증 번들에 `EXPO_PUBLIC_CHARACTER_MOTION_AUTO=1`을 주면 홈 반복 두 번, 듣기, 대기, 시험 음량, 인사 음성, 작별 인사 순서로 실행된다.

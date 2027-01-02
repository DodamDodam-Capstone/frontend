# FE 기능별 테스트·CI 도입 계획

작성 기준: 2026-10-14 KST · 계획 재검토: 2026-10-16 KST · SCRUM-166 검증·병합: 2026-11-04 KST · SCRUM-167 착수: 2026-11-04 KST · 1단계 최종 정리·2~3단계 구현: 2026-11-05 KST · 4~6단계 구현·검증: 2026-11-12 KST · 7단계 최종 정리: 2026-11-13 KST · SCRUM-168 착수: 2026-11-14 KST · 대상: Expo/React Native/TypeScript Android·iOS 앱
상태 **2026-11-19 KST**. SCRUM-162와 SCRUM-163은 각각 PR #38·#39의 development 병합과 Jira 완료를 확인했다. SCRUM-164의 초기 화면 조합과 Jira 완료 기준 정합을 아래에 기록한다. 이전 Subtask의 단계별 결과 및 163의 외장 키보드 검증 계획은 당시 이력이다.

## 목표와 현재 상태

이번 스프린트의 FE 작업을 구현할 때 각 Jira 완료 기준에서 정상 동작, 핵심 오류, 경계 조건을 테스트로 연결한다. **각 기능의 최소 동작을 구현한 직후 해당 기능의 테스트를 만들고, 같은 Subtask를 완료하거나 PR을 올리기 전에 통과시킨다.** 여러 기능이 이어져야 가능한 연결·기기·실서버 검증은 선행 기능이 준비된 뒤 수행한다. 로컬에서 먼저 검사하고, 같은 코드를 깨끗한 CI 환경에서도 검사한다.

- 현재 기준 기술은 Expo `57.0.34`, React Native `0.86.3`, React `19.2.3`, TypeScript `6.0.3`, Node `24.20.0`, npm `11.19.0`이다. 실제 기준은 변경 시 [`package.json`](../package.json), [`.nvmrc`](../.nvmrc), lockfile에서 다시 확인한다.
- 현재 `package.json`에는 `start`·`android`·`ios`와 실제 실행한 `lint`·`typecheck`·`test` 스크립트가 있다. 공통 `build` 스크립트는 없으며, 이 React Native 앱의 빌드는 Android·iOS별 네이티브 명령으로 검증한다. [CI 구성](../.github/workflows/ci.yml)은 필수 파일·스크립트, JS 검사·양 플랫폼 export, Android·iOS 네이티브 빌드의 실패·취소·건너뜀을 `frontend-quality` 실패로 연결한다. [PR #29의 실행 결과](https://github.com/DodamDodam-Capstone/frontend/actions/runs/38769299920)에서 JS·Android·iOS와 최종 집계가 모두 통과했다.
- 로컬 SCRUM-159의 1~5단계는 완료됐다. Pixel Tablet(Android API 36)과 iPad Pro 11형(iOS 26.5)에서 development build 컴파일·설치·가로 화면·재실행을 확인했다. 변경된 lockfile에서 설치·lint·typecheck·최소 화면 테스트와 Android·iOS JS export를 실행했다. 첫 PR의 온라인 Expo 검사는 `57.0.29` 대신 `~57.0.30`을 요구해 실패했고, 패치 갱신 후 로컬 온라인 검사와 깨끗한 checkout의 양쪽 네이티브 빌드, PR 원격 CI가 통과했다. Jira 상태와 로컬 단계 완료는 별개다.
- 이번 스프린트 범위는 [SCRUM-121](https://dodamdodam.atlassian.net/browse/SCRUM-121), [SCRUM-123](https://dodamdodam.atlassian.net/browse/SCRUM-123), [SCRUM-122](https://dodamdodam.atlassian.net/browse/SCRUM-122), [SCRUM-125](https://dodamdodam.atlassian.net/browse/SCRUM-125), [SCRUM-124](https://dodamdodam.atlassian.net/browse/SCRUM-124), [SCRUM-136](https://dodamdodam.atlassian.net/browse/SCRUM-136)의 부모 6개와 자식 19개다. 실제 서버 왕복은 별도 [SCRUM-129](https://dodamdodam.atlassian.net/browse/SCRUM-129)에서 검증한다.

Jira 원문과 최종 OpenAPI·ERD·확정된 후속 결정을 테스트의 기대값으로 삼는다. 이 문서의 사례는 현재 범위의 **검증 항목**이며, 미확정 API 필드·운영값·음성 제한을 새로 정하는 명세가 아니다.

## 실행 시작점과 작업 방법

이 문서는 2026-10-14에 작성하고 2026-10-15의 진행 상태와 2026-10-16의 CI 재검토를 반영했다. 후속 작업자는 먼저 현재 브랜치·변경 파일·해당 Jira의 최신 AC·실제 `package.json` 스크립트와 CI를 확인하고, 이미 완료된 단계를 반복하지 않는다. 변경된 사실은 최신 Jira와 실행 결과를 우선하며 이 계획의 해당 항목을 갱신한다.

**현재 작업 대상은 [SCRUM-169](https://dodamdodam.atlassian.net/browse/SCRUM-169)의 가로 온보딩과 마이크 안내다.** SCRUM-163의 공통 UI와 SCRUM-164의 초기 화면 조합 검증은 각각 [PR #39](https://github.com/DodamDodam-Capstone/frontend/pull/39)와 [PR #40](https://github.com/DodamDodam-Capstone/frontend/pull/40)에서 development에 병합됐다.

- [x] 3단계에서 `expo-dev-client`를 설치하고 `npx expo run:android`로 Pixel Tablet(Android API 36), `npx expo run:ios --device 979FC60C-8633-430F-AB66-D324B8D31355`로 iPad Pro 11형(iOS 26.5)의 development build를 컴파일·설치·실행했다. 두 태블릿에서 가로 첫 화면과 재실행을 확인했다. 이 기기 ID는 해당 Mac의 시뮬레이터 식별자다. 이는 로컬 빌드 증거이며 CI 빌드나 실기기·실서버 검증 증거는 아니다. 최종 공유용 재현 명령·결과는 5단계 README·PR 검증란에 남긴다.
- [x] 4단계에서 `git status --short --branch`와 159·부모 121의 최신 AC를 대조했다. SDK 57용 Jest 29 계열·RNTL·renderer의 peer 관계와 실제 최소 테스트를 확인하고, `package.json`·lockfile에 `lint`·`typecheck`·`test` 스크립트를 구성했다. ESLint가 루트 앱·진입점·테스트 파일을 검사하는지도 확인했다. 별도 Jest setup 파일은 필요하지 않았다.
- [x] 4단계 의존성 변경 후 `npm ci`, `npx expo install --check`, `npm run lint`, `npm run typecheck`, `CI=true npm run test`를 로컬에서 다시 실행했다. 3단계의 설치·TypeScript 검사 결과를 새 lockfile의 통과 증거로 재사용하지 않았다. 테스트 0개는 종료 코드 1로 실패하며, 공통 `build` 스크립트가 없는 이유를 아래에 기록했다.
- [x] 5단계에서 `.github/workflows/ci.yml`과 README를 맞췄다. 필수 파일·스크립트 누락, 테스트 0개, Android/iOS JS export 또는 네이티브 빌드 실패가 `frontend-quality`를 실패시키도록 구성했다. 로컬 설치·JS 검사·양 플랫폼 export와 CI 결과 집계 실패 사례를 실행했다. 당시 원격 CI는 미검증이었다.
- [x] 6단계에서 SCRUM-159 파일만 커밋·PR에 올렸고, 커밋 `8b38209`의 JS·Android·iOS job, 최종 `frontend-quality`, 제목·Jira 키 검사를 확인했다. 첫 온라인 Expo 실패는 패치 갱신으로 해결했고 요구 검사를 낮추지 않았다.
- [x] 159의 최신 필수 CI·GPT 리뷰·화면 증빙·대화 해결 후 PR #29를 squash 병합했고 Jira MERGED·완료를 확인했다.
- [x] 160의 환경/경로 구현과 PR #30 병합을 확인했다. 161에서 모드 구현·해당 테스트를 작성했고 설치·양 플랫폼 번들·네이티브 빌드·태블릿 실행을 로컬에서 재현했다. 이후 부모 선행에 따라 아래 기능별 표를 한 Subtask씩 따른다.

### SCRUM-169 1단계 — 온보딩 시안과 정적 에셋 · 2026-11-19 KST

[SCRUM-169](https://dodamdodam.atlassian.net/browse/SCRUM-169)는 고영준 담당으로 진행 중이며 필수 선행 122·123은 완료됐다. 작업 브랜치는 `feature/SCRUM-169-onboarding-microphone-guide`, 출발점은 원격 development `0b3a5a899dc2443b230857c4be670f84af7657e0`이다.

| P0 프레임 | 확인한 문구와 상태 | 사용할 에셋 |
| --- | --- | --- |
| [온보딩 1](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1882) | 아이의 하루를 들어주는 마음 친구, 도담이 | 방 배경, 인사하는 두 캐릭터와 말풍선, 오른쪽의 생각하는 여아와 팔을 편 남아 |
| [온보딩 2](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1762) | 다양한 놀이를 즐기고 새로운 것을 배우며 성장해요 | 왼쪽 공통 장면, 사진 보여주기·캐릭터 꾸미기·같이 놀기 소품과 각각의 흰 외곽선 |
| [온보딩 3](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1805) | 오늘 하루 아이가 어땠는지, 아이의 마음을 알려드려요 | 왼쪽 공통 장면, 예시 리포트의 아바타·표정·요일별 감정 표시. 수치와 설명은 시안의 예시 텍스트 |
| [권한 설정 안내](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1909) · [마이크 안내](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1978) | 권한 설정 시작하기 / 다음에 할래요. 캐릭터에게 말을 걸 때 마이크를 사용해요. 대화 중에만 마이크가 켜져요. | 두 팔을 든 캐릭터와 말풍선, 카드용·안내용 마이크 벡터. P0에서 설정할 수 있는 권한은 마이크 하나 |

현재 P0에서 1·2장의 버튼 문구는 ‘다음’, 3장은 ‘시작하기’다. 프레임의 프로토타입에는 탭 전환이 등록되어 있지 않다. 사용자 지정 흐름에 따라 ‘다음’으로 한 장씩 이동하고 마지막 ‘시작하기’로 권한 안내에 진입한다. 스와이프와 페이지 표시 탭으로도 장을 선택할 수 있다. 권한 안내에서 건너뛰면 OS 요청 없이 완료한다. 사용자가 설정을 선택했을 때만 권한을 조회하고 요청 가능한 상태에서 시스템 팝업을 연다. 허용되면 완료하고, 거부·오류 시에는 결과를 안내하고 건너뛰기를 제공한다. iPad의 자체 설명은 ‘계속’ 하나로 시스템 선택에 연결한다. 실제 OS 권한과 화면 읽기 검증은 네이티브 연결 후 수행한다.

#### 원본 에셋과 표시 기준

- [온보딩 에셋](../assets/images/onboarding/)은 PNG 10개와 SVG 13개다. 배경 1개, 인물 6개, 소품 3개는 디자인 컨텍스트의 원본 PNG다. SVG에는 말풍선 1개, 소품 외곽선 3개, 리포트 도형 7개, 마이크 2개가 있다. 배경은 네 프레임, 인사 포즈는 세 프레임, 말풍선은 네 프레임에서 각각 동일한 원본임을 SHA-256으로 확인했다. 마이크는 두 프레임에서 색이 달라 카드 그룹 `835:1965`와 안내 그룹 `835:1986`을 각각 내보냈다.
- Figma 가로 캔버스는 1280×800이다. 방 원본은 2143×1080 RGB이며 표시 영역 안에서 너비 120.72%, 높이 99.93%, 왼쪽 −20.2%, 위 0.03%로 잘린다. 원본 샘플은 이 배치의 논리 픽셀당 약 1.35~1.39개다. 고밀도 2배 화면에서는 배경 확대가 필요하므로 최종 기기에서 질감을 확인한다.
- 인물과 소품은 1024×1024 또는 1254×1254 RGBA다. 왼쪽 인물은 약 395×394, 첫 장 오른쪽 인물은 330×329, 소품은 200×200에 표시한다. 인사하는 남아는 슬롯의 106.32%, 권한 안내의 남아는 103.97%로 확대해 자른다. 옷걸이 소품은 좌우 반전하고 장난감 상자는 109.37%로 확대해 왼쪽 −4.8%, 위 0에 둔다. 원본 9개 모두 바깥 테두리의 알파는 0이었다. 파일 자체의 투명 여백을 유지한다.
- PNG 디코딩, 알파, 원본과 저장본의 바이트 일치, SVG의 viewBox와 내부 참조를 확인했다. 온보딩 1·2와 권한 안내의 그림 레이어를 1280×800 및 2560×1600으로 정적 합성했다. P0 렌더와 대조해 손을 든 방향, 발끝, 배경 잘림, 소품 배치를 확인했다. 인물은 원본 방향 그대로 사용한다. SVG 13개는 2배 크기로 렌더해 외곽선과 채움을 확인했다. RN 화면·확대 글씨·기기 실행은 다음 단계에서 검증한다.

### SCRUM-169 2단계 — 개발 앱에서 가로 온보딩 확인 · 2026-11-19 KST

- 2단계 당시에는 개발 시작 화면의 **온보딩 확인**에서 제품용 `OnboardingFlow`를 연다. 세 장을 좌우로 쓸거나 페이지 표시를 눌러 이동한다. 어느 장에서든 **시작하기**로 마이크 사용 목적을 읽을 수 있다. **다음에 할래요**는 완료 콜백을 한 번 호출하고 개발 시작 화면으로 돌아간다.
- P0 방 배경과 캐릭터 원본을 사용하고 SVG 12개는 React Native가 화면 밀도에 맞게 선택할 수 있도록 1·2·3배 PNG로 변환했다. 말풍선, 놀이 이름과 보호자 리포트의 예시 수치는 글자 크기 설정을 따르는 텍스트다. 확대 시 놀이와 리포트가 세로로 재배치되고 오른쪽 패널은 스크롤할 수 있다.
- 마이크 권한 조회·요청과 허용·거부 후 처리는 3단계에 연결한다. 일반 앱의 시작 분기와 스플래시 재생은 SCRUM-170에서 연결한다.

#### 2단계 로컬 검증

- Node 24.20.0에서 `npm run lint`, `npm run typecheck`, `npm test -- --watchman=false`가 통과했다(34 suites, 750 tests). 추가한 5개는 실제 앱 진입·복귀, 각 장의 마이크 안내·완료 콜백 중복 방지, 가로 스크롤 위치에 따른 페이지 선택을 확인한다. 기존 CI의 `npm run test`가 두 테스트 파일을 모두 수집한다.
- `expo export --platform android`와 `--platform ios`를 각각 실행했다. 두 번들에 배경·인물·소품과 밀도별 PNG가 포함됐다. 배포 빌드에서는 개발용 진입 버튼을 숨긴다.
- Pixel Tablet 에뮬레이터(API 36, 가로 1280×800dp, host GPU)에서 기존 개발 APK의 SHA-256과 네이티브 입력 10개의 일치를 확인하고 현재 JS로 실행했다. 1→2장 스와이프, 페이지 표시를 눌러 3장 열기, 마이크 안내와 시작 화면 복귀를 확인했다. 글자 배율 2.0에서 첫 장의 오른쪽 패널을 세로로 밀어 **시작하기**를 누르고 안내에서 돌아왔다. 시안과 비교해 말풍선 여백을 수정하고 기본 배율에서 1장과 안내를 다시 확인했다.
- 글자 배율·회전·접근성 설정을 기존 값으로 복원하고 에뮬레이터와 Metro를 종료했다. iPad 실행과 양 OS 화면 읽기 검증은 후속 단계에 남아 있다.

### SCRUM-169 3단계 — 마이크 권한 조회·요청 · 2026-11-20 KST

3단계 당시에는 개발 시작 화면에서 **온보딩 확인 → 시작하기**로 들어갔다. 권한 안내를 열거나 **다음에 할래요**로 건너뛸 때는 권한 조회와 요청을 모두 생략한다. **권한 설정 시작하기**에서 처음으로 현재 상태를 조회한다. 거부 안내를 열어 둔 상태에서는 백그라운드에서 앱으로 돌아올 때 권한 상태를 다시 읽는다. 실제 앱 시작 분기와 연결할 때는 같은 완료 콜백을 사용한다.

| OS 상태 또는 조작 | 앱에서 보이는 결과 |
| --- | --- |
| 이미 허용 | 시스템 창을 열지 않고 완료한다. |
| 요청 가능 | P0 마이크 설명을 표시한다. Android에서 **취소**하면 안내로 돌아가고 **허용**하면 시스템 선택으로 이어진다. iPad에서는 **계속**으로 설명창을 닫은 뒤 시스템 선택을 연다. |
| 시스템에서 허용 | 한 번 완료한다. 화면을 떠난 뒤 도착한 결과는 반영하지 않는다. |
| 다시 물을 수 있는 거부 | 거부 안내와 **다음에 할래요**, **다시 시도**를 보여준다. 다시 시도하면 현재 권한부터 조회한다. |
| 시스템에서 다시 물을 수 없음 | 기기의 앱 설정에서 마이크를 켤 수 있다고 안내한다. 건너뛸 수 있다. |
| 거부 안내에서 설정을 다녀옴 | 이미 허용했으면 완료한다. 여전히 차단돼 있으면 설정 안내를 유지하고, 다시 요청할 수 있으면 **다시 시도**를 표시한다. 자동으로 OS 권한 창을 열지 않는다. |
| 권한 조회·요청 실패 | 오류 안내를 보여주고 재시도 또는 건너뛰기를 제공한다. |

권한 함수는 Expo SDK 57 호환 `expo-audio` 57.0.5를 사용한다. 기존 `expo-asset` 57.0.21을 직접 의존성으로 명시해 Expo와 오디오 모듈이 같은 버전을 사용하도록 했다. Android에는 마이크 입력 권한을 추가하고, iOS에는 한국어 마이크 사용 목적을 등록했다. 백그라운드 녹음·재생은 끈다. 카메라·알림 요청이나 녹음·재생 API 호출은 이 흐름에 없다. [Expo SDK 57 Audio](https://docs.expo.dev/versions/v57.0.0/sdk/audio/) · [Apple 사전 권한 안내 지침](https://developer.apple.com/design/human-interface-guidelines/privacy/)

#### 3단계 로컬 검증

- 11월 20일 Android 가로 태블릿에서 안내 건너뛰기와 앱 설명 취소 시 시스템 창이 열리지 않는 것을 확인했다. 실제 마이크 권한 창에서 첫 거부 뒤에는 재시도·건너뛰기, 두 번째 거부 뒤에는 기기 설정 안내·건너뛰기가 표시됐다. 당시 최종 APK와 기존 개발 APK의 권한 선언 차이는 `RECORD_AUDIO` 한 개였다. 미디어 라이브러리가 추가하는 `MODIFY_AUDIO_SETTINGS`와 `WAKE_LOCK`은 앱 설정에서 제외한다.
- 11월 21일 Android API 36 가로 태블릿에서 현재 소스로 새로 빌드한 ARM64 개발 APK(SHA-256 `66b3faab876b57f122c8b7dfea77379e652c3fba65f0126ba9854b458fffa08e`)를 설치했다. **앱 사용 중 허용**을 눌렀을 때 OS 권한이 미허용에서 허용으로 바뀌고 시작 화면으로 돌아왔다. 재진입해 **권한 설정 시작하기**를 누르자 추가 팝업 없이 완료했고 권한은 허용 상태였다. 에뮬레이터와 Metro는 검증 후 종료했다.
- Node 24.20.0과 npm 11.19.0에서 현재 작업 파일을 별도 경로에 복사해 `npm ci --offline`으로 설치했다. Expo 온라인 버전 호환성 검사, lint, typecheck, 전체 Jest(36 suites/769 tests), 환경 주입 14개, 워크플로 테스트 7개, Android·iOS 프로덕션 JS export가 통과했다. 두 개의 신규 권한 테스트 파일은 기존 CI의 `npm run test`가 실행하는 전체 목록에 포함된다.
- Xcode 27.2에서 `ExpoAudio`를 포함한 arm64 개발 앱을 새로 빌드했다. 앱의 Info.plist에서 한국어 마이크 사용 목적과 iPad 가로 양방향을 확인했다. 카메라 사용 목적과 배경 오디오 모드는 없었다.
- iPadOS 26.5 가로 iPad Pro 시뮬레이터에서 XCTest 2개가 통과했다. 최초 건너뛰기, 앱 설명의 **계속** 후 실제 시스템 창에서 **허용 안 함** 선택, 기기 설정 안내와 건너뛰기 복귀를 확인했다. 마이크 권한을 초기화한 다음 시스템 창에서 **허용**을 눌러 완료했고, 재진입 시 추가 설명창·시스템 창 없이 시작 화면으로 돌아왔다.
- **수정 전 iPadOS 27.2 시작 실패.** 커밋 `728c556`의 동일한 개발 앱은 27.2에서 JS를 불러오기 전에 종료됐다. 단독 실행을 포함한 세 번 모두 UIKit이 `UIScene` 생명주기 설정을 요구했다. 최종 앱에 `UIApplicationSceneManifest`가 없었고 시작 코드는 Expo 57.0.33의 기본 AppDelegate와 일치했다. 이 빌드로 27.2의 마이크 권한을 시험할 수 없었다. 당시 로그와 캡처는 `build/scrum-169-stage3/`에 보관했다.

#### iPadOS 27.2 시작 호환성

- Expo 57.0.33에서 공식 `expo-build-properties` 57.0.23의 `ios.enableSceneSupport`를 켰다. 깨끗한 iOS prebuild에서 Expo의 scene delegate가 등록되고 AppDelegate의 기존 React Native 직접 시작 코드가 제거되는 것을 확인했다. CI는 Xcode 26.6의 시뮬레이터용 앱 컴파일까지 수행한다. [Expo SDK 57 설정](https://docs.expo.dev/versions/v57.0.0/sdk/build-properties/#pluginconfigtypeios)
- Xcode 27.2에서 arm64 Debug 앱을 빌드했다. 27.2와 26.5에 설치한 앱의 `app.debug.dylib` SHA-256(`ef60e251de2a2c4328f5dff07726f1a36c359eedb86ce022ec123ee1f9a91113`)과 최종 scene 설정이 일치했다. 최종 앱에는 한국어 마이크 사용 목적과 iPad 가로 양방향이 있고, 카메라 사용 목적과 배경 오디오 모드는 없었다.
- 가로 iPad Pro 11형(M5)에서 27.2를 먼저 시험하고 종료한 뒤 26.5에서 같은 시험을 수행했다. **iPadOS 27.2와 26.5 각각 XCTest 3개, 합계 6개 통과.** 개발 앱 최초 실행 시 Expo 런처에서 Metro 프로젝트를 연결했다. 이후 앱을 종료하고 URL 없이 실행해 도담도담 첫 화면을 확인했고, 홈에서 돌아와 **온보딩 확인**을 눌렀다. 실제 권한창에서 거부한 뒤 설정 안내와 건너뛰기, 허용한 뒤 재진입 시 시스템 창 없이 완료하는 흐름도 통과했다. 첫 복귀 시험에서는 Expo 개발 메뉴가 버튼을 가렸다. 해당 안내를 닫고 버튼을 실제로 눌러 최종 결과를 확인했다.
- 두 시뮬레이터를 순서대로 종료하고 기존 기기 24개의 실행 상태가 작업 전과 일치하는지 확인했다. 27.2는 전체 화면 고정과 지원 방향에 관한 향후 호환성 경고를 남겼다. 이번 결과는 현재 가로 시뮬레이터용 개발 빌드에서 확인한 동작이다.
- Android는 수정 전후 같은 Expo 템플릿으로 prebuild한 파일 57개가 모두 동일했다. 이번 수정의 로컬 검사는 lint, typecheck, Jest 36 suites/769 tests, 환경 주입 14개, 워크플로 7개가 통과했다. 실행 로그·XCTest 결과·캡처는 `build/scrum-169-scene/`에 보관했다.

#### 거부 안내에서 기기 설정 복귀와 페이지 표시 대비 · 2026-11-22 KST

- 거부 안내를 유지한 채 앱으로 돌아오면 권한을 조회한다. 다시 백그라운드로 가거나 건너뛴 뒤 도착한 이전 조회 결과는 폐기한다. 첫 안내와 시스템 창이 닫힐 때 발생하는 일시 비활성 전환에서는 추가 조회하지 않는다.
- 온보딩 페이지 표시의 기존 채움과 선택 길이를 유지하고 1.5dp 윤곽을 추가했다. 윤곽(`#534536`)과 패널(`#FDF8F2`) 대비는 8.75:1이다. 이전 채움과 패널의 대비는 선택 1.90:1, 미선택 1.77:1이었다.
- Android API 36 가로 Pixel Tablet에서 기존 개발 APK와 수정한 JS를 사용했다. 실제 시스템 권한창에서 두 번 거부한 뒤 기기 설정을 열고 값을 유지해 복귀하면 차단 안내가 남았다. 다시 설정에서 **앱 사용 중에만 허용**을 선택하고 복귀하면 추가 권한창 없이 개발 시작 화면이 열렸다. 1장에서 2장으로 이동했을 때 선택 상태와 두 표시의 윤곽색을 캡처에서 확인했다.
- iPadOS 27.2 가로 시뮬레이터에 이전 scene 수정 빌드와 새 JS를 연결했다. 설정을 바꾸지 않고 돌아오면 같은 프로세스에서 차단 안내와 건너뛰기가 유지됐다. 설정 앱에서 마이크를 켰을 때는 iPadOS 권한 서비스(TCC)가 기존 프로세스를 종료했다. 복귀 시 새 프로세스에서 첫 화면이 열렸고, 온보딩에 다시 들어가 **권한 설정 시작하기**를 눌러도 추가 권한창 없이 완료했다. 세 페이지에서 선택 상태와 윤곽을 각각 확인했다.
- lint·typecheck와 전체 Jest 36 suites/775 tests가 통과했다. 권한 복귀와 윤곽 대비 회귀 테스트는 기존 CI의 `npm run test`가 실행하는 테스트 파일에 포함된다. 기기 결과와 캡처는 `build/scrum-169-followup/`에 보관했다.

### SCRUM-169 4단계 — P0 수정 전 가로 태블릿 검증 · 2026-11-22 KST

- 위 표의 P0 원본 다섯 프레임을 개발 앱 캡처와 대조했다. 온보딩 제목·본문과 시작 버튼, 두 캐릭터의 포즈, 사진·꾸미기·놀이 소품, 리포트의 18분·2시간 48분·8개·긍정 88% 및 요일별 표정을 확인했다. Android와 iPad의 화면 비율에 맞춘 배경 자르기와 본문 배치를 함께 비교했다. `build/scrum-169-stage4/visual/`에 비교용 캡처를 모았다.
- [SCRUM-169의 완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-169)에 따라 권한 안내는 마이크 한 가지를 다룬다. 앱의 사전 설명에서 Android의 **취소**는 안내로 돌아가고 **허용**은 시스템 창을 연다. iPad는 **계속**으로 시스템 창을 연다. 온보딩이 사용하는 오디오 API는 마이크 권한 조회·요청 두 가지다. 개발 앱의 온보딩 완료 콜백과 일반 앱 시작 분기의 연결은 SCRUM-170에서 검증한다.
- Android API 36 가로 Pixel Tablet 에뮬레이터에서 3단계 APK와 `f9d839a`의 JS를 사용했다. 세 장을 양방향으로 넘기거나 각 점을 눌렀을 때 현재 제목과 선택 상태가 일치했다. 글자 배율 2.0에서 세 장 모두 세로 스크롤로 **시작하기** 버튼 전체에 접근했고, 사전 설명 취소와 건너뛰기도 동작했다.
- TalkBack 16을 켜고 쓸기와 두 번 탭으로 세 장의 제목, 선택한 점, 활동 이름과 리포트의 요일별 상태를 탐색했다. 사전 설명을 열었을 때 첫 포커스는 두 번 중 한 번은 본문, 한 번은 제목이었다. 두 번 모두 제목·본문·취소·허용에 접근했고 배경 버튼으로 빠지지 않았다. 취소하면 호출 버튼으로 돌아왔고, 허용하면 실제 Android 시스템 창에서 마이크 권한을 선택할 수 있었다. 영어 음성 엔진에서 한국어 발음은 확인하지 못했다. 포커스와 설정 원복 기록은 `build/scrum-169-stage4/android/`에 있다.
- Node 24.20.0·npm 11.19.0에서 잠금 파일로 설치한 뒤 lint, typecheck, Jest 36 suites/775 tests, 환경 주입 14개, 워크플로 테스트 7개와 Expo 의존성 호환 검사를 통과했다. Android와 iOS 프로덕션 JS export를 각각 실행해 Hermes 번들과 에셋 52개씩을 확인했다. 기존 `frontend-quality`는 전체 Jest를 실행한다. 태블릿에서 수행한 터치·화면 읽기 검증은 로컬 결과다.

- iPadOS 27.2의 기본 글씨 시험은 첫 장을 캡처한 뒤 첫 스와이프에서 2장 제목을 찾지 못한 시점에 중단했다. 이번 4단계에서는 해당 iPad의 확대 글씨와 VoiceOver를 실행하지 않았다.

#### P0 원본 재대조와 온보딩 수정 · 2026-11-22 KST

- 버튼을 차례로 누르면 **다음 → 다음 → 시작하기 → 마이크 사용 안내**로 이어진다. 점이나 스와이프로 장을 바꿔도 같은 규칙을 적용한다. 온보딩의 녹색 버튼은 P0의 밝은 글씨(`#FFFDFA`)를 사용한다. 공통 기본 버튼은 이전에 승인한 진한 글씨를 사용한다.
- 페이지 표시의 채움은 초록 `#75CC3F`와 베이지 `#CDBBA7`이다. 기본 표시 전체 폭은 60dp이며 28×8·8×8 도형을 테두리 없이 8dp 간격으로 배치한다. 버튼 높이는 48dp다. 1·3장에서 가운데 점이 차지하는 기본 터치 폭은 24dp이고, 양 끝에는 바깥쪽 터치 여백을 더했다. 글자 배율이 1.3을 넘으면 세 점 모두 44×48dp 이상의 터치 영역을 사용한다.
- 1280×800 좌표에 맞춰 캐릭터와 패널을 같은 배율로 배치한다. 방은 화면을 채우고 캐릭터의 발 위치는 러그에 고정한다. 리포트의 보조 글씨는 `#A18971`, 통계 값은 검정, 주간 제목은 `#7A6A55`다. P0의 감정 요약 높이와 통계·요일 간격을 반영하고 확대 글씨에서는 내용에 맞춰 늘린다.
- `build/scrum-169-stage4/visual/`의 세 장 비교 이미지는 수정 전 캡처다. 수정 후 가로 기기의 스와이프, 터치 위치, 확대 글씨와 화면 읽기, 실제 렌더와 P0의 시각 대조는 기기 검증을 재개할 때 확인한다.
- Node 24.20.0·npm 11.19.0에서 잠금 파일로 설치한 뒤 lint, typecheck, 전체 Jest 38 suites/779 tests, 환경 주입 14개가 통과했다. Android·iOS 프로덕션 JS export에서 각각 Hermes 번들과 에셋 52개의 존재를 확인했다. 개발 앱 진입 테스트와 온보딩 회귀 테스트는 기존 CI의 전체 Jest에서 수집한다. 수정 후 로컬 실행 로그는 `build/scrum-169-p0/`에 있다.

#### 오른쪽 카드와 페이지 표시 전환

- 온보딩 세 장은 방·인사 캐릭터·말풍선·카드 틀·하단 버튼을 하나씩 공유한다. 카드 본문과 그림은 네이티브 가로 스크롤로 이동하고, 확대 글씨에서는 각 장의 본문을 세로로 읽을 수 있다. 3장의 **시작하기**로 넘어간 마이크 안내는 별도 화면 상태다.
- 페이지 표시는 카드의 실제 가로 스크롤 위치를 읽어 움직인다. 기본 배율에서 둥근 양 끝이 유지된 채 폭이 28dp에서 중간 36dp까지 늘었다가 도착하면 다시 28dp가 된다. 역방향 드래그에서도 같은 경로를 되짚는다. 시스템의 동작 줄이기가 켜지면 버튼과 점 선택은 즉시 이동한다.
- 회귀 검사는 고정 장면이 한 번만 그려지는지, 중간에 손을 되돌려도 선택 장이 유지되는지, 점을 연속으로 눌러도 마지막 요청이 반영되는지, 왼쪽 가로 제스처가 세로 스크롤과 분리되는지, 각 장과 전환 중간의 초록 표시 위치·형상이 맞는지 확인한다.
- 2026-11-22 가로 iPad Pro 11형 시뮬레이터(iPadOS 27.2)에서 다음 버튼, 오른쪽 카드의 양방향 스와이프, 1장과 3장 사이의 점 선택, 왼쪽 장면에서의 스와이프를 확인했다. 캡처 여섯 장에서 왼쪽 장면의 픽셀이 일치했고, 세 장의 하단 버튼 위치와 크기도 같았다. 녹화 중간 프레임에서 초록 표시가 늘어났다가 도착하면서 줄어드는 모습을 확인했다.
- 같은 소스로 lint, typecheck, Jest 40개 스위트·793개 테스트, 공개 환경 설정 주입 14개, iOS·Android export가 통과했다. 두 export에 각 번들과 에셋 52개가 포함됐다. 이번 전환의 Android 기기 동작은 미확인이다. iPad 영상과 XCTest 결과는 로컬 `build/scrum-169-motion/ios/`에 있다.

#### 권한 안내로 들어갈 때의 캐릭터 자세

- 3장의 **시작하기**를 누르면 안내 문구와 버튼을 바로 표시한다. 두 캐릭터의 다음 자세를 미리 읽어 두고, 두 이미지가 모두 준비되면 220ms 동안 인사 자세에서 두 팔을 든 자세로 바꾼다. 캐릭터가 가장 높이 올라가는 순간에 두 포즈를 짧게 겹친다. 동작 줄이기가 켜져 있거나 전환 도중 켜지면 준비된 최종 자세를 바로 표시한다.
- 가로 iPad Pro 11형 시뮬레이터(iPadOS 27.2)에서 3장의 **시작하기**로 권한 안내를 열고, **다음에 할래요**로 개발 시작 화면에 돌아왔다. **온보딩 확인**을 다시 눌러 첫 장을 열었다. 녹화 중간 프레임에서 두 캐릭터가 올라갔다가 새 자세로 내려오는 동작을 확인했다. 영상은 로컬 `build/scrum-169-pose/ios/character-pose-preview.mp4`에 있다.
- 두 캐릭터의 가로 위치를 방의 같은 좌표에서 계산한다. 보정 후 인사 자세 영역(1,070×830픽셀)은 전환을 추가하기 전 캡처 및 첫 장을 다시 연 캡처와 픽셀 단위로 일치했다.
- 이미지 준비와 동작 줄이기 회귀 테스트 3개를 포함해 Jest 41개 스위트·796개 테스트, lint, typecheck, iOS·Android export가 통과했다. 이번 자세 전환의 기기 검증 범위는 iPad 시뮬레이터다.

#### 최종 4단계 회귀 검증 · 2026-11-22 KST

- 기존 개발 빌드에 `3adf02d315b05b1fc025974a5b7ed3cf1e598792`의 JavaScript를 연결해 검증을 재개했다. 이 소스에서 앞서 Jest 41개 스위트·796개 테스트, lint, typecheck, iOS·Android export가 통과했다.
- 가로 iPad Pro 11형(iPadOS 27.2)에서 기본 이동과 마이크 시스템 권한창 진입, 최대 접근성 글씨, 동작 줄이기에 대한 XCTest 3개가 통과했다. 최대 글씨에서 각 장의 카드 본문 끝과 하단 버튼까지 접근했고, 리포트의 마지막 요일과 권한 안내의 두 버튼을 확인했다. 동작 줄이기가 켜진 상태의 녹화에는 두 자세 사이의 중간 프레임이 잡히지 않았다.
- VoiceOver에서 2장 제목·본문·선택된 점·**다음**으로 초점이 이동했다. 사용자는 **다음** 음성이 들리고 활성화하면 3장으로 넘어가는 것을 직접 확인했다. 각 장의 접근성 트리에서 해당 장 제목과 선택 상태를 확인했다. iPad의 글자 크기, 동작 줄이기, VoiceOver, 키보드 캡처 및 도담도담 마이크 권한을 복원한 뒤 시뮬레이터를 종료했다.
- Figma P0 화면 다섯 장을 iPad 캡처와 대조했다. iPad의 온보딩 1~3장 사이에서 왼쪽 장면은 픽셀 단위로 일치했다. P0와 iPad의 화면 비율 차이로 방이 잘리는 범위가 다르고, P0와 같은 너비로 비교했을 때 버튼과 점 표시의 세로 위치 차이는 각각 약 3px, 5px였다. 색과 2·3장의 그림·문구·리포트 값은 일치했다. 마이크 안내는 Jira 범위에 따라 마이크 카드만 표시하고 iPad 사전 설명은 **계속**을 제공한다. 최대 글씨에서 말풍선이 캐릭터 얼굴 일부를 가렸고, 텍스트와 필수 버튼은 읽고 조작할 수 있었다.
- Android API 36 가로 Pixel Tablet의 기본 캡처도 P0와 대조했다. 세 장 사이에서 왼쪽 장면이 픽셀 단위로 일치했고, 세 장의 문구·선택 표시·놀이 그림·리포트 값이 보였다. 사전 설명의 P0 본문과 **취소**·**허용**을 확인했다. 추가 안내 문장의 마지막 ‘요.’가 별도 줄로 내려가며 전체 문장과 버튼은 표시됐다. 화면 대조·XCTest·기기 기록은 로컬 `build/scrum-169-stage4-final/`에 있다.
- 같은 Android에서 **다음**, 양쪽 영역의 양방향 스와이프, 캐릭터 자세 전환, 사전 설명의 취소, 시스템 마이크 창 진입과 건너뛰기를 확인했다. 글자 배율 2.0에서 세 장의 세로 본문과 하단 버튼에 접근했고, 각 점의 터치 영역은 44×48dp였다. 기본 글씨에서 가운데 점 선택 결과가 3장으로 나타난 사례 한 건이 있었으나, 독립 터치 다섯 번과 3→1→2 순서 재실행 두 번은 모두 선택한 장에 도착했다.
- TalkBack 16에서는 1장 제목에서 본문을 지난 직후 다음 항목을 탐색하는 제스처가 가로 페이저를 2장으로 움직이는 것을 재현했다. Android에서 화면 읽기가 활성화되면 선택한 장의 세로 본문만 표시하고, 페이지 점과 **다음**을 통해 명시적으로 이동하도록 고쳤다. 화면 읽기를 끄면 선택된 장의 가로 위치를 복원한다.
- 보완 소스로 새 Metro 세션과 같은 가로 Android 개발 앱을 사용했다. 실제 TalkBack 한 손가락 쓸기로 세 장의 본문과 선택 점·버튼을 순회했다. **다음**을 이중 탭하면 다음 장이 열렸고 초점은 버튼에 유지됐다. 새 제목에도 순회로 접근할 수 있었다. 점 선택, 3장의 **시작하기**, 권한 안내의 두 조작, 건너뛰기도 확인했다. 앱을 켠 채 TalkBack을 껐을 때 2장이 유지됐고 양방향 스와이프를 다시 쓸 수 있었다. TalkBack의 한국어 발화는 청취하지 않았다. 검증용 별도 기기에서 설정과 권한을 복원한 뒤 Android 에뮬레이터와 Metro를 종료했다.
- Android 종료 뒤 보완 소스를 가로 iPad에서 다시 열어 3번 점 선택, **시작하기**, 권한 안내의 **다음에 할래요**, 첫 장으로 다시 들어가기를 XCTest 1개로 확인했다. 검사 후 iPad와 Metro를 종료했다.
- 보완 소스에서 Jest 41개 스위트·799개 테스트, lint, typecheck, 공개 환경 설정 주입 14개, iOS·Android export가 통과했다. Android TalkBack의 현재 본문·수동 이동·설정 전환과 iPad VoiceOver 대조를 기존 CI가 실행하는 온보딩 테스트 파일에 추가했다.

### SCRUM-164 초기 화면 조합 검증 기준 — 2026-11-19 KST

- 선행 121·162·163의 Jira 완료와 원격 development `c0bf707c5beb258edc5ae8d47044fe1c973e02ba`를 확인했다. 이 커밋에서 로컬 `feature/SCRUM-164-ui-composition`을 분기했다. [164 AC2](https://dodamdodam.atlassian.net/browse/SCRUM-164)와 [부모 122 AC3](https://dodamdodam.atlassian.net/browse/SCRUM-122)에 아동용 가로 태블릿의 터치·화면 키보드·입력 라벨/포커스·확대 글씨·화면 읽기를 명시했다. 외장 키보드와 Full Keyboard Access는 완료 범위에서 제외했다.
- [P0 로그인 835:2005](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2005) 1280×800 프레임에서 중앙 입력·버튼 그룹 폭은 596, 입력 높이는 각각 60, 버튼 높이는 약 60이다. 입력끼리와 버튼끼리의 간격은 약 16이며 두 번째 입력 끝에서 첫 버튼까지 약 81이다. 일반 앱 시작 표시, 서체·색상·로고 예제, 공통 UI 조합은 각각 실행해 대조한다. 공통 UI 예제에서 기존 입력과 버튼을 같은 폭으로 정렬하고 초기 그룹의 순서·간격을 비교한다. 도움말·상태 검사용 조작은 그룹 아래에 둔다. 로그인 기능·전체 화면·캐릭터·스플래시 재생은 후속 범위다.
- [P0 이메일 모달 835:2943](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2943) 기준 최대 폭 516, 모서리 40, 닫기 44를 대조한다. 모달 높이는 화면 키보드와 확대 글씨에서 본문·확인에 스크롤로 접근할 수 있도록 유동적으로 유지한다. 기본 버튼 글씨는 163에서 승인한 대비 개선 색상 `#1F1103`을 적용한다.

| 흐름 | 기대 결과 |
| --- | --- |
| 일반 | 보이는 라벨과 접근성 이름이 연결된다. 화면 키보드의 ‘다음’은 시험 비밀번호로 이동한다. 입력 모달이 열리면 내부 입력으로 이동하고 닫으면 편집 가능한 시험 입력으로 복귀한다. |
| 로딩 | 길이가 가변인 상태 메시지가 보인다. 시험 입력은 비활성이며 모달이 닫혀도 해당 입력에 포커스를 주거나 화면 키보드를 열지 않는다. |
| 오류 | 긴 메시지와 재시도에 접근할 수 있다. 시험 입력은 다시 편집 가능하며 값과 모달 닫기 후 복귀가 유지된다. 재시도는 누른 횟수만큼 실행된다. |
| 확대·화면 읽기 | 가로 기본·확대 조건에서 입력과 버튼이 잘리지 않고 필요 시 스크롤로 조작한다. TalkBack·VoiceOver에서 라벨과 순서를 확인하고 모달 배경으로 읽기 포커스가 빠지지 않는지 확인한다. |

- 기존 컴포넌트 테스트와 CI를 재사용한다. 예제의 상태별 입력 복귀 분기를 RNTL에서 확인하고 lint·typecheck·전체 Jest·양 OS export를 실행한다. Android host GPU부터 한 대씩 실행하고 종료·설정 원복 후 iPad를 실행한다. 설치 앱과 현재 native 입력의 동등성이 확인되면 기존 개발 앱으로 새 JS를 실행하며 새 native 빌드와 구분한다. 최종 단계에서는 실제 실행 근거를 기록하고 커밋된 diff를 Astra로 검토한다.

#### SCRUM-164 로컬 실행 결과

기기에서 검증한 JS 변경 커밋은 `49b600f1e131fdaf9230047df21955617f25d420`이다. 가로 기기에서 일반 앱의 로고와 설명, 디자인 예제의 140·280·332dp 로고, 나눔스퀘어라운드 세 굵기 등록과 색상판을 확인했다. 공통 UI 예제는 Android 1280×800dp에서 입력과 버튼이 각각 폭 596·높이 60, 입력·버튼 내부 간격 16, 두 번째 입력과 기본 버튼 사이 81dp로 표시됐다. iPad 1210×834pt에서도 중앙 정렬과 같은 그룹 순서를 확인했다. 위·아래 위치는 개발 예제의 제목·상태 표시와 기기 여백에 따라 달라진다.

| 검증 항목 | Android API 36 · Pixel Tablet | iPadOS 27.2 · iPad Pro 11형 M5 |
| --- | --- | --- |
| 기본 터치와 화면 글쇠 | 기본·보조 버튼 각 한 번, Gboard 화면 글쇠 입력과 ‘다음’의 숨김 입력 이동 | 기본·보조 버튼 각 한 번, 한글 화면 글쇠 입력과 ‘다음’의 숨김 입력 이동 |
| 모달과 상태 전환 | 초기 입력 포커스, 화면 키보드 위의 확인으로 일반 입력 복귀, 로딩 닫힘 후 비활성·키보드 숨김, 오류에서 입력 복귀, 재시도 1회 | 화면 키보드 위에서 모달 본문·입력·확인 접근, 로딩 닫힘 후 값 보존·비활성·키보드 숨김, 오류 모달 닫힘 후 화면 글쇠로 기존 값에 이어 입력, 긴 오류와 재시도 1회 |
| 확대 글씨 | 설정 2.0에서 입력·버튼이 커지고 모달에서 화면 글쇠 표시와 확인 1회 닫힘. 이동 가능한 Gboard 플로팅 창이 일부 본문 위에 겹친다. | 기기 설정 단계 11에서 제목·본문이 줄바꿈되고 스크롤로 입력·확인까지 도달. 단계 9·11에서 키보드가 열린 채 본문을 밀면 이번 시뮬레이터 입력 경로에서는 키보드가 먼저 내려오고 확인에 접근할 수 있었다. 키보드를 계속 표시한 상태의 확대 스크롤은 미확인이다. |
| 화면 읽기 | TalkBack 서비스의 가상 터치로 시험 입력→시험 비밀번호 라벨/입력→기본·보조 버튼 초점 이동을 확인. 안내 모달의 제목·닫기·본문·확인 순회와 두 번 탭 닫힘을 확인했다. | VoiceOver 초점이 닫기→본문→확인 순으로 이동했다. 다음 초점은 Expo 개발 메뉴 아이콘이었고 앱 배경 버튼은 이 경로에 노출되지 않았다. 이번 자동 입력으로 VoiceOver 확인 동작이 실행되지 않아 터치로 닫았다. 동일 안내 모달의 화면 읽기 닫힘은 163 사용자 직접 시험에 기록돼 있다. |

- 포커스 상자와 접근성 이름·상태를 확인했다. 합성 음성 내용의 별도 녹음 검증은 미실행이다. iPad 기본 화면에서 실제 화면 글쇠는 터치했고, 최대 글씨 모달 닫힘 직후의 포커스는 현재 위치에 가상 문자를 넣어 확인했다.
- 변경 전 새 회귀 테스트가 로딩 중 `focus()` 호출 1회를 검출했다. 수정 후 관련 3 suites/20 tests, 전체 33 suites/744 tests, `npm run lint`, `npm run typecheck`, `npm run test:env` 14개, Android·iOS `expo export`가 통과했다. `.github/workflows/ci.yml`의 `js-quality`는 `npm run test`로 예제 테스트도 실행한다. 이번 원격 실행·PR은 대기다.
- 전 단계의 native 입력 10개 및 설치 앱 SHA를 대조했다. Android APK `bf897915…1226`, iOS 앱 실행파일 `87395a84…6b50`로 현재 JS를 실행했다. 새 네이티브 빌드, 실기기와 실제 BE 연동은 미실행이다. Android는 host GLES/Vulkan, iPad는 Simulator를 사용했다. 두 기기와 Metro를 순차 실행했고, 메모리 경고 구간에도 열 상태는 정상 범위였다. 글자 크기와 화면 읽기 설정을 원복했으며 두 기기의 종료와 검증 포트 반환을 확인했다.
- 로컬 증거는 `build/scrum-164-20261119/`에 저장했다. `android/03-composition.png`, `android/08-ime-next.xml`, `android/19-loading-close.ime.txt`, `android/30-large-keyboard.png`, `android/39-talkback-closed.png`, `ios/06-landscape-composition.png`, `ios/07-large-modal-scroll.png`, `ios/08-modal-with-screen-keyboard.png`, `ios/09-voiceover-confirm.png`, `ios/10-retry.png`를 검증 항목과 대조할 수 있다.
- 첫 Astra 리뷰에서 기기 예제의 일반 도움말이 빠진 점을 지적했다. 상단 그룹 간격을 유지하며 하단 비활성 입력에 도움말을 연결했다. 화면의 문구와 접근성 힌트를 자동 검사한 뒤 전체 JS 검사와 양 플랫폼 export를 다시 실행했다. 위 기기 캡처는 도움말 복원 전 실행이다.

#### SCRUM-164 iPad 후속 검증

- 글자 크기 단계 9에서 모달 본문을 밀었을 때 콘텐츠 위치가 그대로였고 키보드가 내려왔다. RN `ScrollView`의 `handled` 경로에서는 스크롤이 관찰되지 않은 터치의 종료가 입력 포커스를 해제할 수 있다. iOS 모달 본문에서 `keyboardShouldPersistTaps`를 `always`로 지정했다.
- 같은 iPadOS 27.2 가로 시뮬레이터와 기존 개발 앱에서 변경 전후를 순차 비교했다. 변경 후 단계 9와 11에서 모두 화면 키보드를 띄운 채 스크롤해 확인 버튼을 누르고 모달을 한 번에 닫았다. 최대 단계에서는 버튼 위쪽 모서리가 본문 영역에 일부 가려졌고 라벨 전체와 누를 수 있는 영역은 보였다. 새 JS 번들의 모달 설정도 대조했다.
- VoiceOver가 켜진 상태에서 확인 버튼의 초점 테두리와 접근성 요소 실행에 따른 닫힘을 확인했다. 사용자는 Control+Option+Space로 한 번에 닫혔다고 답했다. 직후 자동 화면 관찰에는 모달이 보여 동일 단축키 결과를 독립적으로 확인하지 못했다. 음성 녹음과 실기기 검증은 미실행이다.
- 변경 전 회귀 테스트는 `handled`를 감지해 실패했다. 변경 후 관련 17개, 전체 Jest 33 suites/745 tests, lint, typecheck, 양 플랫폼 Expo JS export가 통과했다. 글자 크기 3, VoiceOver 꺼짐, 키보드 캡처 꺼짐, 음량 0.6으로 복원한 뒤 기기와 Metro를 종료했다. 증거는 `build/scrum-164-20261119/ipad-follow-up-iunr_w1f/`의 `candidate/02-scale9-scroll-with-keyboard.png`, `candidate/03-scale11-scroll-with-keyboard.png`와 실행 로그에 있다.

### SCRUM-163 실행 계획·상태표 — 2026-11-16 KST

> 아래 원래 계획의 외장 키보드·일반 버튼 복귀 항목은 2026-11-17 20:58 KST 사용자 확정 범위로 대체됐다. 최신 실행 순서는 다음 절을 따른다. 나머지 기존 실행 결과는 역사적 증거로 보존한다.

- 11/16 확인 당시 부모122는 진행 중, 163 담당자는 고영준이며 Jira 상태는 해야 할 일이었다. 11/17 재조회에서는163이 진행 중(updated 18:07 KST)으로 바뀌어 있었다. 이번 로컬 작업에서 Jira를 변경하지 않았다. 121·123·162의 완료를 확인했다. 164의 전체 초기 화면 조합 검증, 125의 인증 동작, 129의 실제 서버 검증을 포함하지 않는다.
- 원래 checkout의 clean 상태와 `d73c3be`/원격 development `980dee5`의 동일 tree를 확인했다. 기존 clean development worktree를 `pull --ff-only` 후 원래 폴더에 `feature/SCRUM-163-common-ui`를 분기했다. 7개 타 worktree HEAD/index/diff/미커밋 내용 및159의 10개 보존 파일은 대조 결과 동일하다.
- 디자인은 [P0](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1761)의 실제 노드 기준이다. 원본과 엔지니어링 보완 상태를 구분한다. 새 UI 라이브러리·색상 체계·API 정책은 만들지 않는다.

| 컴포넌트·상태 | P0 근거 / 보완 | 표시·동작 / 검증 |
| --- | --- | --- |
| Button 기본·보조 | 로그인835:2010/2012, 온보딩835:1900 | 최소60dp, radius20, 20EB. primary 배경#75CC3F/글씨#1F1103은 대비 개선을 사용자가 승인한 변경(원본 글씨#FFFDFA와 구분). 누르기 콜백·이름 확인 |
| Button 누름·포커스·비활성·로딩 | 원본에 없는 상태는 기존 토큰으로 보완 | 누름 opacity, 진한 포커스 테두리, 비활성 배경border. disabled 또는 loading이면 콜백 차단; loading이면 이름 유지+busy+spinner. 부모가 상태를 갱신하기 전 API 중복 제출 방지는 호출자 책임 |
| TextField 기본·숨김 입력 | 835:2023/2025, 라벨835:2021/2022 | 최소60dp·radius20·border2·17R, 보이는15EB 라벨, controlled 값/콜백, secureTextEntry. 값 가공·저장·검증 없음 |
| TextField 포커스·도움말·오류·비활성 | 기존 토큰으로 보완 | 포커스 테두리3, 오류는 문구로도 구분. 오류가 도움말보다 우선하며 포커스 중 유지. disabled 편집/변경 차단 |
| Dialog 열림·닫힘·키보드 | 이메일 modal835:2943, close835:2946/2947 | maxWidth516·radius40, 유동 높이/스크롤. X/Android back 동일 콜백, 배경 터치 닫힘 없음. 입력 초기/복귀 포커스와 SR 제목 포커스를 구분해 검사 |
| LoadingIndicator·ErrorMessage | 별도 원본 상태 없음; 기존 토큰 사용 | spinner+호출자 문구, 오류 문구+명시적 재시도 콜백만. 네트워크/타이머/HTTP 분류/자동 재요청 없음 |
| CommonUiPreview | 개발용 예제, 제품 화면 아님 | 별도 Metro 진입점. 입력→수동 로딩→오류→명시적 재시도, 모달 열기/닫기, 긴 문구·큰 글씨·키보드 확인 |

| 단계 | 범위와 종료 증거 |
| --- | --- |
| 1 | 상태표·Button/TextField·RNTL·OS 기본 확인 후 커밋 |
| 2 | Dialog·초기/복귀 포커스·접근성 배경 분리·닫기·OS 확인 후 커밋 |
| 3 | LoadingIndicator/ErrorMessage·예제 연결·RNTL·양 OS 예제 번들/실행·문서·커밋 |
| 4 (미승인) | 최종 전체 회귀·export·필요 검사·Astra 리뷰, 남은 검증 정리 |

- 인터페이스 대조: 1의 Button(ref/disabled/loading)·TextField(ref/controlled)를 2의 Dialog actions/focus 및 3의 예제가 재사용한다. 업무 API와 연결하지 않으므로 인증 문맥·DTO 변경은 없다.
- 실행 조정: 첫 단계부터 native 기본 동작을 확인하려고 3단계의 분리 예제를 최소 상태로 먼저 만들고 2~3단계에서 확장한다. 일반 App/index에서는 import하지 않는다. 별도 임시 화면을 만들고 버리는 중복을 피한다.
- 기존 CI의 `npm test`는 인접 `*.test.tsx`를 실행한다. 예제 테스트는 registerRootComponent 진입점이 아닌 컴포넌트를 렌더한다. 일반앱 export만으로 예제 번들 통과를 주장하지 않는다.

### SCRUM-163 터치 태블릿 범위 변경·후속 실행 — 2026-11-17 20:58 KST

- 사용자 결정: 아동이 터치로 쓰는 가로형 태블릿 앱이며 외장 키보드가 필요하지 않다. 요청에 따라 Jira163 AC2를 수정하고 저장 결과를 재조회했다. Tab/Shift+Tab/Enter/Space 및 iPad Full Keyboard Access는 이번 지원·완료·차단 조건에서 제외한다. 이는 FKA 결함의 수정·검증 통과를 뜻하지 않는다. 부모122·후속164의 본문은 이번 요청에서 수정하지 않았다.
- 유지하는 기준: 버튼·입력·모달의 터치 조작, 입력 라벨과 입력 중 표시, 화면 키보드 위의 입력/본문/확인 접근, 필요한 입력 포커스, 확대 글씨와 화면 읽기. 일반 버튼의 외장 키보드 복귀와 관련 native pending 검사는 수행 대상에서 제외한다.
- 재개 기준선은 `061f11f`이며9개 checkout의 HEAD·index 항목·diff·미커밋 파일 해시가 직전 보존 기록과 동일하다. 사용자 지시대로 기존 작업 브랜치에서 진행하며 다른 Subtask·push·PR·병합·추가 Jira 변경으로 확대하지 않는다.
- 실행 순서: (1) 외장 키보드 전용 Android helper·JS 대기·ButtonHandle과 해당 예제를 최소 정리하고 입력/SR 경로를 보존한다. (2) 변경 회귀·lint·typecheck·전체 Jest 및 양 OS export를 실행하고 Android native 모듈 제거를 새 빌드에서 확인한다. iOS native 입력은 변화 여부를 대조한 뒤 재사용/재빌드를 결정한다. (3) Android와 iPad를 한 대씩 실행해 터치·화면 키보드·모달·화면 읽기를 확인하고 설정을 원복한다. (4) 실제 증거/미검증을 기록하고 단계 커밋·최종 Astra 로컬 리뷰를 진행한다.
- 기기 한 대와 Metro 한 개만 사용하며 기기 실행 중 native 빌드나 전체 테스트를 함께 실행하지 않는다. Android host GPU, iOS Metal 경로를 유지한다. CPU·스왑은 관찰하고 심각하거나 알 수 없는 메모리 압박·열 상태에서는 해당 실행을 중단한다. 과거 중단 정책을 현재 정책으로 되살리지 않는다.
- 중단된 iOS FKA 후보는 무시된 진단 JS와 임시 소스 복사본 준비까지만 존재하며 제품 native 코드·의존성·빌드에 적용하지 않았다. 화면 읽기 검증은 접근성 트리 노출, 실제 발화/이동, 사용자 확인을 구분한다.
- 코드 정리: 외장 키보드 전용 Android 모듈6개 파일과 JS helper/수명 관리·ButtonHandle을 제거했다. Button과 모달 닫기는 기존 Pressable의 터치·이름·상태를 유지한다. 입력 없는 모달은 버튼 입력 포커스를 강제로 옮기지 않고, TextInput 초기/복귀 포커스와 화면 읽기 제목 요청·배경 분리는 유지한다. 안내 모달 예제는 터치 열기·두 닫기 경로·열린 횟수를 재현한다.
- 검증: 새 모달 회귀는 이전 구현의 불필요한 버튼 focus 호출로 실패한 뒤 통과했다. 관련4 suites/24 tests, 전체 **33 suites/743 tests**, lint/typecheck와 양 OS 일반 앱 export가 통과했다. 삭제된 외장 키보드 전용 테스트2 suites는 새 AC 대상에서 제외한 코드와 함께 제거했으며 입력·터치·확대·기본 접근성 검사는 유지한다. 과거 ignored Android 진단 probe는 동일 SHA의 `.tsx.txt`로 보존해 TypeScript 입력에서 제외했다. 기존 CI의 전체 Jest가 변경 테스트를 실행한다.
- Android native 재빌드: 새 소스 복사본·기존 고정 의존성·JDK17·SDK36에서 prebuild 후 `:app:assembleDebug --no-daemon --console=plain --offline --max-workers=2 -Dorg.gradle.parallel=false` 성공(1분53초,316 tasks). APK SHA-256 `bf897915c78632b5c71f9c64ec55145aa49f2c5e8644cde3a7a203057ec51226`, DEX에 제거한 KeyboardFocus 없음, 복사 입력 파일 변경 없음. iOS native 입력10개와 Apple autolinking18개 모듈이 기존 입력과 같아 이전 앱을 재사용한다. 이번 새 iOS native 빌드는 없다. 이 빌드 시점에는 기기 실행·최종 리뷰가 다음 단계였으며, 후속 결과는 다음 절에 기록한다. 원격 CI와 구분한다.

### SCRUM-163 터치 범위 최종 기기 확인 — 2026-11-17 KST

- 제품 HEAD `767acba5e8007c412020c57b8980c36350523734`의 변경 영향인 입력 초기/복귀 포커스와 모달 화면 읽기에 한정해 재확인했다. 기존 일반 터치·확대·화면 키보드 검사를 모두 반복하지 않았다. 별도 `scripts/common-ui/preview.tsx` 예제의 결과이며 실제 인증 화면·실서버 연결 결과가 아니다.
- Android: 새 APK를 설치한 Pixel Tablet API36 가로·글자1.0에서 모달이 열리면 내부 TextInput이 `Focus163`을 받고 `focused=true`, 확인 터치로 닫힌 뒤 외부 시험 입력이 `Return163`을 받고 `focused=true`임을 확인했다. ADB 문자 주입은 입력 포커스의 증거이며 화면 키보드의 개별 글쇠 터치 증거로 확대하지 않는다. TalkBack16.0 서비스·자막을 켠 뒤 자동 ADB 입력이 읽기 제스처를 우회하는 한계를 확인했고, 사용자가 현재 안내 모달의 제목·닫기·본문·확인 읽기, 두 번 탭 닫기, 배경 앱 버튼으로 포커스가 빠지지 않음을 직접 확인했다.
- Android 종료: TalkBack·자막 OFF, 글자1.0·화면 키보드/회전 설정을 이전 값으로 원복했다. `touch-android-resume/result.json`과 `summary.json`은 설정 값 및 에뮬레이터·Metro 종료0·정리 오류0을 기록한다. host GPU로 실행했으며 관찰 표본의 메모리 압박1·열 nominal을 확인했다. GPU 사용률이나 전체 시스템 메모리 상한을 입증한 측정은 아니다.
- iPad: native 입력10개·Apple autolinking18개 모듈 동등성과 설치 실행파일 SHA-256 `87395a84c4023292812b173d071446b15feb376444497511a9fcca9fdd506b50`를 대조해 기존 앱을 재사용했다. iPadOS27.2 시뮬레이터·가로·글자3에서 모달 커서 표시 후 입력칸을 다시 선택하지 않은 현재 포커스 문자 입력으로 내부 `iPad163`을 확인했다. 확인으로 닫힌 뒤 native dismiss가 완료되고 외부 입력을 선택하지 않은 문자 입력으로 `Return163`을 확인했다. 닫기와 같은 호출에서 너무 일찍 삽입한 문자는 성공 증거에서 제외했다. 이 역시 화면 키보드의 개별 글쇠 시험과 구분한다. 사용자가 현재 안내 모달의 VoiceOver 제목·닫기·본문·확인 읽기, 화면 읽기 활성화로 닫기, 배경 앱 버튼으로 포커스가 빠지지 않음을 직접 확인했다. 자동 발화 검증이나 양 OS 전체 화면 읽기 회귀로 확대하지 않는다.
- iPad 종료: VoiceOver OFF·Capture Keyboard OFF·글자3·음량0.6을 관찰해 기록했다. 이번 실행에서는 자막 패널을 켜지 않았다. 감시기는 지정 iPad shutdown0·Metro 종료0·정리 오류0을 기록한다. iPad 실행 중 메모리 압박은 정상/경고(1/2), 열은 nominal이었고 스왑이 증가했다. 사용자 승인대로 경고와 스왑은 관찰했으며 기기 동시 실행·native 빌드는 하지 않았다. 감시기의 소유 RSS는 Metro 프로세스만 포함하므로 iOS 시뮬레이터 전체 메모리로 설명하지 않는다.
- 보존: 재개 전9개 checkout을 대조했고 root는 예상 HEAD767acba·clean, 나머지8개 HEAD·index·diff·미커밋 파일 내용과 기존 한국어 주석7개 파일이 동일하다. `preservation-resume.json`은 비교 범위와 제외한 ignored 파일을 명시한다.

### SCRUM-163 리뷰 후 보완 — 2026-11-17 KST

- `62c63c9`에서 시작했다. 별도 git worktree를 만들지 않고 기존 작업 브랜치를 사용한다. 시작 시 전체9개 checkout의 HEAD/index/diff와 미커밋 파일 해시를 무시된 `build/scrum-163-focus-20261117/preservation-before.json`에 보관했다.
- 1단계 재현: 공통 예제에 일반 버튼 호출자·입력 없는 모달·열린 횟수를 추가했다. 기존 입력 호출자와 분리해 X/확인 닫기 후 재실행을 RNTL로 검사했다(RED 1실패 → GREEN 예제3개, typecheck 통과). 이 검사는 OS 포커스 성공을 보장하지 않는다.
- 현재 tracked native 입력으로 분리된 소스 복사본에서 Android prebuild 및 JDK17 `:app:assembleDebug --no-daemon --console=plain`이 성공했다. 기존 원본 android/ios는 보존했다. 설치한 APK SHA-256은 `90e87d0c1bb572e28d0c3e479363d13d8fe096b9e33902b44942cd549c83ec4c`이며, Metro 예제는 위 JS 변경을 포함한다. 이전 AVD snapshot의 APK는 이번 증거에서 제외했다.
- Pixel Tablet API36 가로·font_scale1.0·화면읽기 꺼짐: 터치로 입력 없는 모달을 열면 닫기 버튼은 `focusable=true`, `focused=false`였다. Tab 후 닫기 `focused=true`, Enter로 닫은 뒤 일반 호출자 `focused=false`와 시험 입력 `focused=true`를 기록했다. `android-button-open/tab/closed.xml`은 각각 다른 조작 시점의 증거다.
- 후보 통과 조건: 현재 입력으로 만든 앱에서 호출자 복귀·기본 닫기 진입·Tab/Shift+Tab·Enter/Space 활성화1회·보이는 포커스·접근성 대상 중복 없음을 함께 확인한다. 실패/관찰 불가인 플랫폼은 새 host나 실험 flag를 무조건 추가하지 않고 원인·차단을 기록한다. TextInput 공개 focus 경로는 유지한다.
- 늦은 요청은 실행 전 차단하고 늦은 결과는 폐기한다. 이미 실행한 OS 포커스 이동의 취소를 보장하지 않는다. 창 준비 listener를 추가한다면 재열림/대상 변경/제거/비활성화/unmount/background 때 정리해 다음 앱 복귀까지 남지 않게 한다.
- 필수 기기 조합: 양 OS 기본 글씨의 버튼/입력 호출자와 닫기 경로, 확대 글씨의 긴 오류·모달 끝·입력/확인 접근, 변경한 비동기 경로의 재열림/제거/비활성화, Full Keyboard Access·VoiceOver·TalkBack 개별 검사. 터치 열기와 키보드 열기를 따로 기록한다.
- 실행 부하 제한(사용자 지시): 검증 기기1대와 필요한 Metro1개만 실행한다. 해당 기기 검증·설정 원복·종료를 확인한 뒤 다음 OS를 시작한다. 기기 검증 중 다른 네이티브 빌드나 전체 테스트를 함께 실행하지 않는다.
- 초기 iOS26.5 설정 화면만 보고 VoiceOver에 실기기가 필수라고 판단했던 안내를 정정한다. 사용자 지적 후 Xcode27.2 Device Hub의 VoiceOver 토글과 커서 이동을 직접 확인했다. [Xcode27 릴리스 노트](https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes)는 해당 토글 문제의 수정을 기록한다. 11/17 14:49 KST 재조회에서는 기존26.5 외에 iPadOS27.2 런타임도 이미 설치·사용 가능했다. 새 다운로드 없이27.2 시뮬레이터에서 VoiceOver·키보드 접근을 검증한다. 토글·트리·커서 이동만으로 발화·활성화·전체 순회를 통과 처리하지 않는다.
- 증빙은 위 무시된 build 경로에 코드/native 입력·앱 해시·환경·조작·기대/실제를 보관한다. 최종 수정 후 전체 Jest/lint/typecheck/export 및 변경 native 빌드를 실행하고, 마지막 커밋을 Astra로 재리뷰한다. 아직 전체 보완 완료가 아니다.

### SCRUM-163 Android 포커스 보완 구현·검증 — 2026-11-17 KST

- 후보 앱에서 기존 Pressable host를 유지한 채 공개 `requestFocusFromTouch/requestFocus`로 초기 닫기·호출 버튼 복귀, 실제 `focused=true`와 포커스 테두리, Tab/Shift+Tab, Enter/Space, 열린 횟수1→2를 확인했다. 별도의 접근성 button 중복은 없었다. 실험 flag·TV prop·숨은 TextInput·node_modules 수정·추가 외부 의존성은 도입하지 않았다.
- 본 모듈 `KeyboardFocus.requestFocus(tag)`는 main queue에서 연결/활성/표시/크기/창 상태를 확인하고 `focused`, `window-unfocused`, `unavailable`을 구분한다. native에는 pending listener나 반복 작업이 없다. 요청한 View 자체의 `isFocused`도 확인한다.
- Button은 명시적 `ButtonHandle`을 제공하며 내부 host ref를 소유한다. Dialog 닫기와 같은 helper를 재사용한다. TextInput 공개 `.focus()`는 유지한다. Android 복귀 대기는 Activity `focus`를 먼저 구독한 뒤 한 번 요청하고, 창 대기 결과와 관찰한 focus 이벤트가 둘 다 있을 때만 다시 요청한다. 응답 전 이벤트도 잃지 않으며 성공/거절/취소/background에서 구독을 정리한다.
- 재열림·현재 ref 변경·unmount·disabled/loading 이후에는 이전 대기가 재요청하지 않는다. 이미 native queue로 보낸 단일 요청을 취소했다고 주장하지 않는다. 모달 내부 초기 요청에는 Activity focus를 창 준비 신호로 사용하지 않는다.
- 추가 회귀에서 이전 iOS dismiss가 다시 열린 모달의 초기 대기를 취소하는 경로를 RED로 재현하고 visible guard로 보완했다. iOS 실제 키보드 복귀 성공을 뜻하지 않는다.
- 자동 검사: 새 helper/수명/Dialog 사례를 실패부터 확인한 뒤 통과시켰다. 전체 Jest **34 suites/751 tests**, lint/typecheck 통과. 양 OS 일반 앱 export 통과이며 공통 UI 예제 bundle/runtime과 구분한다. CI의 `npm run test`가 새 인접 테스트를 포함한다. CI 설정은 변경하지 않았고 원격 CI는 실행하지 않았다.
- 최종 Android native 빌드: 분리된 소스 복사본, JDK17·SDK36, `:app:assembleDebug --no-daemon --console=plain --offline`, 47초·336 tasks(304실행/32 up-to-date) 성공. APK SHA-256 `f7ed8b623e3c4e8f4b1c4a47bf8c7d89914d8ef2b288cfc90c2009f7f447f7c1`. generated 등록 목록/DEX에 KeyboardFocus가 있고 실험 DialogFocusProbe는 없다. 모듈6개 파일과 native 입력 해시를 원본과 대조했다.
- 위 최종 APK를 설치하고 잘못된/없는 tag, disabled, display:none 대상은 `unavailable`, 활성 대상은 실제 focus와 `focused`, 모달 뒤 호출자는 `window-unfocused`를 확인했다. 실제 공통 UI에서도 새 경로의 초기 닫기와 복귀를 확인했으며 최종 확대·화면 읽기 검증은 진행 중이다.
- Apple autolinking에는 KeyboardFocus가 없다. iOS native 소스/의존성/설정은 변경하지 않았고 새 iOS 빌드를 실행하지 않았다. 기존 앱 재사용은 동일 native 입력의 JS 회귀에만 해당한다. 실기기에서는 서명·설치가 별도로 필요하다.
- 환경 변경 이력: 초기에는 코드 서명 identity 0개와 Xcode26.6 GUI 호환성 오류를 확인했다. 이후 사용자 환경이 Xcode27.2(27B52)로 바뀌었고 GUI·`-checkFirstLaunchStatus`가 정상임을 확인했다. 위 Android 빌드는 이 업데이트 전 기록이다. 실제 iPad 연결은 이번 검증에서 제외하며, 서명 인증서 부재를 시뮬레이터 검증의 차단 사유로 사용하지 않는다. 이미 설치된27.2 시뮬레이터에 기존 iOS 앱을 설치해 가로 예제 실행까지 확인했지만, 과부하 중단 시점에는 VoiceOver·FKA 전체 검증 전이었다.

### SCRUM-163 기기 회귀·실행 중 글자 확대 결함 보완 — 2026-11-17 KST

- 실행은 Android 종료 후 iPad 한 대와 Metro 한 개로 진행했다. 자동 검사 전에 iPad와 Metro를 종료했고 완료 후 iPad만 다시 열었다. 기존 Android APK와 iOS 실행파일을 재사용했으며 이번 글자 수정은 JS에만 적용했다. native·의존성·CI 변경 및 새 native 빌드는 없다.
- Android 최종 APK의 터치 열기→닫기 초기 포커스→Enter 닫기/호출 버튼 복귀→Space 재열기→Tab 확인/Shift+Tab 닫기→Space 닫기 6단계를 확인했다. TalkBack은 실제 자막의 도움말·기본 버튼·닫기 역할 일부만 확인했으며 전체 순회/제목·닫기 이름 안내는 미확인이다. 200% 기본 모달 표시·Back 닫기는 확인했다. 글자1.0, TalkBack·자막 OFF, 키보드·회전 설정 원복 후 종료했다. `android-final-validation/final-validation-summary.json`에 범위와 증거가 있다.
- iPadOS27.2 가로에서 VoiceOver 커서와 실제 자막(기본 버튼, 모달 제목/머리말, 닫기/버튼)을 관찰했다. 자동 Ctrl+Option+Space는 OS 설정과 분리 native control에서도 전달이 불안정해 앱 결함이나 접근성 활성화 성공으로 단정하지 않았다. 사용자는 확대 상태 스크롤·긴 오류·재시도1회가 정상임을 확인했지만, 직후 기존 글자가 세로로 잘린다고 보고했다.
- **결함 재현:** 기본 글씨 `large`에서 앱을 연 뒤 `accessibility-extra-large`로 바꾸면 처음에는 정상이다. `예제 시작`으로 React 상태를 갱신하면 이전부터 있던 제목·라벨·도움말의 높이가 축소되고 새로 나타난 글자는 정상이다. 확대 상태에서 앱을 다시 불러오면 재현되지 않았다. 분리한 native 비교에서는 명시 lineHeight 유무와 무관하게 잘렸고, 배율을 key로 삼아 내부 Text만 교체한 후보는 정상이었다. 역변경도 확인했다. [RN 공식 저장소 이슈 #57512](https://github.com/react/react-native/issues/57512)의 RN0.86 런타임 Dynamic Type 증상과 일치한다. 이슈의 후속 버전 비교를 이 프로젝트의 업그레이드 검증으로 간주하지 않는다.
- **수정:** `AppText`가 RN Text props/ref를 그대로 전달하고 iOS fontScale 변경 때 내부 Text만 갱신한다. Button/TextField/Dialog/LoadingIndicator/ErrorMessage와 예제의 표시 글씨에 적용했다. TextInput·Pressable·ScrollView·모달은 유지하며 Android와 같은 배율의 화면 크기 변경에서는 Text host도 유지한다. 글자 확대 제한이나 새 포커스 강제 이동은 없다. 호출자가 Dialog 본문에 직접 넣는 RN Text에는 자동 적용되지 않는다. 상태 있는 Text 자식·선택 상태 보존은 제공하지 않는다. 호환 RN 수정 버전에서 재현 시험 후 제거한다.
- **자동 검사:** 미적용 예제에서 제목 갱신 회귀2개 실패를 확인한 뒤 구현했다. 신규5개는 배율 왕복·회전/Android host 유지·현재 ref·입력 host/값·버튼 host/횟수·열린 모달 상태를 검사한다. 기존 CI와 같은 `npm test`: **35 suites/756 tests**, `npm run lint`, `npm run typecheck` 통과. Jest는 native 글자 높이·실제 포커스 증거가 아니다. CI 설정은 그대로이며 원격 CI는 실행하지 않았다.
- **수정 후 iPad 확인:** 실행 중 확대→예제 시작→오류→재시도1회에서 기존 제목·도움말·버튼과 새 로딩 문구의 잘림이 사라졌다. 열린 모달을 기본→확대로 바꿔 제목·본문·닫기·확인 버튼 표시를 확인했다. VoiceOver 제목 자막도 관찰했다. 자동 이동 입력이 전달되지 않아 사용자가 직접 제목→닫기→본문→확인 버튼의 읽기 이동 및 Ctrl+Option+Space 닫기를 확인했고, 후속 화면에서 모달 닫힘·열린 횟수1을 확인했다. 이는 확대 모달의 직접 시험이며 일반 버튼 Full Keyboard Access 복귀나 모든 화면 읽기 통과를 뜻하지 않는다.
- 증거: 무시된 `build/scrum-163-focus-20261117/ios27-final-validation/`의 `text-probe-ax-after-counter`, `text-probe-reverse-after-counter`, `fixed-live-large-retry`, `fixed-large-vo-title`, `fixed-large-vo-user-confirmed` 이미지/트리 및 같은 상위 폴더의 `dynamic-type-*.log`. 최초 수정 후 시작 캡처는 재부팅으로 장치가 세로/앱은 가로 창이었다. 이후 장치를 가로로 돌린 오류·재시도·모달 증거를 최종 가로 확인으로 사용한다.
- **남은 검증:** iOS Full Keyboard Access 일반 버튼 복귀, iOS 확대 입력 모달의 소프트 키보드/확인 접근·입력 보존의 최종 native 회귀, 양 OS 전체 화면 읽기/모달 배경 차단 순회, 변경한 비동기 경로의 재열림/제거/비활성화 native 경계 확인. 자동 수명주기 회귀와 실제 기기 관찰 범위를 구분한다. 최종 Android APK의 확대 오류·입력 모달은 아래 추가 검증을 마쳤다. SCRUM-163 전체 완료·원격 CI·실서버 통합 완료로 표시하지 않는다.
- Full Keyboard Access는 [Apple iPad 안내](https://support.apple.com/en-lamr/guide/ipad/ipad5f765d6f/ipados)의 설정→손쉬운 사용→키보드 및 입력→전체 키보드 접근 경로를 기준으로 한다. 현재27.2 시뮬레이터에서는 이 메뉴를 찾지 못했다. 실제 iPad용 안내만으로 Simulator 지원·미지원을 단정하지 않으며 Mac 호스트의 전체 키보드 접근으로 대체하지 않는다.
- iOS 시험 후 VoiceOver·Capture Keyboard OFF, 글자 `large`(Device Hub3), 음량0.6을 복원했다. 사용자가 자막 패널을 OFF로 되돌렸고 설정 화면에서도 확인했다. iPad와 Metro를 종료한 뒤 다음 Android 검증을 시작했다.
- 커밋 `72b8418bc4f3425b3d7bf1673fbdea8d009ffb92`의 최종 Astra 로컬 리뷰는 확정 코드 결함0건이며, 기존 글자 잘림 P1을 확인된 재현 경로에서 해결한 것으로 판정했다. 위 미완료 검증과 구분한다. 다른8개 작업 공간의 HEAD·index·diff·상태·기존 미커밋 파일 해시가 작업 전과 동일함을 확인했다.

### SCRUM-163 GPU 실행·잔여 기기 검증 — 2026-11-17 KST

- 사용자 승인에 따라 Android는 `-gpu host`로 실행했고 실제 renderer가 Apple M4임을 로그에서 확인했다. 이전 software renderer 실행과 구분한다. CPU 작업 전체를 GPU로 옮긴 것은 아니다. `-memory 2048`은 요청값이며 실제 guest RAM은4096MB였다. 이전 로컬 요약의 RAM2048 표기는 요청값으로 정정한다. 제품 코드·의존성·CI·native 및 APK는 변경하지 않았다.
- 최종 APK `f7ed8b6…`와 JS `72b8418`의 가로200%에서 긴 오류·재시도1회를 확인했다(`android-final-validation/post-apptext/05-retry-once.xml`). 이어 실제 소프트 키보드로 시험값을 입력하고, 모달 본문을 스크롤해 확인 버튼 전체를 키보드 위에 노출한 뒤 한 번 눌러 닫기·외부 TextInput 포커스·재열기 값 보존을 확인했다(`android-guarded-validation/04-input-keyboard-visible`부터`07-input-reopen-preserved`까지 이미지/트리). TalkBack 전체 순회는 이번 통과 범위에 포함하지 않는다.
- Android 검증 후 글자1.0·하드웨어 키보드 연결 시 IME0·TalkBack OFF·회전1/0을 복원하고 해당 앱·에뮬레이터·Metro를 종료했다. 증거는 무시된 `build/scrum-163-focus-20261117/android-guarded-validation/`의 `validation-summary.json`, `settings-restored.json`, `shutdown-check.json`이다. 해당 성공 실행의 감시 최대값은 소유 프로세스 CPU356.5%, Mac 전체CPU687.0%, 소유 프로세스 RSS4126.4MiB였다. CPU는 코어당100% 합산값이며 guest RAM과 host RSS는 다른 값이다. 메모리 압박 정상·관찰 구간 스왑 증가 없음으로 끝났다.
- 로컬 감시기는 기기1대·Metro1개만 허용하는 실행 절차와 함께 사용했다. 일시적인 메모리 경고만으로 종료하지 않고, 심각한 압박·경고 지속과 빠른 스왑 증가·지속 CPU 초과·감시 실패 때 이 실행이 소유한 프로세스만 종료한다. 이는 이번 Mac의 실행 제한이며 제품/CI 설정이나 성능 보장은 아니다. 초기의 보수적인 감시 중단2회는 성공 검증과 분리해 `android-guarded-host/`, `android-guarded-gpu-memory/`에 남겼다.
- Android 종료 후 iPad27.2 한 대를 시작했으나 부팅 중 `ps` 조회3초 초과로 감시기가 종료했다(`ios-guarded-validation/`). 조회 대기만10초로 늘리고 CPU·메모리 중단 기준은 유지한 재시도에서도 전체CPU900% 이상3회 연속으로 종료했다(`ios-guarded-validation-retry/`, 최대955.3%). 메모리 압박은 정상이고 스왑 증가는 없었다. iOS 프로세스는 launchd가 소유하므로 이 로그의 소유 RSS는 Metro만 의미하며 iOS 메모리 총량으로 사용하지 않는다. 앱 검증 화면에 진입하지 못했으므로 새로운 iOS 통과 항목은 없다. 두 번 모두 지정 iPad shutdown과 Metro 종료가 성공했고 최종 조회에서 booted 기기·qemu·8082 listener·Device Hub가 없음을 확인했다. 잔여 iOS 검증은 FE 담당자가 다음 단독 기기 실행 전 부하가 안정되는 환경을 먼저 확인한 뒤 이어간다.

### SCRUM-163 iPad26.5 입력 모달·FKA 재검증 — 2026-11-17 KST

- 동일 native 입력의 기존 iOS 앱(실행파일 SHA-256 `87395a84c4023292812b173d071446b15feb376444497511a9fcca9fdd506b50`)과 제품 JS `72b8418`을 iPad Pro11(M5)·iPadOS26.5·가로에서 확인했다. 새 iOS native 빌드나 실기기 결과가 아니다. iOS Metal accelerator의 Power On 및 Apple M4 stream processor를 확인했으며, 앱의 프레임별 GPU 사용량 측정으로 해석하지 않는다.
- 열린 입력 모달에서 AX 입력으로 넣은 합성 값이 글자 크기3→9 변경 후 유지됐고 제목·본문·입력의 글자가 잘리지 않았다. 실제 소프트 키보드를 표시한 상태에서 사용자가 본문을 스크롤해 확인 버튼 전체 노출·한 번 눌러 닫기를 확인했다. 후속 화면의 외부 입력 caret와 재열기 시 같은 값 보존을 관찰했다. 소프트 키보드의 문자 키로 값을 입력한 시험과는 구분한다. `ios26-input-approved/02-large-keyboard`, `04-user-confirmed-close`, `05-reopen-value`가 증거다.
- 예제 대기 상태의 외부 입력 비활성 유지와 예제 초기화 후 재활성화를 확인했다. 일반 버튼 모달의 닫기→빠른 재열기 및 열린 횟수 증가는 확인했지만 이전 onDismiss와의 경쟁을 직접 관찰한 시험은 아니다. Android의 pending native 요청 취소 경계나 iOS FKA 복귀 성공으로 대체하지 않는다.
- **FKA 메뉴 확인:** 설정→손쉬운 사용→키보드 및 입력→전체 키보드 접근을26.5에서 찾고 활성화했다. 앞의27.2 메뉴 미발견 기록은 당시 관찰에 한정한다. FKA ON·Capture Keyboard ON·VoiceOver OFF에서 사용자는 Tab이 입력창 사이로만 이동한다고 보고했다. 앞선 “닫힌 뒤 Space로 다시 열리지 않음” 답변은 사용자가 오입력이라고 정정했으므로 복귀 실패 증거에서 제외한다. `13-fka-return-failed`라는 초기 증거 파일명도 판정을 뜻하지 않는다.
- **재현된 결함은 버튼 도달성이다.** 설정 앱에서는 Tab으로 그룹을 이동하고 Down으로 명령 버튼을 강조할 수 있었다. 앱에서는 Tab 및 Ctrl+Tab으로 일반 버튼을 건너뛰었다. 별도 무시된 `ios-fka-probe.tsx`로 화면 구조를 줄여 비교한 결과, RN TextInput과 native Switch에는 도달하고 Space로 Switch를 false→true로 바꿀 수 있었지만 RN 기본 Button·단순 Pressable·공통 Button에는 도달하지 못했다. 제품 코드 변경 없이 같은 앱/Metro에서 확인했으며 `ios26-fka-diagnosis/05-probe-switch`, `06-probe-skips-buttons`에 증거가 있다. 모달 내부 키보드 순회·배경 이탈 차단·닫힌 뒤 호출 버튼 복귀는 여전히 미검증이다.
- 설치된 RN0.86.3의 iOS `RCTViewComponentView.canBecomeFocused`는 TV에서만 갱신하는 `_focusable`을 반환한다. [upstream 수정8e995e8 / PR57750](https://github.com/react/react-native/commit/8e995e8dacbb35a17226e01a607bdb29fa0f9bd2)은 iOS의 접근 가능한 interactive View를 포커스 대상으로 허용한다. 위 비교 결과는 이 native 제약과 일치하지만 해당 수정을 이 앱에 적용·검증한 것은 아니다. JS role/label은 이미 존재하며 접근성 목록 노출만으로 키보드 도달성을 입증하지 않는다. 순회 수정과 명령형 포커스 복귀·Space 활성화는 별도 검증 대상이다.
- 후속 순서: 현재 Expo와 호환되는 공식 수정 버전의 포함 여부를 먼저 확인한다. 없으면 기존 버튼과 모달 닫기의 iOS host에 한정한 native 보완안을 검토한다. RN 전체 동작의 런타임 교체, 숨은 입력, TV prop, 실험 flag로 우회하지 않는다. 버튼 도달·단일 활성화·disabled/loading·표시·VoiceOver·모달 초기/복귀·수명주기 경계를 현재 입력으로 만든 앱에서 확인하기 전 완료하지 않는다.
- 사용자 명시 승인으로 CPU는 관찰만 하고 임시 “메모리 경고+스왑 급증” 자동 종료는 해제했다. 기기1대·Metro1개, 심각하거나 알 수 없는 메모리 압박·열 상태 중단은 유지했다. 이전27.2의 메모리 경고/스왑 증가 중단은 별도 실행 기록이며26.5 성공 항목과 섞지 않는다.26.5 진단 중 마지막 관찰은 메모리 압박 정상·열 nominal이었다. `ps` 누적 CPU 표본의 타이밍 한계가 있어 숫자를 정밀 성능 측정으로 쓰지 않는다.
- 진단 후 FKA OFF·Capture Keyboard OFF·VoiceOver OFF·글자3·음량0.6을 확인했다. 감시기 `ios26-fka-probe/summary.json`은 지정 iPad shutdown 성공·소유 Metro 종료0·정리 오류0을 기록한다. 제품 코드·의존성·CI·native 변경, 새 native 빌드, 원격 CI·PR·Jira 변경은 없다. 양 OS 전체 화면 읽기와 Android 실제 pending 수명주기 검증도 남아 있다.

### SCRUM-163 1단계 실행 기록

- Button/TextField 테스트부터 실행해 미구현 실패를 확인했다. RNTL14에 없는 구버전 matcher 사용 실패는 설치된 role query의 busy 조건으로 수정했다. 이후 신규9개 테스트·typecheck·lint 통과. `npm test` 전체29 suites/720 tests도 통과했다. 이 시점에는 Android 조작·전체 접근성 검증을 미완료로 남겼으며 후속 Android 결과는 아래11/17 기록에 구분한다.
- iPad Pro 11(M5), iOS26.5, 가로: 라벨·입력·Tab/Return 입력 간 이동·포커스 테두리·숨김 입력·기본 버튼 실행1회·비활성/busy 상태 확인. 전체 VoiceOver·전체 키보드 접근 모드의 버튼 순회는 별도 미검증이다.
- 초기 Android 가로 캡처는3단계에서 설치 APK 불일치가 발견돼 최종 증거에서 제외했다. CUA가 raw emulator 창을 앱으로 인식하지 못해 보류했으며, 이후 사용자 승인으로 아래 ADB 조작 검증을 수행했다. Jest 결과로 대체하지 않는다.
- 네이티브 입력11개와 native 보완 소스4개가162 최종 산출물과 동일하다. iOS 설치 앱 실행파일도 일치해 재사용했다. Android 설치본은3단계에서 따로 대조/갱신했다. 새 네이티브 빌드 통과로 설명하지 않는다. 로컬 로그/화면은 `/tmp/scrum163-evidence`에 둔다.

### SCRUM-163 2단계 실행 기록

- Dialog는 visible/title/children/actions/close 콜백과 선택적 초기/복귀 ref를 받는다. 모달 자체에 인증·재시도 정책이 없다. 화면 폭 안의 maxWidth516, 늘어나는 제목/본문, 스크롤과 키보드 회피를 적용했다. 원본 모달에서 확인한 제목#1C0D02·닫기/테두리#EFECE9는 컴포넌트 내부 사용값이며 overlay 투명도는 보완 상태다.
- Figma plugin 조회가 응답 없이 지연돼 중단했다. 이미 확보한835:2947의 SVG를 다운로드해 원문 그대로 `assets/images/ui/close.svg`에 보존했다. `/tmp`에만 설치한 `@resvg/resvg-js@2.6.2`로 높이16/32/48px PNG를 렌더했다(기하·색상 편집 없음, 앱 dependency 변경 없음). 도구가 준 원본 URL: `https://www.figma.com/api/mcp/asset/61bce38b-9a27-4968-adb5-e98b41dc17b1.svg`. RN은 16dp 표시에서 밀도별 PNG를 고른다.
- native onShow에서 현재 초기 ref(없으면 닫기 버튼)에 입력 포커스를 요청하고, 제목에는 별도의 accessibility focus를 요청한다. 호출자 예제는 배경에 `accessibilityElementsHidden`/`no-hide-descendants`를 적용한다. iOS는 dismiss 완료, Android는 애니메이션 없는 닫힘 반영 다음 frame에 복귀를 요청한다. 재열림/사라진 ref를 확인해 오래된 복귀 요청을 막는다.
- 미구현 실패 이후 Dialog7개 테스트, lint/typecheck와 `npm test` 전체30 suites/727 tests 통과. RNTL14는 composite/UNSAFE query가 없어 native Modal 경계 이벤트는 host root에 전달한다. ref 테스트는 올바른 대상/시점의 **요청** 증거이며 OS 실제 포커스 보장은 아니다.
- iPad 가로: 초기 입력 포커스, 가상 값 입력, X 닫기 후 외부 입력 포커스 복귀, 배경 접근성 트리 숨김 확인. 소프트 키보드를 띄워 모달 제목·입력·확인 버튼이 키보드 위에 표시되는 것을 확인했다. `stage2-ios-keyboard.png` 기록.
- 이 시점에 보류한 Android 실제 닫힘/Back/입력 포커스 복귀·Tab 이동은 아래11/17에 확인했다. 일반 버튼 자동 복귀는 실패했으며 양 OS 전체 VoiceOver/TalkBack 순회는 여전히 미검증이다.

### SCRUM-163 3단계 실행 기록

- LoadingIndicator는 이름 있는 busy 진행 상태 하나를 제공한다. ErrorMessage는 호출자가 고른 안전한 문구와 선택적 재시도만 표시하며 mount/재렌더로 콜백을 실행하지 않는다. iOS는 같은 문구 재렌더를 중복 안내하지 않고 변경된 문구를 queue 안내하며, Android는 polite live region에 맡긴다. 자동 재요청·HTTP 분류·타이머·영구 저장은 없다.
- 예제에서 입력→수동 로딩→오류→사용자 재시도 흐름을 재현한다. 입력값 유지/로딩 중 편집 차단/재시도 횟수/모달 배경 접근성 제외를 검사한다. 기존 component barrel/App/index에 예제 import를 추가하지 않았다.
- 미구현 Feedback 테스트 실패와 예제 시작 동작 실패를 확인한 뒤 구현했다. Feedback5개·예제2개 통과. `npm run lint`, `npm run typecheck`, `npm test` 전체 **32 suites/734 tests** 통과(기존711+신규23). 기존 CI71행의 `npm run test`가 같은 인접 테스트를 실제 발견한다. 이번 원격 CI 실행 결과는 없다.
- 별도 `scripts/common-ui/preview.bundle`을 iOS/Android 각각 HTTP200으로 생성해 저장했다. 개발 Metro 번들 검증이며 일반앱 production export·새 native 전체 빌드 통과로 설명하지 않는다.
- iPad 가로에서 로딩→긴 한글 오류→명시적 재시도1회→로딩 전환을 확인했다. 소프트 키보드 위 모달 입력/닫기 확인은2단계 증거다. Dynamic Type `large`→`accessibility-large`에서 버튼·입력·라벨의 확대/줄바꿈을 확인하고 `large`로 복원했다. 확대 상태의 전체 스크롤/긴 오류·모달 끝까지 확인은 CUA `noWindowsAvailable` 오류로 미완료다. VoiceOver 실제 발화/전체 순회와 Jest의 안내 요청 횟수 검증은 구분한다.
- Android 설치 앱 SHA를 직접 대조하니 초기 설치본은 `faecb421a7dc0217982fc6cf05115a6b0a7f5b1a097555f0976f42049b456f9d`로162 최종 APK와 달랐다. 과거 snapshot에 남은 앱으로 추정하며 초기 Android 화면은 최종 증거에서 제외한다. 최종 APK를 `adb install -r`로 설치하고 설치 경로의 SHA256 `bbb14cb63defbd5f141525ed8ec4dea24df0c60443a29a03860a05f6088d9ae7` 일치를 다시 확인했다. 설치 후 현재 예제의 가로 렌더링·내장 폰트·버튼/입력 표시를 새 캡처 `stage3-android-verified-app.png`에서 확인했다. 새 빌드는 아니다.
- 네이티브 입력11개는3단계 최종 코드 기준에도 재사용 산출물 입력과 byte 일치한다. `/tmp/scrum163-evidence/native-inputs.json`, `android-installed-sha.txt`, OS별 bundle과 로그에 기록했다.
- 4단계 최종 검증·Astra 리뷰, PR/push/병합/Jira 변경은 미착수다. 당시 CUA 제약으로 ADB 입력 승인을 요청했고, 사용자 승인 후 아래 후속 검증을 수행했다. 1~3단계 구현 저장과 Subtask 완료는 구분한다.

### SCRUM-163 Android 추가 검증·수정 — 2026-11-17 KST

- 사용자의 **“ADB로 남은 Android 검증 진행”** 승인에 따라 Pixel Tablet API36 에뮬레이터에서 가로2560×1600으로 시험했다. 설치 APK SHA256은 위162 최종 산출물과 일치한다. 기존 앱에 Metro JS를 반영했으며 새 네이티브 빌드·실기기·원격 CI·실제 BE 검증이 아니다. 증빙 경로는 `/tmp/scrum163-evidence/android-followup`이다.
- 기본 버튼 실행1회, disabled/loading 버튼 콜백 차단, 가상 문자열 입력·숨김 입력·Return 이동·비활성 입력 차단을 확인했다. ADB Tab/Enter로 버튼 포커스 테두리와 실행을 확인했으며 물리 키보드 연결 시험으로 설명하지 않는다(`02`, `04`~`08`, `21`~`22`).
- 모달 초기 TextInput 포커스, 배경 접근성 트리 제외, 배경 터치 시 유지, X/Android Back 닫기와 편집 가능한 외부 입력으로 복귀를 확인했다. 모달 내부 Tab 이동 및 Enter 닫기도 확인했다(`09`~`13`, `25`~`26`).
- **실제 결함 수정:** Android 소프트 키보드 상단은 y864였으나 입력 y833~953·확인 y993~1113이 가려졌다(`28`). Android KeyboardAvoidingView에 `height`를 적용한 뒤 입력 y465~585·확인 y625~745가 키보드 위에 놓이고 실제 입력→확인 터치→닫기→외부 입력 복귀가 통과했다(`30`~`31`). iOS의 `padding`은 유지했다. 렌더러 mock으로 이 기기 회피 동작을 통과 처리하지 않는다.
- 기본 글자 크기에서 입력값 유지·로딩 중 편집 차단→긴 한글 오류→명시적 재시도1회→로딩 전환을 확인했다(`34`~`37`). `font_scale=2.0`에서는 긴 오류 끝·재시도까지 스크롤 및 실제 재시도1회를 확인했다(`38`~`44`). 확대 모달은 소프트 키보드가 열린 상태로 본문 끝·입력·확인 버튼에 도달하고 닫을 수 있었다(`48`~`50`, `61`~`63`). 로딩으로 비활성화된 외부 입력에는 복귀하지 않으며(`50`), 편집 가능한 입력은 복귀했다(`63`).
- **알려진 미해결:** 초기 ref 없는 분리 시험에서 키보드(Tab/Enter)로 열면 닫기 버튼에 포커스가 있고 모달 내부 Tab 이동이 가능했다(`55`~`57`). 터치로 열 때 닫기 버튼의 자동 입력 포커스는 없었고(`52`), 닫은 뒤 일반 Button/View 호출자로 자동 복귀하지 않았다(`54`, `58`). TextInput 복귀 성공을 일반 버튼 성공으로 확대하지 않는다. 설치 RN0.86.3의 일반 View focus 명령은 기본 false인 `enableImperativeFocus`에 의존한다. 실험 flag·TV 전용 prop·새 native 모듈을 추가하지 않았으며 버튼 복귀는 SCRUM-163 완료 전에 보완할 항목이다. 임시 분리 진입점은 증빙에 소스를 남기고 저장소에서 제거했다.
- 시험 후 글자 크기1.0, `show_ime_with_hard_keyboard=0`, `stylus_handwriting_enabled` 미설정 상태를 복원하고 재조회했다(`restored-settings.json`, `64`). Android launcher로 벗어난 `15`~`16`, 첫 Gboard 안내로 입력이 중단된 사례는 앱 기능 통과 증거에서 제외한다.
- 키보드 수정 후 Dialog/예제 **2 suites/9 tests**, `npm run lint`, `npm run typecheck`, `npm test` 전체 **32 suites/734 tests** 통과. 원격 검사는 실행하지 않았다. 단계별 커밋 이후 이번 수정은 별도 로컬 커밋으로 저장한다.
- **남은 범위:** 일반 버튼 포커스 복귀 보완, iOS 확대 상태 전체 스크롤·긴 오류/모달 끝·기본 닫기/버튼 순회, 양 OS VoiceOver/TalkBack 실제 발화·전체 순회. 당시 4단계와 다음 Subtask는 미승인이었다. 이후 같은 날 승인된 보완 범위는 위 리뷰 후 기록을 따른다. SCRUM-163 전체 완료로 표시하지 않는다.

### SCRUM-162 실행 계획·1단계 — 2026-11-16 KST

- 범위: Figma P0의 NanumSquareRound Regular/Bold/ExtraBold, 확인된 색상, 정적 로고, 후속 모션 참고. 배경 이미지·캐릭터 제작과 실제 스플래시 재생·화면 전환은 제외한다. 공통 UI는163, 화면 조합 검증은164, 실서버는129다.
- 사용자 요청에 따라 새 worktree 없이 원래 frontend 폴더에서 `feature/SCRUM-162-font-colors-logo`를 생성했다. 기존 development checkout의 clean 상태를 확인하고 `pull --ff-only origin development`로 갱신했다. 출발 HEAD와 재조회한 원격 development는 `3ad2710a9eb2f85abf6dcd2677a350aa0d5db89a`다.
- 원래159의 HEAD `4dcf760`과 변경10개를 외부 백업 및 stash `ea280dd5bf3c13a7f49ec74dcf45e58bea34a3e5`에 보존하고 파일 해시를 대조했다. 백업: `/Users/youngjun/Documents/dodamdodam-backups/pre-SCRUM-162-20261116-171047`. `before.json`, `ignored-manifest.json`, `RECOVERY.txt`에 복구 기준이 있다. ignored 파일18,663개 대조 후 기존 android/ios를 백업의 `original-generated/`로 이동했다. stash는162에 적용·삭제하지 않는다.
- 기존 설치 Expo57.0.30과 iOS 생성물의 Expo57.0.29는 이번 출발점과 다르다. 2단계에서 현재 lockfile로 설치하고 양 OS 네이티브를 새로 생성·빌드한다. 과거 앱을 새 폰트의 검증 증거로 재사용하지 않는다.

#### 원본과 품질 판정

- 디자인: [P0](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1761), [온보딩1](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-1882), [로그인](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2005), [스플래쉬_모션](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-3764). 조회·원본 확보 기준은2026-11-16이다.
- 폰트: [네이버 공식 배포](https://hangeul.naver.com/fonts/search?f=nanum), [원본 ZIP](https://hangeul.naver.com/hangeul_static/webfont/zips/nanum-square-round.zip), [OFL1.1 전문](https://help.naver.com/service/30016/contents/18088?osType=PC&lang=ko). 원본 TTF의 파일명/PostScript명은 `NanumSquareRoundR/B/EB`, 실제 weight400/700/800이다. 원본 변환·서브셋·임의 굵기를 적용하지 않는다.
- 폰트 파일명과 PS명이 같으므로 expo-font의 `fonts` 배열에 TTF3개를 등록하고 같은 `fontFamily`를 사용한다. 별도 `fontWeight`와 런타임 폰트 로딩·스플래시 제어를 추가하지 않는다. 실제 등록·렌더링은2단계에서 확인한다.
- 로고 노드835:3770~3774는 심볼214×182, 글자80/83/79/98×100이다. 일반 노드 export5개는 모두 alpha255이며 배경색이 합쳐져 있어 제품 에셋으로 사용하지 않는다.
- **계획 보완:** 디자인 코드가 참조하는 투명 PNG 원본3개(각1448×1086)를 변경 없이 보관하고, 원본의 잘림 영역을 RN View5개에서 표시한다. 심볼·글자1·2는 같은 원본, 글자3·4는 각 노드에 지정된 별도 원본을 사용한다. 다섯 파일을 다시 그리거나 배경 제거·확대 복원하지 않는다. 원본 차이를 동일 파일로 합치지 않는다.
- Figma 내부 이미지 표시 크기는566×424.5이므로 원본 픽셀 비율은약2.558이다. 최종 로고 프레임332×274 기준으로332dp@2x와280dp@3x가 원본 해상도 안에 든다. 기본 폭280dp로 구현하고140/280dp 및 태블릿332dp를 대조한다. 임의 확대의 선명도는 보장하지 않는다. 원본의 미세한 가장자리 흔적은 수정하지 않는다.

#### 실행·검증·중단 기준

1. **보존·자료 확정:** 현재 단계. 백업·stash 내용, 출발 SHA, 공식 폰트·라이선스와 로고 투명 원본 확보를 확인했다. 원본과 조사 자료는 백업의 `sources/`에도 보존한다. 사용자 변경이나 FF 충돌을 발견하면 강제 정리 없이 보고한다.
2. **폰트·색상:** `assets/fonts/`, `src/theme/tokens.ts`, 기존 `App.tsx` 최소 사용처, 개발 전용 `src/examples/DesignAssetsPreview.tsx`와 진단 진입점을 구성한다. lint/typecheck/관련 테스트 및 새 Android/iOS 빌드·실행으로 폰트3종의 등록·한글·행간·잘림을 확인한다. 단순 색상 상수 복제 테스트는 추가하지 않는다.
3. **정적 로고:** `assets/images/logo/`, `src/components/Logo.tsx`에서 원본 좌표와 최종 정지 상태를 보존한다. 접근성 중복 안내 방지, 실제OS의 크기·비율·배경 경계와 이미지 로딩을 확인한다. 캔버스·기준점·등장 시간·scale/translation/easing은 이 문서에 인계하고 재생 모듈은 추가하지 않는다.
4. **2026-11-16 승인:** 최종 전체 검사·양 OS export·CI 대상 확인·Astra 리뷰와 지적 사항 보완. 1~3단계 결과 보고 뒤 사용자가 진행을 승인했다. PR 생성/push/병합/Jira 수정은 별도 요청 사항이다.

각 구현 단계의 필요한 검증 후 SCRUM-162 키·Gitmoji·Conventional 형식으로 커밋한다. author/committer는 현재 youngjun1227이며 coauthor를 추가하지 않는다. 시험 결과에는 명령·환경·실행 여부를 구분한다. 시뮬레이터/에뮬레이터 검증을 실기기·원격CI·BE 연동으로 설명하지 않는다.

### SCRUM-162 2단계 — 폰트·색상 적용 · 2026-11-16 KST

- 변경: 원본 TTF3개·OFL 전문, `src/theme/tokens.ts`, 기존 App의 최소 서체/색상 사용처, 개발 전용 비교 화면과 Metro 진입점. `expo-font ~57.0.4`를 직접 의존성으로 올렸으며 실제57.0.4는 기존 Expo 하위의 같은 버전에서 최상위로 이동했다. Expo/RN 버전·CI·API 구현은 변경하지 않았다.
- 색상 출처: 온보딩1의 제목#1F1103·본문#534536·말풍선#241204·주색#75CC3F·주색 위 글자#FFFDFA·패널#FDF8F2, 로그인의 라벨#523920·입력 안내#A18971·테두리#E3DACA·흰 바탕#FFFFFF·소셜 글자#3E3A32·가입 글자#3C1E1E. 실제 페이지의 배경 이미지나 전체 스플래시 배경을 구현한 것으로 설명하지 않는다.
- 재현: 최신 development lockfile `npm ci` → `npx --no-install expo install expo-font` → `npx --no-install expo install --check` → `npx --no-install expo prebuild --no-install`. 기존 Expo 요청 보완4파일이 설치 시 검증됐다. 설치 전후 감사 요약은 동일한17건(low9/moderate8)이며 감사 전체 통과로 보고하지 않는다. 자동 audit fix는 실행하지 않았다.
- JS: `npm run lint`, `npm run typecheck`, `npm test -- --runTestsByPath App.test.tsx` 통과(1suite/3tests). 기존 접근 가능한 헤더, mock 응답 수신, real 모드 서버 요청 없음의 회귀다. 정적 색상 상수 복제 테스트를 만들지 않았다. 전체 Jest와 환경/양OS export는4단계다.
- iOS: Xcode26.6, CocoaPods1.16.2로 `pod install` 후 `xcodebuild -workspace ios/app.xcworkspace -scheme app -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/scrum162-derived-data CODE_SIGNING_ALLOWED=NO build` 성공. 새 빌드의 Info.plist UIAppFonts3개와 앱 번들 TTF3개의 SHA-256이 원본과 일치한다. ExpoModulesCore의 보완 소스 컴파일도 로그에서 확인했다. 의존성의 Swift Sendable·build phase 경고는 남아 있다.
- iOS 실행: iPad Pro11(M5), iOS26.5 시뮬레이터의 가로 화면에서3종 모두 `getLoadedFonts()` 등록 확인, 같은24pt 문구의 굵기 차이·한글/영문/숫자·행간·잘림 없음 확인. 12색의 지정RGB가 실제 screenshot에 존재함도 확인했다. 일반 앱의 제목 적용을 확인했다. 시뮬레이터 상태를 지우지 않았다.
- Android: JDK17/SDK36의 `:app:assembleDebug --no-daemon` 새 빌드 성공(316tasks). APK의 폰트3개 해시가 원본과 일치하고 기존 single-use POST plugin이 생성 소스에 유지됨을 확인했다. Pixel Tablet API36 에뮬레이터에서3종 등록·굵기·한글/영문/숫자·행간·잘림 없음과 색상을 확인했다. 사용자 데이터 초기화 없이 설치했고 root가 시작한 adb reverse8082를 사용했다.
- 로그·화면 증빙: `/tmp/scrum162-evidence/`의 `stage2-*`, `ios-build.log`, `ios-stage2-fonts-landscape.png`, `ios-stage2-app.png`, `android-stage2-build.log`, `android-stage2-fonts.png`. 전체 보안 네이티브 회귀나 실서버 검증은 이 단계에서 실행하지 않았다.

### SCRUM-162 3단계 — 정적 로고·모션 인계 · 2026-11-16 KST

- `Logo`는 심볼과 글자 4개를 원본 비율로 표시한다. 기본 폭은 280dp, 예제 크기는 140/280/332dp다. 3개의 PNG는 Figma 디자인 컨텍스트가 지정한 파일과 바이트가 동일하다. 일반 App에는 제목 역할의 로고와 원문 부제(Bold 28 / lineHeight 39.2 / letterSpacing -0.28)를 연결했다. 기존 API 개발 상태 표시의 동작은 유지한다. 전체 P0 스플래시 화면·그라데이션·재생·화면 전환 구현을 의미하지 않는다.
- 영상 참고: Figma 835:3764의 MP4(1280×800, 30fps, 파일 길이 2.033초)를 추출하고 1.5초의 정지 상태와 대조했다. 명세상 timeline은 2000ms이며 파일의 마지막 프레임을 포함한 길이와 구분한다. 영상은 제품에 넣지 않는다.
- 검증: 로고 미구현 시 접근성 테스트 2개가 기대대로 실패한 뒤 구현 후 통과했다. `npm test -- --runTestsByPath src/components/Logo.test.tsx App.test.tsx`는 2 suites / 5 tests 통과. `npm run lint`, `npm run typecheck`, `git diff --check`도 통과했다. 픽셀 배치·폰트 실물을 Jest로 검증했다고 주장하지 않는다.
- Android Pixel Tablet API36 및 iPad Pro 11(M5) / iOS 26.5에서 일반 App과 별도 예제의 140/280/332dp를 확인했다. 심볼/네 글자의 크기·간격·방향·잘림, 흰 배경과 App의 크림 배경에서 투명 경계, 한글 부제를 대조했다. 둘 다 2x 환경이며 280dp@3x는 원본 픽셀 수 기준의 허용 범위 계산일 뿐 3x 기기 실행 증거가 아니다. VoiceOver/TalkBack 전체 조작 시험도 수행하지 않았다.
- 3단계는 JS/이미지만 변경했고 2단계 이후 폰트·app.json·lockfile·native plugin 입력은 동일하다. 2단계에서 새로 빌드한 앱에 Metro 변경을 반영했으며, 3단계에서 네이티브 전체 빌드를 재실행했다고 설명하지 않는다.
- iOS 창 접근성 도구의 후속 조회는 창 식별 실패로 종료됐고, 네이티브 `simctl` 캡처로 세 크기의 렌더링을 확인했다. 결과 화면 자체의 실패가 아니다.

#### 로고 원본·배치·모션 참고

Figma 원본 캔버스 1280×800, 최종 로고 영역은 (x475, y205, w332, h274)이다. 모든 요소의 pivot은 중앙(50%,50%)이다. 다음 x/y는 원본 캔버스의 모션 전 위치, crop은 566×424.5로 표시한 원본 이미지 내부의 잘림 시작점이다. PNG 실제 크기는 1448×1086이다.

| 노드 | 요소 | x,y / w,h | crop x,y | 원본 파일 |
| --- | --- | --- | --- | --- |
| 835:3770 | 심볼 | 533,333 / 214,182 | 172,64.25 | source-symbol-wordmark.png |
| 835:3771 | 첫 글자 | 475,379 / 80,100 | 121,238.25 | source-symbol-wordmark.png |
| 835:3772 | 둘째 글자 | 552,379 / 83,100 | 201,238.25 | source-symbol-wordmark.png |
| 835:3773 | 셋째 글자 | 638,379 / 79,100 | 284,238.25 | source-third-glyph.png |
| 835:3774 | 넷째 글자 | 709,379 / 98,100 | 355,238.25 | source-fourth-glyph.png |

- 첫째~넷째 글자는 0ms의 scale 0에서 각각 204/401/598/802ms에 scale 1이 된다. scale easing은 `cubic-bezier(0.5,0,0.5,1)`이며 이후 2000ms까지 유지된다.
- 심볼 scale은 0~598ms에 0, 999ms에 1.2, 1204.3ms에 1로 정착한다. 두 구간 easing은 같은 cubic-bezier다. translateY는 598ms까지 0, 599ms에 -89, 999ms에 -128이며 이동 트랙은 linear다. 최종 top은 333-128=205이다. 중앙 pivot과 디자인의 이동 좌표를 혼동하지 않는다.
- 글자 2·4는 원본 이미지 변환과 레이어 반전이 상쇄된 표시다. 생성된 웹 참고 코드의 음수 width를 RN에 복사하지 않고 위 crop 값으로 정방향을 유지했다.
- Figma의 loop는 참고 설정이다. 앱에서 몇 번 재생하고 어디로 이동할지는 이 작업이 확정하지 않는다. 별도 motion player/스키마/파서는 추가하지 않았다.
- 원본 SHA-256: symbol-wordmark `20dac14a787ad7a69b0001ee30fa8dac12e45aefa00dfb6c192df9b6dce64621`, third-glyph `6d6bea7475e02c2973beafc0eff42a17ef9346069f9ee2d8c828546691d6396f`, fourth-glyph `62ffadbbb6509a5a47d22ce26a87bc6beaa0e0706adf6d793230099afe3c41e1`.

#### 1~3단계 종료·다음 한 가지

- 실행 로그와 화면은 로컬 `/tmp/scrum162-evidence/`와 외부 백업의 `evidence/`에 보관한다. 대표 증빙은 `android-stage3-app.png`, `android-stage3-sizes.png`, `ios-stage3-app.png`, `ios-stage3-sizes.png`다. iOS simctl 캡처는 기기 원래축으로 저장되어 화면을 돌려 읽어야 한다. 디자인 원본·영상은 백업의 `sources/logo/`에 보관한다.
- 기존 159 변경 10개의 백업·stash와 다른 7개 기존 worktree의 HEAD/index/diff/미커밋파일 내용을 다시 대조했다. 다른 작업의 변경을 162에 섞지 않았다. development 갱신과 현재 폴더의 162 분기는 승인 범위의 변경이다.
- **1~3단계 종료 당시 다음 단계는 4단계 전체 검증·Astra 로컬 리뷰 승인이었다. 이후 사용자 승인으로 아래 4단계를 실행했다.** 전체 Jest·환경주입·양OS export·최종 리뷰·원격CI·실기기·실제BE 검증은 이번 1~3단계 결과에 포함하지 않는다. PR/push/병합/Jira 변경도 수행하지 않았다.

### SCRUM-162 4단계 — 전체 검증·리뷰 보완 · 2026-11-16 KST

#### 범위·재현 환경

- 재조회한 원격 development는 `3ad2710a9eb2f85abf6dcd2677a350aa0d5db89a`이며 작업 출발점과 같다. Jira162·부모122는 고영준 담당/진행 중이고, 121은 완료다. 최신 AC에 폰트·색상·로고·모션 참고 범위와 캐릭터·실제 스플래시 재생/전환 제외가 유지된다. Jira의 이전 조회 시점 미검증 메모를 현재 테스트 결과로 오인하지 않는다.
- 사용자에게 열어둔 앱과 원래 checkout의 의존성·생성 소스를 보존하려고 `0bc72f8`의 `git archive`를 `/tmp/scrum162-stage4-d_qtvqta`에 풀어 검증했다. 새 worktree/작업 브랜치는 만들지 않았다. 아래 리뷰 보완의 `app.json`·plugin만 같은 복사본에 반영하고 재검증했다.
- Node `24.20.0`, npm `11.19.0`, Expo `57.0.33`, core `57.0.26`, expo-font `57.0.4`다. 임시 폴더의 초기 셸이 Node26/npm11.17을 선택해 manifest 검사가 실패했으므로, 지정 버전의 절대 PATH로 `npm ci`부터 다시 실행했다. 초기 결과는 최종 통과 근거로 사용하지 않는다.
- Swift 첫 실행은 상속된 `SDKROOT`가 Command Line Tools SDK를 가리켜 Xcode 컴파일러와 맞지 않았다. Xcode26.6의 macOS26.5 SDK를 `-sdk`로 명시한 뒤 같은 소스가 컴파일·실행됐다. 전역 도구 설정을 바꾸거나 검사를 완화하지 않았다.

#### Astra 지적 사항과 수정

Astra가 `3ad2710`→`0bc72f8` 전체 diff·원본·시각 증빙을 검토해 Important 1건, Critical/Minor 0건을 보고했다. 폰트의 저작권·OFL 전문은 저장소에 있었지만 TTF 내부와 APK/iOS 앱 번들에는 포함되지 않았다. 로컬 저장소 보관과 바이너리 배포 준비를 구분하고 다음처럼 보완했다.

- `plugins/withFontLicense.js`와 `app.json` 등록으로 원본 `assets/fonts/LICENSE.txt`를 Android `assets/licenses/NanumSquareRound-LICENSE.txt`, iOS 앱 번들 `NanumSquareRound-LICENSE.txt`에 복사한다. 폰트/로고 원본·의존성·화면·API·CI는 이 보완에서 바꾸지 않았다.
- 기존 두 앱 산출물에서 원문 일치를 요구하는 검사를 실행해 Android/iOS 모두 실패함을 먼저 확인했다. 보완 후 새 두 앱 산출물에서는 같은 검사가 모두 통과했다. 라이선스 SHA-256은 `15e7e66607b304c2a8646293d8ef7ff515e35feac778ffc3a5d5b42515d754b8`이다.
- 이 변경은 네이티브 입력을 바꾸므로 2단계 빌드 재사용으로 끝내지 않았다. 임시 복사본의 새 prebuild·Pods·양 OS 빌드를 실행했고, 최종 앱 안의 원본 TTF 3개와 라이선스 바이트 일치를 확인했다. Android single-use POST 생성 코드와 iOS 보완 소스 컴파일도 유지됐다.

#### 실제 실행 결과

| 검사 | 실행 명령·범위 | 결과 |
| --- | --- | --- |
| 환경·설치 | `validate_frontend_project.mjs`, 지정 Node/npm의 `npm ci`, `expo install --check` | 통과; 설치 시 기존 native patch 4파일 확인 |
| 정적 검사 | `npm run lint`, `npm run typecheck`, `git diff --check` | 통과; 라이선스 보완 후 재검증 |
| 전체 Jest | `npm test` → `jest --ci --runInBand` | 27 suites / 711 tests 통과; 보완 후에도 동일 |
| 환경 주입 | `npm run test:env` | Android/iOS 총14사례 통과 |
| workflow 회귀 | `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py' -v` | 7개 통과 |
| 양 OS export | `expo export --platform android/ios --output-dir …` 각각 실행 | 보완 후 둘 다 통과; 각 export의 PNG 3개가 원본과 바이트 일치 |
| Swift 회귀 | 기존 CI의 3개 Swift 파일을 Xcode SDK로 컴파일 후 실행 | 55 assertions / 0 failures |
| Android 빌드 | JDK17/SDK36, 새 prebuild 후 `:app:assembleDebug --no-daemon` | 성공; 316 tasks 실행, APK 라이선스·폰트 확인 |
| iOS 빌드 | Xcode26.6, Pods1.16.2, 새 prebuild/Pods 후 Debug Simulator `xcodebuild` | 성공; 별도 `/tmp/scrum162-stage4-derived-data`의 새 앱 확인 |
| 네이티브 실행 | 새 APK/iOS 앱 설치 후 Pixel Tablet API36·iPad Pro11(M5)/iOS26.5 실행 | 양쪽 모두 가로 화면·정적 로고·한글 부제 표시 확인 |

폰트는 네이티브에 내장하므로 JS export에 TTF가 없는 것을 누락으로 판단하지 않는다. 기존 CI는 필터 없는 전체 Jest에서 `Logo.test.tsx`를 실제 실행 대상으로 포함한다. CI의 두 플랫폼 prebuild/빌드 경로에도 라이선스 plugin이 적용되며 workflow와 필수 검사 이름은 변경하지 않았다. 위 결과는 로컬 실행이며 새 원격 CI를 실행하거나 통과로 보고하지 않는다.

#### 종료 기록·남은 경계

- 4단계의 화면 코드는 3단계와 같다. 최종 기본 280dp 화면을 양쪽 새 앱에서 다시 확인했고, 140/332dp 비교는 3단계 증빙을 유지한다. 모든 실행은 가로 방향이다. 3x 실기기·VoiceOver/TalkBack 전체 조작·네이티브 전체92개/OS·실제 BE 연동은 수행하지 않았다.
- 최종 커밋 대상으로 Astra의 좁은 재검토를 진행하며, 그 SHA와 판정은 커밋 뒤 최종 작업 보고와 외부 백업의 `evidence/stage4/astra-final-review.json`에 기록한다. 검토에서 추가 변경을 요구하지 않은 임의 로고 크기 정책·전체 화면/모션·접근성 전체 조작 시험은 이번 범위에 추가하지 않는다.
- 실행 로그·명령·환경·실패와 수정 증거는 `/tmp/scrum162-evidence/stage4/`와 기존 외부 백업의 `evidence/stage4/`에 보관한다. `font-license-red.log`/`font-license-green.log`, `android-app.png`/`ios-app.png`를 포함한다. iOS 원본 캡처 축과 실제 가로 실행을 구분한다.
- npm 감사 요약 17건(low 9 / moderate 8), 기존 의존성의 deprecated/설치 스크립트 안내·빌드 경고는 남아 있다. 자동 dependency/audit 수정이나 설치 스크립트 승인 정책 변경은 하지 않았다. 전체 감사 통과를 의미하지 않는다.
- 기존 159 변경 10개의 백업/stash와 다른 7개 worktree의 HEAD/index/diff/파일 내용은 보존됐다. iOS 앱과 Metro는 사용자가 확인할 수 있도록 유지한다. PR·push·병합·Jira 변경·다음 Subtask는 별도 요청 없이 진행하지 않는다.

### SCRUM-168 1단계 — 작업 공간·계약·기준선 확인 · 2026-11-14

사용자가 승인한 6단계 계획 중 **1단계만 완료**했다. 이번 변경은 착수 기록이며 제품 코드·테스트·의존성·CI·네이티브 설정은 변경하지 않았다. 2단계 AC별 기존 증거 매핑과 신규 테스트 작성은 아직 시작하지 않았다.

#### 출발점과 보존

- 작업 공간: `/Users/youngjun/.codex/worktrees/scrum-168-contract-security/frontend`, branch `feature/SCRUM-168-contract-security`.
- FE 출발점: development [`41875136bfb4c3569f9459293013b9f01d317ec0`](https://github.com/DodamDodam-Capstone/frontend/commit/41875136bfb4c3569f9459293013b9f01d317ec0). [SCRUM-167 PR #36](https://github.com/DodamDodam-Capstone/frontend/pull/36)의 2026-11-13 15:00:52 KST squash 병합 커밋이다. GitHub branch SHA와 fetch 후 `origin/development`의 일치를 확인하고 `--no-track`으로 새 브랜치를 만들었다. 공유 이력 재작성이나 기존 development checkout의 pull은 하지 않았다.
- BE 기준: development [`1e66ddb895789bbaf72c21e3b76441bce251aa61`](https://github.com/DodamDodam-Capstone/backend/commit/1e66ddb895789bbaf72c21e3b76441bce251aa61). 아래 계약 링크는 이 SHA에 고정한다.
- Jira [SCRUM-168](https://dodamdodam.atlassian.net/browse/SCRUM-168): 계획123-S4, 담당 고영준, 해야 할 일. 선행121·165·166·167은 완료, 부모123은 진행 중이다. 현재 스프린트 종료는 **2026-11-17 18:00 KST**이며 과거11/3 목표와 구분한다. Jira 상태·스프린트·댓글은 변경하지 않았다.
- 원래 checkout의 변경10개와 번역 worktree의 변경7개를 포함해 기존8개 작업 공간의 HEAD·브랜치·index 항목·diff·미커밋 파일 SHA-256을 전후 대조해 보존했다. 없어져 prunable로 표시된 과거 임시 worktree는 정리하지 않았다. 원래 경로의 `AGENTS.md`를 적용하며 새 worktree에 하위 AGENTS는 없다.

#### 적용 계약과 책임 경계

API 계약 **v3.1**, OpenAPI 문법 `3.0.3`과 `info.version: 3.1.0`을 구분한다. Jira가 참조하는 원문 공통 계약v0.4는 앞선 작업에서 출처로 기록한 자료이며 원문 세부 절 직접 대조를 수행했다고 주장하지 않는다. 이번에는 현재 게시된 다음 계약의 파일·절을 적용한다.

| 고정된 파일·절 | SCRUM-168 적용 내용 |
| --- | --- |
| [공통 §3·3.1·3.2·5](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/api/01-common.md) | 쿠키·POST CSRF·갱신, envelope와 예외, no-store, 오류 정보, 서버 추적 ID와 업무 ID, 민감정보 비기록 |
| [인증 §4.2~4.4·6.1·6.3~6.7](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/api/02-auth.md) | 인증번호·검증 토큰·가입·로그인의 실제 DTO, CSRF 발급, 로그인·로그아웃 갱신, logout204 |
| [보호자 §4.8·6.12~6.13](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/api/04-guardian.md) | PIN 본문·앞자리0, PIN 오류와 세션 만료 구분, lock0바이트 |
| [대화 §4.10·7.1·7.3·7.7](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/api/06-conversations.md) | clientRequestId JSON 운반, 시작201/200·429, resume/end0바이트와 명시적 종료 재확인 |
| [오류·복구 §9·미정 값 §10](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/api/08-errors-and-validation.md) / [OpenAPI paths·responses·schemas](https://github.com/DodamDodam-Capstone/backend/blob/1e66ddb895789bbaf72c21e3b76441bce251aa61/docs/p0/Integrated_OpenAPI.yaml) | endpoint별 HTTP/code·필수 필드·헤더, Retry-After, 미확정 값의 경계 |

- 정상 계약 fixture, 공통 운반 fixture, 비정상 응답 방어 fixture를 구분한다. 정상 오류의 `X-Request-ID`와 `error.requestId`는 같은 서버 UUID이며 업무 `clientRequestId`와 다르다. 시작201과 같은 endpoint의429에서 요청 준비→client→파서→복구 분류를 연결한다. 서버의 실제 멱등성 검증이나 재시도 스케줄러 구현으로 확대하지 않는다.
- 비밀번호·PIN·인증번호·검증 토큰은 해당 DTO의 본문, CSRF는 전용 헤더, 세션은 OS 쿠키 경로를 사용한다. 세션을 요청 DTO에 넣지 않는다. 공통 계층이 URL·로그·별도 영구 저장소·진단 산출물로 복사하지 않는지 검사하며 필요한 메모리 보유와 원문 오류 전달 계약은 유지한다. 일반 query는 그대로 전달되는 API이므로 모든 민감 query 자동 차단을 보장하지 않는다.
- 현재 테스트에서 다루는 인증번호·검증 토큰의 운반 검증도 재사용한다. 다섯 민감값마다 실제 실행·요청 횟수·결과 도달을 함께 확인한다. 웹 storage spy는 RN 전체 저장소 안전성의 증거가 아니다. 진단은 직렬화·전송 전 허용 필드 추출과 수신 후 검사를 유지한다.
- 후속 계정 store173·화면 연결174·실제 서버129·OAuth 실제 복귀 및 운영 쿠키/CORS 검증은 별도 책임이다. D13/D14·D17 미확정 운영값을 fixture 정책으로 만들지 않는다. 기존 클라이언트·파서·복구 API는 재사용하고 실제 결함이 확인될 때만 제품 코드를 최소 수정한다.

#### 승인된 실행 순서와 중간 지점

| 단계 | 수행 범위 | 종료 기준 |
| --- | --- | --- |
|1 작업 공간·계약 | 새 작업 공간, 기준 SHA·명세·환경, 기존 변경 보존, 고정 설치와 기본 검사 | 아래 이번 실행 결과와 보존 대조 확인. 제품 코드 미변경 |
|2 AC별 증거 매핑 | 부모AC1~5 → 기존 테스트 이름·검증 경계 → 누락·후속 책임 | 추가 테스트·정상/방어 fixture·기대 결과 확정 |
|3 계약 연결 보강 | 로그인/조회/로그아웃, 시작201·429의 업무/추적 ID, 기존 늦은 응답·CSRF 복구 재사용 | 실제 요청·파싱·분류·최종 반영과 횟수 확인, 관련 회귀 통과 |
|4 민감정보 비복사 | 확정 DTO별 다섯 민감값과 CSRF, URL·로그·연결된 저장 경로·보고서 | 허용 운반과 금지 복사를 구분하고 미실행으로 인한 잘못된 통과 방지 |
|5 로컬·네이티브·CI 준비 | 전체 Jest·환경·export, 기존 recovery15개×양OS, 변경 영향에 따른 확대 | 누락·중복·cleanup 실패 없이 최신 코드/환경에 결과 귀속 |
|6 리뷰·인계 | Astra 로컬 리뷰, 이 문서·필요한 README, 최종diff·보존 확인 | 로컬 PR 제출 준비. 요청 후 원격CI·GitHub 리뷰, 별도 요청한 병합/Jira 확인 |

2~3시간 회차마다 완료 지점·검증·커밋·다음 한 가지·차단 사항을 보고하고 단계별 사용자 확인 후 이어간다. 단계별 실제 변경과 검증이 있는 경우 SCRUM-168 키로 저장하며 준비만 한 경우 빈 커밋을 만들지 않는다. 이번 로컬 착수 승인은 push·PR 생성·병합·Jira 변경을 포함하지 않는다.

기본 네이티브 실행은 기존 recovery15개를 **각 OS에서 전부** 실행한다. 선택한 일부 사례는 전체 기대 목록과 비교하면 FAIL이므로 판정을 완화하지 않는다. 기존167 합성 프로토콜 실행은 런타임 회귀, 새DTO/ID는 Jest 계약 검증으로 구분한다. 전송·쿠키·취소·인증 수명주기·패치 변경 또는 Jest만으로 판단 불가능한 누출이 발견되면 관련 신규 사례와92개/OS 전체 행렬의 영향 범위를 정한다. 새 진단 행동을 추가할 때만 probe·receiver·report의 stage/허용필드/필수check/기대목록/cleanup을 함께 보강한다. 기존167 결과를168 신규 행동 검증으로 재명명하지 않는다.

#### 이번 실행 결과

로컬 환경은 macOS **27.2.1 (26B131), arm64**, Node **24.20.0**, npm **11.19.0**이다. 새 작업 공간의 제품/테스트/lockfile은 출발점41875136과 동일하다.

| 명령·확인 | 실제 결과 |
| --- | --- |
| `npm ci` | 성공. 967개 설치, Expo57.0.33/core57.0.26의 기존 네이티브4개 파일 패치 확인. lockfile 미변경 |
| `npx --no-install expo install --check` | 온라인 검사 성공, `Dependencies are up to date` |
| `npm run lint` | 성공, 오류·경고0 |
| `npm run typecheck` | 성공 |
| `npm test` | **26 suites / 704 tests 통과**, snapshot0. 기존 기준선이며168 신규 테스트는 아직 없음 |
| 기존8개 작업 공간 | HEAD·브랜치·index 항목·diff·변경파일 내용 보존 |

설치 중 감사 요약은 low9·moderate8, high/critical 보고0이며 deprecated 및 allowScripts 미등록 경고가 남아 있다. 이번에 의존성·설치 허용 정책을 변경하거나 `npm audit fix`를 실행하지 않았다. 별도 전체 재감사·취약점 수정 완료로 보고하지 않는다.

`test:env`, 양OS export·Swift 직접 실행·네이티브 빌드·probe·원격CI는 이번1단계에서 실행하지 않았다. 이들은5단계 및 PR 요청 후 검증으로 구분한다. 현재CI가 전체Jest를 실행하고 환경 주입·양OS export·Swift 회귀·양OS 빌드를 수행하는 것은 확인했으며 실제 OS probe 실행은 포함하지 않는다. 과거167의704/Swift55/네이티브92 결과를168 변경 후 통과 증거로 재사용하지 않는다.

증빙: `/private/tmp/scrum168-stage1-20261114-3px9ymgn/`의 `npm-ci.log`, `expo-check.log`, `lint.log`, `typecheck.log`, `jest.log`와 각 명령의 JSON 결과, `preservation-before.json`, `preservation-after.json`, `preservation-result.json`. 로그는 로컬 임시 증빙이며 저장소에는 이 요약만 남긴다.

#### 문서·현재 설정 차이와 다음 작업

CONTRIBUTING·팀/Jira 가이드·README·SECURITY·PR 템플릿·테스트 계획·실제 workflow는 위 FE 출발점에서 확인했다. 팀/Jira 가이드에는 다른 Write 권한자 승인1건 문구가 남아 있다. 반면 원래AGENTS·10/16 결정·README는 최신 GitHub GPT/Codex 리뷰를 요구한다. 11/14 development Ruleset21153783은 승인0, last-push 승인false, 대화 해결, strict 필수검사 `frontend-quality`·`gitmoji-conventional-title`·`jira-issue-key`, squash다. 차이를 기록하고 보호 설정이나 협업 문서를 이 작업에서 변경하지 않는다.

**현재 완료:** 1단계 작업 공간·계약·기존 기준선 확인. **다음 한 가지:** 사용자 확인 후2단계 AC1~5의 테스트별 증거·누락 매핑. **현재 차단:** 없음. 구현·전체SCRUM-168 완료, 원격CI·실서버 성공으로 확대하지 않는다.


### SCRUM-168 2단계 — 완료 기준별 증거·추가 사례 확정 · 2026-11-14

FE `41875136bfb4c3569f9459293013b9f01d317ec0`, BE `1e66ddb895789bbaf72c21e3b76441bce251aa61`와 Jira168·부모123의 상태·범위를 다시 조회해1단계와 같음을 확인했다. 읽은 작업 HEAD는 `9fad3a9baffea8ddbde11781cbcd3ec2ad67fc32`다. 아래는 실제 테스트 이름과 소스의 정적 대조 결과이며 새 테스트 실행 결과가 아니다. 제품 결함을 새로 재현한 것은 없고, 정상 DTO로 연결한 증거의 공백을 확인했다.

#### 부모 AC1~5와 재사용할 증거

파일 링크의 이름은 현 소스의 `it`/`it.each` 제목 그대로다. `%s`·`%i`·`$name` 등은 기존 매개변수 표기다.

| 완료 기준 | 기존 파일·정확한 테스트 이름 | 입증 범위·남은 경계 |
| --- | --- | --- |
| AC1 쿠키·POST CSRF | [client.test.ts](../src/api/client.test.ts): `생성만으로 요청하지 않고 GET은 쿠키 포함·캐시 금지·redirect 거절 설정으로 전송한다`, `동시 최초 POST는 하나의 CSRF 발급을 공유하고 발급 전에는 전송하지 않는다` | credentials/include·no-store·redirect/error와 초기 발급 공유. 실제 OS 쿠키 저장·송수신 증거와 구분 |
| AC1 인증 후 갱신 | [authTransition.test.ts](../src/api/authTransition.test.ts): `로그인 성공의 원래 응답을 보존하고 새 CSRF를 다음 POST에 사용한다`, `로그아웃 204는 0바이트 POST를 유지하고 익명 CSRF를 다시 준비한다` | 전환·갱신 프로토콜. 로그인 응답은 authenticated fixture이며 전체 정상 DTO 흐름은 C1에서 보강 |
| AC2 JSON·204 | [response.test.ts](../src/api/response.test.ts): `%i JSON envelope에서 nullable DTO 값을 보존한다`, `data:unknown을 변형하지 않으며 업무 DTO를 보증하지 않는다: %#`, `허용한204는 Content-Type이나 본문을 요구하지 않고 읽지 않는다` | envelope·null·204 본문 미읽기. 공통 파서가 업무 DTO validator라는 뜻은 아님 |
| AC2 0바이트 POST | [requestBody.test.ts](../src/api/requestBody.test.ts): `%s의 POST에 body를 추가하지 않고 쿠키·CSRF를 적용한다`; [response.integration.test.ts](../src/api/response.integration.test.ts): `0바이트 lock 요청의204는 읽기나 JSON 변환 없이 완료된다` | logout/lock/resume/end의 body 부재와 요청→응답 연결. 같은 사례 중복 추가하지 않음 |
| AC2 음성·빈 본문 | [response.binary.test.ts](../src/api/response.binary.test.ts): `성공 bytes를 변경하거나 JSON으로 읽거나 clone하지 않는다`, `0바이트200은 FE 빈2xx 규칙으로 거절하며204 성공으로 바꾸지 않는다`, `실제 client의 음성 GET은 쿠키를 포함하고 CSRF 발급 없이 bytes를 인계한다` | 합성 bytes 운반·빈200 거절. 실제 재생/codec·D13/D14 형식 확정 증거는 아님 |
| AC2 OAuth·302 | [oauth.test.ts](../src/api/oauth.test.ts): `복귀 URI나 그 query를 OAuth 시작 URL에 붙이지 않는다`, `주소 준비만으로 fetch·OS 이동·원문 로그를 실행하지 않는다`; [response.binary.test.ts](../src/api/response.binary.test.ts): `redirect:error로 거절된 전송을 관측302로 바꾸지 않는다` | 주소 준비와 redirect 결과 분리. 실제 브라우저 이동·복귀/세션 인계는126·129 |
| AC3 오류 전달 | [response.test.ts](../src/api/response.test.ts): `fields 누락만 빈 배열로 호환하고 미정의 필드를 결과로 복사하지 않는다`, `fields의 이름·사유를 전달하되 임의 원문 필드는 전달하지 않는다`, `대화 시작409 ACTIVE_CONVERSATION_EXISTS에서만 ID 확장을 보존한다` | code/fields/requestId 및 문맥별 확장. 정상 헤더/본문 추적ID 일치는 C3에서 연결 |
| AC3 HTTP/code 분류 | [recovery.test.ts](../src/api/recovery.test.ts): `%i %s를 별도 복구 종류로 전달한다`, `미등록 조합 %i %s를 인증 만료나 재시도로 추측하지 않는다`; [authContext.test.ts](../src/api/authContext.test.ts): `인증 성공+CSRF 갱신503 실패에도 전환 문맥과 인증 결과를 보존한다` | 순수 분류와 인증/갱신 결과 분리. 실제 화면·store 소비는173·174 및 해당 기능 책임 |
| AC3 늦은 반영 | [recovery.integration.test.ts](../src/api/recovery.integration.test.ts): `로그아웃 후 $nextAccount 상태에서 이전 $name 본문이 상태·CSRF를 바꾸지 않는다`, `파싱 완료 후 추가 await 중 재로그인해도 $name 결과를 반영하지 않는다`, `현재 문맥의 정상 결과는 반영된다` | 최소 수신자의 마지막 await 뒤 commitIfCurrent 및 긍정 대조군. 모든 실제 화면이 연결됐다는 증거는 아님 |
| AC3·4 동시성 | [recovery.integration.test.ts](../src/api/recovery.integration.test.ts): `동시401은 한 번만 만료·통지하고 원래 POST를 재실행하지 않는다`, `만료 통지의 비동기 정리가 끝날 때 새 로그인을 덮어쓰지 않는다`, `같은 버전의 두403은 복구1회로 연결되고 로그인 유지·원래POST2회를 보존한다` | 세대별 만료·비동기 정리·CSRF single-flight. 기존 회귀로 재사용 |
| AC4 자동 재전송 금지 | [response.integration.test.ts](../src/api/response.integration.test.ts): `%i 오류 해석이 CSRF 갱신이나 POST 재전송을 일으키지 않는다`; [csrfRecovery.test.ts](../src/api/csrfRecovery.test.ts): `분류한 CSRF 오류만 복구하고 원래 POST를 재실행하지 않는다` | 401·403·429·503와 명시적 CSRF 복구. C3에서도 업무 POST1회 확인 |
| AC4 대기·준비 실패 | [recovery.test.ts](../src/api/recovery.test.ts): `%s를 정확한 초로 전달한다`, `누락은 대기 시간이 확정되지 않은 상태다`, `%s를 기본 지연이나 즉시 재시도로 보정하지 않는다`; [csrfFailure.test.ts](../src/api/csrfFailure.test.ts): `초기429에서 POST는 미전송이며 헤더를 먼저 전달하고 공유된 본문을 한 번만 읽는다`, `인증 성공 뒤 갱신%i 실패를 인증 결과와 분리하고 POST를 재전송하지 않는다` | Retry-After 정수 초/누락/invalid와 인증 성공 후 실패 분리. 임의 기본 지연이나 scheduler 추가 없음 |
| AC5 민감값 운반 | [requestBody.test.ts](../src/api/requestBody.test.ts): `JSON에만 합성 자격 증명을 담고 URL·로그·저장소로 복사하지 않는다`; [recovery.security.test.ts](../src/api/recovery.security.test.ts): `성공 응답까지 처리해도 자격 증명은 요청 본문·CSRF 헤더에만 전송한다` | 기존 password/PIN/code/verificationToken 운반 증거. login에 여러 값을 함께 넣은 fixture는 endpoint DTO 증거가 아니므로 S1·S2와 기존 사례 보강 필요 |
| AC5 오류·예외 비복사 | [recovery.security.test.ts](../src/api/recovery.security.test.ts): `오류 원문·fields·requestId를 메모리에 보존하면서 로그·저장소·추가 URL로 복사하지 않는다`, `%s 예외의 합성 민감값을 반환·로그에 노출하지 않는다`; [csrfFailure.test.ts](../src/api/csrfFailure.test.ts): `HTTP 실패 객체를 직렬화해도 원시 Response 본문·쿠키를 포함하지 않는다` | 오류 원문의 필요한 메모리 보유와 외부 복사 금지를 구분. 예외 fixture에 인증번호·검증 토큰 추가 예정 |
| AC5 진단 출력 | [report.test.js](../scripts/native-session/report.test.js): `전송 직전 원시 CSRF 실패·응답·예외·임의 키를 enum/count/boolean으로 제한한다`; [recoveryReceiver.test.js](../scripts/native-session/recoveryReceiver.test.js): `보고서는 허용된 검사·횟수만 기록하고 원문·헤더·임의 필드를 버린다` | 송신 전·수신 후 허용 필드 추출. 실제 OS probe는5단계, 개발자 도구 전체의 민감값 제거를 보장하지 않음 |

`response.integration.test.ts`의 기존201은 자녀 생성이며, `clientRequestId`의 기존 사례는 FormData 운반이다. 대화 시작 JSON의 업무ID와 서버 추적ID를 연결한 정상201·429는 없다. `response.test.ts`의 `body UUID를 v4로 제한하지 않고 헤더 ID 불일치·Retry-After를 원형 보존한다`와 `recovery.test.ts`의 `fields 누락의 빈 배열과 서로 다른 본문/헤더 requestId를 보존한다`는 비정상 입력의 보존 시험이며 정상 서버 계약의 ID 일치 증거로 쓰지 않는다.

#### 3단계에 추가할 정상 계약 사례 — 아직 미구현·미실행

기존 [response.integration.test.ts](../src/api/response.integration.test.ts)에 아래3개만 추가한다. 실제 prepareRequestBody/client/parser/classifier와 최소 동기 수신자를 사용하고 fetch 응답만 합성한다. 업무 DTO validator·상태 store·API별 service·새 공용 테스트 프레임워크를 만들지 않는다.

| 사례·예정 제목 | 요청·기대 결과·종료 조건 |
| --- | --- |
| C1 `확정 DTO로 로그인·계정 조회·0바이트 로그아웃과 CSRF 갱신을 연결한다` | 동일 client에서 GET csrf→POST login→GET csrf→GET me→POST logout→GET csrf, 총6회. login은 email/password만, 응답은 AccountView 전체 필드와 nullable 값. me는 body·CSRF 헤더 없는 GET. logout은 로그인 후 token을 쓰는 body 없는 POST,204 본문 미읽기. 인증 결과·갱신 성공을 각각 확인하고 마지막 await 후 현재 문맥에서만 테스트 상태를 반영한다. 로그인/로그아웃 POST 각1회, 최종 prepareCsrf는 추가 요청 없이 성공 |
| C2 `대화 시작201의 업무 ID와 서버 추적 ID를 구분하고 Location을 자동 요청하지 않는다` | POST children/{childId}/conversations에 clientRequestId=A 하나만 보냄. StartConversationResult의 conversationId/status/startedAt/serviceDate/scheduledEndAt을 그대로 인계. 서버 X-Request-ID=B, A≠B. 명세의 상대 Location 보존, 분류 none·현재 문맥 반영1회. csrf1회+업무POST1회, 추가 GET 없음 |
| C3 `대화 시작429의 추적 ID·대기 정보를 전달하고 인증 만료·자동 재전송하지 않는다` | 같은 시작 DTO의 A와 별개인 B를 오류본문 requestId와 X-Request-ID에 동일하게 사용.429 RATE_LIMITED·fields·Retry-After 전달, rate_limited 분류·현재 문맥 유지. Retry-After의2초는 합성 관측값이며 운영 기본값이 아님. csrf1회+업무POST1회, 오류 해석 뒤 추가 발급·POST·만료 통지 없음 |

기존 authTransition 성공 fixture, 확정 DTO 로그인→CSRF까지만 연결한 response.integration 사례, 로그인 body 없는 recovery.integration 전환 helper를 C1 전체 흐름의 증거로 대체 인용하지 않는다. 늦은 응답·single-flight·만료 사례는 위 기존 테스트를 회귀 실행하며 복제하지 않는다. C2·C3의 classifyRecovery operation은 기존 `general`을 사용한다.

#### 4단계에 보강할 비복사 사례 — 아직 미구현·미실행

[recovery.security.test.ts](../src/api/recovery.security.test.ts)의 기존 출력/웹 storage 관측·정확한 URL 대조를 재사용한다. 정상 계약 오류는 민감값을 echo하지 않으며, 오류 message/fields에 민감값을 넣은 기존 방어 fixture는 그 목적을 유지한다.

| 대상 | 확정할 관측·변경 |
| --- | --- |
| 비밀번호·CSRF·세션 | 기존 성공 사례를 email/password와 정상 AccountView 응답으로 보강한다. 이는 요청 운반/분류 시험이며 전체 인증 전환은 C1이 담당한다. body·CSRF 헤더 허용 운반, Set-Cookie가 선택 메타데이터·진단으로 복사되지 않음, credentials/include·caller Cookie/Authorization 부재를 확인. 세션을 DTO에 넣지 않음 |
| S1 `PIN 해제 오류를 전달하면서 PIN을 URL·로그·저장소로 복사하지 않는다` | 실제 GuardianUnlockRequest `{pin}`으로 POST guardian/unlock. 앞자리0인4자리 문자열 보존,400 PIN_INVALID 정상 오류를 parse/classify해 pin_invalid 인계, 현재 문맥 유지. csrf1회+POST1회, 정상 결과 도달·오류 인계까지 확인해 미실행 통과 방지 |
| S2 `인증번호 검증과 가입에서 번호·검증 토큰을 허용 본문 외부로 복사하지 않는다` | verify에 challengeId와 앞자리0인6자리 code→200 VerificationGrant의 verificationToken/tokenExpiresAt→signup에 verificationToken/password→201 accountId. 토큰은 UUID+점+43자 Base64url 형식의 합성값, 새 비밀번호는15~128 코드포인트. 파싱한 토큰의 메모리 전달은 허용하며 URL·로그·웹 storage로 복사하지 않음. csrf1회+각POST1회, 가입 뒤 자동로그인·추가 발급 없음. Location의 실제 endpoint 형태를 임의로 확정하지 않음 |
| 예외·진단·취소 | 기존 transport/body 예외 fixture에 code·verificationToken을 포함한다. 오류 원문 보유·취소/복구 실패·report/receiver 허용목록 테스트를 재사용하고 새 진단 프레임워크는 만들지 않는다 |

검사는 실행된 요청·정확한 본문·응답 읽기·분류·수신자 호출 횟수를 함께 확인한다. `console.log/info/warn/error/debug`와 웹 `localStorage/sessionStorage.setItem` spy의 통과 범위는 해당 JS 경로다. 제품 소스의 저장 API/로그 호출 및 신규 import를 함께 검토하며 RN AsyncStorage/SecureStore 전체·OS 쿠키 저장·DevTools/전이 의존성 안전성으로 확대하지 않는다. 세션 쿠키의 OS 보관은 인증 전송에 필요한 경로이고 별도 영구 저장소 복사 금지와 구분한다.

#### 검증·후속 책임·이번 종료 지점

- 3단계는 대상 integration 테스트와 기존 client/authTransition/requestBody/response/binary/oauth/authContext/recovery/csrfRecovery/csrfFailure 회귀 및 lint/typecheck를 실행한다. 4단계는 보안·본문·진단 report/receiver 회귀와 필요한 정적 검사를 실행한다. 실패하면 먼저 결함을 재현하고 제품 코드 수정 필요성을 판단한다.
- 5단계 전체 Jest·test:env·양OS export와 recovery15개×양OS를 실행한다. 현재CI는 전체Jest를 발견하므로 기존 파일의 신규 테스트도 포함되며 runtime probe는 CI 밖의 로컬 증거다. 신규 native 행동이 필요할 때만1단계의 probe/receiver/report 동시 보강 조건을 적용한다.
- 공통 계층은 결과·문맥·복구 의도를 인계한다. 실제 계정 정리173·화면/store 소비174, 해당 기능124/125, OAuth 실제 이동/복귀126, 실제BE/쿠키/CORS·서버 멱등성129의 책임은 유지한다. 129 완료를168의 새 선행으로 만들지 않는다. 현재 단계에서 이슈·운영값·승인 절차를 추가하지 않았다.
- 이번2단계는 문서만 변경했다. 실제 테스트 제목·파일 링크·diff 공백 오류를 검증하고, 제품/테스트/스크립트/설정71개 파일의 SHA-256과 기존8개 작업 공간 보존을 확인한다. 제품 변경이 없으므로1단계의26 suites/704 tests 기준선을 반복 실행하지 않았으며 신규 사례는 아직 통과로 표시하지 않는다.
- 증빙: `/private/tmp/scrum168-stage2-20261114-uq603ya4/`의 코드 해시·테스트 참조 검증·작업 공간 스냅샷·최종 결과. 저장소에는 이 요약만 남긴다.

**2단계 완료 지점:** AC별 재사용 증거와 계약3개·보안2개 추가 사례 확정. **다음:** 3단계 계약 연결 테스트 구현. **차단:** 없음. 사용자의 후속 지시에 따라 단계별 검증을 통과하면 자동으로 다음 단계로 진행하고, 전체 구현·검증·로컬 리뷰 후 보고한다. push·PR·병합·Jira 변경은 별도 요청 범위다.


### SCRUM-168 3단계 — 정상 계약 연결 테스트 · 2026-11-14

- [response.integration.test.ts](../src/api/response.integration.test.ts)에2단계 C1~C3를 구현했다. 로그인 email/password→AccountView→me→0바이트 logout204→CSRF의6회 요청, 대화 시작201·429에서 업무 clientRequestId와 서버 추적ID 구분·오류본문/헤더ID 일치·Retry-After·최종 현재 문맥 반영을 확인한다. 예상 요청 목록으로 자동 재전송·Location 추적·추가 발급 부재를 검증한다.
- 기존 csrf fixture에 선택 token 인자를 추가했으며 기본값은 유지했다. 제품 코드·의존성·CI·네이티브 소스는 변경하지 않았다. 기존 구현에서 신규 테스트가 처음부터 통과했으므로 제품 결함의 RED→GREEN 수정으로 기록하지 않는다. 실제 BE·OS 쿠키·실제 화면/store 검증과는 구분한다.
- Node24.20.0에서 `npm test -- --runTestsByPath src/api/response.integration.test.ts`: **1 suite/16 tests** 통과(기존13+신규3). 별도 client/authTransition/requestBody/response/binary/oauth/authContext/recovery/recovery.integration/csrfRecovery/csrfFailure 회귀: **11 suites/460 tests** 통과. `npm run lint`, `npm run typecheck`, `git diff --check` 통과.
- 독립 정적 코드 리뷰에서 수정이 필요한 지적은 없었다. 테스트 실행 결과와 별도로 기록한다.
- 증빙: `/private/tmp/scrum168-stage3-20261114-iskk5f9r/`의 `contract-integration`, `api-regression`, `lint`, `typecheck` 로그·JSON. 전체 Jest·native runtime은5단계에서 검증한다.

**3단계 완료 지점:** C1~C3와 관련 회귀 통과. **다음:** 4단계 실제 DTO별 민감정보 비복사 검사. **차단:** 없음.


### SCRUM-168 4단계 — 실제 DTO별 민감정보 비복사 · 2026-11-14

- [recovery.security.test.ts](../src/api/recovery.security.test.ts)의 기존 성공 사례를 email/password→정상 AccountView로 보강했다. 본문 읽기1회·선택 메타데이터의 Set-Cookie 제외·현재 문맥 수신자 도달을 확인한다. 전체 인증 전환은3단계 C1의 책임이며 여기의 일반 request 호출을 로그인 수명주기 예제로 쓰지 않는다.
- S1은 앞자리0을 보존한 PIN으로 guardian/unlock400 PIN_INVALID를 읽고 pin_invalid를 수신자에 인계한다. S2는6자리 인증번호 검증200의 파싱된 verificationToken을 가입 본문으로 전달하고201 accountId/Location을 인계한다. Location은 고정 OpenAPI의 `/api/v1/accounts/{accountId}` 생성 식별 URI 예시를 사용했으며 GET 지원을 가정하지 않는다. 정확한 URL·본문·CSRF 헤더·요청 수로 실행 도달과 추가 요청 부재를 확인했다.
- 기존 transport/body 예외 fixture에 인증번호·검증 토큰을 추가했다. 정상 오류와 민감값을 잘못 돌려준 서버의 방어 fixture를 주석으로 구분했다. 기존 오류 원문 메모리 보유·취소/복구 실패·진단 허용목록 검사는 유지했다. 제품 코드·의존성·진단 runtime은 변경하지 않았다.
- Node24.20.0에서 `npm test -- --runTestsByPath src/api/recovery.security.test.ts`: **1 suite/8 tests** 통과(기존6+신규2). requestBody/csrfFailure/report/recoveryReceiver 회귀: **4 suites/116 tests** 통과. `npm run lint`, `npm run typecheck`, `git diff --check` 통과. 신규 검사는 기존 구현에서 처음부터 통과했다.
- 제품 `src`의 비테스트 파일에서 console·AsyncStorage·SecureStore·웹 storage·파일 쓰기 호출 검색 결과는 없었고 신규 import/의존성도 없다. 이는 정적 조사와 해당 JS 경로의 URL·콘솔·웹 storage 관측이며 RN/OS/전이 의존성 전체의 안전성 보증이 아니다.
- 독립 정적 코드 리뷰에서 수정이 필요한 지적은 없었다.
- 증빙: `/private/tmp/scrum168-stage4-gjfg00j6/`의 `recovery-security`, `security-regression`, `lint`, `typecheck` 로그·JSON.

**4단계 완료 지점:** 실제 DTO의 정상/오류 인계와 비복사 검사 통과. **다음:** 5단계 전체 검사·양OS runtime 회귀. **차단:** 없음.


### SCRUM-168 5단계 — 전체 검사·양OS 복구 회귀 · 2026-11-14

검증 대상은4단계 커밋 `86dd9571d818679fa27e868ef12f46f7dc856b98`다. 제품·lock·native patch·진단 runtime 변경이 없어 계획대로 기존 recovery15개/OS를 재실행했다. 새 DTO/업무ID 검증은 Jest이며 기존 합성 native 프로토콜과 구분한다. 이번 단계는 실행 증빙만 기록한다.

| 실제 실행 | 결과·범위 |
| --- | --- |
| 전체 `npm test` | **26 suites/709 tests 통과**. 기준704에서 계약3·보안2 추가. snapshot0 |
| `npm run test:env` | Android/iOS 각7개 환경 조합, 총14개 통과 |
| `npx --no-install expo export --platform android/ios --output-dir <임시경로>` | 양OS JS/asset export 성공. 색상 환경변수 경고는 남았지만 exit0 |
| manifest·workflow 검사 | `validate_frontend_project.mjs` 통과, Python Jira workflow7개 통과. 실제 workflow 파일 미변경 |
| 설치된 소스의 Swift 회귀 | CI와 같은3개 Swift 소스로 컴파일 후 **55 assertions/0 failures** |
| Android 격리 빌드 | 확정 SHA의 새 archive에서 npm ci→prebuild android→`:app:assembleDebug --no-daemon`, **316 tasks 성공**. Node24.20.0/npm11.19.0/JDK17.0.20.1/API36. 빌드 전후 추적 원본 변경0·패치4개 SHA 일치 |
| iOS recovery | 새 iPad Simulator/iOS26.5에서 **15/15**, 누락·중복·실패0. 기존 Expo57.0.33/core57.0.26 앱 바이너리의 SHA와 native 입력 동등성을 확인해 재사용. 이번 iOS 전체 재빌드는 하지 않음 |
| Android recovery | 새 Pixel Tablet AVD/API36에 위 APK 설치, **15/15**, 누락·중복·실패0 |

Swift 최초 컴파일은 상속된 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk`의 Swift6.4.2 SDK와 Xcode의 Swift6.3.3 컴파일러가 맞지 않아 실패했다. `xcode-select -p`, `xcrun --find swiftc`, `xcrun --sdk macosx --show-sdk-path`로 원인을 확인하고 **그 명령의 SDKROOT만 Xcode의 MacOSX26.5.sdk로 지정**해 같은 소스·검사를 통과시켰다. 시스템 설정·제품 코드·CI를 바꾸지 않았으며 첫 실패 로그도 보존했다.

iOS 최초 개발 클라이언트 연결은 probe 시작 전에 실패했다(수신자 사례0). Metro의 최초 bundle 준비15504ms와 준비 후200 응답을 확인하고 개발 링크로 다시 연결한 실행에서15개가 통과했다. 부분 실행을 성공에 합치거나 검사 제한시간을 바꾸지 않았다. Android는 bundle200 준비 후 시작했다.

양OS에서 필수 check `prepared/result/counts/pairs/cleanupAbsent`, 각 실제 csrf/login/logout/post/get 횟수, 미결 held/activeResponses/waiters0, 쿠키 정리와 issue 부재를 모두 대조했다. 수신자 JSON은 OS별 새 로그로 분리했고 합성 UUID·쿠키값·CSRF 헤더·원문 오류를 포함하지 않는지도 확인했다. wire stage는 기존 **167-6**을 유지하고 외부 증빙만168의 runtime 재실행으로 귀속했다. 기존92개/OS 전체 행렬·실기기·HTTPS/운영 쿠키·실제 BE·OAuth 복귀 완료로 확대하지 않는다.

- Android APK SHA256: `b89c446803e4d56e4f98bcb29d4f77ce3fcb22ba3d01cbe3460c5d217fe06dd8`.
- 재사용 iOS `app.debug.dylib` SHA256: `5ce486b9206acee4f710447f941923bbaa22595dee92b525e887c940fe88542e`. 기존 최종57.0.33 빌드 기록과 일치하며 현재 package/lock/app/plugin/patch 변경0을 확인했다.
- 기존 사용자 기기 대신 새 가상 기기만 사용했다. 검사 후 시험 앱·가상 기기·해당 adb reverse·Metro·수신자를 종료하고8082/48591/48592 포트 반환을 확인했다. 새 시험 기기는 꺼진 상태로 남겼으며 기존 기기 데이터는 건드리지 않았다. 기존8개 Git 작업 공간의 HEAD/index/diff/변경 파일 해시는 일치했다.
- 증빙: `/private/tmp/scrum168-stage5-20261114-xsat432n/`의 각 명령 로그·JSON, `android-build-final-results.json`, `ios-device.json`, OS별 `*-receiver.log`/`*.result.json`, PASS 화면, `runtime-cleanup.json`, `stage5-result.json`. 재현 스크립트·빌드 산출물은 저장소에 넣지 않았다.

**5단계 완료 지점:** 계획한 전체 로컬 검사와 recovery30개 통과. **다음:** 6단계 Astra 로컬 리뷰·문서 인계·최종 보존 대조. **차단:** 없음. 원격CI·GitHub 리뷰·PR·병합·Jira 변경은 수행하지 않았다.


### SCRUM-168 6단계 — 최종 로컬 리뷰·인계 · 2026-11-14

- Astra 독립 로컬 리뷰에서 코드의 Critical/Important 지적0건이었다. 고정 BE OpenAPI·실제 공통 API와 신규5개 테스트의 실행 도달·요청 수·DTO를 대조하고, 저장된 Jest/native 증거도 확인했다. 리뷰어가 테스트를 다시 실행한 것은 아니다. 문서 상단에 이미 끝난 계약·보안 보강을 남은 일로 표시한 Minor1건은 이번 최종 상태 갱신으로 정정했다.
- 최종 변경은 `src/api/response.integration.test.ts`, `src/api/recovery.security.test.ts`, 이 문서, `README.md`의4개 파일이다. 새 테스트5개와 기존 보안 fixture 보강·증거 매핑·재현 설명을 남겼다. 제품 구현의 새로운 결함은 재현되지 않아 client/csrf/parser/recovery·의존성·CI·native 코드를 수정하지 않았다.
- README에 신규 테스트의 기존 CI 포함과 recovery15개/OS 재현·합격 기준·증거 한계를 추가했다. 코드 변경 후 최신 검증은3~5단계의 lint/typecheck·Jest709·환경14·workflow7·양OS export·Swift55·Android 빌드·native30 결과다. 이후 변경은 문서뿐이므로 같은 테스트를 이유 없이 재실행하지 않았다. 테스트 제목41개 참조·신규 제목5개·파일 링크·diff 공백 오류를 대조했다.
- 부모AC1~4의 기존 회귀와 대표 정상 계약 연결, AC5의 실제 DTO/오류/예외 비복사를 로컬 범위에서 확인했다. 계정 정리173·실제 화면/store174·OAuth126·실제 서버129의 후속 책임을 유지하며 부모123의 전체 완료를 선언하지 않는다. 129 완료는168의 새 선행이 아니다.
- 기본 checkout의 변경10개·번역 worktree의 변경7개를 포함한 기존8개 작업 공간을 보존했고, SCRUM-168 관련 파일만 같은 키의 단계별 커밋으로 저장했다. author/committer는 youngjun1227이며 공동 작성자 표기는 없다.

**최종 로컬 완료:** 승인된1~6단계. **다음 한 가지:** 사용자 요청 후 development 대상 PR·원격CI·GitHub 코드 리뷰. **남은 외부 상태:** branch 미push, PR 미생성, Jira168 해야 할 일·부모123 진행 중 유지. 병합·Jira 변경은 별도 요청 범위다. 로컬 구현 완료와 원격/실서버 완료를 구분한다.


### SCRUM-167 1단계 — 작업 공간·계약·API 기준 · 2026-11-04~05

이 절은 승인된 7단계 중 **1단계의 완료 기록과 2~7단계의 구현 계약**이다. 아래 API는 아직 제품 코드에 추가하지 않았다. 기존 단계 기록은 당시의 증거로 보존하고, 이후 단계의 변경·판단·검증 결과를 이 문서에 이어 기록한다.

#### 출발점·적용 근거

- 작업 공간: `/Users/youngjun/.codex/worktrees/scrum-167-error-auth-recovery/frontend`, branch `feature/SCRUM-167-error-auth-recovery`.
- FE 출발점: development [`da9493fb883442e771d0bee99fddef8c5d88d5ec`](https://github.com/DodamDodam-Capstone/frontend/commit/da9493fb883442e771d0bee99fddef8c5d88d5ec). SCRUM-166 PR #35 병합을 포함한다. fetch 후 GitHub branch SHA와 일치를 확인했다. 작업 브랜치의 초기 `origin/development` upstream은 해제했으며, 공유 시 해당 feature branch를 명시한다.
- Jira [SCRUM-167](https://dodamdodam.atlassian.net/browse/SCRUM-167): 계획123-S3, 담당 고영준, 진행 중, 부모123 진행 중. 선행121·165·166은 완료이며 후행168은 해야 할 일이다. 이 단계에서 Jira를 변경하지 않았다.
- 원래 checkout의 변경10개·번역 worktree의 변경7개 및 문서178·165·166·179 worktree의 HEAD/index/미커밋 파일 해시를 기록했다. 해당 변경은 이 작업 공간에 가져오지 않는다. 원래 경로의 `AGENTS.md`를 적용한다.
- BE 기준: development [`bb11afdd2a26888ce05feae29b11df73366fdb7e`](https://github.com/DodamDodam-Capstone/backend/commit/bb11afdd2a26888ce05feae29b11df73366fdb7e). 아래 계약 링크는 모두 이 SHA에 고정한다. API 계약 v3.1과 OpenAPI 문법3.0.3/`info.version: 3.1.0`을 구분한다.

| 파일·절 | 이번 적용 내용 |
| --- | --- |
| [공통 §3·3.1·3.2·5](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/01-common.md) | 세션·CSRF·무효화, 오류 필드, 서버 추적 ID, 비저장, POST 재실행 금지 |
| [인증 §6.1·6.5·6.7](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/02-auth.md) | CSRF 전용200, LOGIN_FAILED와 세션 상실 구분, 로그인/로그아웃 후 갱신 |
| [오류·FE 복구 §9·미정 값 §10](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/08-errors-and-validation.md) | HTTP/code별 복구와 Retry-After, 미확정 운영값을 만들지 않는 경계 |
| [보호자 §6.11~6.14](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/04-guardian.md) / [대화 §7.1·7.3·7.7](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/06-conversations.md) | 권한·내용 차단의 기능 인계, end202의 명시적 재확인 계약 |
| [OpenAPI paths·responses·schemas](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/Integrated_OpenAPI.yaml) | endpoint별 허용 HTTP/code, 오류 타입·필수값·헤더 |
| [AuthStateErrorHandler](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/src/main/java/com/dodamdodam/backend/auth/session/AuthStateErrorHandler.java) / [CsrfAccessDeniedHandler](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/src/main/java/com/dodamdodam/backend/global/auth/CsrfAccessDeniedHandler.java) | 실제 Java의401 AUTHENTICATION_REQUIRED,403 CSRF_INVALID,503 AUTH_STATE_UNAVAILABLE 구분 |

Jira96의 `Backend_P0_Common_Spec.md v0.4`는 이전 원문 출처다. 현재 [OpenAPI source manifest](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/Integrated_OpenAPI.yaml#L5961)에 원문 이름·SHA256이 기록돼 있고, [p0 README](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/README.md#L21)는 원문을 게시하지 않는다고 설명한다. 원문 v0.4의 세부 절 직접 대조는 미실행이며, 현재 Jira94/95와 v3.1의 확인된 정책을 적용한다. 버전 숫자 차이를 충돌로 판정하지 않는다. 현 BE에 CSRF·logout 등 구현은 있지만 이메일 로그인/auth-me/공통429 전체 구현을 확인한 것은 아니다. permitAll 경로 선언을 구현 완료로 해석하지 않으며 실제 서버 검증은129의 책임이다.

#### 파일 경계와 API 결정

`client.ts`가 하나의 쿠키 문맥에 대한 인증 세대를 계속 소유한다. `csrf.ts`의 발급 버전은 토큰 유효성·복구 중복 방지용이며 인증 세대와 용도가 다르다. `response.ts`는 기존의 순수 형식 파서다. 새 `src/api/recovery.ts`는 분류·대기 정보·CSRF 실패 해석을 담당하고 전역 store, 화면 이동, 재시도 scheduler를 소유하지 않는다. DTO·보호자/대화 상태와 실제 화면 반영은 각 기능에 인계한다.

다음 이름·형태를 2~4단계 구현 기준으로 고정한다. 새 타입의 상세 discriminant는 아래 동작과 일치시켜 인접 테스트에서 확인한다.

| API/결과 | 계약 |
| --- | --- |
| `AuthContext` | client에 귀속된 불투명 메모리 객체. 세션값·계정 ID·CSRF token을 담지 않는다. 다른 client의 객체·없는 객체는 유효하지 않다. 숫자 세대를 호출자가 만들거나 수정하지 않는다. |
| 기존 `request(request)` / `ApiResult` | 요청 허용 후 첫 비동기 대기 전에 문맥을 캡처한다. `response`와 `transport_error` 결과에 읽기용 `context`를 추가한다. `not_sent`/`stale_response`는 상태 반영 권한을 제공하지 않으며 기존 kind의 전송 의미를 보존한다. POST의 실제 token 버전은 prepare 이후 헤더를 붙이는 시점에 문맥 내부에 연결한다. |
| 기존 `authTransition(request, classify)` / `AuthTransitionResult` | 전환 시작의 세대 증가 직후 자체 문맥을 만들고 상위 결과의 `context`로 전달한다. operation/outcome/refresh는 계속 분리한다. gate 안의 classifier·갱신은 전환 소유 문맥으로 검사하며, 외부 반영은 gate 해제 후 현재 문맥 검사로 수행한다. 완료 시 새 문맥을 다시 캡처해 이전 결과를 최신처럼 포장하지 않는다. |
| `isCurrentContext(context: AuthContext \| undefined): boolean` | 같은 client·현재 세대·인증 전환 중이 아님을 확인한다. 정상 데이터뿐 아니라 오류와 후속 정리에도 적용한다. CSRF-only 갱신만으로 인증 문맥을 만료시키지 않는다. |
| `commitIfCurrent(context, apply: () => undefined): boolean` | 최종 비동기 처리 뒤 검사와 동기 반영을 연속 실행한다. stale이면 apply 호출0회. Promise 반환 callback은 typecheck에서 거부한다. 내부에서 시작한 비동기 작업의 나중 반영은 이 호출이 보호하지 않으므로 마지막 await 뒤 다시 호출해야 한다. |
| `expireIfCurrent(context, onExpired: (next: AuthContext) => undefined): boolean` | 현재 문맥의 계약상 만료만 한 번 무효화하고 CSRF 준비를 해제한 뒤 동기 통지한다. 같은 옛 문맥의 후속 오류는 false이며 재통지하지 않는다. 비동기 상태 정리는 전달된 next 문맥을 마지막 await 뒤 확인한다. 세대를 이전 값으로 되돌리지 않는다. |
| `recoverCsrf(context): Promise<CsrfRecoveryResult>` | 현재 일반 POST의 실제 전송 token 버전만 복구한다. 결과는 refreshed/already_recovered/skipped/failed로 구분하고 실패 원인을 전달한다. 오래된 문맥·전송 token 없음·인증 전환 중에는 새 발급을 시작하지 않는다. 원래 POST를 실행하지 않는다. 인증 전환은 이 함수를 호출하지 않고 전환 소유 문맥으로 기존 내부 발급 경로를 유지하며, refresh는 기존 CsrfResult를 반환한다. 두 경로는 CsrfFailure의 오류 해석만 공유한다. |
| `parseRetryAfter(raw: string \| null): RetryAfterResult` | valid(seconds)/missing/invalid. HTTP 선택 공백을 정리한 ASCII 십진 정수이며1 이상, JS 안전 정수로 정확히 표현 가능한 값만 valid다. 이는 FE 표현 한계이며 서버 운영 상한을 새로 정하는 것이 아니다. 0·음수·소수·날짜·지수·합쳐진 값·범위 초과를0이나 기본 지연으로 보정하지 않는다. 타이머를 만들지 않는다. |
| `classifyRecovery(result: ParsedApiResponse, operation: RecoveryOperation): RecoveryDecision` | operation은 general/login/conversation_end. HTTP·code·호출 문맥으로 복구 종류와 대기 정보를 반환하는 순수 함수다. 일반 성공으로 로그인 확정을 하지 않는다. 원래 오류 필드·메타데이터를 손실 없이 인계하고 미정의 조합은 unclassified로 전달한다. conversation_end202는 호출자의 EndPendingReceipt 검증 이후에만 적용하며 자동 end 호출은 하지 않는다. |
| `readCsrfFailure(failure: CsrfFailure): Promise<ParsedApiResponse \| undefined>` | 비200 HTTP 실패만166 파서로 읽는다. CSRF 정상200은 전용 parser를 유지한다. non-200 Response와 선택 헤더는 실패 결과에 메모리로 보관하고, body 읽기는 요청/CSRF cookie-header drain 바깥에서 한 번 수행한다. 통신 실패는 HTTP/code를 생성하지 않는다. |

CSRF 실패는 헤더 수신 시 status·선택 헤더를 확보한다. 기존 `requestId`는 유효한 헤더 ID라는 의미를 유지하고, body의 error.requestId와 덮어쓰지 않는다. 본문 지연/읽기 실패도 헤더 정보에 접근할 수 있어야 한다. 일반 요청의 body와 비200 CSRF 오류 body를 새로 logout 대기에 포함하지 않는다. 반면 기존 CSRF 정상 발급/일반 요청의 쿠키 응답 순서는 보존한다.

CSRF 복구는 같은 실패 token 버전의 진행 중 Promise를 공유한다. 늦은 같은 버전 오류가 새로 발급한 token을 다시 지우지 않는다. 그 복구가 실패했다면 동일 요청 문맥의 반복 처리로 무한 재발급하지 않고 실패를 전달한다. 새 시도는 현재 상태와 사용자 의도를 확인한 호출부의 명시적 요청으로 구분한다. 이미 시작된 쿠키 응답을 기다리는 동안 인증 전환이 시작되면 세대를 재확인해 이전 복구를 중단하며, 내부 발급이 자기 gate 또는 자기 inFlight를 기다리지 않게 한다.

#### 오류·복구 결정표

| 입력 | 공통 처리 / 후속 책임 |
| --- | --- |
|401 AUTHENTICATION_REQUIRED | 현재 문맥만 무효화·통지. 로그인 복귀는124/125, 새 로그인 후 CSRF 갱신은165의 전환 경로. 원래 POST 재실행 없음. |
|401 LOGIN_FAILED | 로그인 입력 실패 전달. 다른401/일반 오류를 이 코드로 대체하지 않고 인증 성공/전역 만료를 추측하지 않음. |
|403 CSRF_INVALID | 현재 일반 POST만 위 recoverCsrf 경로. 로그인·현재 업무 상태 확인 정보를 전달. CSRF-only 복구가 로그인 해제 통지를 발생시키지 않음. |
|403 PIN_SETUP_AUTHORIZATION_REQUIRED / PIN_RESET_AUTHORIZATION_REQUIRED / GUARDIAN_UNLOCK_REQUIRED | 목적별 이메일 재인증 또는 PIN 확인 정보 전달. 현재 로그인 전체의 만료로 처리하지 않음. |
|403 CHILD_SESSION_REQUIRED / SERVICE_HOURS_CLOSED,409 CONVERSATION_CLOSING / CONVERSATION_ENDED | 명시 resume·입력/내용/재생 차단·Home 갱신 등 업무 상태를 담당 기능에 전달. 공통 계층에서 화면/대화 자원을 직접 변경하지 않음. |
|400 VALIDATION_FAILED / VERIFICATION_INVALID 및 기타 계약상 업무 오류 | fields/code/requestId와 복구 분류 전달. 자동 반복 없음. ACTIVE_CONVERSATION_EXISTS의 ID 확장은166의 conversation_start 문맥에만 유지. |
|429 RATE_LIMITED | 유효한 Retry-After 이후 시도 가능 정보 전달. missing/invalid는 대기 미확정이며 즉시 재시도를 허용하는0으로 처리하지 않음. 폐기된 challenge의 복구를 대기만으로 확정하지 않음. |
|202 검증된 EndPendingReceipt | conversation_end 문맥에서 Retry-After 이후 동일 end 재확인 정보를 제공. 실제 재확인·종료 판정은141 등 해당 업무 소유. 일반POST 재시도 정책으로 확대하지 않음. |
|503 AUTH_STATE_UNAVAILABLE / EMAIL_DELIVERY_UNAVAILABLE | 확인/전달 장애와 결과 확인 필요 전달. 로그인 성공·비로그인·메일 성공으로 치환하지 않고 Retry-After 유무만으로 POST 재전송하지 않음. |
|미전송·통신/형식/읽기 오류·미등록 HTTP/code·stale | 기존 종류와 메타데이터 보존. 응답/통신 실패를 미전송으로 바꾸지 않음. stale의 성공·오류는 CSRF 변경을 포함한 효과에 적용하지 않음. |

#### 단계별 구현·검증 행렬

| 단계 | 변경/검증 위치 | 중간 완료 기준 |
| --- | --- | --- |
|1 작업 공간·계약 | 이 문서, 현재 Git/Jira/명세/CI와 기존 코드 조회 | 위 출발점·API 결정·기준선 확인. 제품 코드는 미변경. |
|2 오류·메타데이터 | `src/api/recovery.ts`, `csrf.ts`, 인접 `recovery.test.ts`·기존 response/client 테스트 | 분류표, fields/requestId 보존, Retry-After 최소1·누락·잘못된 값·안전 정수 경계, 초기 발급429, 인증 성공+갱신429/503, 오류 body 실패. 실패하는 테스트를 먼저 확인하고 구현 후 통과. |
|3 인증 문맥 | `client.ts`와 `authTransition.test.ts`, 새 `authContext.test.ts` | 요청 전 캡처, 다른 client 거부, 같은 계정 재로그인, 전환 내부/외부 판정, 동시 만료 통지1회, 만료 후 비동기 정리 중 새 로그인 보호. 동기 callback 타입 검사 포함. |
|4 CSRF 복구 | `client.ts`·`csrf.ts`, 새 `csrfRecovery.test.ts` | 발급 중 무효화 뒤 token 복원/준비 성공 없음, 실제 전송 token 버전, 같은 버전 동시/늦은403 중복 발급 방지, 실패 복구 반복 방지, 새 token 오류의 정상 복구, 전환 경쟁·자기 대기 교착 없음, POST1회. |
|5 수신자·회귀·비저장 | `src/api/recovery.integration.test.ts`, 기존 response integration 및 필요한 테스트 수신자 | 지연 성공/오류+로그아웃, 타/동일 계정 재로그인, 파싱 후 추가 await 전환, 정상 대조. final state와 수신자/요청 횟수 모두 검사. 가짜 비밀값이 URL·console·저장소 호출·증빙에 없는지 성공/실패/취소/복구 실패와 message/fields까지 확인. |
|6 Android·iOS | 기존 `scripts/native-session` probe와 receiver 확장 | 양 OS 지연 본문·늦은 오류·CSRF 무효화·복구, 기존 요청/응답/인증 회귀, 요청 횟수·이벤트 순서·cleanup 확인. 서버는 합성 loopback이며 실제 BE 검증과 구분. |
|7 리뷰·CI 준비·인계 | 최종 diff·이 문서·필요한 README 설명 | AC1~6 대응, 로컬 리뷰, 전체 Jest CI 포함,173/174 사용 책임 인계. PR 요청 후 최신 commit의 원격 CI와 GitHub 코드 리뷰를 별도로 확인. |

순서: 1→2→3→4→5→6→7. 단계마다 관련 lint/typecheck/테스트를 실행하고 변경 범위를 확인해 SCRUM-167 커밋으로 저장한다. 사용자의 단계별 보고·확인 후 다음 단계로 진행한다. 별도 Jira 업무나 문서를 매 단계 생성하지 않는다. PR/push/병합/Jira 변경은 별도 요청 범위다.

원격 CI의 `js-quality`는 전체 Jest·lint/typecheck·환경 검사·Expo 검사·양 OS export를 실행하고, Android/iOS job은 네이티브 **빌드**다. loopback 경합 probe의 실제 실행을 대신하지 않는다. 단위·연결 테스트 통과, 양 OS 실행, 원격 빌드/필수 CI, 실제 서버129를 각각 기록한다.

#### 문서·실제 설정 차이

이 작업의 CONTRIBUTING/팀 가이드/README/테스트 계획은 위 FE development 출발점의 파일이다. 기본159 checkout의 미커밋 문서를 적용본으로 가져오지 않는다. development 팀 가이드·Jira 가이드에는 사람 승인1건 문구가 남아 있지만 README·10/16 결정·원래 AGENTS는 최신 GitHub 코드 리뷰를 요구한다. 11/4 실제 development Ruleset은 승인0·last-push 승인false·대화 해결·strict 필수 CI3개·squash이며, main은 승인0이지만 last-push 승인true·merge다. 이 차이를 기록하고 보호 설정이나 팀 문서를 이 작업에서 완화하지 않는다.

#### 1단계 실행 결과와 다음 작업

- 최종 실행 환경: Node24.20.0 / npm11.19.0. 작업 셸마다 `export PATH='/Users/youngjun/.nvm/versions/node/v24.20.0/bin':"$PATH"`로 명시하고 버전을 확인했다. 프로젝트 기준 자체는 `.nvmrc`·package.json이며 위 절대 경로는 이 Mac의 재현 경로다.
- 최초 권한 확장 셸은 Node26.5.0/npm11.17.0을 선택해 manifest 검사에서 실패했다. 고정 버전을 명시하여 설치와 기준선 전체를 재실행했고 아래 최종 결과는 Node24 실행만 사용한다. 제품 코드의 테스트 실패를 수정한 것이 아니다.
- `npm ci` 성공, Expo57.0.31 본문 오류 패치3파일 검증 성공. 설치 감사는 low6·moderate42가 남았으며 high/critical은 보고되지 않았다. 전체 무취약 상태로 표현하지 않는다. fsevents/unrs-resolver 설치 스크립트 allowScripts 미등록 경고는 남았고 허용 설정을 임의로 변경하지 않았다.
- `npm run lint`, `npm run typecheck`, `npm test` 모두 성공. Jest **18 suites / 467 tests** 통과. `npm run test:env`14개, manifest 검사, 온라인 `npx --no-install expo install --check`도 성공했다.
- 이 단계에서 새 기능 테스트·네이티브 실행·export/네이티브 빌드·원격 CI·실제 서버 시험은 실행하지 않았다. 기존 테스트 통과를 SCRUM-167 기능 통과로 보고하지 않는다.
- 로컬 증빙: `/private/tmp/scrum167-stage1/*-node24.log`, 보존 기준 `/private/tmp/scrum167-preservation-before.json`. 임시 파일은 저장소에 포함하지 않는다.
- 11/5 문서 검토에서 일반 POST의 recoverCsrf와 인증 전환 내부 갱신 경로의 혼동을 수정했다. 전환은 gate 안에서 기존 발급 경로를 유지하고 오류 해석만 공유한다. 제품 코드 변경은 없다.
- 현재 완료: **1단계 작업 공간·계약·API 기준·기준선 검증**. 다음 한 가지: 승인 후 **2단계 오류 분류·메타데이터 전달**. 알려진 착수 차단 없음. v0.4 원문 직접 대조와 실서버/미구현 BE 경로의 재현 한계는 위 근거에 남긴다.

### SCRUM-167 2단계 — 오류 분류·메타데이터 전달 · 2026-11-05

- FE/BE development SHA와 Jira167의 AC1~6·담당·진행 상태·선행 완료가 1단계와 같음을 재확인했다. Jira의 현재 active sprint 종료는 **2026-11-17 18:00 KST**로 조회됐다. 과거11/3 목표와 구분하며 스프린트나 Jira를 변경하지 않았다.
- `src/api/recovery.ts`의 `classifyRecovery`는 정확한 HTTP/code 조합과 general/login/conversation_end 문맥으로 분류한다. 원래 ParsedApiResponse를 `result`로 보존하여 code/message/fields/본문 requestId와 헤더 메타데이터를 유지한다. LOGIN_FAILED는 login 문맥에서만 분류하고, 미정의 조합·형식/읽기 오류는 unclassified다. 일반 성공·이동·바이너리를 인증 성공으로 확정하지 않는다.
- PIN_INVALID를 포함한 v3.1의 확정 업무 오류도 별도 kind로 인계한다. AUTH_STATE_UNAVAILABLE와 EMAIL_DELIVERY_UNAVAILABLE를 구분하며, 후자는 폐기된 challenge 확인 후 제한 내 새 발급이 호출부 책임이다. 분류 함수는 화면·store·네트워크·타이머를 변경하지 않는다.
- `parseRetryAfter`는 HTTP OWS를 제외한 ASCII 십진 정수초(1 이상, JS 안전 정수)만 valid로 반환한다. missing/invalid를0이나 기본 지연으로 보정하지 않는다. 대기 정보는 RATE_LIMITED429와 적격 end202에만 붙이며 자동 POST 재전송은 없다.
- **계획 구체화:** 문자열 operation만으로 DTO 검증 여부를 보장할 수 없으므로 end202에는 정확한2필드(conversationId UUID, status=CLOSING)의 최소 방어 검사도 적용했다. 요청한 conversationId 일치·현재 인증·종료 복구 권한은 여전히141 등 호출부에서 검사한다. 전체 DTO 검사나 실제 end 재호출을 대신하지 않는다.
- `csrf.ts`의 비200 HTTP 실패는 선택 헤더를 `meta`로 즉시 전달한다. 기존 `requestId`는 UUID 검사를 통과한 진단 ID이며, `meta.headers.requestId`는 생 헤더로 따로 보존한다. 생 헤더·message·fields에는 민감정보가 들어갈 수 있으므로 결과 전체를 로그/저장소에 기록하지 않는다.
- 원시 Response는 `recovery.ts`의 WeakMap에 원본 실패 객체를 키로 보관하여 공개 실패 객체의 직렬화에 본문/쿠키가 들어가지 않는다. `readCsrfFailure`에 **원본 실패 객체**를 전달하면166 파서로 본문을 한 번만 읽어 결과를 공유한다. 복사·직렬화한 객체에는 본문 읽기 기능을 복원하지 않는다. 본문 읽기는 기존 CSRF/일반 요청의 쿠키 응답 대기에 등록하지 않는다. 정상200 전용 파서·기존 인증 전환 순서·operation/outcome/refresh 분리는 유지한다.
- `response.ts`의 선택 헤더 추출만 `readResponseMetadata`로 재사용했다. 기존 JSON/204/이동/바이너리·오류 형식 해석은 유지한다. 비200 CSRF302는 redirect,204/예상 밖2xx는 format_error, body 실패는 body_read_error이며 HTTP/code를 만들어 넣지 않는다.

| 검증 | 결과 |
| --- | --- |
| 구현 전 실패 확인 | recovery 테스트66건, CSRF 실패 테스트11건이 기능 미구현으로 실패. 이후 구현으로 통과 |
| 새 테스트 | recovery84건 + csrfFailure12건 =96건 통과. Retry-After 경계·오류 분류·메타데이터·동시/반복 본문 읽기·인증 성공+갱신429/503·오류 body 지연 중 로그아웃·비200 예외 포함 |
| 전체 회귀 | `npm test`: **20 suites / 563 tests** 통과. 기존401/403/429/503 테스트에 실제 classifyRecovery 연결 후에도 POST1회 유지 |
| 정적 검사 | `npm run lint`, `npm run typecheck`, `git diff --check` 통과 |
| 로컬 리뷰 | Astra의 읽기 전용 검토에서2단계 범위의 수정 필요 결함 없음. 원격 GitHub 리뷰와 구분 |
| 실행 환경 | Node24.20.0 / npm11.19.0의 명시 경로 사용. package/lockfile 변경 없음 |
| 중간 실패 | 새 meta가 빠진 기존 기대값5건과 새 테스트의 Jest tuple/afterEach 타입을 수정했다. 검사 완화 없이 새 계약의 값을 검증하며 최종 전체 검사 통과 |
| 미실행 | 네이티브 실행/export/빌드·원격 CI·실서버 검증. 의존성이 바뀌지 않아 설치/Expo 호환성/감사를 반복하지 않음 |

로컬 로그는 `/private/tmp/scrum167-stage2/`에 있으며 저장소에 포함하지 않는다. 이 단계의 완료는 오류 정보 전달·분류까지다. **이전 세션의 늦은 결과 반영을 차단하는 인증 문맥과 실제 CSRF 복구 실행은 아직 구현하지 않았다.** 다음 한 가지는 사용자 확인 후3단계 인증 문맥·조건부 상태 반영 구현이다. PR/push/병합/Jira 변경은 하지 않았다.

### SCRUM-167 3단계 — 인증 문맥·조건부 상태 반영 · 2026-11-05

- Jira167의 AC1~6·고영준·진행 중 상태를 재조회했고 2단계와 같음을 확인했다. 구현 출발점은 이 작업 브랜치의2단계 커밋 `c2b6289`다.
- `client.ts`에 client별 불투명 `AuthContext`를 추가했다. 실제 값은 필드 없는 동결 객체이며 세대는 내부 WeakMap에만 보관한다. 일반 요청 허용 후 첫 await 전에 캡처하여 response/transport_error의 읽기 전용 context로 반환한다. 다른 client의 문맥·복사/임의 객체·undefined는 유효하지 않다. 일반 not_sent/stale_response는 반영 문맥을 제공하지 않는다.
- 로그인·로그아웃 전환은 시작 시 기존 세대를 증가시킨 직후 자체 문맥을 캡처한다. 내부 classifier·갱신은 소유 세대만 검사하고, 외부 반영은 gate 해제까지 확인한다. 시작 전 거절은 문맥이 없고, 시작 후 취소/초기 CSRF 실패는 상위 전환 결과의 문맥을 유지한다. operation/outcome/refresh 의미는 유지한다. **현재 문맥이라는 판정은 로그인 성공이나 세션 생존 판정이 아니다.** unchanged/unknown/미전송 결과의 의미를 별도로 처리한다.
- `isCurrentContext`는 같은 client·현재 세대·전환 중이 아님을 검사한다. `commitIfCurrent(context, apply)`는 마지막 await 뒤 검사와 동기 반영을 수행하고, 오래된 문맥이면 callback을 실행하지 않는다. callback의 Promise 반환은 타입 검사에서 거부한다. callback 안에서 별도로 시작한 비동기 작업은 마지막 await 뒤 다시 검사해야 한다.
- `expireIfCurrent(context, onExpired)`는 현재 문맥만 세대 증가·CSRF 무효화 후 한 번 통지하고 next 문맥을 전달한다. 같은 이전 세대의 다른 오류는 재통지하지 않는다. onExpired에서 시작한 비동기 정리는 next 문맥으로 마지막 await 뒤 검사한다. callback 예외에도 세대·token을 이전 상태로 복구하지 않는다. 이 함수는 HTTP를 분류하지 않으므로 호출부는2단계의 정확한 authentication_required 판정 이후에만 호출한다. 임의403이나 LOGIN_FAILED에 연결하지 않는다.
- **계획 순서 보완:** expireIfCurrent가 진행 중인 CSRF 발급보다 먼저 끝나면 이전 token이 복원될 수 있어,4단계 예정이던 최소 발급 revision 방어만 이번 단계에 앞당겼다. invalidate에서 revision 증가·token 제거, issue 시작 시 revision 캡처,200 token 저장 직전 불일치면 `invalidated` 실패를 반환한다. pending은 유지하여 쿠키 응답 대기 순서를 보존한다. 실제 전송 token 버전 연결·recoverCsrf·동시/늦은403 복구 중복 방지는4단계에 남긴다.
- 실제 계정/화면 store에는 아직 연결하지 않았다. 공통 보호와 테스트 수신자 검증이며173/174의 소유 계정 연결·연결 회귀를 대신하지 않는다. guard를 거치지 않는 임의 상태 반영이나 OS의 쿠키 적용까지 차단한다고 주장하지 않는다.

| 검증 | 결과 |
| --- | --- |
| RED→GREEN | 새 authContext 테스트21건이 기존 코드에서 실패한 뒤 구현 후 통과. 진행 중 발급의 늦은 token 복원도 구현 전 재현 |
| 문맥·전환 | 정상 반영 대조, 타 client/복사/없는 문맥 거절, 지연 본문+로그아웃, 같은 계정 재로그인+추가 await, 헤더 stale 유지,4가지 auth outcome, 인증 성공+갱신503, 전환 전/후 취소, 늦은 통신 실패 |
| 만료·발급 | 같은 세대 동시 오류 통지1회, 이전401이 새 로그인/CSRF를 무효화하지 않음, 만료 정리 중 재로그인 보호, 통지 예외 후 무효화 유지, 발급 본문 지연 중 만료 시 이전 token/준비 성공 복원 및 대기 POST 전송 없음 |
| 타입 계약 | async 반영/통지 callback, 임의 문맥 생성, 응답 context 재할당을 `@ts-expect-error`로 검증. typecheck가 해당 제한의 제거도 감지 |
| 전체 회귀 | `npm test`: **21 suites / 584 tests** 통과. 기존 테스트에는 새 context 기대값을 추가하고 기존 미전송/오류/outcome·요청 횟수 검증을 유지 |
| 정적 검사 | `npm run lint`, `npm run typecheck`, `git diff --check` 통과 |
| 로컬 리뷰 | Astra 읽기 전용 검토에서3단계 범위의 수정 필요 결함 없음. 원격 GitHub 리뷰와 구분 |
| 중간 실패 | 구현 편집 중 반환 객체에 타입 구문이 섞인1곳의 문법 오류를 수정했다. 이후 새 테스트·전체 검사 모두 통과 |
| 환경·미실행 | Node24.20.0/npm11.19.0 고정 경로. package/lockfile 변경 없음. 네이티브 실행/export/빌드·원격 CI·실서버 시험은 이번 단계 미실행 |

로그: `/private/tmp/scrum167-stage3/`. 다음 한 가지는 사용자 확인 후 **4단계 CSRF 복구 실행·중복 발급 방지**다. 단계별 기존 기록은 당시의 결과이며 이 절이 현재 완료 지점이다. PR/push/병합/Jira 변경은 하지 않았다.

### SCRUM-167 4단계 — CSRF 복구·중복 발급 방지 · 2026-11-12

- 전용 브랜치의 3단계 `351e160`에서 이어 구현했다. Jira167의 고영준·진행 중·AC1~6이 유지됨을 조회했다. FE development는 `da9493fb883442e771d0bee99fddef8c5d88d5ec`, BE development는 `1e66ddb895789bbaf72c21e3b76441bce251aa61`다. BE [PR #48](https://github.com/DodamDodam-Capstone/backend/pull/48)의 공통 권한·오류 처리가 추가됐지만 이전 BE 기준 이후 `docs/p0` 명세 파일은 바뀌지 않았다. 401 AUTHENTICATION_REQUIRED·403 CSRF_INVALID·503 AUTH_STATE_UNAVAILABLE 계약을 유지한다. BE 코드를 조회한 것이며 실제 서버 시험은 아니다.
- `client.recoverCsrf(context)`는 현재 client의 일반 POST에 실제 사용한 발급 버전만 복구한다. 호출부는 HTTP403 + CSRF_INVALID로 분류한 응답의 context를 전달해야 한다. 이 함수가 context만으로 오류 code를 증명하지는 않는다. GET·다른 client·복사/없는 문맥·인증 전환의 상위/operation 문맥·미전송 결과는 복구 권한을 제공하지 않는다.
- `csrf.ts`의 성공 발급마다 새 불투명 version을 만든다. 동일 token 문자열이 재발급되어도 버전은 구분하며, 무효화 revision 증가와 발급 성공을 혼동하지 않는다. POST는 헤더를 설정할 때 실제 버전을 내부 WeakMap 문맥에 연결한다. token/버전/세대는 공개 AuthContext에 노출하지 않는다.
- 결과는 `refreshed` / `already_recovered` / `skipped` / `failed`다. 이미 복구된 결과도 해당 성공 버전이 현재 유지될 때만 성공으로 반환한다. skipped 사유는 stale_context, ineligible_request, superseded_token이며 실패를 성공이나 미전송으로 바꾸지 않는다. CSRF-only 복구로 인증 세대를 바꾸지 않는다.
- 같은 실패 버전의 진행 중 복구와 완료된 실패를 WeakMap으로 공유한다. 늦은 같은 버전403은 새 토큰을 지우거나 실패한 발급을 반복하지 않는다. failed.failure는 원본 CsrfFailure여서 readCsrfFailure의 본문 한 번 읽기와 메타데이터 보존이 유지된다. 실패 후 호출부가 명시적으로 prepareCsrf를 실행한 새 준비와 새 버전 요청은 가능하며, 원래 업무 POST는 자동 재실행하지 않는다.
- 실제 send의 헤더 응답 Promise를 별도로 추적한다. 복구는 시작 전에 전송된 응답과 기존 CSRF 발급만 기다리고, 준비 중인 새 POST를 자기 대기에 넣지 않는다. 일반 POST와 prepareCsrf는 진행 중 복구를 공유한다. 캐시 준비 직후 복구가 시작돼도 최종 헤더 설정 전에 다시 대기한다. 새 POST는 복구 성공·현재 인증 문맥·미취소 조건에서만1회 전송하며 복구 실패/취소/인증 전환 시0회다.
- 인증 전환은 기존 내부 발급 경로를 유지하며 기존 inFlight·CSRF 대기에 recoveryPending을 추가한다. 복구 쪽은 inFlight를 기다리지 않으므로 서로의 준비를 기다리는 순환을 피한다. 발급 시작 전과 공유/캐시 결과의 마지막 await 후 인증 문맥을 확인한다. 일반 응답 본문·비200 CSRF 오류 본문은 전환 대기에 추가하지 않고 정상 CSRF200 발급의 기존 대기는 유지한다.

| 검증 | 결과 |
| --- | --- |
| 재개 기준선 | Node24.20.0/npm11.19.0, 기존 client/authTransition/authContext/csrfFailure **121 tests** 통과 |
| RED→GREEN | 신규 csrfRecovery **21건**이 recoverCsrf 미구현으로 실패한 뒤 구현 후 통과. 추가 경계4건까지 **25건** 통과 |
| 복구·경합 | 동시/늦은403, 같은 문자열 재발급, 갱신 실패 반복·원본 실패 객체/본문1회, 오래된 성공 재사용 거절,3요청 헤더 대기·신규POST 경합, prepareCsrf 공유, 실패 후 명시적 준비 |
| 인증·취소 | 일반/인증 전환 문맥 구분, 대기POST 취소/전환 시0회, 복구 대기·완료 뒤 이전 세대 성공 차단, 발급 body 중 만료 시 token 복원 방지, 오류 body 대기와 logout 분리 |
| 최종 전체 회귀 | `npm test`: **22 suites / 609 tests** 통과 |
| 정적 검사 | `npm run typecheck`, `npm run lint`, `git diff --check` 통과 |
| 로컬 리뷰 | Astra의 독립 읽기 전용 리뷰에서4단계 범위의 수정 필요 결함 없음. 원격 GitHub 리뷰가 아님 |
| 보존 | 다른7개 checkout/worktree의 HEAD·index·미커밋 상태/내용 해시 유지. package/lockfile·네이티브 설정 변경 없음 |
| 미실행 | 네이티브 경합 실행/export/빌드·원격 CI·실제 BE 시험. 의존성 미변경으로 재설치/Expo 호환성/감사를 반복하지 않음 |

로그: `/private/tmp/scrum167-stage4/`, 최초 RED 로그 `/private/tmp/scrum167-stage4-red.log`. 새 테스트는 기존 CI의 전체 Jest 대상이지만 이번 커밋의 원격 실행 증거는 아직 없다. 다음 한 가지는 사용자 확인 후 **5단계 수신자 연결 회귀·민감정보 비저장 검증**이다. PR/push/병합/Jira 변경은 하지 않았다.

후속 계획의 보완사항도 유지한다. 5단계는 오류 message/fields의 메모리 전달과 URL·로그·영구 저장소 복사 금지를 별도로 검사하고, 웹 저장소 spy만으로 RN 전체 비저장을 주장하지 않는다. 6단계는 원본 refresh/meta를 보고서에 넣지 않고 전송 전에 허용한 필드만 추출하며, OS별 기대 사례/필수 check 누락·중단·cleanup 실패를 통과로 집계하지 않는다. 합성 receiver 자체 테스트는 CI Jest에 포함하고 OS 실행·원격 빌드·실서버129 결과는 각각 구분한다. 실제 계정 store 연결173과 연결 회귀174는 이 단계에 포함하지 않는다.

### SCRUM-167 5단계 — 수신자 연결 회귀·민감정보 비저장 검증 · 2026-11-12

- 전용 브랜치의4단계 `55fc845`에서 이어 진행했다. 제품 API 구현·의존성·네이티브 설정 변경 없이 `recovery.integration.test.ts`와 `recovery.security.test.ts`를 추가했다. 기존4단계 구현에서 새 동작 검사가 처음부터 통과했으므로 새 결함의 RED→GREEN 수정으로 기록하지 않는다.
- 연결 테스트27건은 실제 client →166 응답 파서 →167 분류/복구 →최종 동기 반영을 실행한다. fetch만 합성 응답으로 대체하고, 테스트 내부의 최소 수신자로 최종 accountId·반영/만료 통지 횟수·CSRF GET·업무 POST 횟수를 확인한다. 실제 계정 store/UI 연결173·연결 회귀174를 구현한 것은 아니다.
- 로그인 상태의 성공/401/403 본문이 지연되는 동안 로그아웃, 동일 계정 재로그인, 다른 계정 재로그인을 각각 완료한 뒤 이전 본문을 해제한다. 이전 성공/오류는 최종 상태·통지·CSRF를 바꾸지 않으며 새 준비는 기존 token을 유지한다. 파싱 후 추가 await 중 전환, 만료 callback의 비동기 정리 중 재로그인도 마지막 await 뒤 문맥 검사로 막는다. 현재 정상 결과의 반영을 양성 대조로 검사한다.
- 현재 동시401은 한 번만 만료·통지한다. 같은 버전403 두 건은 CSRF 복구1회를 공유하며 로그인 상태를 유지하고 원래 업무 POST는 각각1회다. 보호자403·503·일반 문맥 LOGIN_FAILED·잘못된 HTTP/code 조합·429를 전역 만료나 자동 POST 재실행으로 확대하지 않는다. CSRF 복구 실패401의 지연 본문은 현재 문맥에서만 만료하며, 재로그인 뒤 도착하면 반영하지 않는다.
- 보안 연결 테스트6건은 성공·오류·CSRF 대기 취소·복구 실패·통신/본문 읽기 예외를 실행한다. 합성 비밀번호/PIN은 의도한 요청 본문, CSRF는 의도한 헤더에만 전달되고 추가 URL 전송·console 출력·관측한 저장소 쓰기는 없다. 오류 code/message/fields/requestId와 선택 헤더는 메모리에 보존한다. 오류 원문에 합성 민감값이 있다는 이유로 파서 결과 전체를 삭제하거나 일괄 마스킹하지 않는다. 원시 예외의 민감값은 오류 결과에 복사하지 않는다.
- 저장소 spy는 웹 localStorage/sessionStorage의 setItem 경로에 한정된다. 별도로 src 제품 코드·App.tsx/index.ts의 import/출력/저장 경로와 직접 의존성을 조회했으며 해당 API 경로에 console·영구 저장 호출은 없다. Expo 전이 의존성에는 expo-file-system57.0.7이 있으므로 RN 자체에 저장 기능이 없다는 결론은 내리지 않는다. OS의 세션 쿠키 관리는 FE가 자격 증명을 별도 저장소에 복사하는 것과 구분한다. 실제 기기 저장·진단 보고서까지 안전성을 입증한 것은 아니다.

| 검증 | 결과 |
| --- | --- |
| 신규 연결·보안 | 연결27건 + 보안6건 = **33 tests** 통과. 지연 단계는 Promise 신호로 제어하며 임의 sleep 없음 |
| 최종 전체 회귀 | `npm test`: **24 suites / 642 tests** 통과 |
| 정적 검사 | `npm run typecheck`, `npm run lint`, `git diff --check` 통과 |
| 중간 실패 | 새 테스트의 중첩 함수에서 ApiResult의 response 타입 축소가 유지되지 않아 타입 검사1건 실패. 확인된 AuthContext를 지역 상수로 캡처하여 해결. 제품 동작 테스트 실패는 없었음 |
| 로컬 리뷰 | Astra 독립 읽기 전용 리뷰에서5단계 범위의 수정 필요 결함 없음. 리뷰어도 신규33건을 재실행해 통과 |
| 출력 증거 | 이번 단계 테스트/정적 검사 로그4개에서 합성 민감값 일치0개. 테스트 소스의 가상 fixture와 실행 출력은 구분 |
| 보존 | 다른7개 checkout/worktree의 HEAD·index·미커밋 상태/내용 해시 유지 |
| CI 연결 | 기존 ci.yml의 전체 `npm run test`가 두 신규 test 파일을 발견·실행한다. workflow 수정 없음. 이번 커밋의 원격 실행은 아직 없음 |
| 미실행 | 네이티브 경합 실행/export/빌드·원격 CI·실제 BE 시험. 의존성이 바뀌지 않아 재설치/Expo 검사/감사는 반복하지 않음 |

로그: `/private/tmp/scrum167-stage5/`. 다음 한 가지는 사용자 확인 후 **6단계 Android·iOS 합성 loopback 검증**이다.6단계에서는 원시 refresh/meta의 진단 보고서 전송을 전송 전 허용 필드 추출로 보완하고, 기대 사례/필수 check 누락·중단·cleanup 실패를 검출한다. PR/push/병합/Jira 변경은 하지 않았다.

### SCRUM-167 6단계 — 진단 보고서 보완·Android/iOS 네이티브 검증 · 2026-11-12

- 전용 브랜치의5단계 `4f582aa`에서 진행했다. Jira167은 고영준·진행 중·AC1~6 유지, FE development `da9493fb883442e771d0bee99fddef8c5d88d5ec`와 BE development `1e66ddb895789bbaf72c21e3b76441bce251aa61`도 동일함을 재조회했다. 이 단계에서 제품 API·App/index·의존성/lockfile·네이티브 설정은 변경하지 않았다.
- `scripts/native-session/recovery.tsx`와 `recoveryReceiver.js`를 추가했다. 실제 Expo global fetch로 정상 대조, 지연 성공+로그아웃/동일·다른 계정 재로그인, 늦은401/403, 파싱 뒤 추가 await, 만료 후 비동기 정리, 동시401·CSRF 복구 공유, 복구 중 새POST 대기, 발급 중 무효화, 복구 실패 본문 지연, 보호자403·503의15개 사례를 검사한다. 호출 횟수·최종 상태·통지·쿠키/token 쌍·cleanup을 각각 확인한다. a/b 계정과 로그인 DTO는 로컬 합성 프로토콜이며 실제 로그인 API DTO로 제안한 값이 아니다.
- 공통 `report.js`를 통해 모든 기존 진단 진입점도 **JSON 직렬화 전** 허용 enum·횟수·boolean만 추출한다. raw refresh/meta·오류 원문·쿠키·token·임의 키는 보고서와 기본 probe 화면에 복사하지 않는다. 기존 API 파서가 오류 원문을 메모리로 전달하는 계약은 유지한다. 수신 후 필터만으로 전송 전 노출을 막았다고 간주하지 않는다.
- auth/response/recovery는 필수 check가 빠지거나 false이면 실패다. 전체 행렬 요약은 OS별 기대 사례의 누락·중복·알 수 없는 사례·일부 선택·중단을 통과시키지 않는다. receiver는 실제 finish와 미결 응답/대기자0을 요구하며 finish 뒤 새 API 요청이 오면 완료 표시를 무효화한다. issue/cleanup 실패 보고서의 pass도 false로 정규화한다.
- Astra 리뷰에서 **늦은 결과의 미반영만 확인하면 읽기/파싱 실패도 PASS가 될 수 있는 검증 공백1건**을 발견했다. 정상 JSON/정확한401·403 분류, stale_context 복구 거절, CSRF 실패401 본문 분류까지 검사하도록 보강했다. 새 검사7건의 실패 후 구현·통과를 확인했고, 보강된 최종 코드로 양 OS 전체 행렬을 다시 실행했다. 제품에서 로그아웃 후 로그인되는 결함을 재현한 것은 아니다.

| 검증 | 결과 |
| --- | --- |
| 재현 후 수정 | 필수 check 누락·finish 누락·이전 finish 재사용·issue/cleanup 실패의 잘못된 PASS를 테스트로 재현 후 수정. 지연 응답 해석/분류 검사 추가 |
| Jest 전체 | `npm test`: **26 suites / 695 tests** 통과.5단계 대비53건 추가 |
| 정적 검사 | `npm run typecheck`, `npm run lint`, `git diff --check` 통과 |
| Android | Pixel Tablet/API36, 개발 APK 재빌드·설치. 복구15 + 요청26 + 인증26 + 응답25 = **92/92 PASS** |
| iOS | iPad Pro11형 M5/iOS26.5 Simulator, 서명 없는 Debug 재빌드·설치. 동일 **92/92 PASS** |
| 최종 행렬 | 총 **184개 고유 사례**. 필수 검사/사례 누락·중복0, 실패/issue0, cleanup 전부true. 관측 대상의 held/activeResponses/waiters0 |
| 출력 경계 | 최종 보고서에 합성 UUID 값0. enum/count/boolean 허용 목록의 직렬화 테스트와 함께 확인했으며 RN 전체 저장소 안전성으로 확대하지 않음 |
| 빌드 근거 | Node24.20.0/npm11.19.0, Expo57.0.31/RN0.86.3, JDK17, CocoaPods1.16.2, Xcode26.6. Android316 tasks 성공·iOS BUILD SUCCEEDED. Expo 본문 보완3파일 SHA 빌드 전후 일치·single-use POST 생성 코드 확인 |
| 환경·중간 실행 | 남아 있던 Android APK가166 본문 패치 전 빌드여서 새로 빌드. prebuild cwd/Pods 실행 경로 오류는 격리 경로·올바른 도구 경로로 수정. 수정 중 Fast Refresh로 중복된 예비 로그는 별도 보존하고 최종 집계에서 제외 |
| 범위·미실행 | 에뮬레이터/시뮬레이터와 HTTP loopback 합성 수신자 검증. 실기기·운영 HTTPS/쿠키 속성·OAuth·실제 BE129·원격 CI는 미실행. 일반 앱 JS export는 제품/설정 미변경으로 이번 단계 반복하지 않음 |

빌드는 `/private/tmp/scrum167-stage6/native-build`의 HEAD archive에서 수행했다. 기존 node_modules를 재사용해 무시되는 네이티브 의존성 빌드 출력은 생성됐지만 소스 패치·패키지 버전은 유지됐다. 원래 checkout·다른 worktree에는 생성 프로젝트를 만들지 않았다. 본문/CSRF 테스트 기한은 기존20초, 제어/정리3초의 진단 값이며 운영 timeout으로 확정하지 않는다.

재현은 기존 receiver·IPv4 localhost Metro 명령을 그대로 사용하고 새 bundle은 `scripts/native-session/recovery.bundle`로 지정한다. `EXPO_PUBLIC_NATIVE_PROBE_CASE` 없이 recovery15/auth26/response25/cases26을 OS별로 순서대로 실행한다. 단일 사례 선택은 진단용이며 전체 통과가 아니다. 마지막 결과마다 필수 check·실제 요청 횟수·cleanup을 확인하고 OS별 기대 목록과 정확히 한 번씩 대조한다.

다른7개 checkout/worktree의 HEAD·index·미커밋 상태/내용 해시가 보존됐음을 최종 확인했다. 양 OS를 일반 index.ts 진입점으로 복귀시켜 bundle 요청을 확인한 뒤 앱·이번에 시작한 가상 기기·Metro·합성 서버와 adb reverse를 정리했다.

최종 증빙: `/private/tmp/scrum167-stage6/native-results-final.log`, `android-matrix.log`, `ios-matrix.log`, `full-test-final.log`, `native-build-evidence.json`과 빌드 로그. 예비/리뷰 보완 전 로그는 이름에 preliminary/before-review-fix로 구분했다. 실제 계정 store173·연결 회귀174와 실서버129는 별도 책임이다. 다음 한 가지는 사용자 확인 후 **7단계 최종 리뷰·CI 준비·인계**다. PR/push/병합/Jira 변경은 하지 않았다.

### SCRUM-167 7단계 — 로컬 최종 리뷰·Expo 호환성 보완·인계 · 2026-11-12~13

기준 HEAD는 `4d3438262d8cc5c9ab52b24b1ca5f6151193ece8`이다. 원격 development `da9493fb`와 Jira 167 고영준·진행 중 상태를 재확인했다. 사용자가 로컬 최종 리뷰·CI와 이후 발견된 Expo 호환성 보완을 승인했다. PR/push/병합/Jira 변경은 수행하지 않았다.

- 온라인 검사가 Expo 57.0.31→~57.0.32, dev-client 57.0.20→~57.0.21을 요구해 실패하여 두 의존성과 lockfile을 갱신했다. React/RN과 API 계약은 유지했다. 공식 tarball SHA512를 registry/lock과 대조했고 기존 fetch 3개 파일의 원본 SHA256이 57.0.31과 동일하여 해당 보완을 유지했다.
- 새 CLI 57.0.33에서 내부 경로·JSON Schema·MCP schema의 Zod 인자 주입 API가 바뀌어 호환성 테스트가 실패했다. 실제 새 함수를 사용해 기존 13개 의미 검증을 유지했다. 프로젝트 Zod를 주입한 helper 호환성 검사이며 선택 기능인 expo-mcp 서버 기동/등록은 검증하지 않았다.
- iOS 네이티브 검증 중 CDP 리디렉션의 `httpBodyData`→`CFStreamClose`에서 앱 종료를 관측했다. core 57.0.24/.25의 해당 경로 5개 파일은 동일하므로 새 버전이 도입한 오류로 단정하지 않는다. core 57.0.25의 `CdpNetworkTypes.swift`에서 리디렉션 진단 이벤트만 전송용 stream 재수집을 생략했다. 초기 요청/직접 Data 수집·메타데이터와 실제 전송은 유지하며, 개발 Network 탭에서 리디렉션 stream 본문이 표시되지 않는 제한이 있다.
- 실제 Swift 소스의 307/308 회귀는 수정 전 55 assertion 중 10개 실패, 수정 후 55/55 통과했다. 설치기는 Expo/core 버전과 **4개 파일** 해시를 모두 검증한 뒤 쓰고 변조·일부 패치·심볼릭 링크·소스 빌드 설정 누락을 거절한다.
- 첫 재빌드는 precompiled core를 사용해 실제 코드 바이너리가 바뀌지 않았다. 이 결과를 패치 반영 증거에서 제외했다. 공식 `expo.autolinking.apple.buildFromSource=["expo-modules-core"]`를 지정하고 CI에 Swift 회귀와 실제 Pods source phase 검사를 추가했다. 이전 prebuilt 프로젝트는 실패하며 최종 프로젝트는 통과한다. 최종 SwiftCompile 및 arm64/x86_64 패치 심볼을 확인했다.

| 최종 검증 | 결과 |
| --- | --- |
| 깨끗한 설치 | Node 24.20.0/npm 11.19.0 `npm ci` 성공. Expo 57.0.32/core 57.0.25 네이티브 4개 파일 패치, 최종 iOS 격리 clone에서도 재현 |
| JS CI | 온라인 Expo 호환성·manifest·lint·typecheck·diff 검사 통과. Jest **26 suites / 704 tests**, Jira 규칙 7건·환경 주입 14건·양 OS export 통과 |
| iOS 추가 회귀 | 실제 Swift 소스 **55 assertion / 0 failure**, 패치 파일 source phase 검사 통과 |
| 네이티브 빌드 | Android Debug 316 tasks 성공. iOS Simulator Debug 성공, 실제 패치 소스 컴파일과 양 아키텍처 심볼 확인 |
| 최종 OS 실행 | Android 92/92 + iOS 92/92 = **184개 고유 사례 PASS**. 누락·중복·issue 0건, 필수 check·cleanup 통과, 관측 대상 held/activeResponses/waiters 0건, 원시 UUID 0개 |
| 감사·경고 | 설치 감사 low 9·moderate 9·high 0·critical 0. allowScripts/의존성 deprecated 등 경고는 남음 |
| Astra 리뷰 | API/진단 경계·의존성/설치기·CLI 호환성·iOS 보완/Swift 회귀·소스 빌드/CI에서 추가 조치가 필요한 지적 없음 |

증빙은 `/private/tmp/scrum167-expo5732/logs/`의 `source-final-js-results.json`, `jest-source-final.log`, `final-js-results.json`, `native-results-final.log`, `native-summary-final.json`, `android-summary.json`, `ios-final-source-results.json`, `ios-final-source-linked-symbols.json`, `final-source-parity.json`이다. Android APK SHA는 `1ed6273f…`, 패치 포함 iOS debug dylib SHA는 `2c305891…`이며 전체 값은 해당 기록에 있다. 첫 iOS 충돌 및 prebuilt 제한 기록을 최종 184건에 합산하지 않았다. 빌드 중 추가한 CI 외 런타임 입력은 동일했고, CI 반영 후 소스 88개가 검증 clone과 일치했다. Android 바이너리는 같은 버전·같은 Android 소스로 만들었으며 후속 변경은 iOS 전용 소스/빌드 설정이다.

양 OS를 일반 index.ts로 복귀시켜 실제 bundle 로드를 확인했다. 로컬 호스트 macOS 27.2 arm64는 GitHub Ubuntu 24.04/macOS 26 runner와 다르며, 실제 원격 필수 CI/리뷰는 PR 요청 후 최신 commit에서 확인한다. 이번 OS 실행은 합성 HTTP loopback·에뮬레이터/시뮬레이터로, 실기기·운영 HTTPS/쿠키·OAuth·실제 BE 129 완료를 뜻하지 않는다.

후속 173은 요청 문맥을 유지하고 **마지막 await 뒤** `commitIfCurrent`로 동기 반영한다. 계약상 현재 401만 `expireIfCurrent`로 처리하며 전달된 next 문맥으로 비동기 정리를 보호한다. 174는 실제 store/화면에서 로그아웃·동일/다른 계정 재로그인과 늦은 성공/오류를 연결 검증한다. `recoverCsrf`는 원래 POST를 재실행하지 않으며 UI 자동 재시도·화면 이동은 공통 계층의 책임이 아니다.

### SCRUM-167 7단계 후속 — PR #36 온라인 호환성 보완 · 2026-11-13

[PR #36](https://github.com/DodamDodam-Capstone/frontend/pull/36)을 development 대상으로 게시했다. 첫 커밋 `a2798f5`의 원격 리뷰는 지적 없이 완료됐고 Jira 키·제목 검사는 통과했다. 그러나 [첫 Frontend CI](https://github.com/DodamDodam-Capstone/frontend/actions/runs/43363659010)는 온라인 Expo 검사가 `57.0.32` 대신 `~57.0.33`을 요구하여 실패했다. 로컬에서도 같은 실패를 재현했다. 이후 JS 단계와 Android/iOS 빌드는 skipped이며 성공으로 집계하지 않는다.

- 공식 Expo `57.0.33` / core `57.0.26` tarball의 SHA512와 이전 배포본을 대조했다. 기존 패치 대상 4개 원본 및 패치 결과 SHA256이 모두 같아 보완을 유지한다. 설치기는 새 정확한 버전만 허용하며 파일 해시·경로·전체 검증 후 쓰기·소스 빌드 요구를 완화하지 않았다. dev-client는 `~57.0.21`을 유지한다.
- Expo/core/constants의 Android·iOS 런타임 소스는 동일하지만 core podspec과 autolinking의 prebuilt 선택 경로가 변경됐다. `buildFromSource`를 유지하고 새 Pods의 실제 source phase·SwiftCompile·arm64/x86_64 패치 심볼을 재검증했다. 앱 debug dylib SHA256은 `5ce486b9206acee4f710447f941923bbaa22595dee92b525e887c940fe88542e`다.
- 새 버전 테스트를 기존 설치기에 적용해 16개 실패/8개 통과를 확인한 뒤 버전 guard를 갱신했다. 최종 깨끗한 설치·온라인 Expo 검사·manifest·lint·typecheck·Jest **26 suites / 704 tests**·Jira 규칙 7건·환경 14건·양 OS export가 통과했다.
- 새 iOS 격리 빌드와 실제 Swift **55/55**, 새 앱의 네이티브 **92/92**(복구 15·전송 26·인증 26·응답 25)가 통과했다. 누락·중복·issue·관측 중인 미정리 요청·원시 UUID는 0이다. 일반 index.ts로 복귀시켜 bundle 로드를 확인한 뒤 이번에 시작한 앱·시뮬레이터·Metro·수신자를 정리했다.
- 이번 후속 수정에서 Android 로컬 빌드·기기 92건은 반복하지 않았다. Android 런타임 소스가 동일한 근거와 이전 `.32` 실행을 보존하고, 새 `.33` Android 컴파일은 PR의 원격 CI로 확인한다. 이전 양 OS 184건을 새 `.33` 실행 결과로 표현하지 않는다.
- 설치 감사는 low 9·moderate 8·high 0·critical 0이며 설치 스크립트 경고는 남는다. 후속 변경 로컬 리뷰에서 추가 수정 지적은 없었다. 최신 커밋의 원격 CI·리뷰는 재확인 전까지 미완료다. 병합·Jira 변경은 하지 않았다.

후속 증빙: `/private/tmp/scrum167-expo5733/comparison.json`, `native-diff.json`, `fix-review.md`, `logs/local-ci.json`, `logs/ios-results.json`, `logs/ios-source-snapshot.json`, `logs/ios-matrix.log`, `logs/native-summary.json`. 후속 173/174와 실제 BE 129의 책임 및 개발 Network 탭의 stream 본문 표시 제한은 앞 기록과 같다.

### SCRUM-166 1단계 — 작업 공간·계약 기준 · 2026-10-28

이 절은 SCRUM-166 구현 전에 합의한 계약과 검증 계획이다. 1단계 당시 2~5단계의 기능·테스트는 미구현이었으며, 이후 실행 결과는 아래 단계별 기록을 따른다. 기존 SCRUM-165 기록은 당시 실행 이력으로 보존한다.

#### 작업 기준과 근거

- 전용 branch: `feature/SCRUM-166-request-response`. 시작점은 FE development [`3d402b58bf0d91191b8caf7b87a81da26a7bdb2c`](https://github.com/DodamDodam-Capstone/frontend/commit/3d402b58bf0d91191b8caf7b87a81da26a7bdb2c)다. 기존 checkout·번역·SCRUM-178·165·179 worktree의 변경을 가져오지 않는다.
- Jira [SCRUM-166](https://dodamdodam.atlassian.net/browse/SCRUM-166): 담당 고영준, 진행 중, 부모 123 진행 중. 계획 번호 123-S2, 부모 선행 121, 별도 Subtask 선행 없음. 165는 완료이며 [PR #33](https://github.com/DodamDodam-Capstone/frontend/pull/33)으로 development에 반영됐다. 166 완료가 부모 123 완료를 뜻하지 않는다.
- BE development는 [`f9a86e91f70a42faaee63b4e9c69368498376478`](https://github.com/DodamDodam-Capstone/backend/commit/f9a86e91f70a42faaee63b4e9c69368498376478)이다. 아래 링크는 모두 이 커밋에 고정한다. API 계약 v3.1, OpenAPI 문법 `3.0.3`·`info.version: 3.1.0`을 구분한다. BE Draft PR #46은 병합 전이므로 구현 기준이나 새 선행으로 삼지 않는다.

| 적용 파일·절 | 이 작업의 근거 |
| --- | --- |
| [공통 계약 §3·3.2·5](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/api/01-common.md) | JSON UTF-8, envelope, 0바이트 POST, null·추가 필드, 오류·추적 헤더·민감값 비기록 |
| [인증 §6.1·6.7·6.17·6.18](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/api/02-auth.md) / [보호자 §6.13](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/api/04-guardian.md) | CSRF 전용 응답, logout/lock 204, OAuth framework 경로·302 예외 |
| [대화 §7.1·7.3·7.7](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/api/06-conversations.md) | 시작409 확장, resume/end 0바이트 요청, end200/202 응답 |
| [음성 §4.11·7.4~7.8](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/api/07-voice.md) | multipart, JSON201/202, 성공200 바이너리와 JSON 오류 구분 |
| [OpenAPI paths·components/schemas](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/Integrated_OpenAPI.yaml) / [Decision Record §1·2](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/docs/p0/Decision_Record.md) | 정확한 상태·필드·UUID와 D13/D14/D17 미확정 범위 |
| [LogoutRequestGuardFilter](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/src/main/java/com/dodamdodam/backend/auth/session/LogoutRequestGuardFilter.java) / [LogoutContractTests](https://github.com/DodamDodam-Capstone/backend/blob/f9a86e91f70a42faaee63b4e9c69368498376478/src/test/java/com/dodamdodam/backend/LogoutContractTests.java) | 현재 BE 구현은 Content-Type 없음·`application/json`·`application/json;charset=UTF-8` 각각의 0바이트 logout을 허용한다. 소스 확인이며 이번 FE 작업에서 BE 테스트를 실행한 것은 아니다. |

명세와 설정의 차이도 유지한다. OpenAPI `ApiError.required`에는 `fields`가 있지만 공통 §3과 FE 작업 규칙은 누락 시 `[]`를 요구하므로 이 호환 동작을 적용한다. `fields`가 OpenAPI에서 선택이라고 문서를 바꾸지 않는다. development의 팀/Jira 가이드에는 사람 승인 1건 문구가 남아 있으나, README·10/16 팀 결정·원래 경로의 AGENTS 및 10/28 조회한 Ruleset은 승인 수 0, 마지막 push 승인 불필요, strict 필수 검사 3개·대화 해결·squash다. 팀 결정의 최신 GitHub 코드 리뷰는 여전히 필요하며 이 문서 작업으로 검사나 정책을 변경하지 않는다. main 설정이나 오래된 로컬 159 문서를 development 설정으로 간주하지 않는다.

#### 구현 경계와 결과 형태

기존 [`client.ts`](../src/api/client.ts)의 raw `request()`/`ApiResult`, [`csrf.ts`](../src/api/csrf.ts)의 전용 parser, `authTransition()`을 보존한다. 작은 `src/api/requestBody.ts`, `src/api/response.ts`와 테스트를 후속 단계에서 추가한다. 새 HTTP 라이브러리·범용 schema framework·모든 endpoint DTO validator를 도입하지 않는다.

| 경계 | 후속 구현에서 지킬 형태·책임 |
| --- | --- |
| 요청 준비 | `json` / `none` / `formData`를 명시적으로 선택한다. 준비 성공은 기존 client에 넘길 body·headers, 실패는 입력 원문 없는 고정 사유다. 실패하면 client/CSRF/fetch를 호출하지 않는다. 기존 전송 결과에 새 미전송 사유를 섞지 않는다. |
| JSON | JSON-compatible plain 값만 직렬화한다. 선택 필드 생략과 DTO별 허용 필드·필수값·null은 호출부 책임이다. 현재 요청 DTO에는 null 허용 필드가 없으며 임의 null을 생성하지 않는다. NaN/Infinity, 배열 undefined·hole, BigInt, 순환, Date/custom `toJSON` 등 손실·암묵 변환 입력은 전송 전 실패시킨다. JSON Content-Type을 맞추고 잘못된 MIME/charset 조합은 거절한다. 비밀번호/PIN/token을 trim하거나 정규화하지 않는다. |
| none | `body`를 생략한다. `{}`·`null` 문자열·공백도 만들지 않는다. Content-Type을 자동 추가하지 않되 유효한 JSON/UTF-8 Content-Type을 일괄 거절하지 않는다. logout/lock/resume/end에 같은 0바이트 원칙을 적용한다. Part1 16,384바이트 제한을 Part2 전체의 공통 상한으로 확대하지 않는다. |
| FormData | 같은 FormData를 전달한다. 호출자가 Content-Type/boundary를 수동 지정한 충돌은 준비 실패로 처리하고 실제 boundary 생성은 런타임에 맡긴다. multipart 필드·파일 제약은 해당 호출부/확정 음성 계약 책임이다. |
| 응답 해석 입력 | 응답의 예상 종류와 허용 성공 HTTP 상태를 호출부가 명시한다. parser는 raw `ApiResult.kind=response`일 때만 호출하며, 다른 기존 결과는 그대로 인계한다. 204는 해당 endpoint 계약에서 허용할 때만 성공이고 본문을 읽지 않는다. |
| 성공 결과 | JSON은 HTTP 상태·메타데이터와 `data: unknown`, 무본문은 별도 empty 결과, 바이너리는 별도 bytes 결과로 구분한다. JSON200/201/202는 `{data:…}` 존재·형식을 검사하되 업무 DTO 검증이나 `as T`로 타입 안전성을 주장하지 않는다. 응답 DTO의 nullable 값은 보존한다. |
| HTTP 오류 | 4xx/5xx는 바이너리보다 JSON 오류 처리를 우선한다. `code`, `message`, UUID `requestId`, `{field,reason}[]`를 전달한다. `fields` 누락만 `[]`; null·문자열·잘못된 항목은 형식 실패다. 일반 오류에 임의 필드를 펼치지 않는다. 시작 endpoint의409 `ACTIVE_CONVERSATION_EXISTS`에서만 UUID `activeConversationId`를 별도 보존한다. |
| 메타데이터 | HTTP 상태와 필요한 `X-Request-ID`, `Location`, `Retry-After`, Content-Type을 본문 읽기 전에 확보하여 형식/읽기 실패에도 접근할 수 있게 한다. 누락·잘못된 값은 임의 ID나 대기시간으로 채우지 않는다. 오류 body의 requestId와 서버 헤더를 구분해 대조할 수 있게 하고 업무 중복키 clientRequestId와 혼합하지 않는다. 헤더·Location 원문도 로그/영구 저장소에 복사하지 않는다. |
| 형식 실패·읽기 실패 | 빈2xx(204 제외), 잘못된 JSON/MIME/envelope는 format failure다. 이미 소비한 본문, 헤더 이후 읽기 취소·통신 실패는 별도 body-read failure로 분류한다. HTTP 응답을 받은 뒤의 실패를 미전송으로 표시하지 않는다. 원문 body·예외 메시지를 진단 결과에 넣지 않는다. |
| 본문 소유권 | parser는 전달받은 Response의 본문을 최대 한 번 읽는다. 원본 보존이 필요한 호출부만 clone하며 모든 바이너리를 무조건 복제하지 않는다. `authTransition()` classifier가 받는 clone과 반환되는 원본, 인증 결과와 CSRF refresh 결과의 분리를 유지한다. |
| 인증 문맥 | 기존 세대 검사는 헤더 수신까지다. parser는 세션/UI 상태를 바꾸지 않는다. 늦은 body 결과의 상태 반영 전 현재 인증 문맥 확인은125/167 책임이다. auth gate를 모든 body 읽기까지 확장하지 않는다. |
| OAuth | 검증된 API 설정의 서버 origin과 `/oauth2/authorization/google`로 시작 주소를 만든다(`/api/v1` 밖). 임의 URL/query/비밀값을 받지 않는다. 3xx는 JSON 오류와 분리하고 Location을 자동 탐색하지 않는다. 기존 fetch `redirect:error`를 유지하며 이때 통신 실패를 관측302로 바꾸지 않는다. 합성302 시험은 네이티브302 접근 증거가 아니다. 외부 브라우저 실행·callback/쿠키 연동은126/129다. |
| 167 인계 | 정상/HTTP 오류/redirect/format failure/body-read failure와 기존 not_sent/transport_error/stale_response를 구분할 수 있게 한다. code별 복구·인증 만료 상태·Retry-After 적용·재시도 결정은167에서 한다. 166은 401/403/429/503이나 CSRF 갱신 뒤 POST를 자동 반복하지 않는다. |

#### 단계별 테스트와 완료 지점

각 단계는 2~3시간 단위 중간 저장 지점이며 소요시간 보장이 아니다. 최소 동작마다 실패 테스트→구현→관련 테스트 및 전체 Jest를 실행한다. 실제 변경만 해당 166 키로 커밋하고 결과 보고 후 다음 단계 승인을 받는다.

| 단계 | 예정 파일·검증 | 완료 지점 |
| --- | --- | --- |
| 1 작업 공간·계약 | 기존 파일 보존 비교, 최신 FE/BE/Jira·문서·CI 대조, 고정 환경 설치와 기존 Jest 기준선 | 이 절과 계약/책임/테스트 행렬 확정. 제품 코드 미변경 |
| 2 요청 준비 | `requestBody.ts`·인접 테스트. JSON 정상/UTF-8/암묵 변환 실패, none의 네 경로·헤더 허용/오류, FormData/수동 Content-Type 충돌. serializer→실제 client→주입 fetch에서 최종 body·헤더·전송 횟수를 확인 | 준비 실패 때 CSRF·POST 모두 0회, 0바이트에 body 없음, POST CSRF 적용. 합성 비밀번호/PIN/token의 URL·로그·영구 저장 비노출 |
| 3 JSON·204·오류 | `response.ts`·인접 테스트.200/201/202,204 무읽기,204 예상 밖 상태, 빈/잘못된 JSON·MIME·envelope, fields 누락/잘못된 타입, 시작409 확장 제한, requestId·Location·Retry-After 보존 | serializer→client→parser 연결. 기존 authTransition clone/원본·refresh 성공/실패 회귀. bodyUsed·읽기 취소/단절·늦은 결과와 인증 문맥 경계 검증 |
| 4 바이너리·OAuth | `response.ts`와 작은 OAuth 주소 helper·인접 테스트. 합성 음성 bytes 보존, 음성 요청의 JSON4xx/5xx, 잘못된 MIME,3xx 별도 분류, origin·framework 경로/임의 query 차단 | 비밀값 없는 OAuth handoff, 자동 이동/재전송 없음. 음성 MIME·TTL 예시를 운영 확정값으로 고정하지 않음 |
| 5 연결·네이티브·인계 | 기존 `scripts/native-session` 수신자/개발 전용 probe를 필요한 만큼 확장. 양 OS에서0바이트·JSON·multipart·바이너리·읽기 취소·redirect 거절과 Android POST1회 회귀. 기존 README와 이 기록 갱신 | 로컬 전체 검사·양 플랫폼 export/필요 빌드·런타임 결과 구분,167/168 인계 및 PR 준비. 실제 서버129 성공이나 PR 완료로 보고하지 않음 |

- 기존 `client.test.ts`의 0바이트/FormData 통과 사례와 Android one-shot 보완을 재사용한다. parser를 거치는 정상 fixture에는 JSON Content-Type을 명시하되 누락 MIME의 실패 fixture는 남긴다. `src/examples/apiModeReceiver.test.ts`의 연결도 필요한 단계에서 보강한다.
- 제품 mock은 GET csrf/me 예제만 유지한다. 추가 POST/204/바이너리 사례는 real 모드의 주입 fetch 또는 격리 loopback 수신자로 시험하며, 운영 mock에 미구현 API 전체를 추가하지 않는다. App/index의 일반 진입점에서 진단 모듈을 import하지 않는다.
- 보안 검증은 2단계부터 각 기능에 포함하며 168까지 미루지 않는다. 합성 데이터만 쓰고 원문 요청/응답, cookie/token/PIN, 원본 대화·음성을 로그·결과·증빙·영구 저장소로 복사하지 않는다.
- 로컬 기본 명령은 `npm run lint`, `npm run typecheck`, `CI=true npm test`; 최종 검증은 온라인 `npx --no-install expo install --check`, `npm run test:env`, Android/iOS export 및 필요한 네이티브 빌드·런타임 검사다. 의존성 변경 또는 깨끗한 재현이 필요할 때 `npm ci`를 다시 실행한다.
- 현재 PR CI는 전체 Jest를 수집하므로 새 인접 `*.test.ts`가 포함되는지 실제 실행에서 확인한다. JS job은 manifest·Jira 검사 회귀·고정 npm·설치·온라인 Expo·lint·typecheck·Jest·환경 주입·양 플랫폼 export, 후속 job은 Android/iOS 빌드이며 세 job 성공을 `frontend-quality`가 집계한다. CI 빌드는 네이티브 probe 실행을 대신하지 않는다. PR을 요청받은 뒤에는 최신 commit의 실제 원격 검사 로그를 별도로 확인한다.

#### 2026-11-04 재확인·남은 단계 실행 계획

- FE development `3d402b58bf0d91191b8caf7b87a81da26a7bdb2c`는 동일하며, 전용 branch는 2단계 커밋 `7c1575d`에서 이어간다. Jira166은 담당 고영준·진행 중, 부모123 진행 중이다. 기존 작업 공간은 보존한다.
- BE development는 [`bb11afdd2a26888ce05feae29b11df73366fdb7e`](https://github.com/DodamDodam-Capstone/backend/commit/bb11afdd2a26888ce05feae29b11df73366fdb7e)로 갱신됐다. 이전 기준 이후 docs/p0 변경은 없고 OpenAPI info.version `3.1.0`과 D13/D14/D17 미확정 범위는 유지된다. 위 표의 고정 링크는 10/28 근거이며 최신 소스와 구별한다.
- 최신 BE의 `auth/api/AuthLogoutController`와 `global/web/Part1JsonRequestGuardFilter`를 적용 근거로 사용한다. 0바이트 logout/204 계약은 동일하다. 새 guard의16KiB/JSON 제한은 POST logout·children에 한정하며 음성/모든 API로 확대하지 않는다. 자녀 등록의201+상대 Location,409 CHILD_LIMIT_REACHED,500/503 오류는 공통 파서의 실제 구현 기반 fixture로 활용한다. Location으로 자동 GET·화면 이동하지 않는다.

| 중간 완료 지점 | 구체적인 구현·검증 기준 |
| --- | --- |
| 3-A JSON·204와 실패 경계 | `parseApiResponse(response, expectation)`에 예상 `json`/`empty`와 허용 성공 상태를 명시한다. JSON200/201/202의 data는 unknown,204는 허용한 경우에만 empty이며 읽지 않는다. 읽기 전에 HTTP 상태와 X-Request-ID/Location/Retry-After/Content-Type만 메타데이터로 확보한다. `text()` 읽기와 `JSON.parse()`를 나누어 본문 소비/읽기 실패와 JSON 형식 오류를 구분한다. 읽기 예외의 취소 원인을 추정하지 않고 고정 사유만 반환한다. |
| 3-B 오류·연결·회귀 | 오류의 code/message/requestId/fields를 검증·전달한다. `errorContext: 'conversation_start'`를 지정한409 ACTIVE_CONVERSATION_EXISTS에만 UUID activeConversationId를 요구·보존한다. 동일 status/code라도 일반 호출은 확장을 반환하지 않는다. 요청 준비→real client→parser,201 상대 Location,204/오류,이미 읽은 본문,읽기 거절,authTransition의 clone/원본·refresh 실패 분리,늦은 본문과 인증 문맥 경계를 검증한다. 전체 Jest·lint·typecheck 및 diff 확인 후3단계 커밋·보고한다. |
| 4 바이너리·OAuth | 승인 후200 bytes 보존과 JSON4xx/5xx 우선 처리,명세가 허용한 MIME 판단,관측3xx 별도 결과와 OAuth 시작 주소 helper를 구현한다. `redirect:error` 전송 실패를 관측302로 위장하지 않는다. 운영 음성 MIME/제한은 미확정으로 유지한다. |
| 5-A 로컬·CI 준비 | 새 테스트의 전체 Jest 수집을 확인하고 설치 재현·온라인 Expo·환경 주입·양 플랫폼 export/필요 빌드를 실행한다. 실제 실행 명령과 결과를 기록하며 기존 CI 검사를 우회하지 않는다. |
| 5-B 새 파서의 네이티브 검증·인계 | 기존 loopback 수신자와 개발 probe를 확장해 합성 바이너리 응답 수신,본문 지연·단절·취소를 새 parser로 통과시킨다. 양 OS에서 결과·메타데이터 보존을 확인한다. 기존 post-loss-binary는 업로드/재전송, cancel-body는 인증 classifier 검사이므로 새 파서 증거를 대신하지 않는다. 런타임이 헤더/본문 경계를 노출하는지 실제로 확인하고 관측 불가한 경우를 성공으로 표기하지 않는다. 기존0바이트·multipart·redirect·Android POST1회는 회귀로 유지한다. README/이 기록 및167/168 인계를 마무리한다. |

- 각 행은2~3시간 단위 중간 완료 지점이며 소요시간 보장이 아니다. 이번 승인은3단계까지 실행하고, 사용자의 기존 단계별 승인 요청에 따라 완료 보고 후4단계로 넘어간다. PR·push·병합·Jira 변경과 원격 CI 실행은 이번 범위에 포함하지 않는다.
- 공통 parser는 전체 OpenAPI/업무 DTO validator가 아니다. 확인한 필드를 새 결과로 구성하며 미정의 error/envelope 필드를 그대로 펼치지 않는다. fields 누락만[]이며 null/잘못된 항목은 형식 실패다. generic data 보존 시험은 해당 endpoint가 primitive/null DTO를 허용한다는 증거가 아니다.
- JSON MIME은 application/json과 선택적인 UTF-8 charset을 수용한다. requestId는 UUID 형식만 확인하며 v4로 제한하지 않는다. body requestId와 헤더 원문은 별도로 유지해 불일치를 호출부가 확인할 수 있게 한다. 헤더 누락/잘못된 값을 생성·보정하거나 Retry-After 재시도 정책을 여기서 적용하지 않는다.
- 결과 종류는 JSON·empty·HTTP 오류·형식 실패·본문 읽기 실패를 구별한다. 기존 ApiResult의 미전송/통신 실패/stale은 그대로 인계하며 parser는 raw response일 때만 호출한다. 인증 세대·UI 상태 변경은 하지 않는다. 원문 payload/예외를 실패 진단에 넣거나 어떤 결과든 일괄 로그·영구 저장하지 않는다.
- 종전11/3 목표는 지났다. 남은 구현·기기·리뷰·원격 CI·병합 결과를 확인해 일정을 판단하며 이 기록으로 Jira 일정/상태를 변경하지 않는다.

#### 미확정 사항과 1단계 실행 기록

- D13/D14의 실제 MIME·codec·크기·길이·AI 기한·TTL, D17의 운영 origin·callback·쿠키/CORS·제한은 미확정이다. 현재 단계의 형식 처리 개발은 명세 fixture로 진행할 수 있으나 실제 음성·OAuth·서버 통합 완료는 해당 확정값과129 환경이 필요하다. 다음 기능 단계 시작 시 계약 변경 여부를 다시 대조하고, 필요한 값이 여전히 없으면 해당 통합 검증을 미확인으로 남긴다.
- 새 작업 공간에서 Node `24.20.0`·npm `11.19.0`로 `npm ci --no-audit --no-fund` 성공, 기존 Forge postinstall 검증 성공. `fsevents`·`unrs-resolver` install-script 미승인 경고는 유지하고 승인 설정/의존성을 변경하지 않았다. 감사 명령은 실행하지 않았으므로 이번 설치를 새 취약점 감사 결과로 보고하지 않는다.
- `CI=true npm test`: **11개 suite·201개 테스트 통과**. 이는 기존 코드 기준선이며 아직 작성하지 않은 166 테스트의 통과가 아니다. 이번 1단계에는 기능·CI·의존성 변경이 없으므로 네이티브 빌드/런타임·실서버 검증을 재실행하지 않았다.
- 완료 지점: 전용 작업 공간, 계약 적용 범위와 결과 경계, 단계별 테스트 기준. 다음 한 가지: 승인 후 2단계 요청 준비의 실패 테스트부터 작성. PR 생성·push·병합·Jira 변경은 하지 않는다.

### SCRUM-166 2단계 — 요청 본문 준비·client 연결 · 2026-10-28

- 착수 시 FE development `3d402b58`·BE development `f9a86e91` 및 Jira166 진행 중을 재확인했다.1단계의 고정 계약을 유지하며 전용 worktree에서 진행했다.
- `src/api/requestBody.ts`에 순수 준비 함수 `prepareRequestBody()`와 `RequestBody`/`RequestBodyResult`를 추가했다. JSON·none·FormData를 구분하고 성공 시 body/headers만 전달한다. 실패는 `invalid_body`/`invalid_headers`/`invalid_content_type`이며 client를 호출하지 않는 사용법을 README에 기록했다. raw client와 CSRF·인증 전환 구현은 변경하지 않았다.
- JSON은 plain 값의 복사본에서 직렬화하여 준비 후 원본 DTO 변경의 영향을 차단한다. undefined·hole·비유한 숫자·BigInt·순환·getter/custom toJSON·숨은/추가 속성 등의 생략·암묵 변환을 거절한다. endpoint별 필드·null 허용은 호출부 책임이고, serializer가 일반 JSON null을 허용한다는 이유로 현재 DTO의 null을 허용한 것은 아니다.
- none은 body/기본 Content-Type을 만들지 않으며 명시된 JSON/UTF-8 헤더는 유지한다. FormData는 같은 객체를 보내고 수동 Content-Type을 거절한다. FormData의 전송 중 변경 금지는 호출부 책임으로 명시했다. MIME·용량·TTL 등 미확정 운영값이나 새 의존성을 추가하지 않았다.
- 최초52개 계약/연결 테스트는 최소 뼈대에서 **43개 실패·9개 통과**를 확인한 뒤 구현해 모두 통과했다. 기존 동작 보존·민감값 비노출·인증 전환 연결 사례를 보강하여 새 테스트는57개다. 실제 준비 함수→기존 real 모드 client→주입 fetch의 최종 URL/body/headers를 확인하며, 실패 시 CSRF/POST0회, logout 뒤 CSRF 재획득,401/403/429/503의 POST 자동 재전송 없음도 검사한다.
- 보안 검증은 합성 password/PIN/code/token의 JSON 운반, URL 비노출, console 비기록, localStorage/sessionStorage 쓰기 없음, 실패 결과의 원문 예외 미포함과 기존 인증 헤더 보호를 확인했다. 준비 성공 결과는 본문을 포함하므로 로그나 영구 저장 대상으로 사용하지 않는다. 네이티브 영구 저장소 전체를 계측한 시험으로 확대하지 않으며 제품 모듈에 저장 API/import를 추가하지 않았다.
- 검증 환경은 Node `24.20.0`·npm `11.19.0`이다. 최종 `npm run lint`, `npm run typecheck`, `CI=true npm test` **12개 suite·258개 테스트**, `git diff --check`가 통과했다. 최초 타입 검사의 테스트 afterEach 반환형 오류1개는 반환값 없는 block으로 수정 후 재검증했다.
- 제품 mock 확장·App/일반 진입점·의존성·CI·네이티브 설정 변경은 없다. 이번 단계는 Jest 연결 검사까지이며 설치·온라인 Expo·환경 주입·export·네이티브 빌드/런타임·실서버·원격 CI는 재실행하지 않았다. 양 OS의 실제 multipart boundary/0바이트 관측 등은5단계, 실제 서버는129 책임이다.
- 완료 지점: 요청 준비와 연결·보안 회귀. 다음 한 가지: 승인 후3단계 JSON/204/오류 응답 parser의 실패 테스트부터 작성. push·PR·병합·Jira 변경은 하지 않았다.

### SCRUM-166 3단계 — JSON·204·오류 응답과 연결 회귀 · 2026-11-04

- 재확인·구체화한 계획에 따라 `src/api/response.ts`에 `parseApiResponse()`와 입력/결과 타입을 추가했다. 기존 client/CSRF/요청 준비 구현은 보존했다. 성공 JSON의 data:unknown,204 무읽기,HTTP 오류,형식 실패,본문 읽기 실패를 구분한다. HTTP 상태와 선택 헤더를 본문 읽기 전에 확보하며 예외·원문 본문을 실패 결과에 넣지 않는다.
- 대화 시작을 명시한409 ACTIVE_CONVERSATION_EXISTS에만 UUID activeConversationId를 요구·보존한다. fields 누락만[]로 호환하고 잘못된 타입은 거절한다. 알려진 필드만 새 객체로 구성한다. code/message에 명세에 없는 minLength를 부과하거나 UUID를 v4로 제한하지 않는다. 전체 DTO/schema 검증,재시도/인증 만료 정책은 추가하지 않았다.
- 새 단위82개·연결13개,총95개 테스트를 추가했다. JSON/204/MIME/읽기 실패의 최초37개는 최소 뼈대에서31개 실패·6개 통과,HTTP 오류 확장 후82개는44개 실패·38개 통과를 확인하고 구현했다. 3-A 전체295개,3-B 전체340개를 거쳐 최종 전체353개가 통과했다.
- 구현 중 실패도 수정 후 확인했다. MIME 정상 사례3개 실패는 테스트 fixture에 대소문자가 다른 Content-Type 키를 중복 구성해 값이 합쳐진 원인이었으며 Headers.set으로 수정했다. 타입 검사2개 오류는 Jest29의 it.each와 readonly tuple 선언 간 불일치였고 명시적 tuple 타입으로 수정했다. children/end fixture는 최종 OpenAPI의 필수 DTO 필드와 KST 시각 형식에 맞춰 보완했다. 제품 파서의 검증 기준을 느슨하게 하거나 실패 검사를 제외하지 않았다.
- 실제 요청 준비→real client→parser에서201 상대 Location,0바이트 요청의204와 JSON200/202 차이,401/403/429/503 자동 재전송 없음,응답 수신 후 읽기 거절을 확인했다. authTransition clone 소비 후 원본 보존과 CSRF refresh503 분리,일반 본문이 늦어도 인증 전환을 막지 않는 책임 경계도 검사했다. 예제 real fixture에 MIME과 파서 확인을 추가했다. Jest의 주입 transport/본문 지연 시험은 양 OS의 실제 읽기 취소 성공을 뜻하지 않는다.
- Node `24.20.0`·npm `11.19.0`에서 최종 `npm run lint`, `npm run typecheck`, `CI=true npm test` **14개 suite·353개 테스트**, `git diff --check`가 통과했다. 읽기 전용 별도 코드 리뷰에서 이번 범위에 추가 조치가 필요한 결함은 발견하지 못했다. 기존 CI의 전체 Jest 명령이 새 테스트를 수집하는 것을 로컬에서 확인했으며 원격 CI를 실행한 것은 아니다.
- 기존 checkout·한국어 주석·SCRUM-178·165·179의5개 작업 공간은 착수 전후 HEAD/status와 변경 파일 해시가 동일했다. 일반 App/index·운영 mock·의존성·CI·네이티브 설정은 변경하지 않았다. 설치·온라인 Expo·환경 주입·export·기기 런타임·새 의존성 감사는 이번 단계에 재실행하지 않았고5단계/해당 별도 작업에 남는다.
- 완료 지점: 3단계 로컬 구현·검증과 README/이 기록. 다음 한 가지: 사용자 승인 후4단계 바이너리·OAuth. 이번 단계의 로컬 커밋만 수행하며 push·PR 생성·병합·Jira 변경은 하지 않는다.

### SCRUM-166 4단계 — 바이너리·OAuth · 2026-11-04

- 사용자 승인 후 전용 branch의3단계 커밋 `42451f9`에서 이어갔다. FE development `3d402b58`·BE development `bb11afdd` 및 Jira166 진행 중/담당 고영준이 동일함을 재확인했다. 위3단계 시점의 승인 기록과 이번4단계 승인을 구별한다.
- 적용 계약은 BE `bb11afdd`의 [음성 §7.8](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/07-voice.md), [인증 §6.17·6.18](https://github.com/DodamDodam-Capstone/backend/blob/bb11afdd2a26888ce05feae29b11df73366fdb7e/docs/p0/api/02-auth.md), OpenAPI `getTemporaryTurnAudio`/OAuth 시작 경로다. `audio/*`는 미정 MIME 초안이며 octet-stream 허용 근거가 없다. 음성 GET 오류 fixture는401 AUTHENTICATION_REQUIRED,403 CHILD_SESSION_REQUIRED,410 AUDIO_EXPIRED,429 RATE_LIMITED,503 AUTH_STATE_UNAVAILABLE를 사용했다.
- `response.ts`에 binary200 기대값과 bytes/redirect 결과를 추가했다. audio 계열의 구체적 media type을 확인하고 arrayBuffer를 한번 읽어 변형/clone 없이 반환한다. JSON4xx/5xx 우선,읽기 전 MIME 거절,본문 소비/읽기 실패·메타데이터 보존을 유지한다.0바이트200의 empty_body는 승인된 FE 빈2xx 방어 규칙이며 BE 최소 음성 크기를 새로 정한 것이 아니다. 실제 codec·크기·길이·TTL·운영 allowlist는 D13/D14에 남는다.
- 관측한301/302/303/307/308만 별도 redirect 결과로 반환하며 본문을 읽거나 Location을 열지 않는다.300/304/305/306은 예상 밖 상태다. Location 누락/미검증 원문은 메타데이터로만 보존한다. 기존 client의 redirect:error와 통신 실패 분류를 유지했으며 합성3xx와 실제 네이티브 관측을 구별했다.
- `oauth.ts`의 `resolveOAuthStartUrl()`는 기존 환경/API URL 검증 뒤 서버 origin과 `/oauth2/authorization/google`을 조합한다. API base path·앱 복귀 주소·임의 query는 붙이지 않는다. helper는 네트워크/OS 이동을 하지 않으며 OAuth 화면·callback·쿠키 연동126/129를 구현한 것이 아니다.
- 최초 바이너리/redirect37개 검사는16개 실패·21개 통과,OAuth20개는 최소 뼈대에서20개 실패를 확인하고 구현했다. client 연결·로그 비기록 회귀7개를 보강해 이번 새 검사는64개다. 음성 GET 쿠키 포함/CSRF 미발급,주입 POST3xx의 무재전송,redirect:error 전송 실패가 관측302로 변하지 않는 것을 검사했다.
- OAuth 기본입력 검사에서1개 실패가 발생했다. Expo가 정적으로 치환한 환경값을 Jest 실행 중 process.env 교체로 바꾸려던 테스트 가정이 원인이었다. reader 이후 URL 생성은 readEnvironment 경계 주입으로,정적 치환은 기존 test:env로 나누어 확인했다. 환경/제품 검증을 끄거나 동적 환경 참조로 바꾸지 않았다.
- Node24.20.0·npm11.19.0에서 최종 `CI=true npm test` **16개 suite·417개 테스트**, `npm run lint`, `npm run typecheck`, `npm run test:env` **Android/iOS14개 조합**, `git diff --check`가 통과했다. 별도 읽기 전용 리뷰에서도 이번 범위에 추가 조치가 필요한 결함을 발견하지 못했다. 기존5개 작업 공간의 HEAD/status/변경 파일 해시가 착수 전후 동일했다. 기존 App/index·client·CSRF·환경 모듈·의존성·CI·네이티브 설정을 변경하지 않았다. 설치·온라인 Expo·export/네이티브 빌드·기기 실행·실서버·원격 CI·새 의존성 감사는 이번 단계에 재실행하지 않았다.
- 완료 지점:4단계 로컬 구현과 사용법. 다음 한 가지: 사용자 승인 후5단계 최종 재현·새 파서의 양 OS 네이티브 검사·인계. 로컬 단계 커밋만 수행하고 push·PR·병합·Jira 변경은 하지 않는다.

### SCRUM-166 5단계 — 최종 재현·네이티브 오류 보완·인계 · 2026-11-04

- 전용 branch의4단계 `64e4325`에서 진행했다. 착수 때 FE development `3d402b58`·BE development `bb11afdd`와 Jira166 진행 중/담당 고영준을 다시 확인했다. API v3.1.0과 D13/D14/D17 미확정 경계를 유지하며 운영값·DTO를 새로 만들지 않았다.
- 일반 App/index·제품 client/CSRF/parser를 변경하지 않고 `scripts/native-session/response.tsx`와 격리 수신자를 추가했다. 실제 global fetch로25개 사례를 실행한다. JSON201·204·202·0바이트·multipart boundary, 바이트 보존/빈 바이너리/JSON 오류,잘못된 JSON/MIME/fields, 본문 지연·취소·단절·읽기 전 단절·늦은 clone,redirect 차단·실제 POST1회,authTransition classifier clone/원본과CSRF 재획득을 구분한다. 수신자41개·설치15개 테스트를 추가했다.
- 중간 실패를 통과로 처리하지 않았다. 최초 Android21개에서5개가 실패했다. 작은 고정 길이 JSON은 개발 Network Inspector의 본문 미리 읽기로 헤더 수신부터 대기했고, 취소/단절 바이너리는 Expo 원본 buffered reader가 부분 바이트를 성공으로 반환했다. iOS 원본 reader는 취소 후 Promise가 끝나지 않았다. 첫 패치 후 Android 원본 응답23개는 통과했으나, 추가한 늦은 clone 읽기는 양 OS에서 미완료 대기를 재현했다. 진단 보고서의 필수 platform/stage 누락도 실제 실행 중 발견해 수정했다.
- `patchExpoFetch.cjs`를 기존 Forge postinstall 뒤에 연결했다. Expo57.0.31의 Android NativeResponse 오류 상태 보존, 양 OS text/arrayBuffer의 오류 상태 reject, startStreaming의 선행 오류 throw를3개 네이티브 파일에 적용한다. 공식 원본/최종 패치 SHA256만 허용하고 파일·버전·프로젝트·경로를 모두 검증한 뒤 쓴다. 원본/일부 적용/재실행,잘못된 소스·버전·cwd·심볼릭 링크·중간 패치 거절15개를 확인했다. 패키지 버전·lockfile·JS parser API를 바꾸지 않았다. Expo Go나 기존 바이너리에는 적용되지 않으므로 development build 재빌드가 필수다.
- Android 지연 JSON은 chunked로 Inspector 간섭을 피한다. iOS에서 chunked의 서버 연결 종료가 정상 EOF로 전달되면 parser가 `invalid_json`을 반환하는 것을 관측했다. iOS의 본문 잘림 시험은 전체 Content-Length로 프레이밍 오류를 명확히 했고 바이너리는 두 OS 모두 전체 길이를 유지한다. 각 OS의 실제 헤더/단절 조건을 별도로 테스트했다. MIME/Accept를 속이거나 형식 실패를 성공으로 인정하지 않는다. 이 차이를 모든 네트워크 오류가 같은 kind로 전달된다는 주장으로 확대하지 않는다.
- 최종 코드와 동일한7개 구현 파일을 `git archive 64e4325`의 깨끗한 임시 복사본에 반영하고 해시로 일치를 확인했다. Node24.20.0/npm11.19.0의 fresh `npm ci`에서 Forge·Expo 패치 적용과 최종3개 SHA를 재검증했다. 온라인 `npx --no-install expo install --check`, manifest, Jira workflow 회귀7개, `npm run lint`, `npm run typecheck`, 전체 Jest **18 suites·473 tests**, `npm run test:env` **14개 조합**, 일반 index의 Android/iOS export가 모두 종료0이었다. 별도 `npm audit`의 종료1은 아래 별도 기록과 구분한다.
- 최종 `expo prebuild --platform android/ios --no-install` 후 기준76개 파일 변경이 없었다. JDK17.0.20.1/SDK36/NDK27.1의 `./gradlew :app:assembleDebug --no-daemon`은 BUILD SUCCESSFUL, CocoaPods1.16.2와 Xcode26.6의 `xcodebuild -workspace ios/app.xcworkspace -scheme app -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build`는 BUILD SUCCEEDED였다. export·설치·두 빌드를 앞선 실패 버전의 결과로 대체하지 않았다.
- 최종 앱을 Android Pixel Tablet API36 에뮬레이터와 iPad Pro11형 M5/iOS26.5 시뮬레이터에 설치했다. 각 OS **새 응답25개 + 기존 요청26개 + 인증26개 =77개**, 합계 **154개** 고유 사례의 pass·cleanup을 확인했다. 단절 후 늦은 clone도 read_failed로 종료했고 기존 CSRF·redirect·0바이트/multipart·POST 단일 전송·인증 전환 회귀도 통과했다. 원문 데이터 대신 허용된 enum/횟수/boolean만 보고했다.
- 독립 코드 리뷰 후 추가 수정이 필요한 결함이 없음을 확인했다. 기존 CI는 `npm ci`의 새 설치 패치, 전체 Jest의 신규 테스트, 양 플랫폼 export/컴파일을 실행하도록 이미 연결돼 있어 workflow를 바꾸지 않았다. **CI가 준비돼 있다는 뜻이며 실제 원격 CI는 실행하지 않았다.** CI 컴파일이 로컬 probe154개 실행을 대신하지도 않는다.
- 기존 checkout·한국어 주석·SCRUM-178·165·179의5개 작업 공간은 HEAD/status와 미커밋17개 파일 해시가 시작 전과 같았다. 개인 `.env`를 로드하지 않고 검증했으며, 일반 App 복귀에서는 정상적으로 환경 설정 필요 안내가 나타났다. 이는 실서버 연결 완료 증거가 아니다.
- 완료 지점:166의5단계 로컬 구현·재현·네이티브 검증 및 인계. 다음 한 가지: 별도 요청에 따라 남은 Forge 보안 권고의 공식 수정/호환성 대책을 확인하고 PR 준비 여부를 판단한다. push·PR 생성/병합·Jira 변경은 하지 않았다. 일반 App 복귀 후 이번에 실행한 서버·장치·adb reverse를 정리했다. 이 단계의 변경만 로컬 커밋으로 저장한다.

후속 작업은 아래 경계를 이어받는다.

| 담당 범위 | 인계 내용 |
| --- | --- |
| SCRUM-167 | ApiResult의 미전송/통신/오래된 응답과 ParsedApiResponse의 HTTP/형식/읽기 실패를 먼저 구분한다. code·fields·requestId와 관측 헤더를 사용하되401·403·429·503 일괄 재시도나 실패 POST 재실행을 하지 않는다. Retry-After 원문 해석·인증 만료 상태·화면 반영 정책을 구현한다. 헤더 뒤 늦은 본문 반영은 현재 인증 문맥을 확인한다. |
| SCRUM-168 | 기존 계약 테스트를 확장하고 민감값이 URL·console·영구 저장소에 남지 않는 경계를 검증한다. parser 결과 전체와 FormData/준비 본문도 로그 대상으로 삼지 않는다. 설치 패치·기존 one-shot POST를 포함한 CI 및 실제 native 회귀의 증빙을 구분한다. |
| SCRUM-125·126·129 | 호출부의 확정 DTO·null/필드 허용을 검사한다. OAuth helper는 시작 주소 생성만 제공하며 브라우저/callback은126,실제 BE·HTTPS·쿠키/CORS와 확정 음성 정책 검증은129다. 합성 auth/음성/loopback 통과를 업무 API·실서버 성공으로 사용하지 않는다. |

- 아래 Forge 공식 버전 전환 전의 `npm audit --json`은 종료1, **49개(low6·moderate42·high1·critical0)**를 보고했다. high1은 `node-forge@1.4.0` 패키지 집계이며 high 권고6개를 포함한다. 기존 [DigestInfo 보완](https://github.com/advisories/GHSA-86w9-cpqp-85rv)의 적용 해시는 일치하지만 [PEM](https://github.com/advisories/GHSA-7wch-p9px-956x), [PKCS#12](https://github.com/advisories/GHSA-jc66-7q78-782g), [TLS 분할](https://github.com/advisories/GHSA-8hrf-8g6f-7xwp), [TLS 스택](https://github.com/advisories/GHSA-hqq3-7jhf-c5jx), [X.509](https://github.com/advisories/GHSA-5x38-2vff-x55p)는 그 패치 범위 밖이다. npm은 fixAvailable을 보고하므로 공식 수정 버전과 Expo 경로의 호환성을 별도 확인해야 한다. 이번 응답 처리 패치를 보안 감사 전체 해결로 보고하지 않는다. 의존 경로는 Expo→@expo/cli→node-forge와 @expo/code-signing-certificates이며 강제 upgrade/audit fix는 실행하지 않았다.

### SCRUM-166 후속 보완 — Forge 공식 수정 버전 전환 · 2026-11-04

- 사용자 승인에 따라 `e5452b0` 이후 같은 전용 작업 브랜치에서 진행했다. FE development `3d402b58`과 Jira166 진행 중/담당 고영준을 재확인했다. Expo SDK57.0.31과 제품 API 코드는 유지한다.
- 공식 npm의 최신 `node-forge@1.4.3`을 확인하고 `npm update node-forge --package-lock-only --ignore-scripts`로 해당 잠금 항목만 갱신했다. Expo CLI와 `@expo/code-signing-certificates`의 기존 허용 범위 `^1.3.3`을 만족하므로 새 직접 의존성이나 override는 추가하지 않았다. [공식 변경 기록](https://github.com/digitalbazaar/forge/blob/main/CHANGELOG.md) 및 [이름 제약 수정 공지](https://github.com/digitalbazaar/forge/security/advisories/GHSA-3cc4-3294-vgjf)를 확인했다.
- 임시 `patchForge.cjs`와 해당 설치기 전용 테스트8개를 제거하고 postinstall은 Expo 본문 오류 패치만 유지한다. 기존 `forgeCompatibility.test.js`의20개 보안·실제 Expo 소비자 호환성 검사와 공개 fixture는 변경하지 않았다. 설치 시 Forge 소스를 별도로 수정하지 않는다.
- `forgeSecurity.test.js`에 제한된 자식 프로세스의 PEM 거부 검사와 합성 인증서의 허용/금지 이름 검사를 추가했다. 기존 임시 패치가 적용된1.4.0에서2개 모두 실패(PEM 제한시간 초과, 허용 범위 밖 인증서 수용)했고 공식1.4.3에서2개 모두 통과했다. 키는 실행 중 메모리에서만 생성하며 저장·로그하지 않는다. 이 두 사례로 모든 암호 취약점이나 앱의 원격 악용 가능성을 입증한 것은 아니다.
- Node24.20.0/npm11.19.0에서 격리 복사본과 작업 공간의 `npm ci --no-audit --no-fund`, 별도 격리 `npm ci --omit=dev --no-audit --no-fund`가 성공했다. 두 Expo 소비자가 공식1.4.3을 해석하는지 확인했으며 남겨둔 Expo 네이티브 패치도 정상 적용됐다.
- `npm run lint`, `npm run typecheck`, `npm test` **18 suites·467 tests**, `npm run test:env` **14개 조합**, manifest 검사, 온라인 `npx --no-install expo install --check`, Android/iOS `expo export`가 모두 통과했다. 기존473개에서 설치기 검사8개를 제거하고 보안 회귀2개를 추가한 결과다. 기존 CI는 전체 Jest를 수집하므로 신규 검사도 포함되며 workflow는 변경하지 않았다.
- 격리 복사본에서 `expo prebuild --no-install`·`pod install` 후 Android `:app:assembleDebug --no-daemon --console=plain`과 서명 없는 iOS Simulator Debug `xcodebuild`가 모두 성공했다. 앱·API·네이티브 패치 소스가 그대로이므로 이전154개 기기 probe는 이번에 반복하지 않았다. 이 기록은 원격 PR CI·실기기·실제 서버 검증을 대신하지 않는다.
- 전환 후 전체 `npm audit --json`은 **low6·moderate42·high0·critical0**, `--omit=dev`는 **low1·moderate18·high0·critical0**이며 두 결과에서 Forge 항목이 사라졌다. 잔여 low/moderate 때문에 두 감사 명령은 종료1이다. high/critical 해소와 전체 감사 통과를 구분하며 제외 규칙이나 가짜 버전을 적용하지 않았다.
- 변경 diff의 독립 검토에서 추가 수정이 필요한 결함은 발견하지 못했다. 설치·검사·빌드 로그는 로컬 `/private/tmp/scrum166-forge-logs`, 감사 결과는 `/tmp/scrum166-forge-audit.json` 및 `/tmp/scrum166-forge-audit-production.json`에 있다. 기존 다른 작업 공간은 보존하며 push·PR·병합·Jira 변경은 하지 않는다. 다음 한 가지는 사용자 요청 시 최신 커밋의 PR CI·GitHub 코드 리뷰다.

### SCRUM-165 착수 전 Expo 호환성 보정 — 2026-10-25

- SCRUM-165의 기준 검사에서 온라인 `npx --no-install expo install --check`가 설치된 Expo `57.0.30` 대신 `~57.0.31`을 요구하며 종료 코드 1로 실패했다. 공식 SDK 57 메타데이터와 npm 패키지를 확인한 뒤 Expo를 `57.0.31`로 고정하고 lockfile을 갱신했다. React `19.2.3`·React Native `0.86.3`은 유지했고 검사 제외·오프라인 우회는 적용하지 않았다.
- Node `24.20.0`·npm `11.19.0`에서 갱신한 lockfile로 `npm ci`를 재현했다. manifest 검사, 온라인 Expo 호환성 검사, `npm run lint`, `npm run typecheck`, `npm run test`의 **4개 suite·58개 테스트**, `npm run test:env`의 **Android/iOS 14개 조합**이 통과했다. `npx --no-install expo export --platform android`와 `--platform ios`도 각각 임시 출력 경로에서 성공했다.
- Expo Modules Core·JSI 등 네이티브 의존성도 갱신돼 전용 worktree에 `npx --no-install expo prebuild --no-install`로 새 네이티브 프로젝트를 생성했다. 생성 과정에서 추적 설정 파일의 추가 변경은 없었다. JDK 17·SDK 36의 `./gradlew :app:assembleDebug --no-daemon`은 `BUILD SUCCESSFUL`, CocoaPods `1.16.2`의 `pod install` 후 Xcode `26.6`의 `xcodebuild -workspace ios/app.xcworkspace -scheme app -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath /private/tmp/scrum165-expo31-derived-data CODE_SIGNING_ALLOWED=NO build`는 `BUILD SUCCEEDED`였다.
- 이번 결과는 착수 전 로컬 호환성 보정이다. 세션·CSRF 기능 구현, 새 빌드의 기기 실행·쿠키 왕복, 원격 CI·PR 병합·Jira 완료 또는 SCRUM-129의 실제 서버 연동 검증을 뜻하지 않는다. 설치 감사의 high 5건은 남아 있으며 강제 의존성 보정은 수행하지 않았다.

### SCRUM-165 2단계 — 초기 세션·CSRF 공통 요청 · 2026-10-25

- `client.ts`·`csrf.ts`에 API 목적지 제한, 쿠키 포함·no-store·redirect 거절 설정, 최초 CSRF 발급·메모리 재사용·동시 발급 공유와 실패 전달을 구현했다. caller의 인증·CSRF 헤더 덮어쓰기를 거절하며 본문·Content-Type을 임의 생성하지 않는다. 기존 `/auth/me` 예제도 공통 client를 거치고 real 모드 시작 시 무요청 동작을 유지한다.
- 초기 계약 테스트47개의 실패를 확인한 뒤 구현했고, 예제 연결 테스트2개의 실패를 확인한 뒤 연결했다. CSRF 대기 중 caller가 요청 객체를 바꿨을 때 method가 달라지는 추가 실패를 재현한 뒤 method·path·body를 대기 전에 고정했다. 민감값의 URL·결과·콘솔 비노출과 서버 requestId의 UUID 형식도 검증한다.
- Node `24.20.0`·npm `11.19.0`에서 전체 Jest **5개 suite·113개 테스트**, lint·typecheck, 공개 환경 주입 **14개 조합**, Android/iOS JS export가 통과했다. React Native가 사용하는 `whatwg-fetch`의 Headers로 개행·제어문자 등이 통과하는 실패5개를 재현하고 명시적 값 검증을 추가해 해결했다. 의존성·네이티브 설정 변경이 없어 설치·네이티브 컴파일은 이번 단계에서 반복하지 않았다.
- 로그인·로그아웃 뒤 갱신·인증 변경 경계는4단계, 양 OS의 실제 쿠키·redirect 동작은3단계, 인증 전환 경합의 기기 검증은5단계다. 이번 단위 테스트를 해당 기기 검증이나 SCRUM-129의 서버 연동 성공으로 보고하지 않는다. 원격 CI·PR·Jira 변경은 수행하지 않았다.

### SCRUM-165 3-A — 네이티브 정상 발급·쿠키 왕복 · 2026-10-25

- `scripts/native-session/probe.tsx`는 일반 `index.ts`에서 import하지 않는 개발 전용 Metro 진입점이다. `receiver.mjs`는 `127.0.0.1:48591`에만 바인딩하며 합성 세션·CSRF 값은 메모리에만 둔다. 개인 환경 파일, 제품 `client.ts`·`csrf.ts`, 의존성·네이티브 설정은 변경하지 않았다.
- Node `24.20.0`·npm `11.19.0`, Expo `57.0.31`·React Native `0.86.3`을 사용했다. 앞 단계에서 빌드한 APK/iOS Simulator 앱을 데이터 초기화 없이 갱신 설치했다. Android Pixel Tablet API 36과 iPad Pro 11형 M5/iOS 26.5에서 실제 앱으로 실행했다.
- 명시적 준비 사례와 사전 준비 없는 최초 POST 사례는 새 client·새 합성 값으로 분리한다. 각 사례 초기화 전에 수신 횟수를 별도 보존하며, 쿠키는 시험 경로에만 한정한다. 관측 함수는 기본 global fetch에 URL·RequestInit을 그대로 넘기고 Response도 그대로 반환한다. 원문 URL·쿠키·토큰·본문 대신 HTTP 상태·URL 일치 boolean·횟수만 기록한다.

| 검증 | Android API 36 | iOS 26.5 |
| --- | --- | --- |
| 로컬 수신자에 앱 내부 직접 접근 | 통과 | 통과 |
| client 생성 직후 API 요청 | 0회 | 0회 |
| 명시적 CSRF 준비 후 GET | CSRF 1회·GET 1회·POST 0회, 준비 성공·쿠키 일치 | 동일 |
| 새 client의 최초 POST | CSRF 1회·POST 1회, HTTP 200·쿠키/CSRF 발급 조합 일치 | 동일 |
| 일반 App 복귀·real 모드 시작 | 화면 및 수신자 API 요청 0회 확인 | 동일 |

- 검토 때 제기한 `whatwg-fetch`의 `no-store` cache-buster와 엄격한 URL 비교 충돌은 두 OS에서 재현되지 않았다. 요청 URL과 응답 URL이 일치했고 `_` query는 없었다. Expo SDK 57은 기본적으로 global fetch를 자체 네이티브 구현으로 교체한다(`expo/src/winter/runtime.native.ts`). `EXPO_PUBLIC_USE_RN_FETCH` 미설정인 이번 결과를 RN fetch를 명시적으로 선택한 환경에 확대하지 않는다. `_` 부재는 캐시 정책 전체 준수의 증거가 아니다.
- 생성된 Android 개발 앱에는 `exp+dodamdodam` scheme이 등록돼 있었고 앱 식별자 scheme은 등록돼 있지 않았다. iOS는 두 scheme이 등록돼 있었다. 검증에는 양 OS 공통 개발 scheme을 사용했다. 이는 OAuth 복귀 URI 확정이나 `resolveOAuthConfig()`의 허용 규칙 변경이 아니다. 실제 등록 차이는 SCRUM-129 연동 때 다시 대조한다.
- 진단 관찰 상한은 20초, 제어·정리·보고 요청 상한은 3초다. 모두 시험용 값이며 운영 timeout 정책이 아니다. 관찰 상한 이후 새 API 전송을 차단하고, 진행 중인 전송이 남으면 정리 성공으로 표시하지 않는다. 두 OS의 정상 사례에서는 상한에 도달하지 않았다.
- 시험 종료 때 해당 합성 쿠키만 만료시키는 응답을 200으로 수신했다. 실제 삭제·실패·동시성·리디렉션 동작은 3-B에서 검증하며, 만료 응답 수신을 삭제 검증 통과로 확대하지 않는다. 3-B·4단계 인증 전환·5단계 경합은 미착수다. HTTP loopback 결과는 운영 HTTPS의 Secure/Domain/SameSite, OAuth 쿠키 공유, 실제 서버 SCRUM-129 성공을 뜻하지 않는다.

- 최종 로컬 검사: 온라인 `expo install --check`, `npm run lint`, `npm run typecheck`, 전체 Jest **5 suite·113 tests**, `npm run test:env` **14개 조합**, 일반 앱 Android/iOS export가 통과했다. 수신자 프로토콜 사전 검사와 알 수 없는 입력 필드의 로그 제외 검사도 통과했다. 의존성·네이티브 설정 변경이 없어 설치·네이티브 컴파일은 반복하지 않았다. 일반 앱으로 복귀한 뒤 이 작업의 앱·기기·서버·adb reverse를 종료했으며 원격 CI·PR·Jira 변경은 하지 않았다.

재현은 전용 작업 공간에서 다음 순서로 수행한다. 같은 Metro에서 두 플랫폼을 동시에 실행하지 않고 이전 플랫폼의 앱·서버를 종료한 뒤 다음 플랫폼을 실행한다. 진단 후에는 개발 클라이언트를 일반 Metro URL로 열어 기존 App으로 복귀시킨다.

```bash
# 프로젝트 지정 Node 24.20.0 PATH를 먼저 적용한다.
node scripts/native-session/receiver.mjs
# 별도 터미널: 개인 .env를 읽지 않는 IPv4 루프백 Metro
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_NO_DOTENV=1 npx --no-install expo start --dev-client --localhost --port 8082
```

- Android: `adb reverse tcp:8082 tcp:8082` 후 개발 클라이언트의 `url` 인자에 `http://127.0.0.1:8082/scripts/native-session/probe.bundle?platform=android&dev=true&minify=false&modulesOnly=false&runModule=true`를 URL 인코딩해 전달한다.
- iOS: 동일 경로의 `platform=ios` URL을 인코딩해 `xcrun simctl openurl <시험 UDID> 'exp+dodamdodam://expo-development-client/?url=<인코딩한 URL>'`로 전달한다. Android도 같은 개발 scheme을 사용하며 `adb shell am start`의 VIEW intent로 연다.
- 일반 앱 복귀 URL은 진단 bundle 경로가 없는 `http://127.0.0.1:8082`다. real 모드 복귀 검증에 사용한 API 주소는 로컬 시험 수신자의 별도 경로이며 프로세스 환경에만 공급했다. 수신자 집계·화면·실행 결과는 로컬 임시 증빙에 보관하며 합성 값 원문은 포함하지 않는다.

### SCRUM-165 3-B — 네이티브 경계 검증·Android 중복 POST 재현 · 2026-10-25

아래는 수정 전 체크포인트다. 실패는 그대로 보존하며, 현재 해결 결과와 재현 명령은 이어지는 **Android 중복 POST 보완** 기록을 따른다.

- 사용자 승인 범위는 3-B 검증까지다. 제품 `client.ts`·`csrf.ts`, 일반 앱 진입점, 개인 환경 파일, 패키지·네이티브 설정은 바꾸지 않았다. 기존 `receiver.mjs`를 확장하고 별도 개발 진입점 `scripts/native-session/cases.tsx`를 추가했다. 합성 값만 사용하며 일반 앱에서는 두 진단 진입점을 import하지 않는다.
- 3-A와 같은 Expo `57.0.31`·React Native `0.86.3` 기본 fetch, Android Pixel Tablet/API 36, iPad Pro 11형 M5/iOS 26.5 개발 빌드를 재사용했다. 두 플랫폼은 별도로 실행했다. 기본 행렬은 각 OS **20개, 합계 40개 사례**가 통과했다. GET의 전송 계층 재시도 관측으로 추가한 POST 연결 손실 사례는 Android 실패·iOS 통과였다. 최종 **42개 고유 검사 중 41개 통과·1개 실패**이며, Android POST 중복 방지 미충족으로 다음 기능 단계 진입을 보류한다.

| 사례 | 양 OS의 실제 결과 |
| --- | --- |
| 연속 POST | CSRF GET 1회·POST 2회, 두 POST의 세션/토큰 조합 일치 |
| 동시 최초 POST | 서버 latch 해제 전 CSRF 1회·POST 0회·두 호출 미완료, 해제 후 CSRF 1회·POST 2회·두 조합 일치 |
| CSRF HTTP 401·403·429·503 | 각 사례 JS fetch 1회·수신 GET 1회·POST 0회, 해당 HTTP 상태의 실패 전달 |
| CSRF 잘못된 JSON | `invalid_response`, POST 0회 |
| CSRF 소켓 단절 | `network`, JS fetch 호출 1회·수신 GET 3회·POST 0회 |
| POST 본문 수신 직후 소켓 단절 추가 검사 | Android: JS POST 호출 1회인데 수신 POST 2회·28바이트로 실패. iOS: POST 1회·14바이트로 통과. 둘 다 `transport_error` |
| 합성 쿠키 만료 | 만료 전 이름 존재, 만료 응답 후 Set-Cookie 없는 GET에서 이름 부재. CSRF 추가 발급·POST 없음 |
| CSRF 302 + Set-Cookie | 준비 실패로 POST 0회·redirect 목적지 0회. 후속 GET에서 302가 발급한 합성 쿠키는 존재 |
| POST 301·302·303·307·308, 각 same/cross origin | 원래 POST 1회·쿠키/CSRF 일치·합성 본문 14바이트 확인 후 `transport_error`. 두 목적지에 대한 직접 접근 대조는 성공했고 실제 redirect 수신은 0회 |

- **당시 차단 사항:** 합성 POST 본문을 전부 받은 뒤 응답 없이 소켓을 끊는 조건에서 Android의 중복 POST를 재현했다. JS 전송 함수 호출은 CSRF GET 1회 + POST 1회였지만 서버의 POST 수신은 2회였고 두 조합과 총 28바이트를 확인했다. iOS 동일 조건은 POST 1회였다. 제품 코드는 고치지 않았으며 재전송 정책 보완 승인 전 4단계로 진행하지 않는다. 기존 40개 행렬 통과나 Jest 통과로 이 실패를 덮지 않는다.
- JS `RequestInit`에는 현재 native retry 설정이 없다. 읽기 전용 조사상 Expo client 생성 전에 RN 공개 `OkHttpClientProvider.setOkHttpClientFactory()`를 등록하는 조정 접점은 있다. `retryOnConnectionFailure(false)`나 POST body의 `isOneShot()` 처리는 후속 수정 후보이며, 다른 요청·쿠키 jar·503/421 follow-up 영향과 지속 가능한 Expo prebuild 반영을 확인해야 한다. 이번에는 적용하거나 해결됐다고 판단하지 않았다. JS 재호출 방지·사후 Abort·미확정 `clientRequestId` 추가로 해결했다고 보지 않는다.
- 소켓 단절의 수신 GET 3회는 FE에서 fetch를 세 번 호출한 결과가 아니다. 관측한 네이티브 전송 계층의 재시도와 FE의 실패 POST 자동 재실행을 구분한다. 3회가 운영 재시도 정책이나 상한이라는 뜻이 아니며, 401·403·429·503 응답을 일괄 재시도하도록 구현하지 않았다.
- `redirect: error`로 이동을 거절해도 최초 응답의 `Set-Cookie`가 적용될 수 있음을 두 OS에서 확인했다. 이것을 이동 차단 실패나 임의의 쿠키 롤백 요구로 해석하지 않는다. 4단계 인증 전환 설계와 5단계 경합 검증에서는 JS 준비 실패만으로 OS 쿠키가 그대로라고 가정하면 안 된다.
- 두 수신 포트 `48591`·`48592`는 모두 `127.0.0.1`에만 바인딩한다. 포트 변경은 다른 origin 시험이며 다른 cookie host/Domain/SameSite 격리 증거가 아니다. 이번 결과는 HTTP loopback의 해당 개발 빌드와 시험한 응답에 한정하며 운영 HTTPS·다른 호스트·OAuth 쿠키 공유·SCRUM-129 실제 BE 연동 검증을 대신하지 않는다.
- 리디렉션은 기존 대표 302/307 확인과 함께 같은 fixture로 301/303/308도 매개변수 대조했다. 상태 코드별 목적지 직접 접근과 실제 redirect 요청을 별도 집계하며, 수신자에는 쿠키·토큰·본문 원문 대신 enum·boolean·횟수·길이만 기록한다. HTTP 오류 fixture는 발급 실패 전달 시험이며 업무 `error.code`별 의미·복구 정책 검증은167에 남긴다.
- 각 사례는 새 client와 고유 쿠키 경로로 시작한다. 사례 관찰 상한 15초, 제어·정리·보고 요청 상한 3초는 진단용 값이며 제품 timeout 계약이 아니다. 상한 후 새 API 전송은 차단하고, 미결 전송이 있으면 정리 성공으로 판정하지 않는다. 기본 40개와 추가 2개 검사 모두 상한에 도달하지 않았다.
- 독립 진단 코드 검토에서 쿠키 관측 GET 성공 확인, 원래 POST의 조합·본문 길이 확인, 시간 초과 뒤 늦은 PASS 변경 방지를 보완한 뒤 최종 기기 시험을 다시 실행했다. 수정은 진단 코드에만 한정했다.
- 최종 lint·typecheck, 전체 Jest **5 suite·113 tests**, 환경 주입 **14개 조합**, 온라인 Expo 호환성 검사와 일반 앱 Android/iOS export가 통과했다. 수신자의 latch·오류·목적지 사전 검사 및 보고 필드 allowlist 검사도 통과했다. 설치·네이티브 재컴파일은 변경이 없어 반복하지 않았다. 양 OS에서 진단 bundle 대신 기존 App 진입점으로 복귀한 화면을 확인하고, 이 작업이 실행한 앱·기기·Metro·두 수신 포트·adb reverse를 종료했다. 복귀 실행은 개인 환경 파일을 읽지 않는 조건이므로 환경 미설정 안내가 정상 표시됐다. real 모드 시작 무요청 회귀는 기존 Jest에서 재확인했다.

재현은 3-A의 명령을 재사용하고 bundle 경로만 `scripts/native-session/cases.bundle`로 바꾼다. 이 체크포인트의 기본 실행은 21개 사례이며 `post-loss`를 마지막에 포함했다. 현재 기본 행렬은 아래 보완에서 26개로 확장했다. 연결 손실 사례만 확인하려면 Metro 프로세스에 진단 전용 `EXPO_PUBLIC_NATIVE_PROBE_CASE=post-loss`를 공급한다. 개인 환경 파일이나 제품 환경 설정에는 이 선택자를 추가하지 않는다. 수신자는 두 포트를 모두 제공한다. 앱 화면에는 사례별 PASS/FAIL만 표시하며, 실패 시 해당 OS의 나머지 사례는 자동 실행하지 않는다. 실제 결과 기록은 기존 작업 기록과 로컬 임시 증빙에 두고 별도 Subtask 문서를 만들지 않는다. 4단계 인증 갱신·5단계 인증 전환 경합은 아직 미착수이며 원격 CI·PR·Jira 변경은 하지 않았다.

### SCRUM-165 Android 중복 POST 보완 — 2026-10-25

- 사용자가 실패 수정을 승인해 이 보완 단계만 진행했다. 4단계 인증 갱신은 아직 미착수다. 수정 전 Android에서 기존 연결 손실 POST가 2회·28바이트 수신됐고, 추가한 `503 + Retry-After: 0`도 JS POST 1회인데 수신 POST 2회·28바이트로 실패했다. 이 기대값을 바꾸거나 실패를 제외하지 않았다.
- 실제 Gradle dependency insight에서 해석된 OkHttp **4.12.0**과 RN/Expo의 공개 client factory 연결을 확인했다. `plugins/withSingleUsePost.js`를 `app.json`에 등록하고, Kotlin `MainApplication.super.onCreate()` 직후·`loadReactNative()` 전에 factory를 설치한다. application interceptor에서 POST body만 `isOneShot=true`로 감싸며 `contentType`·`contentLength`·`writeTo`·`isDuplex`는 원래 body로 위임한다. `client.ts`·`csrf.ts`는 수정하지 않았다.
- factory는 요청마다가 아니라 client 생성마다 기본 context builder로 새 client를 만든다. Expo의 쿠키 bridge·timeout을 유지하고 GET 재시도 설정은 바꾸지 않는다. 적용 범위는 이 factory를 사용하는 **Android RN/Expo POST 전체**이며 특정 운영 주소를 가정하지 않는다. RN의 context 없는 client 생성 경로에도 context builder의 HTTP cache가 추가될 수 있지만, Expo는 기존에도 context builder를 사용했다. 전역 `retryOnConnectionFailure(false)`·fetch 교체·`node_modules` 수정·새 의존성은 적용하지 않았다.
- 실제 Expo MainApplication mod의 등록 순서·반복 적용·지원하지 않는 Java/초기화 템플릿 거절을 검사하는 4개 Jest 테스트를 먼저 실패시킨 뒤 구현해 통과시켰다. 실제 `CI=1 EXPO_NO_DOTENV=1 npx --no-install expo prebuild --platform android --no-install`도 두 번 실행해 생성된 MainApplication이 byte 단위로 같고 factory가 한 번만 등록됨을 확인했다. 이전에 보존한 네이티브 소스 18개 중 MainApplication만 달라졌다. 생성된 네이티브 파일은 추적하지 않는다.
- `receiver.mjs`·`cases.tsx`에 빈 본문·JSON·바이너리·multipart의 연결 손실과 `503 + Retry-After: 0`을 추가했다. 본문은 합성 값이며 원문 대신 일치 boolean·수신 횟수·길이만 보고한다. multipart는 실제 boundary와 필드 내용으로 비교하며 특정 길이를 통과 조건으로 고정하지 않는다.

| 수정 후 실제 네이티브 검사 | Android API 36 | iOS 26.5 |
| --- | --- | --- |
| 전체 행렬 | 26/26 통과 | 26/26 통과 |
| 기존 POST 연결 손실 | 수신 POST 1회·14바이트, `transport_error` | 동일 |
| 빈 본문·JSON·바이너리 연결 손실 | 각 POST 1회·0/21/4바이트, 본문 일치 | 동일 |
| multipart 연결 손실 | POST 1회·본문/헤더 boundary 일치, 관측 151바이트 | 동일 |
| POST `503 + Retry-After: 0` | POST 1회·14바이트, 503 응답 그대로 전달 | 동일 |
| 기존 쿠키·CSRF·동시 최초 발급·만료·이동 차단 | 전부 통과 | 전부 통과 |
| CSRF GET 소켓 단절 | JS fetch 1회·수신 GET 3회·POST 0회 | 동일 |

- Android는 수정 APK를 다시 빌드해 `adb install -r`로 데이터 보존 설치한 뒤 시험했다. iOS는 같은 SDK의 기존 native runtime과 새 진단 JS로 회귀했고 iOS native 코드·정책은 변경하지 않았다. 양 플랫폼의 실제 global Expo fetch를 사용했으며 우회 전송 구현을 넣지 않았다. 모든 사례에서 정리 완료·redirect 실제 목적지 수신 0회를 확인했다. CSRF 302의 Set-Cookie 적용 관측도 그대로 유지된다.
- Node **24.20.0**·npm **11.19.0**에서 `npm run lint`, `npm run typecheck`, 전체 Jest **6 suite·117 tests**, `npm run test:env` **14개 조합**, 온라인 `expo install --check`, 일반 앱 Android/iOS export가 통과했다. Android JDK 17·SDK 36의 `./gradlew :app:assembleDebug --no-daemon --console=plain`은 `BUILD SUCCESSFUL`, iOS Simulator의 `xcodebuild -workspace ios/app.xcworkspace -scheme app -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath /private/tmp/scrum165-repair-ios-derived-data CODE_SIGNING_ALLOWED=NO build`는 `BUILD SUCCEEDED`였다. 새 의존성이 없어 npm 설치는 반복하지 않았다. 독립 코드 검토에서 수정이 필요한 P1/P2 지적은 없었다. 원격 CI는 이번 커밋에서 실행하지 않았다.
- 현재 재현은 3-A의 수신자·Metro 명령과 `scripts/native-session/cases.bundle` 진입점을 사용한다. Android는 먼저 위 prebuild와 앱 재빌드·설치가 필요하다. 선택자 없이 OS별 26개를 실행하고, 한 사례만 보려면 Metro 프로세스에 `EXPO_PUBLIC_NATIVE_PROBE_CASE=post503-zero` 또는 알려진 사례명을 공급한다. 개인 `.env`·제품 설정에는 추가하지 않는다. 증빙은 로컬 임시 파일 `native-results-green.json`의 52개 고유 결과와 빌드 로그에 보관한다.
- 이 보완은 **본문이 전송된 POST의 네이티브 재전송 차단**이다. 전송 시작 전 연결 경로 재시도까지 금지하거나 서버 업무의 exactly-once 처리를 보장하지 않는다. 연결 손실은 계속 `transport_error`이며 성공·`not_sent`로 바꾸거나 자동 재실행하지 않는다. 4단계 인증 전환·5단계 기기 경합, SCRUM-129 실제 BE·HTTPS·OAuth 통합 검증은 남아 있다. 양 OS를 진단 bundle에서 일반 App 화면으로 복귀시켰고, 개인 환경 파일을 읽지 않아 환경 미설정 안내가 정상 표시됐다. 이 작업의 앱·시뮬레이터·Metro·두 수신 포트·adb reverse를 종료했다. 기존 작업 공간·개인 변경을 보존하고 push·PR·병합·Jira 변경은 하지 않았다.

### SCRUM-165 4단계 — 인증 전환·로그인/로그아웃 뒤 CSRF 갱신 · 2026-10-25

- 이 단계의 시작점은 로컬 `4246f65`다. 원격 FE development는 `6bddb664069884543e7968209c579c722dddedf7`, BE development는 `752e7ebca2a758f57970f36fdafa3cac2d2851d2`로 재확인했다. Jira165는 고영준·해야 할 일로 기존 AC와 같았다. 기존 3개 작업 공간의 HEAD·브랜치·status·변경 파일 SHA-256을 보존했다. PR·push·병합·Jira 변경은 하지 않았다.
- 적용 근거는 BE [`Integrated_OpenAPI.yaml`](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/docs/p0/Integrated_OpenAPI.yaml)의 **API 문서 `info.version=3.1.0`·OpenAPI 규격 `openapi=3.0.3`**, [`01-common.md` §3·§5.1](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/docs/p0/api/01-common.md), [`02-auth.md` §6.1·6.5·6.7](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/docs/p0/api/02-auth.md), [`DEVELOPMENT_SETUP.md` §10.2·10.4·10.5](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/docs/DEVELOPMENT_SETUP.md#L483-L597)다. 로그인 503은 이전 권한 폐기 등 일부 부작용 뒤 발생할 수 있으므로 모든 비-2xx를 세션 유지로 처리하지 않는다. 현재 BE의 이메일 로그인·API logout은 후속 구현이며 기본 `/logout` 302를 계약상 `/api/v1/auth/logout` 204로 대신하지 않았다.
- `client.ts`에 `authTransition(request, classify)`를 추가했다. 125의 classifier가 복제된 응답을 `changed/unchanged/csrf_invalid/unknown`으로 판정하고 공통 계층은 그 판정의 CSRF 처리만 수행한다. 원래 Response·인증 결과와 CSRF 갱신 성공/실패를 분리한다. 업무 DTO·오류 의미를 이 계층에 새로 정의하지 않았고 실제 화면·로그인 상태 연결도125에 남겼다. 일반 `request()`의 업무 응답에 이 수명주기를 자동 적용하지 않는다.
- 공통 계층은 인증 전환 시작 즉시 gate와 세대를 갱신하고 기존 CSRF 발급을 drain한 뒤 내부 인증 POST를 보낸다. 공개 bypass는 없고, 주소·헤더·본문·CSRF 설정을 기존 공통 경로로 검증한다. 전환 중 일반 GET/POST·준비·중첩 인증은 대기열 없이 반환하고, 초기 CSRF 대기 중 세대를 가로지른 POST도 보내지 않는다. 이미 보낸 요청의 늦은 응답은 `stale_response`이며 `not_sent`나 자동 재실행 대상으로 표시하지 않는다.
- 성공/CSRF_INVALID 뒤에는 이전 token 준비를 비우고 GET 완료까지 gate를 유지한다. 갱신 실패 시에도 원래 인증 결과는 유지하고 이전 token을 복구하지 않는다. 확정 세션·CSRF 유지 실패만 `unchanged`로 처리한다. 전송 실패·취소 후 전송 결과 불명·판정 예외·잘못된 판정은 `unknown`으로 token 준비를 해제한다. gate는 `finally`로 해제한다. 이후 명시적 새 준비/요청은 가능하나 실패했던 POST를 자동 반복하지 않는다.
- `ApiRequest.signal`을 추가했다. 전송 전 취소는 미전송으로, 실제 fetch 호출 뒤 실패는 처리 여부 불명의 `transport_error`로 전달한다. 공유 CSRF GET 중 취소는 그 호출의 대기/listener만 해제하며 발급 자체는 취소하지 않는다. 다음 인증은 남아 있는 발급을 먼저 drain한다. 운영 timeout·동작 모드·새 BE 필드·의존성·네이티브 설정은 추가하지 않았다.

| 4단계 테스트 응답 검증 | 기대 결과·실제 결과 |
| --- | --- |
| 로그인 성공 / 로그아웃 204 | 새 CSRF 적용, logout 본문·Content-Type 자동 생성 없음, 원래 응답 재독해 가능 |
| 확정 LOGIN_FAILED / CSRF_INVALID | 전자는 기존 준비 유지, 후자는 갱신하되 실패 POST 반복 없음 |
| 갱신 HTTP·network·invalid JSON 실패 | 인증 결과 유지·실패 전달·이전 token 미복구. 후속 명시적 요청의 재준비도 실패하면 POST 미전송 |
| auth 503 unknown·통신 실패·판정 예외/미정의 판정 | 인증 실패로 추측하지 않음·이전 token 준비 해제·gate 해제 |
| 중첩 인증·전환 중 요청·기존 CSRF 대기 | 자동 queue 없음·CSRF 선행 drain·이전 세대 POST 미전송 |
| 이미 보낸 GET/POST의 늦은 응답 | `stale_response`, 실제 전송을 미전송으로 표시하지 않음 |
| 전송 전/중 취소·공유 GET 대기 취소 | 미전송/unknown 구분, 취소 대기 즉시 해제, 다음 인증도 기존 GET drain |
| 주소·보안 헤더·민감값 | 기존 검증 유지, token·비밀번호·PIN·예외 원문 URL/결과/콘솔 복사 없음 |

- 새 인증 테스트 30개를 기능 부재로 실패시킨 뒤 구현해 통과시켰다. 이어 공유 CSRF 대기 중 취소 반환이 늦는 경우를 테스트 2개에서 재현했다(기존 1개 강화·1개 추가, 29통과·2실패). 대기만 취소하도록 고친 뒤 최종 인증 **31개**, 전체 Jest **7 suite·148 tests**가 통과했다. 테스트의 1초 상한은 취소 반환 확인용이며 운영 timeout이 아니다. 타입 검사 초기에 테스트의 readonly table/async 반환 타입 표기 2곳을 수정했으며 기대값은 낮추지 않았다.
- 최종 `npm test` **7 suite·148 tests**, `npm run typecheck`, `npm run lint`, `npm run test:env` **14개 조합**, 온라인 `expo install --check`, 일반 App 진입점 Android/iOS JS export가 모두 통과했다. 기존 CI는 전체 Jest를 발견·실행하므로 새 테스트가 포함되며, 이번 커밋의 원격 CI는 실행하지 않는다. 네이티브 의존성·설정 변경이 없어 설치·Gradle/Xcode 재컴파일은 반복하지 않는다.
- 독립 소스 검토에서 확정 P1/P2는 없었다. 취소 대기 보완은 추가 RED→GREEN으로 검증했다. 5단계에서는 실제 OS 쿠키·Abort 이후 종료·지연 CSRF·인증 경합을 확인해야 한다. JS 응답 폐기는 OS Set-Cookie 원복을 뜻하지 않는다. 같은 쿠키 문맥의 client 재사용, 이미 반환한 응답의 화면 반영과 실제 classifier는125/167 연결 시 확인한다. OAuth 외부 복귀126/129, 실서버·HTTPS 연동129는 이번 단계의 성공으로 보고하지 않는다.

### SCRUM-165 5단계 — 네이티브 인증·쿠키 경합 및 일반 응답 drain 보완 · 2026-10-25

- 시작 HEAD는 `54e4d39221bf21e495d29be5f92d46ac4dedf0bd`, 원격 FE development는 `6bddb664069884543e7968209c579c722dddedf7`로 확인했다. Jira165는 담당 고영준·해야 할 일·기존 AC와 같았다. 기존 3개 작업 공간의 HEAD·브랜치·status·변경 파일 SHA-256을 보존한다. 이번 승인 범위는5단계이며6단계·push·PR·병합·Jira 변경은 포함하지 않는다.
- `auth.tsx`는 일반 앱에서 import하지 않는 개발 전용 진입점이다. 기존 `receiver.mjs`에 독립된 `authReceiver.js`를 연결했다. 실제 Expo `57.0.31`·RN `0.86.3` global fetch로 Android Pixel Tablet/API36 및 iPad Pro 11형 M5/iOS26.5 시뮬레이터를 각각 검증했다. Android는 재전송 보완 APK를 `adb install -r`, iOS는 같은 SDK의 기존 개발 앱을 데이터 초기화 없이 설치했다. 개인 `.env`·일반 진입점·패키지·네이티브 설정은 바꾸지 않았다.
- body `synthetic-auth`·응답의 `synthetic` 표시는 수신자 전용 합성 데이터이며 실제 로그인 DTO가 아니다. classifier는 시험 응답만 판정한다. 실제 이메일 로그인/API logout은 BE에서 아직 후속 구현이고, 로그인 결과·화면 연결125, 일반 오류167, 실제 BE/HTTPS129·OAuth126/129의 완료를 뜻하지 않는다.

**발견한 경합과 수정**

- 최초 인증24개/OS와 기존26개/OS의100개 행렬은 통과했지만, 최종 BE 대조에서 일반 POST의403도 쿠키를 발급할 수 있음을 확인해2개/OS를 추가했다. [BE SecurityConfig](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/src/main/java/com/dodamdodam/backend/global/config/SecurityConfig.java#L71-L74)·[개발환경 §10.4](https://github.com/DodamDodam-Capstone/backend/blob/752e7ebca2a758f57970f36fdafa3cac2d2851d2/docs/DEVELOPMENT_SETUP.md#L545-L548), Spring Security7.1.1의 [CsrfFilter](https://github.com/spring-projects/spring-security/blob/7.1.1/web/src/main/java/org/springframework/security/web/csrf/CsrfFilter.java#L121-L132)·[RepositoryDeferredCsrfToken](https://github.com/spring-projects/spring-security/blob/7.1.1/web/src/main/java/org/springframework/security/web/csrf/RepositoryDeferredCsrfToken.java#L66-L70)·[CookieCsrfTokenRepository](https://github.com/spring-projects/spring-security/blob/7.1.1/web/src/main/java/org/springframework/security/web/csrf/CookieCsrfTokenRepository.java#L93-L140)를 대조했다. CSRF 쿠키가 없거나 비었을 때 새 token 저장 후403이 나올 수 있으며, nonempty cookie와 헤더의 단순 mismatch가 언제나 새 쿠키를 발급하는 것은 아니다.
- `late-csrf`는 세션·CSRF의 합성 쿠키를 구분한다. 초기 발급 뒤 CSRF 쿠키만 만료시키고, 일반 POST의403 응답과 그 쿠키를 보류한다. 수정 전 Android에서 auth/refresh가 먼저 끝난 뒤 이전403 쿠키가 도착해 다음 POST의 헤더·쿠키가 불일치하는 실패를 재현했다. auth1회·old1회·POST1회였고, `refresh.ok=true`여도 최종 조합이 틀렸다. raw 실패 증빙은 로컬 `native-ordinary-red.json`에 보존한다.
- `client.ts`는 일반 요청의 진행 중 Promise를 private Set으로 추적하고 `finally`에서 제거한다. 인증 gate를 설정한 뒤 기존 일반 요청과 CSRF 발급을 함께 기다리고 내부 auth POST를 전송한다. auth 자체는 Set에 넣지 않아 자기 대기가 없다. 이미 보낸 이전 응답은 계속 `stale_response`로 전달한다. 원래 요청을 강제 취소하지 않으며 인증 대기만 취소해도 다음 인증은 남은 요청을 먼저 기다린다. 느린 일반 응답은 인증 전송을 지연시킬 수 있다. 이를 숨기려고 미확정 운영 timeout을 추가하지 않았다.
- 기존 stale GET/POST 사례도 `인증 intent → 이전 응답 완료 → auth 전송` 순서를 확인하도록 바꿨다. 세대가 달라진 응답은 폐기하며, 이전 응답이 끝나기 전에 인증 완료를 요구하는 fixture 교착은 만들지 않는다. native 실패를 바탕으로 일반 응답 drain 테스트2개를 먼저 실패시킨 뒤 수정했고, fixture의 추가 cookie 관측 테스트도 실패→통과로 확인했다.

| 최종 실제 네이티브 검사 | Android API36 | iOS26.5 |
| --- | --- | --- |
| 인증 행렬 + 기존 회귀 | 26 + 26, 52/52 통과 | 26 + 26, 52/52 통과 |
| 성공·확정 실패·CSRF_INVALID·503/판정 예외 unknown | 원래 응답·판정·갱신 결과 분리, auth POST 각1회 | 동일 |
| logout204 | auth 본문0바이트·Content-Type 미생성, 익명 발급 요청에서 이전 쿠키 부재 | 동일 |
| 갱신401·403·429·503·잘못된JSON·단절·302 | 실패 전달·auth 재실행 없음, 후속 재준비 실패도 POST 미전송, fixture 복구 후 명시적 새 POST 성공 | 동일 |
| auth/refresh 보류 중 gate | GET/POST·준비·중첩 인증 즉시 거절, 완료 후에도 차단 요청 수신0회 | 동일 |
| 지연 CSRF·일반 응답·세대 전환 | 이전 응답 완료 뒤 auth 전송, old GET/POST의 `stale_response`, 차단 POST 수신0회 | 동일 |
| 일반403의 늦은 CSRF 쿠키 | 수정 전 실패 → 이전 응답 drain 뒤 header/cookie 일치·POST 성공 | 같은 수정 코드로 통과 |
| 전송 전·CSRF/일반 응답 대기 취소 | 미전송·대기만 해제, 다음 auth도 남은 응답 drain | 동일 |
| auth 헤더 수신 전 취소 | `transport_error/unknown`, classifier0회·auth1회·서버 close 후 새 CSRF | 동일 |
| auth 헤더 수신 뒤 본문 취소 | HTTP200 Response는 수신했으나 판정 unknown, 이미 받은 쿠키 유지·token 재준비 | 동일 |
| 정리 | 보류/진행 응답/waiter0 확인 → 쿠키 만료 → 무발급 GET에서 이름 부재 | 동일 |

- 최종 **104개 고유 결과**는 앱의 PASS 표시와 별도로 수신자 횟수·조합·본문 길이·이벤트 순서·보고 allowlist를 독립 대조했다. 모든 인증 사례의 auth POST는1회, 정상 대조 POST는1회였고 cookie/token 조합과 합성 로그인14바이트/로그아웃0바이트를 확인했다. `late-csrf`의 추가 CSRF 쿠키도 마지막에 만료·부재를 확인했다. 최초100개 통과만으로 추가 경합을 해결했다고 처리하지 않았다.
- 쿠키 비교는 존재 여부만 사용하지 않는다. 발급·auth 응답의 세대를 보존하고, Set-Cookie 없는 GET과 갱신 요청 수신 시점에서 이전/현재/auth 쿠키 일치와 logout 이전 쿠키 부재를 검사한다. 수신자 보류 응답의 값도 요청 수신 시점에 캡처한다. 첫 독립 검토에서 발견한 로그인 익명 fallback 오인·logout 만료 미관측·판정 덮어쓰기·gate GET 누락4곳을 보완했다. 입력 cookie/token/예외/Response 원문은 보고하지 않는다.
- 취소 후 JS fetch 완료만으로 정리 성공을 판단하지 않는다. 서버 `close/finish`와 해제 ack를 대조했다. 두 OS 모두 헤더 전 취소는 연결이 닫혀 보류 헤더 전송 자체가 불가능했고, 헤더 후 본문 취소는 이미 적용된 auth 쿠키가 남았다. 이는 전달된 쿠키를 OS가 무시하거나 JS가 원복한다는 증거가 아니다. 본문을 아직 읽는 호출부의 화면 반영은125/167에서 현재 인증 문맥과 함께 처리한다.
- CSRF 단절의 전송 계층 GET 시도 수는 OS·연결 상태에 따라 달랐다. 최종 `refresh-network` 사례는 초기·실패2회·복구 단계를 합쳐 wire GET Android6회/iOS8회였고 JS 전송 호출은각6회, auth POST는각1회였다. 이 관측을 운영 GET 재시도 상한으로 정하지 않는다. HTTP401/403/429/503을 일괄 자동 재시도하거나 실패 POST를 재실행하지 않았다.
- Node24.20.0/npm11.19.0의 최종 `npm test`는 **8 suite·160 tests**(인증33·수신자10 포함), `npm run typecheck`·`npm run lint`도 통과했다. 기존 CI의 전체 Jest가 새 수신자 테스트를 발견한다. 이번 단계는 네이티브 설정·의존성 변경이 없어 패키지 의존성 설치·prebuild·Gradle/Xcode 재컴파일을 반복하지 않았고, 원격 CI도 실행하지 않았다. 일반 App은 각 플랫폼의 실제 Metro로 로드해 양 OS의 화면 복귀를 확인했다. 6단계의 최종 AC 대조·필요 회귀/빌드 확인은 별도 승인 뒤 수행한다.
- 재현은3-A의 수신자/Metro 명령과 `scripts/native-session/auth.bundle`을 사용한다. 선택자 없이 OS별26개, `EXPO_PUBLIC_NATIVE_PROBE_CASE=late-csrf`면 해당 사례만 실행한다. 관찰20초·제어/정리3초와 event-loop 확인용0ms timer는 진단 값이며 운영 정책이 아니다. 상한 후 새 제품 요청을 막고 정리 실패를 PASS로 바꾸지 않는다. 실제 운영 host·HTTPS·Secure/Domain/SameSite·OAuth·BE129 통합으로 확대하지 않는다.

### SCRUM-165 6단계 — 최종 AC·재현·검토 · 2026-10-26

- 시작 HEAD `69c64dde6a1e7c417dc0b29a563b95faca9870bc`의 제품 코드·설정·lockfile은 유지했다. ponytail 원칙으로 추가 기능·추상화·의존성 없이 최종 검증과 기존 문서만 정리했다. 독립 코드 검토와 AC 대조에서 추가 구현 결함은 발견하지 못했다. 이 로컬 검토는 GitHub PR 코드 리뷰를 대신하지 않는다.
- Jira165·부모123과 명세를 다시 읽었다. 원격 FE development는 `6bddb664069884543e7968209c579c722dddedf7`, BE development는 위 명세 링크의 `752e7ebca2a758f57970f36fdafa3cac2d2851d2`로 유지됐다. 미확정 DTO·운영값은 추가하지 않았다.

| SCRUM-165 완료 기준 | 로컬 구현·검증 근거 |
| --- | --- |
| 적용 명세·쿠키 포함·모든 POST CSRF | 4단계의 고정 commit 명세·절 링크, [`client.ts`](../src/api/client.ts)·[`csrf.ts`](../src/api/csrf.ts), [`client.test.ts`](../src/api/client.test.ts)의 초기/동시 발급·POST·헤더 보호 검사 |
| 초기 및 로그인·로그아웃 후 갱신과 성공/실패 전달 | [`authTransition.test.ts`](../src/api/authTransition.test.ts)의 인증 결과/갱신 결과 분리·갱신 실패·이전 token 미복구, 5단계 양 OS 인증26개/OS의 쿠키 세대·경합·취소 검사 |
| FE token/session의 URL·로그·영속 저장 금지, 실패 POST 자동 반복 금지 | 내부 메모리 보관·노출 방지 단위 검사, 네이티브 보고 allowlist·cookie/header 조합·수신 횟수, Android one-shot 본문 보존 및503/연결 손실의 POST 재전송 차단 검사 |

다음 명령은 지정 Node `24.20.0`·npm `11.19.0`으로 이번 단계에 새로 실행했다. Expo 명령은 개인 `.env`를 읽지 않는 `EXPO_NO_DOTENV=1`로 실행했고, prebuild·export에 `CI=1`을 적용했다. iOS 빌드는 서명 없이 수행했다.

| 명령·환경 | 결과 |
| --- | --- |
| `npm ci`, `node .github/scripts/validate_frontend_project.mjs`, 온라인 `expo install --check` | 종료0, 호환성 정상 |
| `npm run lint`, `npm run typecheck`, `npm test` | 모두 종료0, **8 suite·160 tests** |
| `npm run test:env` | Android/iOS **14개 조합** 통과 |
| `expo export --platform android`, `--platform ios` | 일반 `index.ts` 양 플랫폼 번들 생성 성공 |
| 각 플랫폼 `expo prebuild --platform … --no-install`, 문서 편집 전 `git diff --exit-code` | 양 플랫폼 성공·추적 파일 추가 변경0 |
| JDK `17.0.20.1`·SDK36 `./gradlew :app:assembleDebug --no-daemon --console=plain` | `BUILD SUCCESSFUL`, Debug APK 생성 |
| CocoaPods `1.16.2`의 `pod install`, Xcode `26.6`의 `xcodebuild -workspace ios/app.xcworkspace -scheme app -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath <임시 경로> CODE_SIGNING_ALLOWED=NO build` | 설치 종료0, `BUILD SUCCEEDED`, Simulator `.app` 생성 |

- 네이티브 런타임 **104개 PASS(52/OS)**는 제품 코드·네이티브 정책·의존성 변경이 없는 **2026-10-25의 5단계 증거**다. 이번에 재생성한 앱에서104개를 다시 실행하지 않았다. 선택한30개 생성 파일 해시 중29개와 Podfile.lock은 동일하고, 재생성된 `project.pbxproj`는 달라 전체 생성물의 바이트 동일성은 주장하지 않는다. 이번 결과는 새 prebuild·네이티브 컴파일·JS export의 재현 증거다.
- 원격 문서와 실제 설정을 구분했다. development `6bddb664`와 이 브랜치의 팀/Jira 문서는 다른 Write 권한자 승인1건을 요구하고, main `f06a1f36` 문서는 1인 담당의 별도 승인 불요를 설명한다. 세션에 제공된 AGENTS의 10/16 FE 결정은 최신 변경의 GPT/Codex GitHub PR 리뷰를 요구한다. 실제 development Ruleset은 승인0·마지막 push 승인 해제·strict 필수3검사·대화 해결·squash이며, main은 마지막 push 승인 요구·merge다. 이번에 팀 문서나 보호 설정을 변경하지 않았다.
- 기존3개 작업 공간의 HEAD·브랜치·status·변경 파일 SHA-256을 보존했다. 설치 감사의 **high5건은 남아 있으며** 강제 갱신하지 않았다. 실행 로그는 로컬 임시 증빙 `scrum165-stage6-20261026`에, 네이티브104개 원본은5단계 증빙에 보관한다.
- **로컬 6단계 완료**이며 push·PR·병합·Jira 변경은 수행하지 않았다. 공통 DoD의 GitHub PR 리뷰·대화 해결·최신 필수 원격 CI·development squash 병합과 Jira 반영 확인은 별도 요청 후 진행한다. 실제 인증 호출부125, 직렬화/응답166, 오류·인증 만료167, 확대 계약/비저장168, 실서버/HTTPS129·OAuth126/129는 각 작업 경계를 유지한다.

### SCRUM-165 의존성 보안 보완 — Zod 4.6.7 · 2026-10-26

- 기준 HEAD는 `bd55d1d85495f4fe00cfba20a453c392bd75d54d`다. `package.json`의 전역 override로 Zod를 `3.25.76 → 4.6.7`에 고정했다. Expo CLI뿐 아니라 ESLint 경로에도 이전 사본이 남지 않도록 설치 트리를 확인했다. lockfile 변경은 `node_modules/zod`의 version·resolved·integrity 세 필드뿐이며 Expo `57.0.31`·CLI `57.0.32`·RN `0.86.3`은 유지했다.
- [보안 권고](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)의 수정 버전 범위와 [수정 PR](https://github.com/colinhacks/zod/pull/6652)을 대조했다. [zodCompatibility.test.js](../scripts/security/zodCompatibility.test.js)는 실제 CLI가 해석하는 Zod, 플러그인 descriptor·명령 schema·출력/오류/일반 텍스트 처리와 실제 ESLint의 Hook·Compiler 진단을 검사한다. 기존 Zod에서 조기 거부 검사1개 실패·나머지12개 통과 후 교체했고, 새 버전에서는13개 모두 통과했다.
- 상한2·입력1000개의 합성 배열은 기존1000개 처리/1001개 오류에서 **원소 처리0개/오류1개**로 바뀌었다. 이 숫자는 시험 fixture이며 운영 상한이 아니다. 현재 CLI의 상한 없는 출력 배열은 그대로이며, 이 결과를 모든 큰 입력의 메모리 제한이나 앱의 원격 악용 차단으로 확대하지 않는다. 미설치인 선택적 MCP의 실제 등록·전송 경계도 검증하지 않았다.
- Node `24.20.0`·npm `11.19.0`에서 `npm ci`, 온라인 `expo install --check`, lint·typecheck, 전체 Jest **9 suite·173 tests**, 환경 주입 **14개 조합**, 일반 진입점 Android/iOS export를 확인했다. 격리 프로젝트의 Android/iOS `prebuild --no-install`도 성공했고 app.json·manifest·lockfile에 추가 변경이 없었다. 네이티브 의존성·플러그인·앱 설정 변경이 없어 Gradle/Xcode 재컴파일은 반복하지 않았다.
- 격리 프로젝트의 `expo start --dev-client --localhost`를 임시 포트에서 실행해 `/status` HTTP200·Metro 준비 상태를 확인하고 해당 서버를 종료했다. 개인 환경 파일은 읽지 않았고, 일반 앱·기기·실제 API 서버 검증으로 취급하지 않는다.
- 전체 및 `--omit=dev` 감사는 **high5 → high4, critical0**이며 Zod 항목은 사라졌다. 남은 `node-forge`, `@expo/code-signing-certificates`, `@expo/cli`, `expo`는 Forge 취약점과 그 영향이다. Forge 패치는 이 단계에서 적용하지 않았다. 원래 보안 진단6개는5개 통과·Forge 기대값1개 실패로 바뀌었으며 해당 실패 원본을 보존했다. 감사 전체 통과로 보고하지 않는다.
- 검증 증빙은 로컬 임시 `scrum165-security-zod4-r6qpadh4`에 보관한다. 기존 작업 공간의 사용자 변경을 보존하고 PR·push·병합·Jira 변경은 수행하지 않았다. 공식 Expo CLI가 수정된 Zod를 직접 지원하면 override 제거 후 같은 호환성 검사를 실행한다. 다음 단계는 별도 진행 확인 후 Forge의 최소 패치·정상 서명/인증서 회귀 검사다.

### SCRUM-165 의존성 보안 보완 — Forge 설치 후 패치 · 2026-10-26

- 기준 HEAD는 `072c0f4b58c38ffa708df20a1a33d2c7e007b4f8`다. 공식 npm 최신 Forge는 `1.4.0`이고 수정 PR은 미병합이다. [고정 공개 수정안](https://github.com/digitalbazaar/forge/commit/85446800199c4995d3cd4b0ab5a8409df4455859)의 nested DigestAlgorithm 개수·빈 NULL 검사를 독립 검증한 뒤 최소 기능 변경만 로컬 적용했다. RSA 산술·패딩 정책·패키지 이름·버전은 바꾸지 않았다.
- [당시 patchForge.cjs](https://github.com/DodamDodam-Capstone/frontend/blob/3d402b58bf0d91191b8caf7b87a81da26a7bdb2c/scripts/security/patchForge.cjs)를 root `postinstall`에서 실행한다. lockfile의 모든 Forge 경로를 대상으로 잠금/설치 버전 `1.4.0`, 정규 경로·심볼릭 링크, 원본 SHA-256 또는 검증된 패치 후 SHA-256을 확인한다. 모든 사본을 먼저 검사한 뒤 변경하며 예상 밖 경로·버전·소스 또는 대상 부재는 설치 실패로 처리한다. 이미 패치된 사본은 재실행해도 유지한다. 새 의존성 없이 Node 기본 모듈만 사용하며 lockfile 변경은 root의 `hasInstallScript`뿐이다.
- [forgeCompatibility.test.js](../scripts/security/forgeCompatibility.test.js)의 공개 fixture·실제 CLI/인증서 해석 경로와 정상 서명·SHA NULL 생략/존재·기존 MD5 조건·Expo 인증서/manifest 검증을 확인했다. 수정 전20개 중7개 실패, 개수 검사만 적용하면 NULL 내용 검사1개 실패, 개수와 빈 NULL 검사 후20개 모두 통과했다. [당시 patchForge.test.js](https://github.com/DodamDodam-Capstone/frontend/blob/3d402b58bf0d91191b8caf7b87a81da26a7bdb2c/scripts/security/patchForge.test.js)는 다중 사본·재실행·알 수 없는 소스·버전·대상 부재·경로 탈출·심볼릭 링크를8개 검사로 확인한다. 실제 private key는 테스트 실행 중 메모리에서만 생성하며 저장·로그하지 않는다.
- 격리 공간에서 일반 `npm ci`와 별도 `npm ci --omit=dev`가 각각 root postinstall을 실행하고 동일한 패치 후 파일 해시를 만들었다. 원래 보안 진단6개는 두 설치 모드 모두 **6/6 통과**, 이전 Forge 실패도 통과했다. Node `24.20.0`·npm `11.19.0`의 전체 Jest는 **11 suite·201 tests**, lint·typecheck·환경 주입14개 조합·온라인 Expo 검사와 일반 앱 Android/iOS export가 통과했다.
- 격리 프로젝트의 Android/iOS prebuild는 성공했고 app.json·manifest·lockfile에 추가 변경이 없었다. 루프백 개발 서버 `/status` HTTP200을 확인하고 종료했다. 네이티브 SDK·플러그인·앱 설정 변경이 없어 Gradle/Xcode 재컴파일·기기 시험은 반복하지 않았으며, 실서버129·OAuth·앱 원격 악용 검증으로 확대하지 않는다.
- 전체 및 `--omit=dev` 재감사는 **high4·critical0, 종료1**이다. `node-forge`와 상위 `@expo/code-signing-certificates`·`@expo/cli`·`expo` 항목은 공식 버전 `1.4.0`에 대한 감사 판정으로 남는다. 로컬 파일 보완을 감사 DB가 인식하지 않으므로 보안 감사 통과로 표시하거나 제외 규칙·가짜 버전으로 숨기지 않았다. 회귀 증거는 알려진 비정상 DigestInfo 수용 차단이며 개인키 없는 위조나 모든 암호 취약점 해소를 입증하지 않는다.
- 현재 지원하는 설치 경계는 이 lockfile의 `npm ci` 트리다. 실제 두 소비자의 해석 경로가 잠금 대상에 속하는지도 검사한다. 공식 수정 릴리스가 나오면 API·보안 회귀와 감사 결과를 확인하며 해당 버전을 lockfile에 반영하고 임시 postinstall·패치 설치기를 제거한다. 알 수 없는 버전/소스에서 설치를 우회하지 않는다.
- 원본 실패·개수만 보완한 비교 실패·최종 성공·설치/감사 로그는 로컬 임시 `scrum165-security-forge-68kfxcim`에 보존한다. 기존 작업 공간의 사용자 변경을 보존했고 push·PR·병합·Jira 변경은 하지 않았다.

### SCRUM-161 로컬 구현·검증 — 2026-10-17

- 명시적 `EXPO_PUBLIC_API_MODE=mock|real`을 추가하고 `production/mock`을 거절한다. `GET /auth/me`의 200·401 가상 응답만 제공한다. real 모드에서는 mock handler를 등록·실행하지 않고, 미지원 요청과 전송 실패를 성공 응답으로 바꾸지 않는다. 개발 화면은 real 모드에서 시작 시 요청을 보내지 않는다.
- `npm ci`, lint, typecheck, Jest **58개**, Android/iOS별 공개 환경 주입 **14개 조합**, 두 플랫폼 JS export와 Android·iOS Simulator Debug 빌드가 로컬에서 통과했다. `expo install --check`는 종료 코드 0이지만 네트워크가 제한된 실행에서는 로컬 의존성 맵을 사용했으므로 온라인 호환성 확인과 구분한다.
- Pixel Tablet API 36 및 iPad Pro 11형 iOS 26.5 개발 빌드에서 가로 화면의 mock 200과 real 모드의 `서버 요청 없음` 표시를 각각 확인했다. iPad 시뮬레이터는 가로로 회전한 뒤 화면을 재확인했다. real 모드는 이 개발 화면에서 요청을 보내지 않으며, 가상 응답은 실제 서버 연결 증거가 아니다.
- 이 브랜치의 로컬 결과는 PR 최신 커밋의 GitHub CI·GPT 리뷰·병합·Jira 완료를 뜻하지 않는다. 새 CI job이나 필수 검사 변경 없이 기존 JS·네이티브 게이트가 이 테스트를 실행하도록 유지한다.

### SCRUM-160 로컬 구현·검증 — 2026-10-16

- `feature/SCRUM-160-env-routes`에서 공개 설정 읽기·기능별 검증, 공통 경로, 최소 수신자 예제를 구현했다. `.env.example` 값은 공란이며 API/OAuth 설정은 각각 필요한 시점에 검증한다. 웹 origin 변수는 현재 네이티브 앱에서 쓰지 않는다.
- 설정과 공통 사용처 테스트의 실패를 확인한 뒤 구현했다. 최종 Node `24.20.0`·npm `11.19.0`에서 `npm ci`, manifest 검사, lint, typecheck, Jest 42개가 통과했고 Expo 호환성도 확인했다.
- `npm run test:env`는 설치된 Expo preset으로 실제 설정 모듈을 양 플랫폼별 변환·실행해 미설정/개발/테스트/운영 8개 조합을 확인한다. 동적 환경변수 참조로 임시 변형했을 때 실패함을 확인하고 원복했다. 기존 JS CI job에 이 검사를 추가했으며 원격 CI는 아직 실행하지 않았다.
- 최종 `expo export --platform all`로 Android/iOS JS 번들을 생성했다. Pixel Tablet API36·iPad Pro 11 M5 iOS26.5의 기존 개발 빌드에서 공개 시험 설정과 공통 경로의 전달 결과를 확인했다. 임시 진단을 제거한 뒤 기존 첫 화면 재실행도 확인했다.
- 초기 임시 작업 폴더의 셸이 Node26을 선택해 manifest 검사가 실패했다. Node24 경로를 명시해 설치·검사·최종 export를 다시 통과시켰다. 네이티브 설정·의존성·lockfile 변경이 없어 로컬 네이티브 재컴파일은 반복하지 않았으며 이번 앱 실행은 기존 네이티브 빌드+새 JS로 확인한 결과다.
- 경로는 FE 내부 개발용이며 외부 딥링크 계약은 아니다. OAuth 검증 성공은 URI 형식 검사만 뜻한다. 실제 서버·인증 왕복은129, mock 분리는161에서 검증한다. 현재 첫 화면은 예제 수신자를 제품 기능으로 연결하지 않는다.
- 로컬 독립 리뷰에서 제어문자 URL 경계를 발견해 실패 재현 후 차단을 추가하고 전체 검사를 다시 통과했다. push/PR/원격 CI/병합/Jira 완료는 이번 로컬 결과와 구분한다. 현재 완료 지점은 로컬 구현·검증, 다음 작업은 리뷰 결과 반영 후 PR 진행 범위 확인이다.

### SCRUM-159 4단계 로컬 결과 — 2026-10-15

- 선택한 도구는 `jest-expo@57.0.6`, `jest@29.7.0`, `@types/jest@29.5.14`, RNTL `14.0.1`, `test-renderer@1.2.0`, `eslint-config-expo@57.0.2`, `eslint@9.39.5`다. 처음 설치한 ESLint `9.18.0`에는 Expo flat 설정이 요구하는 `eslint/config` 내보내기가 없어 `9.39.5`로 맞추고 실제 lint 실행으로 확인했다. `npm ls jest jest-expo @react-native/jest-preset @testing-library/react-native test-renderer --all`은 종료 코드 0이었다.
- `npm ci --no-fund`와 `npx --no-install expo install --check`가 성공했다. `npm run lint`는 `App.tsx`, `index.ts`, `App.test.tsx`, `eslint.config.js` 4개 파일을 실제 검사했고, 생성된 `android/`·`ios/`는 제외했다. `npm run typecheck`와 `CI=true npm run test`도 성공했고 테스트는 **1개 발견·1개 통과**했다. 제목을 임시 변경했을 때 이 테스트가 실패하고 원복 후 통과하는 것을 확인했다. 일치하는 테스트가 0개인 패턴은 종료 코드 1이었다.
- 공통 `build` 스크립트는 두지 않는다. Android·iOS의 빌드 대상·도구가 다르고, 3단계에서는 `expo run:android`와 `expo run:ios`로 개발 빌드를 컴파일·설치·실행했다. 5단계에서는 두 플랫폼의 `expo export`를 필수 JS 번들 검사로, Gradle·Xcode Debug 컴파일을 별도 네이티브 검사로 구성한다. Debug 컴파일은 JS 번들을 건너뛰므로 둘 다 필요하다. 실제 원격 결과는 6단계 PR에서 확인한다. 이번 4단계는 개발 도구·검사 설정만 추가했고 앱의 직접 네이티브 의존성·app config는 변경하지 않아 로컬 네이티브 빌드를 반복하지 않았다.
- `npm audit`는 전체 59건(높음 47·보통 12), `--omit=dev`는 35건(높음 23·보통 12)을 보고했다. 설치·검사 통과를 보안 통과로 해석하지 않는다. 제안된 `npm audit fix --force`는 승인된 Expo/RN 조합을 바꾸므로 실행하지 않았다. 호환 가능한 보안 갱신 가능성은 별도 검토하고, CI·PR에서 실제 영향과 남은 제한을 구분해 보고한다.

### SCRUM-159 5단계 로컬 결과 — 2026-10-16

- 최초 `npm ci` 성공, `npm run lint`·`npm run typecheck` 성공, `CI=true npm run test`는 1개 suite·1개 테스트 통과. 최초 `npx --no-install expo install --check`는 종료 코드 0이지만 네트워크가 비활성화되어 로컬 의존성 맵으로 판정했다.
- `npx --no-install expo export --platform android --output-dir dist/android`와 iOS의 동일 명령이 각각 성공했다. 두 플랫폼의 JS 번들과 asset export를 확인했다. 로컬 생성물 `dist/`는 Git 제외다.
- `.github/scripts/validate_frontend_project.mjs`의 정상 입력은 통과하고, 필수 파일 누락·빈 테스트 스크립트·다른 패키지 관리자 lockfile의 임시 복사본은 실패했다. YAML 파싱과 각 `run` 명령의 Bash 구문도 통과했다. 집계 job의 JS 실패·Android 실패·iOS 취소·예상 밖 skip 모의 입력은 모두 실패, 세 job 성공 입력만 통과했다.
- README에 설치·개발 실행·플랫폼별 JS export와 깨끗한 checkout의 Android/iOS Debug 컴파일 절차를 기록했다. 3단계의 로컬 태블릿 네이티브 실행 증거는 유지하지만 이번 5단계에서 다시 컴파일하지 않았다. GitHub runner의 실제 결과와 보안 감사 통과는 아직 주장하지 않는다.
- PR #29 첫 실행의 JS job은 온라인 Expo 검사에서 `expo@57.0.29`가 기대 범위 `~57.0.30`보다 낮아 실패했고, 두 native job은 건너뛰었으며 집계도 실패했다. Expo를 `57.0.30`으로 갱신하고 `npm ci`부터 온라인 `expo install --check`, lint, typecheck, 1개 테스트, 두 플랫폼 JS export까지 다시 통과했다. 원격 결과는 아래 6단계에서 확인했다.

### SCRUM-159 6단계 검증 기록 — 2026-10-16

- Expo 패치 변경 후 깨끗한 로컬 checkout에서 Node `24.20.0`·npm `11.19.0`으로 `npm ci`하고 Android·iOS `expo prebuild --no-install` 뒤 추적 설정에 diff가 없음을 확인했다. Android JDK 17·SDK 36·NDK `27.1.12297006`의 `:app:assembleDebug`는 `BUILD SUCCESSFUL`, iOS Xcode 26.6의 `pod install` 후 서명 없는 Simulator Debug 빌드는 `BUILD SUCCEEDED`였다. APK와 `.app` 출력도 확인했다.
- PR #29의 커밋 `8b38209`에서 `js-quality`, `android-debug-build`, `ios-simulator-debug-build`, 최종 `frontend-quality`, `gitmoji-conventional-title`, `jira-issue-key`가 모두 통과했다. 이후 문서만 변경하더라도 최신 커밋 기준 CI를 다시 확인해야 한다. 해당 시점의 승인 리뷰는 없었고 Jira 159는 `해야 할 일` 상태였다.
- `npm ci`의 의존성 감사 출력은 환경·조회 시점에 따라 58~59건을 보였다. 이 작업에서 보안 감사 필수 게이트를 추가하거나 경고를 해결했다고 주장하지 않는다.

**각 구현 Subtask의 공통 종료 순서:** 최신 AC에서 테스트 사례를 먼저 고른다 → 기능의 최소 동작을 구현한다 → 그 동작의 정상·핵심 오류·경계 테스트를 작성·실행한다 → 로컬 필수 검사를 실행한다 → 해당되는 기기/시각 확인을 한다 → PR 검증란 또는 기존 Jira 작업 기록에 명령·결과·미실행 사유를 남긴다. 필요한 기능이 모두 연결된 후의 통합 검사는 168·164·174·171 등 담당 검증 Subtask에서 수행한다. 전체 FE 기능이 끝날 때까지 개별 테스트를 미루지 않는다.

159에서 손댈 파일은 최소 앱/검사 명령의 `package.json`·`package-lock.json`, 필요한 테스트와 설정, `.github/workflows/ci.yml`, 재현 절차의 `README.md`, 이 계획 문서다. 160 이후 기능 파일 경로는 실제 구현 구조를 확인해 정하고, 테스트는 해당 기능 코드 가까이에 둔다. 새로운 공통 helper나 별도 기록 문서는 중복이 생기기 전에는 만들지 않는다.

## 언제, 어디서 검사하는가

| 시점 | 실행 위치 | 검사 내용 | 완료 판단 |
| --- | --- | --- | --- |
| 각 기능의 최소 동작 구현 직후, 같은 Subtask 종료 전 | 로컬 | 변경한 로직의 단위·화면·계약 테스트와 해당 lint/typecheck | 해당 정상·오류·경계 사례가 실제로 실행·통과 |
| PR 전 | 로컬 | `npm ci`, Expo 호환성, 전체 lint/typecheck/비대화형 테스트, Android·iOS JS export, 변경 기능의 앱 실행·기기 확인 | 사용한 명령과 결과를 PR에 기록. 실행하지 않은 검사는 표시하지 않음 |
| PR CI | 깨끗한 GitHub Actions runner | 같은 JS 검사·양 플랫폼 JS export와 Android debug·iOS simulator 네이티브 빌드. 누락·실패·취소·예상 밖 skip은 실패 | PR 최신 커밋에서 필수 `frontend-quality`가 실제 검사 결과를 집계해 통과 |
| 기능 연결·회귀 | 구현한 기능의 마지막 검증 Subtask | 앞선 테스트를 재사용하면서 화면·상태·API 연결과 누락된 AC 확인 | 개별 테스트의 복제가 아니라 통합 동작 증거 확보 |
| 실제 기기 검증 | Android·iOS emulator/simulator 및 필요한 실제 기기 | OS 권한, 마이크·녹음·재생, 키보드/포커스, 앱 재실행 | 기기·OS·앱 빌드·기대/실제 결과 기록. Jest mock 결과로 대체하지 않음 |
| 실제 서버 연동 | SCRUM-129의 격리된 시험 환경 | 실제 API·OAuth 복귀·쿠키·CSRF·오류의 왕복. 브라우저/WebView 경로가 확정되면 그 경로의 CORS도 확인 | 실제 HTTP/code와 `requestId` 증거 확보. mock 통과와 구분 |

테스트는 모든 코드를 같은 방식으로 덮는 대신 실패 영향이 큰 동작부터 만든다. 우선순위는 **세션·CSRF·인증 상태와 민감정보 보호 → 사용자가 보는 핵심 흐름 → OS 고유 동작 → 단순 표시**다. 의미 없는 스냅샷, 설정값을 그대로 읽어 확인하는 테스트, 근거 없는 커버리지 백분율 목표는 만들지 않는다.

| 담당 작업 | 구현 직후 만들 검사 | 연결 뒤에 확인할 것 |
| --- | --- | --- |
| 159~161 | 최소 화면 RNTL, 설정·경로 선택, mock/실제 모드 분리 테스트 | 161에서 설치·양쪽 빌드·필수 CI 전체 재현 |
| 165~168 | 165~167에서 순수 로직/모의 응답 계약 테스트 | 168에서 요청→응답→오류 전달과 비저장 연결 확인 |
| 162~164 | 162의 원본 대조, 163의 상태별 RNTL 상호작용 테스트 | 164에서 초기 화면 조합의 시각·키보드·포커스 기기 확인 |
| 172~174 | 172~173의 로그인·로그아웃 RNTL/공통 API 경계 테스트 | 174에서 정상·실패·만료 상태 전달 확인 |
| 169~171 | 169~170의 온보딩·상태별 진입 RNTL 테스트 | 171에서 설치된 앱의 완전 종료 후 실행·백그라운드 복귀·세션 만료 확인 |
| 136 | 기기 조사 범위 확정과 양쪽 OS의 권한·녹음·재생 직접 시험 | 같은 티켓에서 환경별 결과와 D13·D14 질문 인계 |
| 129 | 실제 서버·시험 계정·데이터 초기화가 준비된 뒤 서버 왕복 시험 | mock 결과와 분리해 HTTP/code·requestId 및 네이티브 OAuth·세션 결과 확인 |

자동 검사는 `CI=true npm run test`가 실제 테스트를 발견·실행해야 하며, 수동 기기 확인은 기기/OS/빌드와 기대·실제 결과를 PR 검증란이나 기존 Jira 작업 기록에 남긴다. 해당 환경이 없어 필수 검증을 못했다면 이유·확인 담당·다음 확인 시점을 남기고 완료로 표시하지 않는다.

## 도입 순서와 기능별 테스트

필수 선행은 `121 → 123·122·136`, `123+122 → 125·124`다. 기본 구현 순서는 `121 → 123 → 122 → 125 → 124`이며, 136은 121 후 기기를 쓸 수 있는 시점에 한정해 진행한다. 한 번에 구현 Subtask 하나를 진행한다. 기능 구현 직후 같은 Subtask에서 그 기능의 테스트를 끝내고, 마지막 검증 Subtask에서는 여러 기능의 연결과 회귀를 확인한다.

### 1. 검사 기반 — SCRUM-121

| Subtask | 테스트를 만드는 시점과 대상 | 증거 |
| --- | --- | --- |
| [159](https://dodamdodam.atlassian.net/browse/SCRUM-159) 앱 실행·빌드·필수 검사 | 3단계 양쪽 태블릿 development build, 4~5단계의 `jest-expo`·Jest·RNTL 최소 화면 테스트와 ESLint·TypeScript 검사, 5단계 양 플랫폼 JS export는 로컬에서 완료했다. 접근 가능한 헤더를 확인하는 테스트 1개가 통과했고 테스트 0개는 실패한다. 공통 `build` 스크립트 대신 Android·iOS별 네이티브 컴파일을 쓰는 이유를 기록했다. fail-closed JS 검사·양 플랫폼 export·네이티브 컴파일 게이트는 PR #29의 커밋 `8b38209`에서 통과했다. | 3단계 양쪽 태블릿 로컬 빌드·실행, 4~5단계 로컬 검사와 export, 최종 구현 커밋 `4dcf760`의 원격 CI·GPT 리뷰 통과와 squash `b55d4fd`·Jira 완료 확인 |
| [160](https://dodamdodam.atlassian.net/browse/SCRUM-160) 환경 변수·공통 라우트 | 환경별 FE/API/OAuth 복귀 주소의 **선택 규칙**과 공통 경로 정의의 재사용을 검사한다. 예시 설정에 비밀이 없고 클라이언트 공개 설정에 자격 증명이 없는지도 확인한다. 목적지 화면과 서버 왕복은 이 작업의 테스트가 아니다. | 설정 선택·경로 참조 테스트와 비밀값 없는 예시 |
| [161](https://dodamdodam.atlassian.net/browse/SCRUM-161) 테스트 응답 분리·CI 재현 | mock 모드에서 명세 기반 응답을 재현하고, 실제 API 모드에서는 mock handler가 **등록도 실행도 되지 않음**을 검증한다. 159·160 결과로 설치→실행→빌드→필수 검사를 다시 수행한다. | 모드별 테스트·실행 로그, README 명령과 CI 일치 여부 |

159의 4단계에서는 Expo의 [공식 단위 테스트 절차](https://docs.expo.dev/develop/unit-testing/)를 참고해 SDK 57용 `jest-expo`와 React Native Testing Library를 설치했다. 선택 버전·peer 관계·최소 테스트의 실제 결과는 위 로컬 기록에 있다. 이후 패키지 버전이 바뀌면 실제 peer dependency, RNTL v14의 비동기 `render`·상호작용 API, `npx expo install --check`를 다시 확인한다.

### 2. 공통 API·보안 계약 — SCRUM-123

공통 요청 계층은 후속 기능이 모두 쓰므로 이 단계에서 정상 응답뿐 아니라 실패 처리까지 PR CI가 실행하는 테스트로 만든다. 기대 필드·코드는 최종 OpenAPI와 대조한다.

| Subtask | 최소 테스트 사례 |
| --- | --- |
| [165](https://dodamdodam.atlassian.net/browse/SCRUM-165) 세션 쿠키·CSRF | 필요한 요청에 세션 쿠키를 포함한다. 공개 인증을 포함한 모든 POST에 `X-XSRF-TOKEN`을 적용하고 로그인·로그아웃 후 값을 재획득한다. 토큰이 URL·로그·지속 저장소에 남지 않는다. 모의 네트워크 테스트와 별개로 선택한 네이티브 세션 전달 방식의 동작을 양쪽 OS에서 검증한다. |
| [166](https://dodamdodam.atlassian.net/browse/SCRUM-166) 응답·본문 규칙 | `{data:…}`와 `{error:{code,message,requestId,fields}}`를 구분하고 누락된 `fields`는 `[]`로 처리한다. 204 무본문, CSRF 응답, OAuth 복귀/리디렉션, 음성 바이너리를 JSON으로 잘못 해석하지 않는다. `logout/lock/resume/end` 요청 본문은 `{}`도 없는 0바이트다. 미정의 필드·`null`을 임의 전송하지 않는다. 네이티브 `fetch`에서 302를 직접 가로채는 방식은 전제하지 않는다. |
| [167](https://dodamdodam.atlassian.net/browse/SCRUM-167) 오류·재시도 | 실제 `error.code`로 401·403·429·503 등 계약상 오류를 구분한다. 실패한 POST와 CSRF 재획득 뒤 변경 요청을 무조건 재실행하지 않고, 400을 자동 반복하지 않는다. 429의 초 단위 `Retry-After`를 따른다. 보호자 권한·이용시간·대화 종료 오류는 노출/입력/재생 차단 등 해당 기능에 필요한 상태로 전달한다. |
| [168](https://dodamdodam.atlassian.net/browse/SCRUM-168) 계약·비저장 확인 | 165~167 테스트를 재사용해 요청→응답→오류 전달 연결을 확인한다. 쿠키·PIN·token·원본 개인 대화가 URL·로그·영속 저장소·증빙에 남지 않는지 확인한다. `X-Request-ID`와 `clientRequestId`를 혼동하지 않는다. |

서버를 mock한 계약 테스트는 **FE가 보내는 요청과 받는 응답 처리**를 검증한다. 서버 구현 자체가 그 계약을 지킨다는 증거로 보고하지 않는다.

### 3. 공통 화면 — SCRUM-122

| Subtask | 테스트와 확인 항목 |
| --- | --- |
| [162](https://dodamdodam.atlassian.net/browse/SCRUM-162) 에셋 | 초기 화면에 쓰는 원본 폰트·색상·로고의 출처와 적용 결과를 디자인 프레임과 대조한다. 임시 자산을 원본 완료로 표시하지 않는다. 단순 색상 상수 복제 테스트는 만들지 않는다. |
| [163](https://dodamdodam.atlassian.net/browse/SCRUM-163) 공통 UI | 버튼·입력·모달·로딩·오류의 실제 사용 상태를 RNTL로 검사한다. 누름·입력·비활성화·오류 노출 등 사용자 행동과 접근 가능한 이름/라벨을 확인한다. |
| [164](https://dodamdodam.atlassian.net/browse/SCRUM-164) 최종 대조 | 실제 초기 화면 조합에서 키보드·포커스·라벨과 시각 차이를 Android·iOS로 확인한다. 162·163의 개별 테스트를 다시 작성하지 않는다. |

### 4. 이메일 로그인·로그아웃 — SCRUM-125

| Subtask | 최소 테스트 사례 |
| --- | --- |
| [172](https://dodamdodam.atlassian.net/browse/SCRUM-172) 로그인 | 입력·대기·성공·실패 상태와 시안 일치를 확인한다. 대기 중 중복 제출은 한 요청만 발생하고, 오류 응답은 성공 화면으로 바뀌지 않는다. 회원가입 규칙을 기존 계정 로그인에 잘못 적용하지 않는다. 이번 범위에서 카카오 로그인·로그인 유지 체크박스를 추가하지 않는다. |
| [173](https://dodamdodam.atlassian.net/browse/SCRUM-173) 로그아웃 | 0바이트 본문 계약을 공통 계층에서 재사용하고, 로그아웃 후 현재 계정의 인증·공통 상태를 정리하며 CSRF를 재획득한다. 다른 계정에 이전 인증·공통 상태를 넘기지 않는다. |
| [174](https://dodamdodam.atlassian.net/browse/SCRUM-174) 연결 검증 | 정상·실패·만료 후 상태가 다음 화면/공통 상태 수신자에게 올바르게 전달되고 시안과 맞는지 확인한다. 아직 없는 후속 화면은 테스트 수신자로 구분하고, 123 계약 테스트를 복제하지 않는다. |

#### SCRUM-172 이메일 로그인 검증

- 기본 화면은 가로 1280×800의 [보호자 로그인 시안](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2005)을 적용한다. 상태별 오류와 대기 표시는 공통 입력·버튼·안내를 사용한다. SCRUM-172 시점에는 비밀번호 재설정, 이메일 회원가입, Google 버튼이 비활성이었다. 가입 버튼은 SCRUM-127에서 이메일 인증에 연결하며, 비밀번호 재설정과 Google 로그인 연결은 각각 SCRUM-128·126에서 진행한다.
- 일반 `App`에서 온보딩을 마친 미인증 계정으로 시작한다. 합성 전송은 로그인 전 `/auth/me`에서 401을, 세션이 생긴 뒤 200을 반환한다. `POST /auth/login`은 이메일과 비밀번호 원문만 보낸다. 비밀번호의 마스킹, 화면 키보드 제출, 중복 요청 1회, 400·401·403·413·415·429·503, 비정상 200과 응답 유실을 단위 및 앱 연결 테스트에서 확인한다. [백엔드 계약](https://github.com/DodamDodam-Capstone/backend/blob/6d38bd38ddb972841fd8abf4ec4b93c2359a5ae9/docs/p0/api/02-auth.md#section-6-5) · [API 테스트](../src/auth/emailLogin.test.ts) · [앱 테스트](../App.test.tsx)
- 첫 CSRF 준비 실패에는 로그인 POST를 보내지 않는다. 토큰 재발급 또는 상태 확인에서 유효한 `Retry-After`가 오면 해당 요청을 기한까지 미룬다. 로그인 200 뒤 갱신 오류는 로그인 실패와 구분하며 사용자 재시도에서 CSRF와 계정 조회만 다시 실행한다.
- 로그인 요청이 보류된 동안 앱을 나갔다 돌아오면, 전환 완료 뒤 앱 진입 컨트롤러가 계정을 확인한다. 앞선 폼의 입력이나 늦게 온 오류는 새 폼으로 넘기지 않는다. 현재 `/auth/me`가 아이 등록 또는 홈의 테스트 수신자를 선택한다. 실제 서버 연결은 SCRUM-129에서 검증한다.

가로 태블릿 시험에는 SCRUM-171의 네이티브 개발 빌드와 이번 브랜치의 Metro 번들, 로컬 합성 서버를 사용했다. iPad와 Android를 한 대씩 실행했다. 원본 화면과 합성 요청 기록은 로컬 `build/scrum-172/evidence/`에 있다.

| 환경 | 시험 결과 |
| --- | --- |
| 가로 iPad Pro 11형(M5), iPadOS 26.5 | 로그인 폼, 비밀번호 마스킹, 요청 대기, 401 오류, 200 후 계정 확인과 홈을 확인했다. 버튼으로 제출했다. 소프트웨어 키보드의 다음·제출 키는 시뮬레이터 입력 도구에서 직접 검증하지 못했다. |
| 가로 Pixel Tablet, Android API 36 · 호스트 GPU | 소프트웨어 키보드로 제출했다. 401·홈·복귀 후 아이 등록에서 로그인 POST는 각 1회였다. 401 뒤에 추가 조회는 0회였으며, 정상 로그인 두 건은 각각 CSRF와 계정을 한 번씩 다시 확인했다. 기본 폼의 배경을 수정한 뒤 최종 화면에서 그라데이션 양 끝 색을 확인했다. |
| 가로 Android 12L(API 32) · 호스트 GPU | 소프트웨어 키보드로 제출해 401 오류, 정상 홈, 앱 복귀 후 아이 등록을 확인했다. 로그인 POST는 각 1회였고, 성공한 두 건은 CSRF와 계정을 각각 한 번씩 다시 확인했다. 세 시나리오의 기본·대기·결과 화면 9개에서 기본 앱 창의 `FLAG_SECURE`와 스크린샷 0바이트를 기록했다. |

Node 24.20.0과 npm 11.19.0에서 lint, typecheck, 전체 Jest 46개 스위트·911개 테스트, 공개 환경값 주입 14개 조합이 통과했다. iOS·Android export에서 Hermes 번들과 에셋 각 53개를 확인했다. 로그는 로컬 `build/scrum-172/checks/`에 있다.

#### SCRUM-173 로그아웃·계정 상태 정리

착수 기준은 FE development `a3a20832`다. [로그아웃 API §6.7](https://github.com/DodamDodam-Capstone/backend/blob/6d38bd38ddb972841fd8abf4ec4b93c2359a5ae9/docs/p0/api/02-auth.md#section-6-7)을 사용한다.

| 소유 위치 | 값과 정리 시점 |
| --- | --- |
| 앱 진입 컨트롤러 | 열린 인증 경로와 방문, 해당 진입의 진행 중 계정 확인, 로그아웃 대기·오류 상태. 204·현재 세션 만료에서 기존 진입을 끝내고 로그인 방문으로 바꾼다. 요청을 명확히 거절하면 같은 방문을 유지한다. |
| 목적지 수신자 | 홈·아이 등록은 경로 표시용이며 저장하는 계정 데이터가 없다. 시험 수신자의 방문별 합성 값으로 대기 중 가림과 방문 종료 시 정리를 확인한다. |
| 공통 API 클라이언트 | 인증 문맥과 CSRF 토큰. 전환·만료 때 이전 응답 반영을 무효화하고 204 뒤 공통 갱신으로 새 토큰을 받는다. |
| 앱 온보딩 | 기기 완료 표시를 보존한다. 계정 조회 응답은 경로 판단에만 쓰며 별도 계정 캐시는 없다. |

- 부모 SCRUM-125 AC3은 `App` → `EntrySession` → 공통 인증 전환과 만료 처리에서 확인한다. 204가 확정되면 보호 수신자를 내리고 로그인 화면을 표시한다. CSRF 갱신까지 로그인 제출을 막으며, 실패 후 수동 재확인은 CSRF GET만 보낸다. 현재 401은 한 번만 만료 처리한다. 명확한 거절은 같은 방문에 안내하고, 결과 불명은 보호 화면을 내린 채 최신 계정 조회로 판정한다. [앱 시험](../App.test.tsx) · [요청 결과 시험](../src/auth/logout.test.ts)
- SCRUM-167의 문맥 보호를 재사용한다. 로그아웃·만료 직후와 같은 계정·다른 계정 재로그인 뒤, 본문 입수 및 파싱 후 처리가 늦은 이전 성공·401의 반영이 0회이고 현재 성공은 1회인지 확인한다. 429의 기한과 앱 복귀의 이벤트 순서도 확인한다. [진입·정리 시험](../src/navigation/entryLogout.test.ts)
- 부모 AC5의 검증은 홈·아이 등록의 테스트 수신자와 기존 진입 컨트롤러를 사용한다. PIN 화면의 권한 차단은 147, 대화 자원 정리는 137–141에서 공통 상태를 받아 연결한다. 174에서 172·173의 연결 결과를 다시 확인하며, 실제 서버와 쿠키는 129에서 검증한다.

기기 시험은 171의 기존 네이티브 개발 앱, 173의 Metro 소스와 루프백 합성 서버를 사용했다. 시험 서버는 수신 POST의 바이트 수, CSRF 헤더 일치 여부와 합성 요청 ID를 기록했다. 실행 절차·요청 기록·화면은 로컬 `build/scrum-173/` 아래에 있다.

| 환경 | 확인한 결과 |
| --- | --- |
| iPad Pro 11형(M5), iPadOS 26.5 | 홈에서 요청 대기 중 보호 내용을 가렸다. 204가 오면 토큰 갱신에 앞서 로그인 화면을 표시하고 제출을 막았다. CSRF 503 뒤 로그인 화면을 유지했고, 사용자가 요청한 CSRF GET이 200으로 끝난 뒤 로그인 제출이 활성화됐다. 로그아웃 POST는 0바이트 1회, 로그아웃 뒤 계정 조회는 0회였다. |
| 가로 Pixel Tablet API 36, 호스트 GPU | 홈 정상, 아이 등록에서 응답 전 복귀, 홈에서 응답 후 복귀, 현재 401, 503 뒤 계정 조회 200·401의 총 6개 시나리오를 확인했다. 각 로그아웃은 0바이트 POST 1회였다. 503에서만 각각 계정 조회 1회를 관측했다. |

Node 24.20.0과 npm 11.19.0에서 lint, typecheck, Jest 48개 스위트·954개 테스트, 공개 환경값 주입 14개 조합, iOS·Android Expo export를 통과했다. Astra 검토에서 수동 CSRF 재확인 중 복귀하면 429 기한을 잃는 경우를 발견했다. 앱 복귀 뒤 서버가 지정한 기한 전까지 추가 GET·POST가 없는 회귀 사례를 추가하고 재검토를 마쳤다.

#### SCRUM-174 로그인부터 다음 로그인까지의 상태 전달

기준은 SCRUM-173이 병합된 FE development `6a1af172`다. [SCRUM-174](https://dodamdodam.atlassian.net/browse/SCRUM-174)의 검증 범위를 부모 SCRUM-125의 완료 기준에 연결한다.

| 부모 기준 | 재사용하는 증거 | 174에서 확인하는 접점 |
| --- | --- | --- |
| AC1 입력·대기·실패·성공과 중복 제출 | 172의 로그인 오류별 폼·요청 검사 | 버튼과 키보드 제출이 겹친 실패 시도, 같은 폼에서 재시도 후 홈 진입 |
| AC2 로그인 입력 정책 | 172의 짧은 비밀번호와 원문 전달 검사 | 짧은 시험 비밀번호로 실제 폼에서 로그인 POST 전송 |
| AC3 로그아웃·만료와 소유 상태 정리 | 173의 결과별 처리, 계정 전환 여섯 조합 | 같은 계정·다른 계정 재로그인 뒤 현재 값 반영 횟수와 이전 성공·만료 처리 횟수 |
| AC4 확정 시안과 제외 항목 | 172의 기본 폼·입력·오류 화면과 173의 보안 재시도 상태 | 현행 가로 iPad의 기본 로그인 폼 대조, 카카오 버튼·로그인 유지 체크박스 부재 |
| AC5 후속 상태 전달 | 124의 일반 앱 진입, 173의 공통 인증 상태 전달 | 일반 앱의 로그인·홈·아이 등록 경로와 테스트 수신자에서 관찰한 상태를 기록 |

실제 서버·쿠키는 SCRUM-129, 보호자 권한은 SCRUM-147, 대화 자원 정리는 SCRUM-137~141에서 검증한다.

**앱 연결 검사.** 커밋 `23fe631`에서 [두 시나리오](../App.test.tsx)를 추가했다. 각 시나리오는 일반 `App`을 한 번 열고 로그인 폼과 실제 공통 클라이언트를 사용한다. 첫 시나리오는 사용자가 로그아웃 버튼을 눌러 세션을 끝내고, 둘째는 보호 요청의 401로 세션이 만료된다. 테스트 수신자가 보호 요청으로 받은 합성 값을 표시한다. 화면이 교체되면 과거 수신자에 대한 쓰기가 화면에서 보이지 않을 수 있어, 쓰기 콜백의 호출 횟수도 기록했다.

| 시나리오 | 관찰한 결과 |
| --- | --- |
| 로그인 실패 → A 로그인 → 로그아웃 → A 재로그인 | 버튼과 키보드로 연속 제출한 첫 시도의 POST는 1회였다. 401 `LOGIN_FAILED` 후 폼과 오류가 남았고, 수동 재시도 전 추가 POST·계정 조회는 0회였다. 짧은 비밀번호로 재시도해 홈을 열었다. 로그아웃 대기 중에는 A의 첫 방문 값을 가렸고, 0바이트 POST 1회와 204 뒤 빈 로그인 폼을 표시했다. 같은 계정의 다음 방문 값을 표시한 후 이전 성공 본문과 이전 401 본문의 대기를 풀었다. 각 방문의 현재 값은 1회씩 반영됐고 늦은 쓰기와 만료 수락은 각각 0회였다. |
| A 사용 중 만료 → B 로그인 | A의 성공 본문을 해석한 뒤 값 쓰기를 보류했다. 현재 보호 요청의 401 `AUTHENTICATION_REQUIRED`를 한 번 수락해 빈 로그인 폼을 표시했다. B의 이메일로 로그인한 뒤 A의 작업을 끝까지 실행했다. B 값은 1회 반영됐고 A의 늦은 쓰기와 로그아웃 POST는 각각 0회였다. |

**가로 iPad Pro 11형(M5) · iPadOS 26.5.** 171의 개발 앱에 174의 일반 앱 번들과 루프백 합성 서버를 연결했다. 2420×1668 기본 화면과 [1280×800 시안](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2005)을 대조했다. 심볼부터 두 입력, 로그인, 회원가입, Google까지 순서와 중앙 배치를 확인했다. 확정 시안에 따라 카카오 로그인과 로그인 유지 체크박스가 표시되지 않았다. 로그인 글자색은 163에서 승인한 대비 개선을 따른다. 같은 계정으로 로그인 → 홈 → 로그아웃 → 빈 폼 → 재로그인 → 홈을 확인했다. POST 응답은 순서대로 200·204·200이었고 로그아웃 본문은 0바이트였다. 로그인 직후마다 CSRF와 계정 조회가 각각 1회였고, 로그아웃 직후에는 CSRF 1회·계정 조회 0회였다.

**가로 Pixel Tablet · Android API 36.** iPad 종료를 확인한 뒤 호스트 GPU·2코어의 읽기 전용 에뮬레이터 한 대에서 진행했다. 2560×1600 화면에서 소프트 키보드로 한 번 제출해 로그인 200 후 아이 등록을 열었다. 홈 버튼으로 런처에 나갔다가 같은 앱 프로세스로 돌아왔다. 계정 조회를 보류한 동안 조회 안내만 보였고 이전 아이 등록 제목과 로그아웃 버튼은 접근성 트리와 캡처에서 사라졌다. 같은 요청의 401 `AUTHENTICATION_REQUIRED` 뒤 빈 로그인 폼이 표시됐다. 복귀 중 계정 조회는 1회, 로그인·로그아웃 POST는 0회였다. 이 검사는 복귀 시 계정 조회를, 앱 연결 검사의 두 번째 시나리오는 사용 중 보호 요청을 통한 만료를 확인했다.

기기별 화면, 합성 요청 기록과 Android의 같은 프로세스 복귀 관찰값은 로컬 `build/scrum-174/evidence/`에 있다. iPad 실행 당시 커밋은 `69614da`, Android는 `23fe631`이며 두 커밋의 제품 소스가 같다.

두 기기와 Metro·합성 서버를 종료한 뒤 Node 24.20.0·npm 11.19.0에서 `npm run lint`, `npm run typecheck`, `npm test -- --watchman=false`(48개 스위트·956개 테스트), `npm run test:env`(14개 조합)가 통과했다. `expo export`를 iOS와 Android 순서로 실행해 각각 Hermes 번들 1개와 에셋 53개를 확인했다. 실행 로그는 로컬 `build/scrum-174/checks/`에 있다.

#### SCRUM-127 가입 진입과 공통 이메일 인증

- 일반 앱에서 로그인 → 이메일로 회원 가입 → 주소 확인 → 6자리 입력 → 인증 완료 팝업 → 인증 완료 폼까지 확인한다. **인증하기**는 팝업을 열고, **인증번호 받기**가 최초 발송을 요청한다. [주소 확인](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2874) · [번호 입력](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2967) · [완료 팝업](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-3067)
- 발급·재발급은 공개 목적에만 이메일을 포함하고 PIN 목적은 로그인 세션을 사용한다. 확인 요청은 요청 ID(`challengeId`)와 선행 0을 보존한 여섯 자리 문자열만 보낸다. 번호와 토큰의 만료, 요청 제한, 응답 유실과 늦은 응답을 명세의 합성 응답으로 검증한다. [인증 API §6.2·6.3](https://github.com/DodamDodam-Capstone/backend/blob/6d38bd38ddb972841fd8abf4ec4b93c2359a5ae9/docs/p0/api/02-auth.md#section-6-2)
- 완료 팝업은 토큰을 소비하지 않는다. 공통 흐름의 `takeToken`은 목적과 기한이 맞는 토큰을 호출자에게 한 번 반환한다. 가입 화면의 계정 생성은 아래 SCRUM-130의 제출 경로를 사용한다. 가입 화면 이탈·이메일 변경·만료·다른 계정 확인 후에는 이전 토큰을 사용할 수 없다.
- 재전송에서 429를 받아도 이미 받은 유효한 번호는 확인할 수 있다. 반대로 번호 확인의 429는 새 번호를 발급받아도 확인 기한까지 유지한다. 공통 CSRF 조회의 429는 가입과 로그인 양쪽이 같은 기한을 지킨다. 번호 확인 중 유효 시간이 끝나고 오답 응답이 늦게 오면 새 번호를 요청할 수 있는 화면으로 돌아간다.
- 공개 목적인 가입·비밀번호 재설정과 세션이 필요한 PIN 설정·재설정은 각각의 목적에 맞는 토큰만 인계한다. 보호자용 흐름은 세션·권한·PIN 상태 오류를 구분해 호출자에게 전달한다. 이번에 앱 화면까지 연결한 목적은 가입이다.

2026-11-23 로컬 검증에서 `npm run lint`, `npm run typecheck`, `npm test -- --watchman=false`(50개 스위트, 1,007개 테스트), `npm run test:env`(14개 조합)가 통과했다. 로그는 `build/scrum-127/checks/`에 있다.

가로 iPad Pro 11형(M5, iPadOS 26.5)에서 주소 확인, 최초 발송, 설정 앱을 거친 복귀, 재전송, 여섯 자리 확인, 완료 폼과 로그인 복귀까지 확인했다. 합성 서버는 발송·재전송·확인에 각각 200을 응답했다. 2420×1668 화면 여섯 장과 요청 기록은 `build/scrum-127/evidence/ipad/`에 있다.

같은 iPad에서 인증번호 칸을 탭하자 기존 `number-pad`가 첫 칸을 덮는 작은 숫자판으로 표시됐다. iPad의 인증번호 입력에 `numbers-and-punctuation`을 적용한 뒤 같은 조작으로 화면 하단 전체 폭의 숫자·기호 키보드와 그 위의 여섯 칸·확인 버튼을 확인했다. 전후 화면은 `build/scrum-127/checks/ipad-keypad-before-frame-small.png`와 `ipad-docked-mid-frame-small.png`에 있다. 기호 입력을 무시하고 선행 0을 유지하는 회귀 테스트를 포함해 전체 50개 스위트·1,008개 테스트와 lint·타입 검사가 통과했다.

가로 Pixel Tablet(API 36, 호스트 GPU)의 일반 앱에서 발송 503 후 수동 재요청 200을 확인했다. Gmail에서 돌아와 계정을 재확인하는 동안 기존 가입 내용이 가려졌고, 같은 프로세스에서 코드 입력을 이어갔다. 재전송 429의 35초 대기 중 기존 번호를 입력하고 키보드 위의 **확인**을 눌러 200을 받았다. 완료 폼에서 계정 만들기가 비활성인 상태와 로그인으로 돌아가는 경로까지 확인했다. 합성 응답 기록과 번호를 가린 키보드 캡처는 `build/scrum-127/evidence/android/`에 있다.

인증 팝업의 위치는 가로 iPad에서 키보드를 닫은 화면과 연 화면을 각각 측정했다. 인증번호 입력 팝업은 키보드를 닫으면 전체 화면 중앙에, 열면 키보드 위 영역의 중앙에 놓였다. 2420×1668px 캡처에서 두 상태 모두 가로·세로 중심 편차는 0px였다. 캡처와 측정값은 `build/scrum-127/evidence/ipad/centered/`에 있다.

두 기기를 한 대씩 사용한 뒤 모두 종료했다. iOS·Android 순서로 단일 워커 `expo export`를 실행해 각 플랫폼의 Hermes 번들 1개와 에셋 65개를 검증했다. 실제 메일 발송·인증 API 연동은 SCRUM-129에서, 가입 후 별도 로그인부터 홈까지의 실제 경로는 SCRUM-133에서 확인한다.

#### SCRUM-130 이메일 가입과 가입 완료

- [SCRUM-130](https://dodamdodam.atlassian.net/browse/SCRUM-130)의 완료 기준은 인증 완료 팝업 → 비밀번호 두 칸 → 계정 만들기 → 가입 완료 → 기존 로그인 순서로 확인한다. 팝업을 닫을 때까지 가입 요청은 0건이고, 가입 완료의 로그인하기 버튼은 기존 로그인 화면을 연다. [비밀번호 설정](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-2087) · [가입 완료](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-11481)
- 14·15·128·129 Unicode 코드포인트, 조합 문자·이모지·양끝 공백과 유효하지 않은 UTF-8 입력을 확인한다. 확인값과 원문을 비교하고 CSRF 헤더가 붙은 가입 POST에 `verificationToken`과 `password`만 보내는지 검증한다. [가입 API §6.4](https://github.com/DodamDodam-Capstone/backend/blob/d8fa3934b39a039f6336400825affc8fed84165d/docs/p0/api/02-auth.md#section-6-4)
- 합성 응답으로 중복 계정, 토큰 거부, CSRF 준비와 복구, 429의 대기 기한, 503과 미확정 응답을 확인한다. CSRF 대기 중 인증 만료는 가입 POST 0건, 유효한 시점의 제출은 연속 조작에도 1건이다. 사용자 이탈·복귀 후 늦은 결과가 새 화면에 표시되지 않아야 한다.
- 가로 태블릿은 iPad를 종료한 다음 Android를 호스트 GPU로 실행한다. 화면 대조에는 가입 전후 화면과 보안 키보드를 사용한다. 증거에는 합성 요청의 상태 코드와 요청 ID만 남긴다. 실제 인증·메일 환경은 [SCRUM-129](https://dodamdodam.atlassian.net/browse/SCRUM-129), 실제 서버의 가입→로그인→아이 등록→홈은 [SCRUM-133](https://dodamdodam.atlassian.net/browse/SCRUM-133)에서 확인한다.

2026-11-23 로컬에서 `npm run lint`, `npm run typecheck`, `npm test -- --watchman=false`(52개 스위트, 1,046개 테스트), `npm run test:env`(14개 조합), iOS·Android 순서의 단일 워커 `expo export`가 통과했다. Astra 최종 리뷰에서 CSRF 대기 중 인증 만료, 늦은 요청 제한과 중복 안내를 수정한 뒤 재검토를 마쳤다. 실행 로그는 로컬 `build/scrum-130/checks/`에 있다.

가로 Pixel Tablet(API 36, 호스트 GPU)에서는 소프트 키보드가 열릴 때 포커스된 비밀번호 칸이 가려지는 문제를 확인하고, 폼 너비를 유지한 채 해당 칸이 보이도록 수정했다. 최종 재검증에서 두 입력란 하단 모두 키보드 시작점보다 32px 위였다. 비밀번호 불일치 안내와 연속 탭, 가입 POST 1건·201, 가입 완료와 로그인 화면 복귀, 로그인 POST 0건을 확인했다. 증빙은 로컬 `build/scrum-130/evidence/android/201318/`에 있다.

가로 iPad Pro 11형(M5, iPadOS 26.5)에서도 일반 앱에서 이메일 인증 후 일치하는 비밀번호를 입력해 가입 POST 1건·201, 가입 완료와 기존 로그인 화면 복귀, 로그인 POST 0건을 확인했다. 최종 화면과 요청 기록은 로컬 `build/scrum-130/evidence/ipad/202454/`에 있다. 최종 실행의 캡처는 비밀번호 칸 포커스를 보여준다. iPad 소프트 키보드가 안정적으로 계속 표시되는지는 자동화 중 확인하지 못했다. 두 시뮬레이터와 로컬 시험 서버는 종료했다.

별도 실기기 확인은 가로 iPad Air 11형(M3, iPadOS 27.2.1)을 USB로 연결해 진행했다. 이메일 입력란을 탭하면 키보드 전환 중 라벨이 안내 문구와 겹치던 현상을 재현했다. iOS 가입 폼에 스크롤 영역의 기본 키보드 인셋 처리를 적용한 뒤, 키보드를 열 때 제목·안내 문구·이메일 입력란이 기존 위치에 남고 합성 이메일 인증이 비밀번호 설정까지 이어지는 것을 실제 화면에서 확인했다. 앱·가입 폼 관련 Jest 44개와 lint·타입 검사가 통과했다.

USB 재연결 후 같은 iPad에서 이메일 발송·확인 각 200, 비밀번호 불일치 시 제출 비활성, 두 값 일치 후 연속 탭에도 가입 POST 1건·201, 가입 완료 화면에서 기존 로그인으로 복귀와 로그인 POST 0건을 확인했다. 가입 완료 화면과 테스트용 요청 기록은 로컬 `build/scrum-130/evidence/ipad/device-final/`에 있다. iPadOS에서 숨긴 화면 키보드가 이메일 칸을 다시 탭해도 열리지 않는 현상은 별도로 기록했다.

최종 작업본의 Jest 52개 스위트·1,048개 테스트, lint, 타입 검사, 환경 설정 14개 조합과 단일 워커 iOS·Android Hermes export가 통과했다. 로컬 최종 리뷰에서 iOS 폼 변경과 가입 실패 처리를 다시 확인했다. 가입 POST와 CSRF의 429는 현재 BE에서 같은 IP별 전역 한도를 사용한다. [공통 제한 필터](https://github.com/DodamDodam-Capstone/backend/blob/d8fa3934b39a039f6336400825affc8fed84165d/src/main/java/com/dodamdodam/backend/global/web/GlobalApiRateLimitFilter.java#L33-L46)

### 5. 진입·온보딩·상태별 이동 — SCRUM-124

#### SCRUM-170 앱 진입 규칙 · 2026-11-22

착수 기준은 FE development `d1bfa14e`와 BE development `0b12738c`의 [인증 명세 §6.1·6.6](https://github.com/DodamDodam-Capstone/backend/blob/0b12738ce3b6d35e5ebe7758d1e989b1bb4acf65/docs/p0/api/02-auth.md#section-6-6), [AccountView 응답](https://github.com/DodamDodam-Capstone/backend/blob/0b12738ce3b6d35e5ebe7758d1e989b1bb4acf65/docs/p0/Integrated_OpenAPI.yaml#L535)이다. 앱 시작 시 CSRF를 준비하고 세션 쿠키로 현재 계정을 조회한다. 인증된 화면은 두 결과가 갖춰진 뒤 연다.

| 현재 시도의 결과 | 앱 동작 |
| --- | --- |
| 조회 대기 또는 200 검증 후 CSRF 대기 | 확인 중 화면을 표시하고 이전 목적지를 제거한다. |
| CSRF 준비와 유효한 200, 명시적인 `childId: null` | `ROUTES.childRegistration` |
| CSRF 준비와 유효한 200, UUID인 `childId` | `ROUTES.home`. PIN 상태는 147에 인계한다. |
| 현재 문맥의 401 `AUTHENTICATION_REQUIRED` | `ROUTES.login`. 사용 중 만료는 즉시 처리하며 최초 온보딩 중에는 안내 완료 뒤 표시한다. |
| 네트워크·응답 형식·CSRF 오류 또는 503 | 보호 내용을 제거하고 오류 안내에서 사용자가 조회를 다시 시작할 수 있다. |
| 429 `RATE_LIMITED` | 유효한 `Retry-After`(초)가 지나면 수동 재시도를 허용한다. 누락·오형식에는 임의 기한을 넣지 않는다. |

일반 앱을 새로 시작하면 [Figma 로고 모션](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-3764)을 한 번 재생한다. 동작 줄이기는 정적 로고를 사용한다. 기기의 완료 표시가 없으면 169 온보딩을 열고, 허용 또는 명시적인 건너뛰기 후 완료 여부 하나만 저장한다. 저장 실패 시 이번 실행은 계속한다. 세 목적지는 후속 화면이 연결되기까지 상태를 받는 최소 화면으로 검증한다. 공개 딥링크·재진입 통합은 171, 실제 서버 검증은 129, 대화 시작·복원은 137에 인계한다.

**2단계 저장 지점.** 일반 App에 스플래시·온보딩·인증 분기와 공통 만료 처리를 연결했다. 미구현 목적지는 로그인·아이 등록·홈 이름을 보여주는 수신처다. 구현 커밋 `1d0fb48`에서 전체 Jest 43 suites/844 tests, lint·typecheck·양 OS export가 통과했다. 이후 응답 이메일 형식의 경계 사례를 보완했다.

가로 iPad 시뮬레이터와 Android 에뮬레이터에서 온보딩 완료 후 아이 등록 수신처, 앱 완전 종료 후 온보딩 생략을 각각 확인했다. 첫 iPad 영상에서 이미지 디코딩으로 글자 등장 모션이 누락되어, 다섯 조각을 로드한 뒤 재생하도록 수정했다. 다음은 3단계에서 수정 후 iPad 재촬영과 Android 녹화의 P0 프레임 대조, 최종 커밋의 전체 검사·Astra 리뷰를 마치는 것이다. 서버 검증은 129에 남아 있다.

**3단계 검증 결과 · 2026-11-22.** 구현 커밋 `7441420`을 FE development `d1bfa14`와 대조했다. BE development [`f15eca09`까지의 변경](https://github.com/DodamDodam-Capstone/backend/compare/0b12738ce3b6d35e5ebe7758d1e989b1bb4acf65...f15eca09f26a5efc5220a1ad943c9e7de18b88df)은 회원가입 POST에 적용되며, 이 기능의 CSRF·현재 계정 조회 계약을 유지한다.

| 확인 대상 | 실행 결과 |
| --- | --- |
| 인증 상태와 목적지 | 계약 응답으로 미인증 → 로그인, 아이가 없는 계정 → 아이 등록, 아이가 있는 계정 → 홈을 확인했다. CSRF 대기·조회 실패에는 보호 내용을 숨겼고, 현재 세션의 401은 로그인으로 이동했다. 이전 세션에서 늦게 도착한 응답은 새 목적지를 바꾸지 않았다. 429 대기 후 수동 재시도도 검증했다. |
| 가로 iPad Pro 11형(M5) · iPadOS 26.5 | 사용자가 초기화된 시험 앱에서 첫 실행 흐름을 직접 확인했다. 이어 완료 기록이 있는 앱을 완전히 종료하고 일반 실행으로 녹화했다. 스플래시 뒤 아이 등록 수신처가 표시됐다. |
| 가로 Pixel Tablet 에뮬레이터 · Android API 36 | iPad 종료 후 읽기 전용 AVD를 호스트 GPU로 실행했다. 첫 장 → 다음 → 다음 → 시작하기 → 마이크 안내 → 다음에 할래요 → 아이 등록을 확인했다. 프로세스 종료 후 새 프로세스에서 온보딩을 생략하고 아이 등록으로 돌아왔다. |
| P0 스플래시 | 원본 영상과 두 기기의 새 녹화를 8개 시점에서 비교했다. 네 글자가 순서대로 나타나고 심볼은 세 영상 모두 약 1초에 최대 크기에 도달한 뒤 정착했다. 글자 모션을 기준으로 맞춘 다음 화면 전환은 iPad 2.004초, Android 2.000초였다. 이미지 준비를 포함해 배경이 실제로 보인 구간은 각각 2.113초, 2.017초였다. |
| 로컬 검사와 CI 연결 | Node 24.20.0·npm 11.19.0에서 매니페스트, Expo 온라인 의존성 검사, lint, typecheck, 전체 Jest 43 suites/852 tests, 환경 주입 14개, 워크플로 테스트 7개, Swift 회귀 단언 55개가 통과했다. Android·iOS export 각각 Hermes 번들과 에셋 52개를 확인했다. 기존 CI의 `js-quality`가 같은 전체 Jest를 호출하며 이번 실행에서 앱 진입·스플래시·상태 분기 테스트를 수집했다. |

두 기기는 앞서 빌드한 개발 앱에 현재 구현의 JS와 에셋을 연결해 mock 모드로 실행했다. 로컬 영상·8시점 비교표·측정값·실행 로그는 `build/scrum-170-stage3/`에 있다. 후속 화면은 같은 세션의 `receiveProtectedAuthResult`로 본문 소비 전에 보호 요청 결과를 전달하고, 로그인·로그아웃 전환 후 `refreshEntry`를 호출한다. 실제 목적지 UI는 해당 기능에서 연결한다. 재실행·외부 진입 통합 검증은 SCRUM-171, 실제 서버 왕복은 SCRUM-129에서 진행한다.

| Subtask | 최소 테스트 사례 |
| --- | --- |
| [169](https://dodamdodam.atlassian.net/browse/SCRUM-169) 온보딩 | 마이크 사용 안내와 허용/거부 이후 사용자가 보는 상태를 확인한다. 이 단계에서 카메라·알림 권한을 요청하지 않는다. 실제 OS 권한 팝업의 문구·동작은 기기에서 확인한다. |
| [170](https://dodamdodam.atlassian.net/browse/SCRUM-170) 진입 분기 | CSRF 준비 상태와 `auth/me` 결과의 대기·인증·미인증·오류에 따라 **로그인·아이 등록·홈** 중 계약상 맞는 경로로 간다. 실패나 대기 중 보호 화면과 이전 사용자 정보를 잠시라도 보여주지 않는다. |
| [171](https://dodamdodam.atlassian.net/browse/SCRUM-171) 재진입·만료 | 앱 전용 제품의 완전 종료 후 실행·백그라운드 복귀·사용 중 세션 만료에서 경로와 표시 상태를 확인한다. 부모 AC2의 공개 직접 URL은 적용 대상에서 제외한다. |

#### SCRUM-171 재진입·만료 검증 · 2026-11-22

- 2026-11-23 재확인한 원격 `development`는 SCRUM-170의 squash 병합 커밋 `c0ec403d`다. 선행 PR의 head는 `feature/SCRUM-170-app-entry-routing`의 `c55b41d9`, base는 `development`였다. 세 필수 검사와 최종 커밋의 원격 Codex 리뷰가 완료됐고 미해결 대화는 0건이었다. 171은 별도 로컬 브랜치에서 완전 종료 후 실행과 같은 프로세스 복귀를 검증했다. 169의 마이크 안내와 170의 온보딩 생략·스플래시 비교는 기존 증거를 사용한다. [선행 PR #42](https://github.com/DodamDodam-Capstone/frontend/pull/42)
- 착수 시 `app.json`, 일반 `index.ts → App`과 당시 BE `development`의 [인증 명세](https://github.com/DodamDodam-Capstone/backend/blob/f15eca09f26a5efc5220a1ad943c9e7de18b88df/docs/p0/api/02-auth.md#section-6-6)를 대조했다. 제품 화면 URL은 등록되어 있지 않았고 `ROUTES`는 앱 내부 화면, Expo 개발 주소는 개발 클라이언트 실행에 쓰였다.
- 첫 통합 재현에서는 홈에서 `background`를 전달한 직후 이전 홈이 렌더링 트리에 남았다. 이 시점의 테스트는 홈 제거 단언에서 실패했다. 이 사례를 기준으로 다음 복귀 시 `auth/me` 도착 전 상태, 만료 401 이후 로그인, 과거 보호 응답 지연을 확인한다.

**2단계 저장 지점.** 백그라운드 진입 때 이전 목적지를 내리고 기존 화면의 요청 문맥을 폐기한다. 복귀하면 계정을 한 번 확인한다. 단순 `inactive → active`는 재조회하지 않는다. 앱 테스트에서 현재 401은 로그인으로 이동했고 늦은 200·401은 새 진입에 영향을 주지 않았다. 마이크 안내는 같은 단계에 머물렀고 429는 수동 재시도를 유지했다. 복귀 조회는 이미 시작한 같은 세션의 CSRF 복구를 공유했다. 전체 Jest 43개 스위트·859개 테스트, lint·typecheck를 통과했다.

로컬 시험 응답으로 가로 iPad와 Android에서 같은 프로세스 복귀 시 `auth/me` 한 번, 만료 401 이후 로그인 이동을 확인했다. 두 OS의 복귀 전환 영상 일부 프레임에서는 이전 `홈` 수신자 제목과 새 확인 안내가 같이 보였다. 전환이 끝난 앱 화면은 현재 상태만 표시했다. 영상·캡처·요청 로그는 로컬 `build/scrum-171/`에 있다. 이 관측을 3단계 전환 검증의 기준으로 삼았다.

**3단계 복귀 전환 검증.** 새 세션 조회를 시작할 때 네이티브 앱의 포그라운드 세대를 읽는다. 로그인·아이 등록·홈은 앱이 활성 상태이고 조회를 시작한 세대가 현재와 같을 때만 표시한다. 같은 홈에 다시 도착해도 이전 화면의 상태를 재사용하지 않도록 목적지를 새로 마운트한다. React가 중간 확인 화면을 건너뛴 경우와 OS 전환 뒤에 도착한 응답을 각각 회귀 테스트로 확인했다.

가로 태블릿에서 홈 → 백그라운드 → 복귀 순서로 조작하고, 계정 조회를 보류했다가 만료 응답을 보냈다. 영상에서 이전 홈 제목과 그 아래의 안내가 함께 보이는 프레임을 동일한 기준으로 세었다.

| 환경 | 2단계 | 네이티브 보호막 적용 후 첫 녹화 | 정상 세션 대조 |
| --- | --- | --- | --- |
| iPad Pro 11형(M5), iPadOS 26.5 시뮬레이터 | 131개 중 21개 | 169개 중 0개 | 유효한 200 응답 뒤 최종 홈 프레임과 스크린샷에서 같은 표식을 식별했다. |
| Pixel Tablet, Android API 36 에뮬레이터, 호스트 GPU | 199개 중 16개 | 202개 중 0개 | 유효한 200 응답 뒤 홈이 210개 중 마지막 44개 프레임에 나타났다. |

두 OS 모두 같은 프로세스에서 복귀 조회 1회 후 로그인으로 이동했다. 수치는 녹화된 프레임 기준이다. iPad에서 설정 앱의 마지막 프레임과 복귀 전환이 처음 찍힌 프레임 사이에는 353ms 간격이 있었다. 로컬 원본, 프레임 비교 결과와 요청 기록은 `build/scrum-171/stage3/`의 `ios/`, `android/`, `frames/`에 있다.

**실제 최근 앱 카드 · 2026-11-23.** Android API 36에서 시스템의 최근 앱 카드를 직접 눌렀더니, 포커스만 처리한 빌드는 미리보기를 가렸지만 세션 조회 없이 이전 홈을 다시 표시했다. 최종 빌드(`9591e18b`)는 Activity가 일시중지 없이 다시 맨 앞으로 오는 이벤트도 처리한다. 같은 프로세스에서 복귀 조회 1회, 응답 보류 중 확인 안내, 401 후 로그인을 확인했다. 이탈 전 홈이 찍힌 첫 프레임 이후 285개 프레임에서 이전 홈이 검출되지 않았다. 첫 두 프레임은 780ms 간격이었다. 중간 실패 영상과 최종 판독표는 각각 `stage3/frames/overview-focus/`와 `stage3/frames/overview-9591e18b/`에 있다.

같은 빌드의 일반 복귀에서 만료 응답은 199프레임, 503은 179프레임 모두 이전 홈이 검출되지 않았다. 유효한 200을 준 대조군은 214프레임 중 마지막 44개에 홈이 보였다. 최근 앱을 보는 도중 이전 조회의 503 또는 429를 풀고 카드를 누른 두 사례에서도 새 조회 1회와 401 후 로그인을 확인했다. 알림창만 열었다 닫으면 홈을 유지했고 추가 조회는 0회였다. 원본과 합성 HTTP 기록은 `stage3/android/final-api36/`에 있다.

**구버전 캡처 정책.** 가로 Android 12L(API 32)에 같은 APK를 설치했다. 로그인·아이 등록·홈의 실제 앱 창에 `FLAG_SECURE`가 적용됐고 운영체제가 세 화면의 스크린샷으로 0바이트를 반환했다. 같은 기기에서 온보딩과 복귀 확인 중 화면은 정상 캡처됐다. 복귀 조회 1회 뒤 만료된 로그인 화면에서는 캡처가 다시 차단됐다. 접근성 트리의 화면 이름과 창 플래그, 캡처 바이트 수는 `stage3/android/final-api32/`에 있다.

API 32에서는 홈 버튼으로 런처를 연 뒤 최근 앱 목록에서 도담도담 카드를 직접 눌렀다. 같은 프로세스로 포커스가 돌아왔고 계정 조회 1회 후 확인 안내에서 로그인으로 이동했다. 앱 전면에서 바로 최근 앱 키를 보낸 별도 시도는 런처 포커스와 카드 탭을 입증하지 못해 이 결과에서 제외했다.

iPad에서 홈을 보다가 제스처로 전환기를 열고 같은 앱으로 바로 돌아오면 추가 조회는 0회였다. 축소 시작 네 프레임(#136–139)에는 이탈 중인 유효한 홈이 보였다. 정착한 카드와 다시 커지는 구간(#140–369)에는 홈이 보이지 않았고 활성 화면(#370)에 돌아왔다. 녹화에는 UIKit 비활성화 콜백 시각이 없다. 실제로 설정 앱을 거쳐 만료된 세션으로 복귀한 결과는 위 표에 따로 기록했다. 판독 근거는 `stage3/frames/ipad-direct/boundary.md`에 있다.

최종 JS를 연결한 가로 iPad(2420×1668)에서도 홈에서 설정 앱으로 나갔다가 복귀했다. 같은 프로세스에서 계정 조회 1회를 보류한 동안 확인 안내가 표시됐다. 만료 401 후 로그인에 도착했고 전체 204개 녹화 프레임에서 이전 홈이 검출되지 않았다. 유효한 200을 보낸 대조군에서는 확인 후 마지막 두 프레임과 최종 스틸에 홈이 보였다. 두 녹화와 요청 시각, 앱 실행 파일·시험 소스 해시는 `stage3/ios/final-js/`에 있다.

컨트롤러 회귀 시험에서는 OS의 전환을 JS가 늦게 통지받는 순서를 재현했다. 이미 시작한 복귀 조회와 같은 세대의 카드 이벤트가 겹쳐도 계정 조회는 한 번이다. 이전 세대에서 온 200·401·429·503과 보호 요청의 늦은 401은 새 경로나 재시도 기한에 반영되지 않는다. [컨트롤러 테스트](../src/navigation/entryController.test.ts)

**로컬 회귀 검사.** Node 24.20.0·npm 11.19.0에서 매니페스트, lint, typecheck, 전체 Jest 44개 스위트·870개 테스트, 환경값 주입 14개 조합을 통과했다. Android와 iOS export에서 Hermes 번들 및 에셋 각 52개를 확인했다. 검사 출력은 `build/scrum-171/stage3/checks/`에 있다.

**부모 AC별 검증 근거.** Jira에서 121·122·123·169·170의 완료를 확인했다. 171과 부모 124는 진행 중이다. 아래 기기 결과는 일반 `index.ts → App → EntryDestination`에 로컬 시험 응답을 연결해 얻었다. 로그인·아이 등록·홈은 경로 이름을 표시하는 수신자다. [SCRUM-124 완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-124) · [SCRUM-171 검증 범위](https://dodamdodam.atlassian.net/browse/SCRUM-171)

| 부모 기준 | 초기 상태·조작 | 관측 결과와 증거 |
| --- | --- | --- |
| AC1 상태별 진입 | 온보딩 완료 후 앱을 완전히 종료한다. 미인증, 인증·아이 없음, 인증·아이 있음 응답을 각각 준비하고 앱을 실행한다. | 가로 iPad Pro 11형(M5) 시뮬레이터와 Pixel Tablet API 36 에뮬레이터에서 새 프로세스마다 `auth/me` 1회를 관측했다. 401은 로그인, CSRF 준비 후 200과 `childId: null`은 아이 등록, 유효한 UUID는 홈으로 이동했다. `build/scrum-171/fixed-ios/`와 `fixed-android/`의 `cold-*.png`, `events.json` |
| AC2 복귀·만료·오류 | 홈에서 다른 앱으로 이동한 뒤 같은 프로세스로 복귀한다. 계정 응답을 보류했다가 200·401·503을 각각 반환한다. Android에서는 최근 앱 카드도 직접 누른다. | 두 OS에서 복귀 조회는 각 1회였다. 확인 안내 뒤 응답에 따라 홈·로그인·재시도 안내를 표시했다. 이전 홈의 전환 중 표시와 수정 후 녹화 결과는 위의 3단계 표와 카드별 판독에 기록했다. `stage3/ios/`, `stage3/android/`, `stage3/frames/`의 영상·응답 로그·프레임 판독표 |
| AC2 이전 응답 | 첫 계정 조회의 200을 새 조회의 401 뒤에 전달한다. 별도 사례로 시험 사용자 A의 보호 요청 401을 사용자 B가 같은 홈에 진입한 뒤 전달한다. | 로그인은 유지됐고, A의 표식은 조회 대기 중 사라졌으며 A의 401 이후에도 B의 홈을 유지했다. 보호 요청 버튼과 사용자 표식은 Jest 수신자에서 검증했다. [앱 진입 테스트](../App.test.tsx) |
| AC3 온보딩·권한 | 최초 실행에서 가로 온보딩 세 장과 마이크 안내를 거친다. 마이크 안내에서 앱을 나갔다 복귀하고, 안내 완료 후 앱을 새로 실행한다. | 169의 마이크 허용·거부·건너뛰기와 카메라·알림 권한을 요청하지 않는 범위, 170의 가로 기기 온보딩·재실행 증거를 재사용했다. 171 앱 테스트에서 복귀 후 같은 마이크 안내를 유지했다. 170의 시각 증거는 `build/scrum-170-stage3/`에 있다. [앱 진입 테스트](../App.test.tsx) |
| AC4 공통 경로·인증 상태 | 현재 문맥의 보호 요청 401, 진입 조회 429, 복귀 전 시작한 CSRF 복구를 각각 전달한다. | 보호 수신자가 공통 client의 현재 401을 전달하면 홈에서 로그인으로 이동했다. 429는 `Retry-After` 경과 뒤 수동 재시도를 허용했고 복귀 조회는 같은 세션의 진행 중 CSRF 복구를 공유했다. [앱 진입 테스트](../App.test.tsx) · [CSRF 복구 테스트](../src/api/csrfRecovery.test.ts) |
| AC5 후속 연결 | 목적지가 공통 세션으로 요청하고 보호 응답의 본문을 읽기 전에 `receiveProtectedAuthResult`에 전달한다. 로그인·로그아웃 전환 뒤 `refreshEntry`로 진입 상태를 다시 조회한다. | 진입 컨트롤러가 현재 인증 문맥으로 경로를 선택한다. PIN 확인·만료·잠금은 147, 대화 시작·재진입·ACTIVE 복원과 대화 자원 정리는 137에서 연결한다. [세션 전달 인터페이스](../src/navigation/entrySession.ts) · [SCRUM-147](https://dodamdodam.atlassian.net/browse/SCRUM-147) · [SCRUM-137](https://dodamdodam.atlassian.net/browse/SCRUM-137) |

**AC2 직접 URL 판정.** 2026-11-22 사용자가 제품 화면에는 앱으로만 접근한다고 확정했다. 이에 따라 공개 URL로 제품 화면을 여는 시나리오는 해당 없음이다. 두 OS에서 확인할 진입 경로는 앱을 완전히 종료한 뒤의 실행과 살아 있는 앱으로의 복귀다. OAuth 복귀는 인증 흐름으로 126에서 연결하고, 129에서 시험 계정·쿠키·CSRF와 함께 실제 서버 왕복 및 `requestId`를 확인한다. [FE 주소 계약](../README.md#네이티브-앱-주소와-oauth-책임) · [내부 경로](../src/navigation/routes.ts) · [SCRUM-126](https://dodamdodam.atlassian.net/browse/SCRUM-126) · [SCRUM-129](https://dodamdodam.atlassian.net/browse/SCRUM-129)

### 6. 음성 환경 조사 — SCRUM-136

11월 28일부터 [SCRUM-136](https://dodamdodam.atlassian.net/browse/SCRUM-136) 한 건에서 두 네이티브 태블릿 환경의 결과를 관리한다. 조사 상한은 4시간이다. 환경 확정 30분, 시험 화면 준비 45분, 가로 iPad 실기기 60분, 가로 Pixel Tablet 에뮬레이터 60분, 판정·인계 45분으로 배분한다. iPad 시험을 마친 뒤 Android를 호스트 GPU로 실행한다. WebView와 브라우저는 사용하지 않는다.

1. 기존 개발 앱을 Metro에 연결해 [음성 검증 화면](../scripts/audio-verification/preview.tsx)을 연다. 독립 번들 경로는 `/scripts/audio-verification/preview.bundle`이며 README의 공통 UI 미리보기와 같은 방식으로 플랫폼을 지정한다. Android 마이크 시험에서는 Mac 마이크 접근과 에뮬레이터의 호스트 마이크 입력을 켠다.
2. 기준 음원으로 출력 경로를 확인한다. 시스템 마이크 권한을 거부한 뒤 녹음 버튼의 안내와 새 파일이 생겼는지 확인한다. 권한을 허용한 뒤 앱의 권한 표시를 다시 확인한다.
3. ‘도담이 마이크 테스트입니다’를 녹음하고 정지한다. 같은 기기에서 방금 만든 파일을 재생해 문장을 식별한다. 파일 이름을 대조해 해당 원본만 회수하고 MIME·코덱·샘플레이트·채널 수·길이·바이트를 기록한다.
4. 환경별 입력·출력 경로와 관찰 결과, 샘플 또는 재현 가능한 실패 근거, 권장 녹음 방식을 남긴다. 필수 환경을 실행하지 못하면 사유와 다음 점검일을 기록한다. D13·D14의 허용 형식·한도·시간·표시 정책은 담당과 다음 확인 시점을 정해 인계한다.

**2026-11-28 검증 결과.** FE 기준 커밋은 `836b7b4`, 두 환경의 앱은 0.2.0(빌드 1)이다. OS 마이크 권한을 거부하면 양쪽 모두 녹음을 차단하고 새 파일을 만들지 않았다. 다시 허용하면 앱이 권한 변경을 반영했다.

| 환경 | 기준 음원과 실녹음 재생 | 원본에서 측정한 MIME · 코덱 · 샘플레이트 · 채널 · 길이 · 바이트 |
| --- | --- | --- |
| 가로 iPad Air 11형(M3), iPadOS 27.2.1 | 사용자가 인사 음원과 직접 녹음한 시험 문구를 기기에서 듣고 확인했다. | `audio/x-m4a` · AAC · 44,100 Hz · 2채널 · 5.038730초 · 106,246 B |
| 가로 Pixel Tablet 에뮬레이터 37.2.12, Android 16/API 36 ARM64, Apple M4 호스트 GPU | 기준 인사를 재생 출력에서 식별했다. 사용자가 Mac 마이크에 직접 말한 뒤 에뮬레이터에서 녹음을 재생하고 정상 동작을 확인했다. 마지막 재생 요청 화면에 표시된 파일 이름과 회수한 원본을 대조했다. | `video/mp4` · AAC 오디오 트랙 1개 · 44,100 Hz · 1채널 · 4.668662초 · 59,410 B |

앞서 Mac 스피커에서 합성 시험 문구를 틀어 같은 Mac 마이크로 녹음한 세 번의 시도에서는 문구를 식별하기 어려웠다. 첫 두 시도는 녹음 원본의 일부 구간을 재생 출력에서 확인했다. 세 번째는 호스트 입력 옵션 `-allow-host-audio`를 명시해 재실행하고 시험했다.

FE 녹음은 `expo-audio`의 `RecordingPresets.HIGH_QUALITY`로 만든 M4A/AAC를 우선 사용한다. iPad 실기기와 Mac 마이크를 연결한 Android 에뮬레이터에서 직접 발화 녹음과 재생을 확인했다. Android 실물 태블릿의 수음 품질은 미검증이다. macOS `file`이 Android 원본을 `video/mp4`로 분류했고, `ffprobe`에서 오디오 트랙 1개를 확인했다. 두 OS의 채널 수와 탐지 MIME이 다르므로 업로드 형식과 변환 여부는 BE·AI가 두 원본으로 확인해야 한다.

원본과 기기·CI 로그는 원래 체크아웃의 `build/scrum-136/evidence/`에 있다. 직접 발화한 대표 샘플은 `samples/ipad.m4a`와 `samples/android-direct-voice.m4a`다. `android-direct-voice-ui.txt`에 마지막 재생 요청과 파일 이름이 남아 있다. `REPORT.md`에서 권한 거부 화면, 샘플별 측정값, 앞선 합성 문구 시험의 녹음과 재생 파형을 확인할 수 있다.

| D13·D14 미확정 항목 | 다음 확인 담당과 조치 |
| --- | --- |
| 업로드 MIME·코덱·채널과 샘플레이트, 길이·바이트 한도, 변환 위치 | FE 고영준이 원본 측정값을 제공하고 BE 조재진·AI STT 조희연이 허용 형식과 변환 필요성을 대조한다. |
| AI 단계별·전체 처리 기한, 상태 조회 간격, 응답 음성 형식·임시 음성 TTL·기산점, 텍스트 저장·표시 범위 | BE 조재진과 AI 측이 API 명세를 대조한다. AI TTS 담당자는 미지정이다. FE 고영준은 결과를 녹음·재생 및 화면 처리에 반영할 항목으로 정리한다. |

BE·AI 자료 필요일은 미확정이다. FE의 다음 확인일은 **2026-11-30 KST**이며, SCRUM-138 착수가 더 빠르면 그 전에 확인한다. [BE 업로드](https://dodamdodam.atlassian.net/browse/SCRUM-87) · [BE 임시 음성](https://dodamdodam.atlassian.net/browse/SCRUM-105) · [AI STT](https://dodamdodam.atlassian.net/browse/SCRUM-120) · [AI TTS](https://dodamdodam.atlassian.net/browse/SCRUM-18) · [FE 녹음·전송](https://dodamdodam.atlassian.net/browse/SCRUM-138)

### 7. 아이 홈 — SCRUM-132

[SCRUM-132](https://dodamdodam.atlassian.net/browse/SCRUM-132)는 인증을 확인한 뒤 같은 아이 ID로 홈을 조회한다. 당시 홈은 서버의 애칭·인사·함께한 날·이용시간을 표시했다. 대화 시작·이어하기·종료 처리 중·시간외 상태와 자정·오전 8시 재조회는 [홈 조회 명세 §7.2](https://github.com/DodamDodam-Capstone/backend/blob/38cae80339b90500ef2b6673d6fa8e119f8533e1/docs/p0/api/06-conversations.md#section-7-2)에 맞춘다.

| 확인 항목 | 증거 |
| --- | --- |
| 스플래시와 첫 온보딩 → 보호자 로그인 → 별이 홈 | `App.test.tsx`에서 로그인 실패 시 홈 조회 0건, 성공 시 현재 계정 확인 뒤 같은 아이 홈 조회 1건, 아이 생성 0건을 확인한다. 아이가 없는 계정은 아이 등록으로 분기한다. |
| 이용 가능 시간·오류·앱 복귀 | `src/home/homeData.test.ts`와 `App.test.tsx`에서 응답 일치, 4개 이용 상태, 시간 경계, 기기 시각과 무관한 `Retry-After`, 404·503, 현재 401과 이전 계정의 늦은 홈 결과를 확인한다. 정상 복귀당 홈을 한 번 조회한다. |
| 홈 그림·텍스트와 준비 중 안내 | [홈](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-12659)과 [출석 팝업](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-12750)을 기준으로 방과 정적 캐릭터를 적용했다. 테스트에서 그림·글자 윤곽의 터치 연동과 각 준비 중 안내의 추가 요청 0건을 확인했다. 가로 iPad Air 실기기와 호스트 GPU Android Pixel Tablet을 한 대씩 실행해 4개 상태, 복귀, 로그아웃, 20자 애칭과 큰 글씨를 캡처했다. |
| 보호자·대화 진입 | 공통 앱 내부 경로의 테스트 화면에서 전달받은 아이 ID, 시작/이어하기 의도와 이어갈 대화 ID를 검증한다. 실제 보호자 권한 확인은 [SCRUM-147](https://dodamdodam.atlassian.net/browse/SCRUM-147), 실제 대화 시작·복원은 [SCRUM-137](https://dodamdodam.atlassian.net/browse/SCRUM-137)이 맡는다. |

iPad의 로컬 시연에서는 기존 임시 보호자 계정으로 로그인하면 합성 API가 별이의 등록 ID를 반환한다. 화면은 일반 로그인 요청과 계정 확인, 홈 조회를 순서대로 실행한다. 시연 도구와 가상 데이터 기기 증거는 로컬 `build/scrum-132/`에 있다.

같은 방문의 자정·오전 8시 홈 갱신 중에는 열린 준비 중 화면과 출석 안내를 유지한다. `App.test.tsx`에서 지연된 200, 503, 401 응답에 따른 안내 유지·오류 표시·로그인 이동과 새 홈의 포커스 복원을 검증한다. `HomeScreen.test.tsx`에서 안내를 화면 버튼이나 시스템 뒤로 가기로 닫으면 원래 메뉴에 포커스를 요청하는지, 출석 안내 뒤의 버튼이 키보드 탐색에서 제외되는지 확인한다.

2026-11-24 로컬 검사에서 Expo 의존성 호환성, manifest, workflow 검사 26개, lint, typecheck, Jest 54개 스위트·1,090개 테스트, 환경 설정 14개 조합, 양 플랫폼 단일 워커 Hermes export가 통과했다. Astra 리뷰에서 비활성 캐릭터 터치 영역이 작은 가로 화면의 ‘다시 확인’ 버튼을 덮는 문제를 찾았다. 터치 대상에서 제외하고 회귀 테스트를 추가한 뒤 재검토했다.

로그인·가입 표시와 시간 경계·포커스를 보완한 뒤 lint, typecheck, Jest 54개 스위트·1,099개 테스트, 환경 설정 14개 조합과 양 플랫폼 단일 워커 Hermes export를 다시 통과했다.

[SCRUM-131](https://dodamdodam.atlassian.net/browse/SCRUM-131)의 신규 등록 확인은 아래 절에서 이어간다. 기존 아이 시연 데이터와 신규 등록용 가상 계정은 각각의 경로를 검증하는 데 사용한다.

#### SCRUM-193 아이 홈 배경, 인사·Idle 반복과 앱 아이콘

가상 아이 계정으로 일반 앱의 홈에 진입해 SCRUM-134의 에셋과 SCRUM-135의 공통 플레이어를 함께 검증한다. [SCRUM-193](https://dodamdodam.atlassian.net/browse/SCRUM-193) · [모션과 정적 대체 규칙](CHARACTER_MOTION_ASSETS.md)

| 확인 항목 | 검증 방법 |
| --- | --- |
| 앱 아이콘 | Expo로 iOS와 Android의 네이티브 아이콘 리소스를 생성한다. iPad 홈 화면과 Pixel Tablet 앱 목록에 손을 흔드는 도담이가 표시되고, 기기 마스크 안에 얼굴과 손이 보이는지 확인한다. Android 일반·원형 런처 리소스가 모두 새 단색 아이콘을 참조하는지 확인한다. |
| 배경 교체 | 일반 앱의 아이 홈에서 1586×992 공부방 PNG를 표시한다. 두 가로 태블릿에서 도담이의 발이 러그 위에 있고 말풍선과 메뉴가 읽히며 터치가 가능한지 확인한다. |
| 말풍선 | 흰색 말풍선에 애칭 없이 `안녕 오늘은 무슨  이야기를 해볼까?`를 표시하는지 확인한다. |
| 메뉴의 누름 효과 | 준비 중 메뉴를 누르는 동안 그림과 글자 버튼의 노란 발광 테두리가 함께 표시된다. Pixel Tablet에서 세 메뉴의 누름과 손을 뗀 뒤 안내 화면 진입을 확인했다. |
| 도담이의 누름 효과 | 도담이를 누르는 동안 러그 위의 발밑 후광과 대화 버튼 강조가 함께 표시된다. Pixel Tablet에서 누름과 대화 진입 후 복귀를 확인했다. 컴포넌트 테스트에서 누르기 전후의 WebP 플레이어가 같은 인스턴스인지 검증한다. |
| 오늘의 출석 표시 | 홈 응답의 한국 날짜에 맞는 요일 한 칸에 [Figma 새싹](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-12684)을 표시한다. 나머지 칸에는 Figma의 빈 원을 표시한다. 일요일에서 월요일로 넘어가는 테스트와 양쪽 내보내기에 세 원본 에셋이 포함되는지를 확인했다. 가로 iPad에는 일요일, Pixel Tablet에는 기기 날짜와 다른 월요일 가상 응답을 주고 해당 칸에만 새싹이 표시되는 것을 확인했다. |
| 재생과 복귀 | 인사 → Idle 두 번이 15,126ms마다 반복되는 장면을 확인한다. 홈 재확인 중에는 같은 재생을 유지하고 대화 접근을 잠근다. 출석 안내를 열면 정적 도담이를 표시하고, 닫거나 홈에 재진입하면 인사부터 재생한다. |
| 정적 대체와 조작 | 동작 줄이기와 에셋 로딩 실패를 각각 검증한다. 정적 캐릭터의 발이 같은 위치에 놓이고, 캐릭터와 ‘대화하기’·‘이어하기’ 버튼에 기존 이용 가능 조건이 적용되는지 확인한다. 버튼을 누르는 동안 움직이는 손 뒤에 고정 윤곽이 남는지도 살핀다. |
| 시험 환경과 증빙 | 홈 컴포넌트 테스트에서 상태 전환과 터치 동작을 검증한다. 가로 iPad 실기기를 먼저 확인한 뒤 호스트 GPU의 가로 Android 태블릿 에뮬레이터에서 같은 홈을 연다. 화면 녹화나 시간별 캡처로 머리·손끝·발과 말풍선 배치, 반복과 화면 복귀를 확인한다. |

첫 공부방 PNG를 적용한 가로 iPad Air 11형(M3)과 Pixel Tablet(API 36, 호스트 GPU Metal)의 실제 홈에서 도담이의 두 발이 러그 위에 있고 메뉴와 말풍선이 읽히는 것을 확인했다. Pixel Tablet에서는 준비 중 메뉴 세 곳, 캐릭터 탭으로 대화 진입, 홈 복귀 후 이어하기 버튼을 검증했다. 첫 배경 교체 후 lint, typecheck, Jest 1,205개, 환경 주입 검사와 양 플랫폼 Expo export가 통과했다.

최종 제공 파일 `background.png`를 `assets/images/home/room.png`로 교체한 뒤 같은 두 기기의 가로 홈에서 러그 위의 발 위치와 말풍선·메뉴 배치를 다시 확인했다. Pixel Tablet에서 캐릭터 탭으로 대화 화면을 열고 홈으로 돌아와 이어하기 표시를 확인했다. iOS·Android Expo export에 원본과 바이트가 같은 PNG가 포함됐다.

상단 카드는 로그아웃·보호자 모드 버튼과 같은 줄에 배치하고, 위쪽 간격은 전체 화면의 상태 표시줄을 기준으로 맞췄다. 가로 iPad와 Pixel Tablet에서 상단 배치를 확인했고, Pixel Tablet의 mock 홈에서 출석 안내 열기·닫기, 보호자 모드 열기·홈 복귀, 로그아웃 후 보호자 로그인 진입을 확인했다. 배치 회귀 테스트와 전체 Jest 1,206개, lint, 타입 검사, 환경 주입, iOS·Android Expo export가 통과했다.

Node 24.20.0과 npm 11.19.0에서 프로젝트 설정 검사, 워크플로 테스트 26개, Expo 온라인 의존성 검사, lint, typecheck, Jest 64개 스위트·1,205개 테스트, 환경 주입 14개 및 양 플랫폼 Expo export가 통과했다. 최종 Astra 리뷰에서 추가 지적 사항이 없었다.

2026-11-29 KST에 등록된 가상 아이와 KST 정오의 mock 응답을 사용하는 일반 앱에서 기기를 순서대로 검증했다. 가로 iPad Air 11형(M3)은 Xcode의 원격 화면 녹화를 지원하지 않아 시간별 캡처를 남겼다. 36초 구간에서 인사가 세 번 나타났고, 그 사이에 호흡과 눈 깜빡임이 보였다. 실기기에서 캐릭터를 눌러 대화 화면이 열리는 것도 확인했다. Pixel Tablet(Android API 36, 호스트 GPU Metal)의 36초 영상에서 반복을 확인했다. 캐릭터 탭으로 대화에 들어간 뒤 홈으로 돌아오니 인사가 다시 재생됐고, 이어하기 버튼으로 다시 진입했다. 손을 흔드는 중 누름을 유지했을 때 버튼이 강조됐고 손 뒤에 고정 윤곽이 보이지 않았다. Android 동작 줄이기에서는 정적 캐릭터를 확인한 뒤 원래 설정을 복원했다.

### 8. 아이 프로필 등록 — SCRUM-131

가상 미등록 계정으로 일반 앱 진입 → 프로필 입력 → 등록 확인 → 등록 → 홈을 검증한다. 가로 화면의 왼쪽에는 프로필 입력과 등록 확인 두 단계를 표시하고 현재 단계를 강조한다. 생년월일 칸을 탭하면 년·월·일을 각각 스크롤할 수 있는 선택창이 열린다. 선택창의 확인에서만 날짜를 반영하며, 취소하면 기존 날짜를 유지한다. 성별 옵션을 열고 닫거나 관심사 태그 줄이 늘어나도 가로 화면에서 캐릭터 미리보기의 상단 위치를 유지한다. 관심사 안내는 입력란 안에 표시하고 포커스가 들어오면 숨긴다. 키보드의 완료로 직접 입력한 태그를 추가한다. 출처는 [아이 프로필](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-3282)과 [등록 확인](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=835-3661)이다.

| 검증 항목 | 확인하는 동작 |
| --- | --- |
| 입력과 확인 | 이름·애칭 Unicode 코드포인트 길이, KST 날짜·윤일·휠의 월과 말일 경계, 성별·캐릭터 독립 선택, 관심사 개수·길이·중복·순서, 취소와 확인 화면 왕복을 확인한다. 당시 mock 모드의 기본 선택은 여자 도담이였다. 등록 확인에는 선택한 도담이의 얼굴과 어깨를 공통 연두색 배경에 표시한다. 관심사가 있으면 안내가 ‘직접 작성할 수도 있어요’로 바뀐다. 등록 확인에서 입력 화면으로 돌아오면 입력값을 유지한다. 입력 화면에서 보호자 로그인으로 나갔다가 재진입하면 입력값을 초기화한다. 확인 화면에서 등록을 누르기 전 등록 전송은 0회다. |
| 등록과 홈 | 인증 쿠키 전달 설정과 CSRF 헤더를 사용한다. 제출 연타에도 POST 1회이며, 201의 `ChildView`·`Location`을 검증한 뒤 공통 `refreshEntry`로 같은 계정·아이 ID를 확인한다. 동일 ID로 조회한 기존 홈에 입력한 가상 애칭을 표시한다. |
| 오류와 앱 복귀 | 미지원 캐릭터는 입력을 보존하고 재선택을 안내한다. 409 및 응답 유실은 `GET /children`으로 확인하며, 상태 재확인은 읽기 요청만 수행한다. 계정·아이 ID 불일치에는 등록 성공을 표시하지 않으며, 이전 방문 응답은 새 세션에 반영하지 않는다. |

SCRUM-131의 mock 모드에서는 여자 도담이만 등록할 수 있었다. 남자 도담이 탭은 카드 중앙의 준비 중 안내와 미리보기를 열며, `여자 도담이로 계속`을 누르면 확인 화면과 등록 요청에 여자 도담이가 사용된다. 미리보기 전용 ID는 등록 검증에서 거절한다.

입력과 등록 확인 사이에서는 220ms 동안 본문에만 짧은 좌우 이동과 페이드를 적용한다. 캐릭터 미리보기는 150ms 동안 이미지와 안내가 교차로 나타난다. 연속 탭으로 반대 방향 전환이 가능하며, 확인 화면이 나타나는 동안 같은 자리를 다시 눌러도 등록을 제출하지 않는다. 기기의 동작 줄이기가 켜져 있으면 두 전환을 즉시 표시한다.

iPad에서 키보드가 열릴 때 본문 스크롤만 키보드 높이를 반영한다. 하단 버튼은 화면 아래에 고정되어 도킹된 키보드에 가려진다. 키보드를 닫으면 같은 위치에서 다시 보인다.

보호자 화면과 아이 프로필 사이에는 180ms 방향 이동을 적용한다. 생년월일 선택창은 160ms 페이드로 열리고, 성별 메뉴는 150ms 동안 펼쳐지면서 화살표가 함께 회전한다.

등록 직후에는 `/auth/me` 재확인과 등록한 아이의 홈 조회가 끝나면 처음 준비된 홈에만 180ms 페이드를 적용한다. 기기의 동작 줄이기가 켜져 있으면 각 화면을 즉시 표시한다. 선택·닫기·포커스와 백그라운드에서의 개인정보 가림은 애니메이션 완료를 기다리지 않는다.

SCRUM-131 당시에는 `mock` 모드에서만 시험용 캐릭터 목록을 제공했다. `real` 모드에서는 목록이 비어 있어 캐릭터 선택과 등록을 진행할 수 없었다.

회귀 테스트로 등록과 복구의 계정·세션 대조, 새 활성 세대의 503·429 재조회, 휠 정지 전 확정 방지, 선택창의 개인정보 보호, 빠른 홈 응답의 첫 페이드와 재조회 시 재생 방지를 검증한다.

2026-11-26 [SCRUM-192의 Expo 57.0.34 패치](https://github.com/DodamDodam-Capstone/frontend/pull/57)가 반영된 `development`에서 깨끗한 `npm ci`와 온라인 Expo 의존성 검사를 통과했다. 전체 Jest 60개 스위트·1,172개 테스트, CI 스크립트 테스트 26개, 프로젝트 설정 검사, lint, typecheck, 공개 환경 설정 14개 조합과 iOS·Android Expo export도 통과했다.

| 기기 | 실행 결과 |
| --- | --- |
| 가로 iPad Air 11형(M3), iPadOS 27.2.1, USB | 11월 25일 무음 상태에서 생년월일 필드를 열고 세 휠을 움직여 날짜가 입력란에 반영되는 모습을 확인했다. 11월 26일 초기 폼과 성별 메뉴가 펼쳐진 화면을 확인했다. 등록 후 홈까지의 실기기 동작은 미확인이다. |
| 가로 Android Pixel Tablet 에뮬레이터, API 36, host GPU | 11월 25일 iPad 시험 앱과 Metro를 종료한 뒤 확인했다. 휠 스와이프, 취소·확정, 키보드 입력, 관심사 추가, 뒤로 가기 후 입력 유지, 가상 애칭을 표시하는 홈까지 검증했다. 성별 메뉴 전후의 캐릭터 선택 버튼 좌표와 미리보기 영역 픽셀이 일치했다. |

#### SCRUM-203 아이 프로필 캐릭터 선택과 등록 요청 · 2026-12-16

P0에서 `real`과 `mock`은 [같은 등록 목록](../src/childRegistration/childRegistrationData.ts)을 사용한다. 여자 도담이(`dodam-girl`)만 등록할 수 있고 남자 도담이(`dodam-boy`)는 미리보기 전용이다.

변경 전 FE `888837f` 사본에서 [App.test.tsx](../App.test.tsx)의 신규 테스트 두 건은 모두 ‘아이 프로필’ 제목을 찾지 못해 실패했다. 당시 화면 제목은 ‘아이 등록’이었다. 변경 후 Node 24.20.0·npm 11.19.0에서 `npm test -- --watchman=false --runTestsByPath App.test.tsx`로 해당 파일의 76건이 통과했다.

| 시험 | 관찰 결과 |
| --- | --- |
| `real` 모드 · 일반 앱과 공통 클라이언트, 로컬 `fetch` 대역 | 앱의 mock 핸들러가 등록되지 않았다. 두 캐릭터가 보이고 처음에는 여자 도담이가 선택됐다. 아이 성별을 남자로 지정하고 남자 도담이를 누르면 잠금 표시와 ‘준비 중’ 안내가 있는 미리보기가 열렸다. 여자 도담이 선택은 유지됐다. ‘여자 도담이로 계속’을 누르면 등록 확인에 여자 도담이가 표시됐다. 미리보기와 확인 화면 진입까지 `POST /children`은 0회였다. |
| 최종 등록과 성공 응답 | ‘등록하고 시작’을 연속으로 눌러도 세션 쿠키 전달 설정과 CSRF 헤더를 갖춘 POST는 1회였다. 본문의 `characterId`는 `dodam-girl`이었다. 합성 201 응답 후 `GET /auth/me`로 아이 ID를 재확인하고 같은 ID의 홈을 조회했다. |
| 캐릭터 오류 | 합성 400 `VALIDATION_FAILED` 응답 후 입력값과 여자 도담이 선택을 유지하며 재선택을 안내했다. 홈 이동과 POST 자동 재전송은 없었다. |
| `mock` 모드 회귀 | 확인 화면 왕복 후 입력값을 유지했고 최종 제출에 `dodam-girl`을 사용했다. 409나 응답 유실 후에는 등록을 반복하지 않고 조회로 상태를 확인했다. 외부 `fetch` 호출은 없었다. |

서버의 캐릭터 ID 허용 여부와 실제 가입·로그인부터 아이 등록·홈 진입까지의 흐름은 통합 환경에서 [SCRUM-133](https://dodamdodam.atlassian.net/browse/SCRUM-133)으로 별도 검증한다.

## SCRUM-179: Dependabot Jira 검사 회귀 — 2026-10-26

- `jira-issue-key`는 실행자 대신 PR 작성자 `dependabot[bot]`, 현재 저장소와 동일한 head 저장소, `dependabot/` 브랜치를 함께 확인한다. 사람이 PR을 갱신해도 기존 Dependabot 예외가 유지된다.
- `.github/scripts/test_jira_key.py`는 실제 `jira-key.yml`의 env 매핑과 검사 스크립트를 실행한다. 사람/봇 이벤트, 위장 브랜치·다른 저장소·누락 메타데이터, 일반 Jira 키·파트 표기, main 승격 및 기존 `bot/` 정책을 검증한다.
- 로컬 재현: `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py' -v`. 기존 JS CI에서 같은 명령을 실행하며 실패는 `frontend-quality` 실패로 연결된다. 필수 검사 이름·읽기 권한·이벤트 종류는 유지한다.
- 수정 PR을 development에 반영한 뒤 PR #28·#32를 최신화해 새 `synchronize` 실행의 필수 검사를 확인한다. 과거 실패 run 재실행이나 로컬 통과를 새 원격 CI 통과로 간주하지 않는다.

## SCRUM-187 FE 스프린트 릴리스 검증

- `node .github/scripts/validate_frontend_project.mjs`로 루트 `VERSION`, Expo 설정, npm 패키지 및 lockfile의 앱 버전을 대조한다. Android·iOS CI는 빌드한 APK의 `versionName`과 시뮬레이터 앱의 `CFBundleShortVersionString`까지 검사한다.
- `python3 -B -m unittest discover -s .github/scripts -p 'test_*.py' -v`로 작업 PR·승격 PR의 제목과 본문, 승격할 커밋의 버전, 발행·부분 실패·재실행·기존 버전 충돌을 재현한다. 이 검사는 모의 GitHub API를 사용한다.
- 변경을 승격할 때 PR 검사와 해당 `main` 병합 SHA의 Actions 실행을 각각 확인한다. JS·Android·iOS가 모두 성공해야 발행으로 넘어간다. 발행 후 브랜치·태그·Release와 integration 갱신 PR이 같은 FE SHA를 가리키는지 확인한다. [FE 스프린트 릴리스 운영 절차](TEAM_WORKFLOW_GUIDE.md#fe-스프린트-릴리스)

## CI를 어떻게 바꿀 것인가

이 절은 **향후 구현 기준**이다. 현재 workflow가 이미 아래처럼 동작한다는 뜻이 아니다.

1. **159의 5단계에서 검사 누락 차단:** `.nvmrc`, `package.json`, 단일 `package-lock.json`, `packageManager`·engine의 Node/npm 버전, 비어 있지 않은 `lint`·`typecheck`·`test` 스크립트를 사전 검사한다. 모든 job에서 Node `24.20.0`·npm `11.19.0`으로 맞추고 실제 버전을 확인한다. 없는 파일·스크립트나 테스트 0개는 실패한다. CI는 `npm ci` → `npx --no-install expo install --check` → lint/typecheck/test를 실제 실행한다. 원본을 보존하는 임시 복사본에서 누락 파일·스크립트 실패도 확인한다. `.npmrc`가 없는 현재 저장소에 이를 새 필수 파일로 가정하지 않는다.
2. **159의 5단계에서 JS 번들과 네이티브를 각각 검사:** JS job은 Android·iOS `npx --no-install expo export --platform …`를 각각 필수로 실행한다. Android Debug와 iOS Debug 컴파일은 JS 번들을 건너뛰므로 export도 필수다. JS 통과 후 Linux의 JDK 17·SDK 36·NDK `27.1.12297006` Android 빌드와 macOS의 Xcode 26.6·Pods 설치·서명 없는 iOS Simulator 빌드를 병렬 수행한다. prebuild는 깨끗한 checkout에서만 실행한다. export는 기기 실행이나 네이티브 컴파일을 대신하지 않는다.
3. **159의 5~6단계에서 필수 검사와 PR 증거 연결:** JS·Android·iOS job의 실패·취소·건너뜀을 유일한 `frontend-quality` 집계 job이 실패로 처리한다. workflow 이름 `Frontend CI`, PR 트리거·읽기 권한·비밀값 경계·전체 SHA로 고정한 Action과 기존 `gitmoji-conventional-title`·`jira-issue-key` 및 Jira/Slack/GitHub 자동화를 유지한다. 5단계는 로컬 검사·README·CI 구성까지다. 6단계에서 해당 파일을 커밋·PR에 올린 뒤 **PR 최신 커밋**의 실제 JS·Android·iOS·집계 로그를 확인한다. 수동 workflow 실행 결과를 PR 검사로 대신하지 않는다.
4. **161에서 모드 분리 후 회귀:** mock/실제 API 모드와 실제 모드의 handler 미등록·미실행 테스트를 추가하고 159의 설치·실행·양 플랫폼 export·빌드·필수 검사를 새 변경에 대해 다시 확인한다. 누락 파일·스크립트 실패 기준을 161까지 미루지 않는다.
5. **이후 기능 PR:** 123의 공통 계약, 122의 상태별 UI, 125의 로그인·로그아웃, 124의 진입 분기를 각각 최소 동작으로 구현한 직후 해당 테스트를 추가하고 로컬에서 통과시킨다. 그 Subtask의 PR을 올리기 전에 같은 `test` 대상이 CI에서도 실행되도록 한다. 마지막 검증 Subtask에서는 관련 기능이 연결된 뒤에만 가능한 연결 테스트와 기기 확인을 보강한다.
6. **129의 실제 서버 검사:** 124·125·126·128의 필요한 결과와 안정적인 시험 서버, 격리된 시험 계정·초기화 방법, 신뢰할 수 있는 FE/API/OAuth 주소, CI에서 공급할 자격 증명 경로가 준비되면 실제 요청 테스트를 별도 job으로 추가한다. 이메일·Google 로그인, 로그아웃, 비밀번호 재설정, 앱 진입과 세션·CSRF·대표 오류의 왕복을 확인한다. 선택한 네이티브 OAuth 복귀·쿠키 전달 방식은 Android·iOS에서 별도 검증한다. 브라우저/WebView 경로가 실제 범위일 때만 그 경로의 CORS를 확인한다. 처음에는 독립적으로 실행해 환경 장애와 제품 결함을 구분하고, 반복 실행이 재현 가능하며 팀이 실패를 처리할 수 있는 상태가 되면 필수 게이트 편입을 검토한다. 편입·Ruleset 변경은 그 작업 범위에서 검토한다. 준비 전의 mock 계약 테스트를 실제 BE 연동 성공으로 표시하지 않는다.

CI의 비밀값은 로그·artifact·프론트엔드 번들에 넣지 않는다. [`EXPO_PUBLIC_` 변수는 클라이언트 번들에 포함된다](https://docs.expo.dev/guides/environment-variables/)는 점을 기준으로, 공개 가능한 주소와 자격 증명을 구분한다. 실제 서버 시험 증거에는 환경·재현 절차·기대/실제 HTTP 및 오류 code·서버 `requestId`만 남기고 cookie/token/PIN/원본 개인 대화는 제외한다.

## 시험기간 일정에 맞춘 적용 방식

- **10/23까지:** 평일 2~3시간 개발을 전제로 완료된 159를 바탕으로 160·161의 환경/모드 테스트를 이어 붙인다. Subtask를 하루에 하나씩 끝낸다는 가정은 하지 않는다. 기기 사용이 가능한 주말에는 121 선행 충족 후 136의 한정된 조사도 배치할 수 있다.
- **121 이후:** 123의 공통 보안 계약을 우선 구현·검증하고, 이어 122의 초기 UI를 확인한다. 122+123 완료 후 125·124의 기능 테스트를 같은 작업 흐름에서 추가한다. 124와 125 사이에 새 필수 선행을 만들지 않는다.
- **10/23 점검:** 실제 통과한 검사, 남은 Jira AC, 기기 접근, FE/BE 계약 질문을 확인한다. 미실행 항목을 완료로 표시하지 않는다.
- **10/30 점검:** 남은 구현·검증·리뷰·병합 경로를 확인한다. 근거 없이 완료를 약속하거나 테스트/보안 조건을 줄이지 않고, 필요한 경우 기존 스프린트 계획의 이월 검토 기준을 따른다.
- **11/3 18:00 KST 전:** 이번 스프린트의 부모·자식별 완료 증거와 남은 제한을 정리한다. SCRUM-129의 실제 서버 검증이나 전체 FE P0 E2E를 이번 스프린트 완료량으로 섞지 않는다.

## 실행·보고 기준

- 테스트 파일은 기능 코드와 가까이 둔다. 공통 테스트 helper는 반복이 생긴 뒤에만 만든다. 테스트 이름에는 사용자가 하는 행동과 기대 결과를 드러낸다. React Native 화면 테스트는 역할·라벨로 요소를 찾고, `testID`는 필요한 경우에만 쓴다.
- 정상 사례 하나만으로 완료하지 않는다. 해당 Subtask에서 사용자 피해가 큰 오류와 경계를 함께 확인한다. 비동기 화면에서는 실제 결과를 기다리며, 네트워크 mock은 FE 경계에서만 사용한다.
- PR에는 실행 명령과 결과, 양쪽 플랫폼 확인 범위, 실제 서버/기기 시험 여부, 미실행 사유를 구분한다. 기존 Jira·PR 규칙은 [기여 가이드](../CONTRIBUTING.md)와 [팀 운영 가이드](TEAM_WORKFLOW_GUIDE.md)를 따른다. Subtask마다 별도 테스트 계획 문서를 만들지 않는다.
- 테스트 실패를 일단 skip하거나 규칙을 낮춰 초록색으로 만들지 않는다. 실패의 재현 조건과 책임 위치를 확인한 뒤 고친다. 외부 환경이 차단되면 Jira의 현재 지점·사유·확인 담당·다음 확인일에 기록하고 준비된 작업으로 전환한다.
- 보안 계약과 테스트 데이터 범위는 [보안 정책](../SECURITY.md) 및 최종 FE 인수인계/API 문서에 따른다. 실제 아동 정보는 시험 음성·계정·로그·스크린샷에 쓰지 않는다.

## 착수 시 다시 확인할 항목

1. 각 Jira의 최신 범위·AC, 최종 OpenAPI/ERD, Android/iOS 제품 결정. 특히 `새로고침·직접 URL`의 네이티브 대응과 OAuth 복귀 방식은 추정하지 않는다.
2. Expo 57과 설치한 `jest-expo`·RNTL·renderer·ESLint의 lockfile 변경 여부 및 현재 runner/Xcode 제공 버전. 변경되면 peer 관계와 최소 테스트를 다시 확인한다.
3. SCRUM-129 시험 서버·시험 계정·데이터 초기화·CI secret 공급 경로. 이 조건이 미확정이면 실제 서버 테스트의 필수 게이트 날짜를 확정하지 않는다.
4. SCRUM-159에서 실제 구현한 검사 명령과 이 문서의 목표 명령이 구현 이후에도 일치하는지 확인한다.

## 참고 근거

- 이번 스프린트의 부모·자식 및 선행: 각 [Jira 원문](https://dodamdodam.atlassian.net/browse/SCRUM-121). 로컬 초안보다 최신 Jira를 우선한다.
- [Expo 단위 테스트](https://docs.expo.dev/develop/unit-testing/), [Expo CLI 호환성 검사](https://docs.expo.dev/more/expo-cli/), [Expo native mocking의 범위](https://docs.expo.dev/modules/mocking/).
- [React Native Testing Library 버전별 API](https://github.com/callstack/react-native-testing-library/tree/main/skills/react-native-testing/references), [Expo 네이티브 빌드](https://docs.expo.dev/build/introduction/), [Expo의 모바일 E2E 예시](https://docs.expo.dev/eas/workflows/examples/e2e-tests/).
- [React Native 네트워킹의 cookie·redirect·CORS 제약](https://reactnative.dev/docs/network).

## SCRUM-204 온보딩과 로그인·메일 인증 복귀 · 2026-12-17

**현재 P0 권한 기준**

2026-12-17 사용자 결정으로 카메라/사진과 알림의 직접 선택·순차 진행을 종료했다. 마이크 → 카메라/사진 → 알림 순서를 유지하고 마이크만 진행한다. 나머지 두 카드는 처음부터 초록 체크가 있는 읽기 전용 안내다. 실제 허용으로 저장·사용·안내하지 않는다. 기기 연동은 P1 SCRUM-207에서 다룬다.

**FE 로컬 검증**

[앱 통합 테스트](../App.test.tsx)는 DEV `real` 모드의 공통 클라이언트와 로컬 `fetch` 대역, 합성 권한 응답을 사용했다. 변경 전에는 첫 설치 오프라인 로그인과 메일 앱 복귀가 막혔고, CSRF 캐시가 남으면 연결 오류 안내가 누락됐다. 이미 허용된 마이크가 회색인 경우에는 권한 화면 진입 시 상태 조회가 0회였다.

- 권한 화면에 처음 들어갈 때 마이크 상태 조회 1회, OS 요청 0회였다. 이미 허용된 경우 자동으로 초록 체크와 ‘시작하기’가 표시됐다. 미결정·기존 거부는 회색으로 유지됐다. ‘계속’으로 요청한 결과와 설정 변경 후 복귀 시 허용·철회가 재터치 없이 반영됐다. 개별 생략·거부 뒤 ‘시작하기’와 전체 생략 ‘다음에 할래요’로 로그인에 진입했다.
- [마이크 권한 회귀 테스트](../src/onboarding/MicrophonePermissionActions.test.tsx)에서 진입·복귀 시 상태를 조회하는 동안 카드를 눌러도 같은 조회를 공유했다. 전체 생략은 응답을 기다리지 않았다. 설정에서 돌아온 직후 허용 상태가 반영됐고 철회 후에는 이전 체크가 남지 않았다.
- 카메라/사진·알림은 접근성 트리에 텍스트로만 노출됐다. 눌러도 체크 변경, 추가 팝업, 권한 요청, 설정·외부 앱 호출이 없었다. 저장된 값은 온보딩 완료 표시뿐이었다.
- 오프라인에서 로그인 정보를 입력하고 제출할 때 폼 안에 연결 오류가 표시됐다. 메일 앱 복귀 시 입력하던 번호와 원래 만료 시각을 유지했고 만료 후에는 이메일을 유지하며 새 번호를 안내했다. 확인·재전송 전 CSRF 조회 실패 시 추가 POST는 0회였다. 전송 뒤 응답 유실 시 기존 번호를 폐기하고 사용자가 새 번호를 받도록 했다.
- 확인·재전송의 429 기한은 독립적으로 적용됐다. 재전송의 `Retry-After` 누락·0·소수·범위 초과 시 추가 경고·카운트다운·자동 요청이 없었다. [가입 종료 뒤 늦게 도착한 CSRF 429](../src/navigation/entryController.test.ts)는 같은 인증 상태에만 공통 기한을 적용했다. 기한 후 직접 요청해야 다시 발급됐다. 재확인 중에는 보호 화면을 가리고 확인된 계정의 아이 등록·홈 경로를 우선했다.

Node 24.20.0·npm 11.19.0에서 `npm run lint`, `npm run typecheck`, `npm test -- --watchman=false --verbose`가 통과했다. 전체 Jest 66개 묶음 1,349건에 앱 116건과 진입 컨트롤러 71건이 포함된다. `npx --no-install expo export`로 Android·iOS 각각 번들 1개와 에셋 106개 항목을 확인했다. 앞서 매니페스트, CI 스크립트 26건, 공개 환경 주입 14건이 통과했다. Expo 의존성 검사는 오프라인 한계 경고와 함께 불일치 없이 종료했다.

**기기 검증 범위**

- **iPad 실권한** — 사용자가 직접 허용한 마이크 권한(`granted`)을 유지했다. 권한 화면에 들어와 카드를 누르기 전부터 세 카드의 초록 체크와 ‘시작하기’가 보였다. 마이크 상태 조회는 1회, OS 권한 요청은 0회였다.
- **iPad 합성 응답** — ‘건너뛰기 / 계속’ 안내의 미결정 상태와 거부·복귀 사례는 같은 기기에서 합성 응답으로 확인했다. 실제 OS 권한을 초기화하거나 철회하지 않았다.
- **별도 확인** — Android 태블릿의 최신 기기 결과는 이 기록에 포함하지 않았다. 사진 선택기 미실행과 인증번호 팝업 9개 상태(기본 516×430, 간격 16, 오류 516×466, 해제 후 추가 여백 0), 키보드·스크롤·초점·접근성·동작 줄이기도 기기 확인 항목이다. 로컬 결과에 네이티브 빌드, 원격 CI, 실제 서버 연동은 포함하지 않는다.

## SCRUM-206 아이 등록 복구와 홈 상태 · 2026-12-18

[확정 화면 01~08](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1120-717)과 [공통 팝업 V2](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1121-717)를 기준으로 한다. SCRUM-131의 입력 중단 후 초기화 동작은 중단 안내와 계속 등록하기로 변경한다.

**FE 로컬 검사**

[앱 통합](../App.test.tsx)과 [홈 진입](../src/home/HomeEntry.test.tsx)에서 DEV Mock과 공통 클라이언트의 로컬 가상 응답을 사용한다. 변경 전 `6e738ba`에서 등록 중단 및 응답 유실 시 새 확인 버튼이 없었고, 홈 429 기한 후 복귀하면 직접 재시도하기 전에 홈 요청이 1회 더 발생했다.

- 입력 중단과 로그아웃 거절 시 초안을 보존한다. 다른 계정에는 초안을 넘기지 않는다. 최종 등록만 `dodam-girl`로 한 번 전송하고 201 뒤 같은 계정의 아이 ID와 홈 조회 경로를 대조한다.
- 등록 응답 유실 또는 HTTP 5xx 뒤 사용자가 등록 결과를 조회한다. 정상 빈 목록과 같은 계정의 최신 `/auth/me` 응답에서 `childId: null`을 모두 확인해야 등록 확인으로 돌아갈 수 있다. 조회 실패, 성공 데이터와 오류가 함께 담긴 응답, 409와 빈 목록의 모순, 아이 ID 불일치에서는 다시 등록하지 않는다.
- 홈은 연결 실패, 원인 미확인, 아이 정보 확인 실패, 요청 제한과 해제, 제한 시간 미수신을 구분한다. 홈 재시도는 해당 아이의 홈만 조회한다. 유효한 기한이 지나도 자동 재전송하지 않는다. 세션 재확인·로그아웃 결과 불명 시 화면 가림과 이전 응답 무시를 검증한다.

**1차 실행 결과**

Node 24.20.0·npm 11.19.0에서 `npx --no-install jest --runInBand --watchman=false --runTestsByPath App.test.tsx src/home/HomeEntry.test.tsx`로 두 파일 138건이 통과했다. 두 파일의 ESLint와 TypeScript 진단에서도 오류나 경고가 없었다. 전체 프로젝트 검사와 기기 검증은 별도로 판정한다.

**로그아웃 팝업 변경 전 FE 로컬 결과 · 2026-12-18**

- 같은 환경에서 `npm run test -- --watchman=false --verbose`로 전체 69개 테스트 모음 1,428건이 통과했다. 앱 통합 132건, 홈 진입 11건, 아이 등록 폼 27건을 포함한다. 중간 검사에서 로그아웃 거절 시 내부 문구를 기대해 실패한 테스트는 실제 팝업 문구와 대조하도록 수정했다.
- 백그라운드에서 등록 요청이 거절된 뒤 같은 계정으로 복귀하면 400은 입력과 오류를, 429는 원래 제한 기한을 유지했다. 로그아웃 거절 안내는 한 번만 복원했다. 다른 계정에 초안이나 안내가 노출되지 않았고 POST 자동 재전송도 없었다.
- 로그아웃 제한 만료 후 재시도에서 이전 기한이 사라지는지, 인증번호 재전송 대기 중 확인 요청이 유효한 기한 없이 429를 받으면 오류가 보이는지, 직접 입력한 관심사를 확정하기 전까지 안내가 표시되고 다음 단계가 차단되는지 확인했다.
- [등록 폼 회귀 3건](../src/childRegistration/ChildRegistrationForm.test.tsx)을 추가했다. 글자 크기를 100% → 150% → 100%로 바꿨을 때 입력값과 입력란·캐릭터 열의 너비 설정이 복원됐다. iOS와 Android의 키보드 위치와 화면 영역을 모의해 관심사 안내가 가릴 때만 스크롤하고 글자마다 반복 이동하지 않는지 확인했다. 실제 화면에서 캐릭터 잘림과 안내 가림이 해소됐는지는 기기에서 별도로 판정한다.
- 등록 폼 수정 후 `npm run lint`, `npm run typecheck`, Android·iOS `expo export`를 다시 실행해 통과했다. 각 플랫폼의 Hermes 번들 1개와 자산 109개를 확인했다. 변경이 없는 `npm run test:env` 14건, 프로젝트 명세 검사, CI 스크립트 26건은 직전 통과 결과를 유지했다. `npx --no-install expo install --check`는 직전 검사에서 오프라인으로 로컬 의존성만 확인했다. 네이티브 빌드와 기기 검증은 이 결과에 포함하지 않는다.

**홈 로그아웃 공통 팝업 V2 반영 후 FE 로컬 결과 · 2026-12-18**

- 기존 구현에서 ‘확인’ 버튼을 찾지 못한 앱 5건과 홈 진입 3건을 재검증했다. 홈·조회 실패·대화 및 보호자 임시 화면에서 거절 시 팝업 하나만 열리고 배경 조작이 차단됐다. 닫으면 홈을 다시 조회하지 않고 원래 화면과 로그아웃 버튼 초점을 복원했다. 등록 중단 시에는 기존 팝업 안에서 안내했다.
- 전송 전 CSRF 조회의 연결 실패는 추가 POST 없이 연결 오류로 안내했다. POST 응답 유실 시에는 화면을 가리고 세션을 재확인했다. 429는 유효한 남은 시간만 로그아웃 버튼에 표시했다. 기한 만료 후 자동 전송과 같은 계정 복귀 시 닫은 팝업의 재표시가 없었고, 다른 계정에 이전 안내와 제한이 노출되지 않았다.
- [같은 계정으로 복귀하는 회귀 2건](../src/home/HomeEntry.test.tsx)에서 홈 응답 전에 팝업을 닫으면 로그아웃 버튼으로 초점이 돌아오지 않는 문제를 재현했다. 수정 후에는 로딩 중 초점 이동이 없었고, 조회 성공·실패 모두 버튼이 나타난 뒤 접근성 초점 요청이 한 번 발생했다. 홈 조회는 한 번이었고 로그아웃 재전송은 없었다.
- 초점 복원 수정 후 전체 Jest 70개 모음 1,451건이 통과했다. 앱 통합 144건, 홈 진입 16건, [로그아웃 팝업](../src/home/HomeLogoutDialog.test.tsx) 4건을 포함한다. lint·타입 검사와 Android·iOS export도 통과했다. 플랫폼별 Hermes 번들 1개와 자산 109개를 확인했다. 변경 없는 환경 주입 14건, Expo 오프라인 의존성 검사, 프로젝트 명세와 CI 스크립트는 이전 결과를 유지했다.

**아이 등록 복구와 API 응답 형식 회귀 · 2026-12-18**

- 변경 전 `POST /children`이 502 HTML이나 503 `AUTH_STATE_UNAVAILABLE`을 반환하면 빈 목록을 받아도 `GET /auth/me`를 생략해 ‘다시 확인’이 반복됐다. 이전 구현에 새 검사를 적용해 앱 4건과 진입 컨트롤러 5건의 실패를 재현했다.
- 수정 후 사용자가 조회해 정상 빈 목록과 같은 계정의 최신 `childId: null`을 확인하면 ‘아이 등록 계속하기’로 초안을 유지한 채 등록 확인 단계에 복귀했다. 저장된 아이는 목록과 계정의 ID가 일치해야 홈으로 이동했다. 등록 중 시작한 조회, 이전 방문의 늦은 응답, 계정 변경, 409와 빈 목록의 모순, 잘못된 201 응답으로는 재등록을 허용하지 않았다. 429 기한이 지나도 자동 전송은 없었다.
- [API 응답 형식 26건](../src/api/responseVariants.test.ts)은 인증·계정·등록·홈의 필드, 시각, HTTP 상태와 오류 코드 조합을 검증한다. `childId` 누락은 미등록으로 해석하지 않는다. 홈 `joinedAt` 또는 등록과 목록의 `createdAt`에 소수초가 있으면 정상 형식으로 재조회될 때까지 대화 진입 또는 재등록을 차단한다. 실제 배포 응답의 호환성은 미검증이다.
- 중간 검사에서 Jest 1,491건이 통과한 뒤, 503 복구 중 목록이나 계정의 200 응답에 `data`와 오류가 함께 오면 재등록이 열리는 결함을 발견했다. 수정 후 두 경로 모두 다시 조회해도 재등록과 홈 진입이 차단됐다. [공통 응답 검사](../src/api/response.test.ts)에서 200·201·202의 `error`가 null이 아닌 경우 형식 오류로 처리하고, `error: null`은 기존대로 허용하며, 429·503의 오류와 제한 헤더가 유지됨을 확인했다.
- 최종 로컬 검사에서 Node 24.20.0·npm 11.19.0으로 전체 Jest 71개 모음 1,504건이 통과했다. 앱 통합 154건, 진입 컨트롤러 104건, 공통 응답 93건, 응답 형식 26건을 포함한다. lint·타입 검사·환경 주입 14건·Expo 오프라인 의존성 검사와 Android·iOS export가 통과했다. 플랫폼마다 Hermes 번들 1개와 자산 109개를 확인했다.

**별도 검증**

가로 iPad 실기기와 호스트 GPU Android 태블릿에서 입력·복구 팝업, 시간 경계와 대화 진입 차단, 메뉴·출석·임시 목적지 복귀, 150% 확대·키보드·초점 복원·동작 줄이기를 확인한다. SCRUM-204의 마이크 안내와 인증번호 팝업 9종도 회귀 범위에 포함한다. 실제 API 연동은 통합 배포 후 SCRUM-133에서 검증한다.

## SCRUM-137 · 대화 시작과 당일 이어하기

[작업 범위](https://dodamdodam.atlassian.net/browse/SCRUM-137)와 [화면 시안](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1146-1964)을 기준으로 검사한다. SCRUM-137 당시 DEV + Mock에 한정한 대화 진입은 SCRUM-221부터 `real`에서도 검증한다.

| 확인 경로 | 기대 결과 |
| --- | --- |
| [요청과 Mock](../src/conversation/conversationRequest.test.ts) | 실제 API 모드에 가상 응답을 연결한다. 시작 POST에 쿠키와 CSRF 헤더, JSON의 `clientRequestId` 하나만 전달한다. 201일 때만 왼쪽 말풍선에 새 대화 인사를 표시한다. 200이면 응답의 ID로 이어하기를 요청하며 본문과 Content-Type이 없다. Mock에서 새 대화와 홈의 활성 ID가 일치해야 한다. |
| [대화 상태](../src/conversation/conversationController.test.ts) | 같은 의도는 시작 키를 유지한다. 409 `ACTIVE_CONVERSATION_EXISTS`의 ID로 복원한다. 결과가 불명확하면 사용자가 ‘다시 확인’을 눌렀을 때 홈을 조회하고, 당일 활성 ID가 있으면 즉시 복원한다. 같은 계정·아이·이용일에 대화 가능하고 활성 ID가 없으면 현재 상태만 안내한다. ‘다시 시도’를 별도로 눌러야 기존 키로 시작을 재요청한다. 429는 유효한 Retry-After만 적용하고 자동으로 재요청하지 않는다. 헤더 수신 후 본문을 읽는 중에 홈으로 나가거나 앱이 백그라운드·최근 앱에서 복귀하면 원래 수신 시점의 기한을 유지한다. 세션 재확인 후 같은 계정·아이에만 적용하며 로그아웃과 시작 키 교체 시 이월하지 않는다. 시작·복원 제한은 대화에만 적용한다. 시작 결과 확인용 홈 조회의 제한은 홈에 즉시 전달해 복귀 시 중복 조회를 막는다. 헤더 수신 전 취소와 잘못된 기한에는 시간을 부여하지 않는다. |
| [발화와 첫 인사](../src/conversation/conversationData.test.ts) | 새 대화와 이어하기 모두 확인된 아이의 애칭으로 만든 첫 인사를 오른쪽 목록 첫 행에 한 번 표시한다. 인사는 요청·저장·요약·발화 수·AI·TTS에서 제외한다. 긴 기록은 마지막 위치에서 열고 위로 스크롤하면 첫 인사를 볼 수 있어야 한다. 당일 ACTIVE의 전체 발화를 sequence 순으로 복원한다. 아이와 도담이 각각 VISIBLE은 허용문, REDACTED는 서버 대체문만 표시하고 OMITTED는 숨긴다. 처리 중인 발화 ID와 목록이 일치해야 하며 처리 중에는 입력을 잠근다. `processingTurnId` 생략은 처리 중인 발화가 없을 때만 허용한다. |
| [홈과 대화의 KST 시각](../src/home/homeData.test.ts) | `serverTime`, `joinedAt`, `startedAt`의 소수초를 허용한다. 개장·종료·다음 개장 시각의 소수부는 0만 허용한다. 재확인으로 이용 시간을 연장하지 않는다. |
| [방문과 계정](../src/navigation/entryController.test.ts) | 계정 확인 전에는 내용을 가린다. 401 인증 만료, 계정·아이·날짜 변경, 앱 이탈, 자정과 종료 시 이전 방문의 후속 작업을 중단하고 늦은 결과를 폐기한다. 같은 계정과 아이의 당일 복귀에만 미확정 시작 의도를 유지한다. |
| [앱 연결](../src/conversation/ConversationFlow.integration.test.tsx) | 대화하기 연타, 시작 실패와 결과 유실, 복원 실패, 홈으로 이동한 뒤 이어하기, Android 뒤로 가기, 로그인 복귀를 확인한다. 0턴 ACTIVE 복원 시 왼쪽에만 ‘우리 이야기 이어서 해볼까?’를 한 번 표시하고 접근성 트리에도 한 번만 노출한다. 기록·발화 수·AI·TTS에서 제외하고 생략된 발화나 처리 중인 발화가 있으면 표시하지 않는다. ACTIVE 확정 전 홈 이동은 종료 POST 없이 정리한다. ACTIVE 이후의 명시적 홈 이동은 아래 SCRUM-141을 따른다. |

[C안](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1160-2698)에서 대화하기·이어하기·도담이 터치 직후 요청과 350ms 전환이 함께 시작되는지 확인한다. 공부방과 도담이를 유지하며 홈 메뉴가 사라지고 오른쪽 패널이 열린다. 빠른 응답에는 로딩이 보이지 않고 느린 응답에만 전환 후 패널에 세 점이 뜬다. 재시도 때는 전환을 반복하지 않는다. 동작 줄이기는 즉시 전환하며 계정 확인·이탈은 애니메이션과 관계없이 보호 화면을 우선한다.

[복귀 전환](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1166-2974)은 ACTIVE 확정 전의 진입 오류창과 Android 뒤로 가기에서 확인한다. 시작·복원·시작 결과 확인·재시도 중에는 대기 안내만 표시한다. Android에서는 이 안내가 연속 2초 표시되면 시스템 뒤로 가기로 홈에 복귀할 수 있다. 계정 확인과 진입 전환은 대기 시간에 포함하지 않는다. 진입 오류창에서는 창 안에만 ‘홈으로’를 즉시 표시한다. 복귀 시 즉시 대화 내용과 접근성 트리를 제거하고 진행 중 요청을 취소한다. 늦은 응답은 폐기하며, 시작 여부가 불명확하면 재진입해도 자동으로 시작하지 않고 기존 키와 확인 절차를 유지한다. 진입과 같은 350ms 곡선을 역방향으로 적용해 패널을 닫고 도담이 한 명과 방을 원위치로 돌린다. 연타해도 홈을 한 번만 갱신하고 새 메뉴는 전환이 끝나야 조작할 수 있다. 조회가 늦으면 이전 홈 정보 대신 공부방에서 세 점을 표시한다. Android에서 시작 응답 유실 → 다시 확인 → 다시 시도 → 대기 2초 뒤 시스템 뒤로 가기를 한 번 또는 연속으로 누른다. 복귀 전환이 끝난 직후와 늦은 응답 뒤 모두 오른쪽에 빈 패널이 남지 않고 보호자 모드와 홈 메뉴가 보이는지 실제 화면에서 확인한다. 동작 줄이기·세션 만료·자정·이탈에는 복귀 연출을 기다리지 않는다.

[B2 상단과 하단](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1160-2698)은 일반·150% 글자에서 확인한다. 상단 바탕은 `#EDF7DF`, 낮은 물결은 `#DCEFC2`, 제목은 `#354C23`, 날짜는 `#625A49`, 달력은 `#4C752E`다. 복귀 중에도 같은 높이와 물결을 유지하되 제목과 날짜는 즉시 가린다. SCRUM-137 당시 일반 대화는 마이크에만 ‘준비 중’을 표시하고 별도 안내 영역은 기록에 돌려준다. 실제 답변 처리 중에는 대기 안내를 유지한다. 이야기 마치기의 원형 테두리만 제거하고 두 버튼의 크기·위치·비활성 상태를 확인한다.

두 기기에서 공부방과 패널 비율 약 55 대 45, 도담이 키 약 65%, 짧은 꼬리와 머리 간격, 웜화이트·연두색·갈색의 대비를 점검한다. 대화 패널과 프로필, 아이와 도담이의 대화 말풍선에는 장식 테두리를 두지 않는다. 150% 글자 확대와 복원 후 긴 말풍선의 상단 안전 여백, 대화 목록 첫 줄의 21 단위 여백이 함께 스크롤되는지 확인한다.

가로 iPad와 Android 태블릿에서 첫 인사, 복원 후 마지막 위치, 처리 중 잠금, 접근성 초점과 동작 줄이기를 확인한다. SCRUM-137에서는 마이크와 마치기를 비활성화했다. 마이크 활성화 기준은 아래 SCRUM-138을 따른다. 녹음·조회·재생의 중단 통지는 가상 수신자로 검증한다. 실제 음성 기능과 종료 요청은 SCRUM-137 이후 작업 범위다. 실제 서버 계약 검증은 통합 배포 후 별도로 진행한다.

## SCRUM-138 · 마이크 녹음과 보내기

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-138)에 따라 DEV + Mock에서 검증한다. 아래는 시험 계획이며 기기 녹음, Mock 전송, 통합 서버 수락을 각각 판정한다.

| 단계 | 합격 기준 |
| --- | --- |
| [앱 진입과 복원](../src/conversation/ConversationFlow.integration.test.tsx) | 같은 계정·아이의 ACTIVE에서 입력 가능할 때만 ‘눌러서 말하기’를 활성화한다. 첫 인사와 이어하기, 처리 중 잠금, 로딩 중 홈 복귀, 세션 가림과 자정 종료를 유지한다. SCRUM-138 당시 비활성이던 ‘이야기 마치기’는 SCRUM-141부터 ACTIVE에서 활성화한다. |
| [녹음과 권한](../src/conversation/VoiceFlow.integration.test.tsx) | 미결정 상태에서 ‘계속’을 눌러야 OS에 요청한다. 첫 허용·설정 복귀 시 녹음을 자동 시작하지 않는다. 녹음 시작 전 권한 조회 중 앱이 비활성화되면 늦은 허용 결과를 폐기한다. 이미 허용했다면 한 번 눌러 시작하고 같은 자리의 ‘멈추고 보내기’로 전송한다. 연타해도 녹음·정지·POST 각 1회다. iPad와 Android 모두 자동 정지 예약과 내부 기한은 29.9초다. 29.899초에 누른 뒤 29.900초에 정지가 끝나는 경우와 기한에 누른 경우 모두 유효 파일을 보존하고 ‘보내기’를 다시 누를 때까지 전송하지 않는다. 파일 길이는 반올림 없이 30초까지 허용하고 iPad에서 확인한 1,323,008/44,100초는 거절한다. |
| 파일과 중단 | FE 개발 기준은 M4A, AAC-LC, 44.1 kHz, 모노, 목표 128 kbps, 파일 파트 audio/mp4다. SCRUM-221부터 30초와 10 MiB 각각 직전·일치·초과, 빈 파일, 읽기·준비·정지 실패를 시험한다. 임의의 최소 시간은 두지 않는다. 거부·철회·오디오 인터럽트·앱 이탈·종료 확정 시 미전송 녹음을 폐기한다. 녹음 중 이야기 마치기와 Android 뒤로 가기는 SCRUM-141의 확인·취소를 따른다. CSRF 준비 중 이탈 시 POST 0회, 종료·계정 교체·권한 상실 시 자원 정리와 늦은 응답 차단을 확인한다. |
| 공통 client와 가상 응답 | 실제 전송 함수에 가상 fetch를 연결해 POST `/api/v1/children/{childId}/conversations/{conversationId}/turns`의 세션 쿠키 설정과 X-XSRF-TOKEN, 런타임 multipart 경계, audio 원본과 clientRequestId UUID 두 필드만 확인한다. Expo의 기기용 FormData 직렬화 결과에서 파일 바이트와 UUID를 대조한다. DEV Mock의 700ms 지연 동안 중복 요청을 막는다. 200·201의 발화 상태와 202 처리 중을 구분한다. 401·403은 권한과 세션, 409는 처리 중·키 충돌·종료, 413·415는 크기·형식, 422는 무음, 429는 유효한 Retry-After, 502·504는 처리 실패와 결과 유실을 구분해 검증한다. POST 자동 반복은 금지한다. |
| 복구 인계 | SCRUM-138 당시에는 202는 ‘생각하는 중’, 응답 유실은 ‘확인 안 됨’으로 입력을 잠갔다. SCRUM-139에서 접수 확인 중에는 ‘확인하는 중’을 표시한다. 202는 statusUrl, 유실은 요청 키를 기준으로 동일 파일·UUID를 139 시험 수신자에 전달한다. 선행 404로 파일을 지우거나 새 키를 발급하지 않는다. 실제 조회·복구·재녹음 판단은 139에서 검증한다. |
| Android 권한창 복귀 | 최초 권한창에서 앱이 background → active로 바뀌면 세션 확인 전에는 대화를 가린다. 같은 계정·아이·서비스 날짜에 동일한 ACTIVE 대화와 유효 기한이 확인된 경우에만 복원한다. 최초 허용 후 다시 누르기 전 녹음·발화 전송은 0회다. 거부 안내는 한 번만 표시한다. |
| 대화 화면 복귀 | iPad·Android에서 활성 화면에 첫 인사나 복원 내용을 표시한 뒤 OS 홈이나 다른 앱에 다녀오면 같은 프로세스에서만 재개한다. 세션 확인과 홈 조회가 끝날 때까지 내용을 가린다. 같은 계정·아이·서비스 날짜·ACTIVE 대화 ID와 이용 가능 상태, 기존 기한을 모두 확인한 뒤 본문 없이 `/resume`을 한 번만 호출한다. 발화 유무와 관계없이 미전송 녹음은 폐기하고 미확인 전송의 입력 잠금은 유지한다. 자동 녹음·권한 요청·업로드는 0회다. |
| 복귀 제외 | 보호막 뒤에서만 준비된 첫 화면, 인앱 홈·뒤로 가기와 복귀 전환 중, 다른 화면·새 실행·오류·로그아웃·계정 교체·만료·제한에서는 자동 복원과 새 대화 시작이 없어야 한다. 홈 조회 실패 뒤 수동 재시도와 늦은 응답도 확인한다. |
| 권한 철회와 복원 | 권한 철회 후 복귀하면 /auth/me 지연·실패 및 오류 화면 재복귀 중에도 음성을 폐기하고 미확인 요청의 중복 방지 키를 유지한다. 202 이후 같은 대화의 동일한 turnId가 SUCCEEDED 또는 FAILED로 확정되면 파일과 잠금을 해제한다. 다른 발화의 결과로 해제하지 않는다. |
| 전송 거절 | 403 CSRF_INVALID 거절 후 갱신 중 기기 홈으로 나가면 파일과 잠금을 정리한다. 화면을 유지하면 ‘보내기’를 다시 눌러야 같은 파일·키로 재시도한다. 413·415·429 거절 헤더 뒤 본문 수신이 끊겨도 결과 미확인으로 잠그지 않는다. 429는 유효한 Retry-After가 지나도 자동 전송하지 않는다. |

[녹음](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1149-2042)·[권한](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1149-2203)·[접근성](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1150-2848)을 가로 iPad 실기기와 호스트 GPU·Mac 마이크를 쓰는 Pixel Tablet 에뮬레이터에서 차례로 대조한다. 비식별 직접 발화로 생성한 파일의 오디오 트랙·코덱·채널·표본율·길이·바이트와 Mock 요청 횟수를 따로 기록한다. 150% 확대, 버튼 위치, 팝업 초점 복원, 상태 변경 한 번 낭독, 동작 줄이기를 확인한다. 원본 음성·토큰·개인정보는 증빙에 남기지 않는다.

개발 기준과 서버 허용값은 구분한다. [SCRUM-145](https://dodamdodam.atlassian.net/browse/SCRUM-145)에서 통합 배포 버전을 확인한 뒤 QA 앱으로 양 플랫폼 실제 파일 수락, 변환 필요 여부, 음성 인식과 복구를 검증한다.

## SCRUM-139 · 발화 상태 조회와 응답 유실 복구

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-139)과 [대화 시안 06·07·13](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1146-1964)을 대조한다. 자동 조회 간격과 최대 대기는 SCRUM-221부터 두 모드에 적용하는 FE 임시 기준이며 운영값은 D13 확정 후 대조한다. 말풍선의 700ms 간격은 FE 표시 기준으로, API 조회나 재시도 주기를 바꾸지 않는다.

| 단계 | 합격 기준 |
| --- | --- |
| [전송과 조회](../src/conversation/VoiceFlow.integration.test.tsx) | 202는 검증한 `statusUrl`의 발화 ID로, 응답 유실은 기존 `clientRequestId`로 조회한다. 첫 GET은 1초 뒤, 이후 직전 조회 완료 2초 뒤에 하나씩 보낸다. 요청 키 조회에서 404가 원래 POST보다 먼저 와도 파일·키를 유지한다. 동일 발화의 자동 POST는 0회다. |
| [제한과 수동 확인](../src/conversation/turnRecoveryController.test.ts) | 응답 지연을 포함해 30초에 자동 조회를 멈춘다. 429는 유효한 `Retry-After`만 적용하며 해제 뒤에도 자동 조회하지 않는다. 통신 실패·결과 미확인은 실패로 확정하지 않는다. ‘다시 확인’ 한 번에 GET 한 건만 보내며 PROCESSING·키 조회 404여도 다음 선택을 기다린다. 수동 GET 도중 기기 홈으로 나가면 종료하지 않으며 앱 복귀만으로 재조회하지 않는다. 07-A~C의 임시 홈 이동은 SCRUM-141의 종료 확인으로 대체한다. |
| [복원과 중단](../src/conversation/ConversationFlow.integration.test.tsx) | 로컬 녹음이 없어도 같은 대화의 `processingTurnId`로 조회한다. 이탈 시 조회를 멈추고, 복귀 시 계정·아이·날짜·대화·기한을 재검증한다. 권한 상실·종료·교체 후 이전 결과를 표시하거나 재생하지 않는다. 마이크 권한 철회 시 원본을 지우고 중복 방지용 키는 유지한다. |
| [아이 말풍선](../src/conversation/VoiceFlow.integration.test.tsx) | 현재 방문에서 전송을 시작하면 오른쪽 목록에 ‘내 말을 글로 옮기는 중’을 한 번 표시한다. 이 안내는 진행 상태로만 읽히고 발화 기록에 포함되지 않는다. 202 처리 중에는 유지하고 허용된 아이 문장이 오면 같은 위치에서 교체한다. 접수 불명·조회 실패·제한·무음·이탈 시 숨겨진 접근성 트리에도 안내를 남기지 않는다. |
| [답변 순서와 음성](../src/conversation/reply/ReplyFlow.integration.test.tsx) | 두 문장을 함께 받으면 아이 문장을 먼저 표시한다. 699ms까지 입력·답변·음성 요청을 막고 700ms에 도담이 문장을 왼쪽과 오른쪽에 표시한 뒤 유효한 음성을 한 번만 요청한다. 처리 중 이미 아이 문장을 보였다면 남은 시간만 기다린다. 이전 문구가 대체·생략되면 즉시 지운다. 읽을 답변이 있는 음성 생성 실패도 글을 순서대로 보여 주고 음성은 재생하지 않는다. |
| 실제 API 호출 코드 | 로컬 가상 응답을 `real` 클라이언트에 주입해 대화 화면에서 201 즉시 응답, 202 후 자동·수동 조회, 요청 경로·쿠키 설정·CSRF·multipart와 음성 GET 순서를 확인한다. Mock 핸들러와 외부 통신은 사용하지 않는다. |
| 실제로 보인 시간 | 수동 확인에서 `PROCESSING`과 아이 문장을 받은 뒤 팝업을 1.5초 유지한다. 다시 확인한 즉시 성공해도 팝업 뒤의 시간은 세지 않는다. 홈에서 조회 예정 시각이 지난 뒤 이어하기로 복원할 때도 진입 전환 중에는 음성을 요청하지 않는다. 두 경우 모두 가림이 끝난 뒤 699ms까지 아이 문장만 보이고 700ms에 답변과 음성이 이어져야 한다. 이미 완료된 기록은 즉시 복원하고 재생하지 않는다. |
| [이탈과 스크롤](../src/conversation/ui/MessageMotion.test.tsx) | 답변 표시 전 기기 홈·백그라운드 이탈 후에는 재확인한 기록만 복원한다. 일시 비활성화 후에는 확정 기록을 유지한다. 이전 예약으로 음성을 재생하지 않는다. 새 행만 한 번 등장하며, 이전 대화를 읽을 때는 위치를 유지하고 끝으로 돌아오면 새 행을 따라간다. 복원과 동작 줄이기에서는 움직임을 생략한다. |
| 예문과 실제 응답 구분 | DEV + Mock의 `voice`에서 성공하면 오른쪽 목록에 아이 “토끼가 사는 집이야. 창문도 있어!” 다음 도담이 “토끼가 창밖으로 뭘 볼 수 있을까?”를 한 번씩 표시한다. 예문은 고정값이며 녹음을 전사하지 않는다. 미확인·무음·기본 Mock에는 예문을 넣지 않는다. 가상 응답에서 처리 중인 아이 문장이 `VISIBLE`이면 먼저 한 행만 표시하고 최종 답변이 와도 중복하지 않는다. `OMITTED`는 숨기고 `REDACTED`는 응답의 대체문만 표시한다. |
| 최종 결과 | 200 응답 안의 상태를 구분한다. 같은 발화의 최종 결과만 한 번 반영하고 원본을 정리한다. 복원한 발화와 키 조회 결과가 일치하면 양쪽에 남은 이전 원문을 지우고 최신 공개 범위에 따라 대체문만 표시하거나 생략한다. 행을 추가하거나 음성을 다시 받지 않는다. 재생 중 입력 잠금과 종료 후 복구를 확인한다. 확정 무음 또는 재녹음 가능한 실패 안내 뒤 ‘다시 말하기’로 새 녹음을 보낼 때만 새 키를 쓴다. |

가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 DEV + Mock 및 `EXPO_PUBLIC_REPLY_PREVIEW=voice`를 사용한다. `EXPO_PUBLIC_TURN_PREVIEW=delayed`로 지연 성공을 확인하고, 별도 실행에서 `walkthrough`로 지연 성공 → 유실·첫 404 → 통신 실패·수동 확인 → 무음·재녹음 → 429·수동 확인 → 일반 응답 순서를 점검한다. 발화 전송 6회, 상태 조회 9회, 답변 음성 조회 5회를 대조한다. 네 번째 무음은 건너뛰고 첫 인사와 다섯 쌍만 남아야 한다. 이어하기 후에도 순서와 개수가 같고 음성 재요청·재생이 없어야 한다. 기본 Mock과 `voice` 단독에서도 전송 중 기기 홈 이탈 후 복귀해 이미 접수된 발화의 결과를 확인하고 다음 녹음을 시작할 수 있어야 한다. 일반·확대 글자, 접근성 초점, 앱 전환, 홈과 Android 뒤로 가기를 대조한다. 실서버 모드에서는 시험 흐름을 실행하지 않는다.

로컬 검증은 `npm test -- --watchman=false src/conversation`과 공통 품질 검사를 사용한다. [SCRUM-145](https://dodamdodam.atlassian.net/browse/SCRUM-145)에서 배포 버전 기준으로 세션, 조회 제한, 요청 키별 중복 처리 방지와 실제 응답을 검증한다. 기기·실연동 결과는 따로 기록한다.

## SCRUM-140 · 새 답변 표시와 임시 음성 재생

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-140)과 [대화 시안 08·09·13](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1146-1964)을 대조한다. `npm test -- --watchman=false src/conversation`으로 아래 항목과 대화 진입·복원 회귀를 함께 확인한다.

| 확인 경로 | 기대 결과 |
| --- | --- |
| [공통 첫 인사](../src/conversation/ConversationFlow.integration.test.tsx) | DEV + Mock의 기본·`voice` 모드에서 새 대화 생성 201과 진입 전환이 모두 끝난 뒤 한 번만 재생한다. `real`에서는 인사 글만 표시한다. 두 조건의 순서를 바꾸고 다시 렌더링해 확인한다. 애칭은 기존 인사 문구에 유지한다. 시작 200·409, 유실 뒤 기존 대화 복원, 이어하기, 앱 복귀에는 재생하지 않는다. 녹음·발화·서버 요청·저장·요약·발화 수·AI·TTS에 인사를 추가하지 않는다. |
| [인사 재생과 중단](../src/conversation/reply/replyPlayer.test.ts) | 준비와 재생 중 마이크를 잠그고 실제 재생 중에만 스피커와 ‘도담이가 말해요’를 표시한다. 종료·실패·준비 지연·완료 이벤트 누락 시 인사 문구를 유지하고 입력을 복구한다. 비활성·화면 이탈·기한 만료·계정 교체 시 재생기를 해제한다. 늦은 콜백으로 소리나 입력이 되살아나지 않아야 한다. |
| [새 결과와 인증 GET](../src/conversation/reply/replyData.test.ts) | 아이와 답변 각각의 VISIBLE·REDACTED·OMITTED 9가지 조합에서 서버 허용문과 대체문만 보인다. 현재 아이·대화·발화에 대응하는 `audio.url`, 유효한 `expiresAt`, 지원하는 `contentType`을 확인한다. 쿠키를 포함한 GET 한 번으로 받은 200 바이너리의 MIME이 일치해야 한다. 404와 410을 구분하며 429나 일시 오류에도 재생성·자동 재조회하지 않는다. |
| [수신과 무효화](../src/conversation/reply/replyReceiver.test.ts) | 200·201의 최종 `data.turn`과 `data.audio`를 전송한 아이·대화·요청 키와 대조하고 발화 ID와 순서를 확인한다. 녹음 원본을 폐기한 뒤 음성을 준비하며 도중에 입력을 열지 않는다. 기존 기록 복원만으로 재생하지 않는다. 교체된 요청·방문·계정, 중복 결과, 다른 처리 중 발화는 거절한다. 인증 만료와 이용 종료 판정이 음성 만료보다 우선한다. |
| [플레이어](../src/conversation/reply/replyPlayer.test.ts) | 임시 파일 생성, 쓰기, 재생 준비, 재생 중 각각 이탈한다. 지연된 콜백도 재생을 시작할 수 없고 구독·플레이어·임시 파일·바이트를 정리한다. 재생과 버퍼링을 구분하며 준비나 버퍼링이 멈춰도 입력을 복구한다. iOS에서는 공통 인사와 일반 답변 직후 각각 즉시 녹음해도 이전 재생의 100ms 지연 해제로 녹음이 중단되지 않아야 한다. 세션 해제 실패나 응답 누락에도 입력을 복구한다. |
| [iOS 재생 중단과 녹음 잠금](../src/conversation/VoiceFlow.integration.test.tsx) | 인사·답변 재생 중 비활성화하거나 답변 음성이 만료되면 스피커 표시를 즉시 끄고 기존 글과 만료 안내를 유지한다. 세션 해제를 지연한 채 빠른 복귀를 반복하거나 홈·백그라운드에서 대화를 복원해도 마이크 연타와 새 인사 재생이 차단돼야 한다. 정리 완료·실패·시간 초과 시 현재 화면에서만 한 번 입력을 복구한다. 늦은 해제 결과로 새 녹음을 끊지 않는다. 음성 GET만 대기 중이면 취소 직후 입력을 허용한다. |
| [녹음과 답변 연결](../src/conversation/VoiceFlow.integration.test.tsx) | 두 번 녹음하고 보내 각각 답변이 재생되는지 확인한다. 응답 대기·재생 중에는 녹음이 시작되지 않고 재생 종료 후 다시 녹음할 수 있다. 200 FAILED를 녹음 실패와 구분한다. 202와 응답 유실의 상태 조회는 SCRUM-139에서 담당한다. 답변 표시 단계에서 중복 조회하지 않는다. 기기 홈에서 앱으로 복귀하면 두 발화와 첫 인사를 순서대로 한 번씩 복원하고 음성은 다시 받지 않는다. |
| [앱 흐름](../src/conversation/reply/ReplyFlow.integration.test.tsx) | 실제 재생 중에만 스피커 아이콘과 ‘도담이가 말해요’를 표시하고 입력을 잠근다. 기본 128 크기 원 안에서 한 줄로, 글자 150%에서는 어절 사이에서 줄을 나눠 표시한다. 접근성 이름은 배율과 무관하게 ‘도담이가 말해요’ 한 번으로 유지한다. 성공 시 `audio=null`이면 음성 안내 없이 진행한다. 실패 코드와 읽을 수 있는 답변의 유무에 맞게 상태 안내 또는 기존 팝업을 표시한다. 글이 없을 때 읽기를 지시하지 않는다. 이전 답변이 왼쪽 말풍선·접근성 정보에 되살아나지 않는지 확인한다. 홈·비활성·배경 전환과 복귀 시 다시 재생하지 않는다. |

가로 iPad와 Android 태블릿에서 DEV + Mock을 한 대씩 확인한다. `EXPO_PUBLIC_APP_ENV=development`, `EXPO_PUBLIC_API_MODE=mock`과 기존 API 기본 주소를 설정한다. 기본 모드와 `EXPO_PUBLIC_REPLY_PREVIEW=voice`에서 새 대화에 들어가면 번들에 있는 기존 비개인 시험 음원 `dodami-greeting-audio.m4a`로 공통 인사를 확인한다. 음성에 애칭을 합성하지 않는다. 정식 음원 확정 후 [greetingAsset](../src/conversation/reply/replyPreview.ts)에서 교체한다. 시험 음원은 QA·운영·실제 API 모드에서 재생하지 않는다.

기본 Mock은 첫 인사 후 녹음과 보내기를 유지한다. `voice` 모드에서는 직접 녹음해 보낸 뒤에만 시험용 답변이 도착한다. 녹음한 말은 전사하지 않는다. 이때 동일한 시험 음원을 답변용으로도 사용하므로 전송 전 인사와 전송 후 답변을 구분해 확인한다.

녹음 없이 확인할 때는 `EXPO_PUBLIC_REPLY_PREVIEW=audio`로 바꾼다. 자동 미리보기에서는 공통 인사 음성을 건너뛰고 마이크를 비활성화한다. 홈에서 ‘대화하기’를 누르면 첫 인사 1.5초 뒤 시험 결과 한 건이 들어온다. 아이 문장과 읽을 수 있는 답변이 함께 오면 아이 문장부터 표시하고 700ms 뒤에 답변을 보여 준다. 기존 비개인 인사 음원으로 디코딩과 출력을 확인하며 화면 속 예시 답변과 음원 내용은 다르다. `silent`는 성공 무음, `omitted`는 답변 생략, `failed`와 `failedEmpty`는 허용 답변이 있는 실패와 없는 실패, `expired`와 `unavailable`은 410과 404다. 각 사례는 앱을 새로 시작해 확인한다. 설정을 빼거나 다른 환경으로 바꾸면 시험 발화가 생성되지 않아야 한다.

기기에서 일반·확대 글자, 이야기 마치기·Android 뒤로 가기, 재생 도중 앱 전환, 재진입 후 중복 소리와 다시 듣기 버튼이 없는지 확인한다. 처리 중인 발화의 상태 조회는 SCRUM-139에서 별도로 점검한다. 실제 통합 환경에서는 세션 쿠키와 응답의 `Cache-Control: no-store`, 실제 파일 형식과 디코딩, 만료·권한·시간 종료를 확인한다. 클라이언트 옵션이나 가상 응답의 성공만으로 서버의 저장 금지와 통합 재생을 판정하지 않는다.

## SCRUM-141 · 이야기 마치기와 종료 결과 확인

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-141) · DEV + Mock에서 ACTIVE를 확인한 뒤에는 SCRUM-138의 마치기 비활성 및 SCRUM-139의 즉시 홈 이동 규칙을 아래 기준으로 대체한다. 시작·복원 중 ACTIVE 미확정, 기기 홈 이동, 앱 전환만으로는 종료하지 않는다.

| 시험 경로 | 합격 기준 |
| --- | --- |
| [종료 확인과 취소](../src/conversation/VoiceFlow.integration.test.tsx) | Android 뒤로 가기·이야기 마치기·발화 복구창의 마치기는 확인창 하나만 연다. 취소하거나 뒤로 가면 이전 복구 상태로 돌아간다. 녹음은 즉시 멈추고 취소 시 같은 파일을 ‘보내기’로 보존한다. 수동 전송을 연타해도 한 건만 전송하며 종료 확정 시에는 폐기한다. |
| [종료 중 보호](../src/conversation/reply/ReplyFlow.integration.test.tsx) | 확정 즉시 내용과 접근성 트리를 가리고 입력·녹음·전송·발화 조회·재생을 차단한다. 뒤로 가기, 늦은 응답이나 재생 완료로 대화를 되살리지 않는다. |
| [공통 클라이언트와 가상 응답](../src/conversation/EndTransport.integration.test.ts) | 세션 쿠키를 포함하도록 설정하고 XSRF 헤더와 함께 같은 대화에 본문 0바이트로 `POST /children/{childId}/conversations/{conversationId}/end`를 보낸다. 확정 연타와 CSRF 갱신으로 중복 전송하지 않는다. 같은 대화의 유효한 202 CLOSING과 `Retry-After`를 모두 받은 경우에만 기한에 자동 확인한다. 200 ENDED면 요약 대기 중에도 홈을 갱신한다. |
| [수동 확인과 복귀](../src/conversation/ConversationFlow.integration.test.tsx) | 유실 시 11-C에서 직접 확인할 때만 11-B를 표시한다. 202 본문 단절·다른 ID·본문 수신 중 앱 이탈은 확인 불가 안내를 유지하고, 429만 요청 제한으로 안내한다. 유효한 대기 시간은 헤더 수신부터 적용하며 해제 후에도 직접 누르기 전에는 재요청하지 않는다. |
| 종료 거절 | 404 RESOURCE_NOT_FOUND는 ‘이야기를 찾을 수 없어요’, 분류할 수 없는 403·404는 ‘이야기를 확인할 수 없어요’로 안내한다. 종료를 단정하거나 서버 문구·식별자·대화를 노출하지 않는다. 자동·수동 종료 재요청 없이 ‘홈으로’ 하나만 제공하며 연타해도 홈을 한 번 갱신한다. 429 제한 해제 후 수동 확인에서 404를 받은 경우도 같다. 403·404 헤더 수신 후 앱 전환 시 복귀 화면에 늦은 본문을 적용하지 않는다. |
| 권한과 시간 경계 | 401 로그인 만료 확정과 세션 재확인을 구분한다. 403 CHILD_SESSION_REQUIRED는 즉시 홈을 재확인하고 CSRF_INVALID는 토큰을 갱신한다. SERVICE_HOURS_CLOSED와 한국 시간 자정에는 작업을 멈추고 이용 시간 안내에서 홈으로 이동한다. 계정·대화 교체 시 이전 요청을 중단한다. |
| [종료한 대화의 시작 키](../src/conversation/endMock.test.ts) | Mock에서 종료 후 599.999초·600초·600.001초의 종료 재확인 결과와 시작 키 재사용을 구분한다. 같은 날 새 키로 새 대화를 연 뒤 이전 시작 키가 다시 와도 409 CONVERSATION_ENDED로 거절한다. 새 ACTIVE의 ID를 오류에 노출하거나 대화를 교체하지 않으며 앱 복귀 시 새 ID만 이어간다. |
| [시작 응답 유실 후 종료](../src/conversation/ConversationFlow.integration.test.tsx) | 시작 응답 유실 후 다른 연결에서 종료했다면 빈 홈 확인 뒤 수동 재시도까지는 같은 키를 쓴다. 409 CONVERSATION_ENDED를 받으면 자동 재시작 없이 다음 ‘대화하기’에서 새 키로 한 번만 시작한다. |

가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 녹음 중 종료 취소·보내기, 확정·이탈, 초점과 확대 글자, 종료 후 새 대화를 별도로 점검한다. 로컬 시험은 실제 기기의 음성 처리나 배포 환경의 세션·종료 결과를 입증하지 않는다.

## SCRUM-142 · 대화 상태와 도담이 동작

[앱 통합 시험](../src/conversation/ConversationMotion.integration.test.tsx)은 DEV + Mock에서 홈의 ‘대화하기’로 진입한다. 녹음기와 재생기의 기기 이벤트, 이미지 표시 시점은 시험에서 제어하고 앱의 대화 상태와 [공통 플레이어](../src/characterMotion/CharacterMotionPlayer.tsx)를 함께 확인한다.

| 상황 | 합격 기준 |
| --- | --- |
| 듣기와 생각하기 | 녹음 준비가 끝나야 듣기를 시작한다. 발화 처리 중에는 생각하는 자세를 유지한다. 답변 문장이 표시된 뒤 다운로드만 기다릴 때는 생각하기를 끝내고 실제 재생 전까지 기본 자세를 유지한다. |
| 인사와 답변 | 재생 신호가 오면 말하기와 스피커 표시를 함께 켠다. 입은 첫 채널 음량에 반응하며 샘플이 끊기면 닫힌다. Android에서 권한이 없어도 추가 요청 없이 재생한다. 무음 답변에는 말풍선만 표시한다. |
| 중단과 복원 | 버퍼링·오류·종료·배경 전환 때 말하기를 멈춘다. 이어하기에서 인사를 반복하지 않고, 이전 재생의 이벤트나 늦은 음성 응답이 새 대화에 영향을 주지 않는다. |
| [하단 버튼과 안내](../src/conversation/ConversationControls142.integration.test.tsx) | 1280×800에서 글자 배율 100%·150% 모두 주 버튼 234×124, 보조 버튼 176×96과 접근성 이름을 확인한다. 녹음 음량은 정지 버튼 바깥의 파형에만 반영하고 무음·동작 줄이기·정지 후에는 파형을 숨긴다. |
| 안내 01~04 | 녹음, 보내기 대기, 처리 중인 대화 복원, 다시 말하기에 맞는 안내만 한 번씩 표시한다. 상태가 바뀌면 앞선 안내가 남지 않는다. |
| 안내 05~08 | 읽을 글이 있으면 음성 생성 실패와 음성 기한 만료를 구분해 안내한다. 읽을 글이 없으면 소리를 들을 수 없다고만 안내한다. 정상 무음 답변은 문장만 표시하고 안내와 선을 모두 생략한다. |
| [홈 버튼과 대기 시간](../src/conversation/ui/ConversationScreen.test.tsx) | 좌상단과 로딩 안내 아래에 홈 버튼, 숨은 터치·접근성 대상, 버튼용 여백이 없어야 한다. 1,999ms, 2,000ms, 32초에 확인한다. Android 시스템 뒤로 가기만 연속 대기 2초부터 허용한다. 단계만 바뀌면 시간을 유지하고 비활성화·오류 후에는 새로 센다. |
| [우측 안내 위치](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1212-3744) | 대기 안내만 패널 본문 중앙에 고정한다. 자정 강제 종료 때는 안내 아래 24 단위 간격으로 126×48 홈 버튼을 즉시 표시한다. 1280×800 기본 배율에서 왼쪽 위는 (898, 500)이다. 글자 150%와 동작 줄이기에서도 안내와 버튼이 겹치지 않고 따로 탐색되는지 확인한다. |
| [대화 확정과 보호](../src/conversation/ConversationFlow.integration.test.tsx) | 지연 후 ACTIVE가 되면 이전 대기의 복귀 권한을 해제하고 Android 뒤로 가기로 종료 확인만 연다. 첫 인사부터 녹음·처리·재생·종료 대기 중에는 홈으로 바로 갈 수 없다. 자정에는 오른쪽 안내 아래에 ‘홈으로’를 즉시 표시한다. |
| 종료 확인과 미전송 녹음 | Android 뒤로 가기와 이야기 마치기는 대화 기록을 유지하며 종료 여부를 한 번만 묻는다. 확인 중 기록은 터치와 접근성 탐색에서 제외한다. 미전송 녹음에만 삭제를 경고한다. 정지나 권한 확인 도중 취소해도 자동 전송하지 않는다. 정지가 실패하면 경고를 걷고 취소 후 녹음 오류를 안내한다. 확정 뒤 늦게 도착한 파일은 폐기한다. |
| 같은 위치의 연속 탭 | ‘이야기 마치기’와 ‘계속 이야기하기’를 누른 직후 각각 같은 위치를 다시 눌러도 종료나 음성 전송 요청은 발생하지 않는다. 녹음 정지가 취소 전후 어느 때 끝나도 보존된 파일은 보호 시간 300ms가 지난 뒤 사용자가 ‘보내기’를 직접 누를 때 한 번만 전송한다. |
| 마치기와 홈 복귀 | 녹음 중 마치기를 취소하면 작별 없이 ‘보내기’로 돌아간다. 확정하면 내역과 입력을 가리고 재생을 정리한 뒤 작별을 한 번 표시한다. `ENDED`와 작별 정상 재생 완료를 모두 확인하면 350ms 동안 공부방과 도담이를 축소하고 빈 패널을 닫으며 홈 메뉴를 서서히 표시한다. |
| 홈 캐릭터 전환 | Android 정상 작별에서는 줌아웃부터 새 홈 WebP의 첫 화면이 준비될 때까지 중립 자세를 유지한다. 이미지 준비 때문에 메뉴 조작을 더 늦추지 않는다. iOS와 수동 복귀에서는 기존 홈 WebP를 재사용한다. |
| 홈 조회와 이탈 | 홈을 한 번만 다시 조회한다. 전환과 조회가 모두 끝날 때까지 메뉴 터치와 접근성 탐색을 차단한다. 전환 중 앱을 벗어나면 늦은 응답이나 모션 완료 신호가 이전 아이나 대화를 다시 표시하지 않는다. |
| 동작 줄이기와 예외 | 동작 줄이기에서는 정지 이미지와 입력 잠금을 유지하고 작별을 기다리지 않는다. 동작 줄이기·백그라운드 이탈·작별 표시 오류·표시 시간초과 때는 줌아웃을 생략한다. 종료 요청의 401·403·429는 기존 보호·재확인 경로를 유지한다. |

환경별 진입과 녹음 파일 상한은 아래 SCRUM-221 기준으로 회귀 검사한다. 가로 iPad 실기기와 Android 태블릿 에뮬레이터에서는 실제 소리와 입 모양의 타이밍, 몸과 입의 정렬, 자세 전환 시 깜박임과 작별 후 홈 복귀를 별도로 확인한다. 로컬 시험만으로 기기 렌더링이나 실서버 연동을 판정하지 않는다.

## SCRUM-221 · 실제 API 모드의 대화 진입과 발화 상태 조회

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-221)에 따라 `real` 앱과 공통 클라이언트에 로컬 `fetch` 응답을 연결한다. 녹음기·재생기는 시험 대역으로 바꾸고 파일 경계는 합성 바이트로 확인한다.

| 검증 경로 | 합격 기준 |
| --- | --- |
| [홈 진입과 환경 분리](../src/conversation/ConversationFlow.integration.test.tsx) | 대화하기·이어하기·도담이 터치 연타로도 인증한 아이의 시작 또는 복원 POST는 한 번이다. DEV + Mock은 유지한다. QA(`test`)와 릴리스(`production`)는 `real`만 허용하고 필수값 누락·Mock·DEV 미리보기 설정이 섞이면 요청 전에 차단한다. 실제 모드에서 Mock 핸들러·가상 계정·예문·시험 음원을 사용하지 않는다. |
| [앱 전송과 복귀](../src/conversation/Real221.integration.test.tsx) | 202는 검증한 발화 ID로, 응답 유실은 원래 요청 키로만 조회한다. 첫 404에서 파일과 키를 보존한다. 같은 유효 대화의 미확정 발화만 이어서 확인한다. 확인 전에는 내용을 가리고 계정·아이·이용일 변경, 세션 만료·이용 제한 시 조회와 재생을 중단하고 늦은 응답을 버린다. 성공은 답변·음성 한 번과 종료까지, 확정 무음은 다시 말하기까지 확인한다. |
| [조회 횟수와 제한](../src/conversation/turnRecoveryController.test.ts) | 첫 GET은 1초 뒤, 다음 GET은 직전 응답 완료 2초 뒤에 한 건씩 보낸다. 유효한 `Retry-After`를 지킨다. 429 또는 지연 포함 30초 상한 이후에는 자동 조회 없이 ‘다시 확인’ 한 번에 GET 한 건만 허용한다. 발화 POST 자동 재전송은 0회다. |
| [자동 정지](../src/conversation/voiceRecorder.test.ts)와 [파일 상한](../src/conversation/voiceFile.test.ts) | 29.9초 자동 정지 후 직접 보내기 전에는 전송하지 않는다. 30초 및 10 MiB(10,485,760바이트)까지 허용한다. 각 상한 직전·일치·초과를 확인하고 로컬 초과 시 POST 0회, 서버 413 시 크기 오류 안내와 재전송 0회를 구분한다. |

가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 한 대씩 DEV + Mock으로 진입·녹음·복귀·상태 조회·음성 재생·모션·종료를 별도 검증한다. 서버의 M4A 수락 여부와 실제 업로드 한도는 미확인이다. 통합 배포 후 [SCRUM-145](https://dodamdodam.atlassian.net/browse/SCRUM-145)에서 QA 앱으로 검증한다.

## SCRUM-146 · 보호자 PIN 최초 설정과 공통 입력 폼

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-146)과 [V3 시안](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1249-3868)에 따라 아래 항목을 검증한다. DEV + Mock과 실제 API 클라이언트에 로컬 가상 응답을 연결한 시험을 구분한다.

| 대상 | 합격 기준 |
| --- | --- |
| [홈 진입](../App.test.tsx)과 [배경 차단](../src/home/HomeEntry.test.tsx) | 보호자 모드에서 가입 이메일을 가려 표시한다. 인증번호를 직접 요청하기 전에는 발송하지 않는다. 인증창 뒤의 홈 버튼과 로그아웃을 차단하고 닫은 뒤 홈 조회와 기존 로그아웃 오류 복구를 확인한다. |
| [메일 앱 왕복](../src/guardian/PinSetup.integration.test.tsx) | 발급은 로그인 세션에서 `purpose: PIN_SETUP`만, 확인은 `challengeId`와 선행 0을 보존한 여섯 자리 코드만 전송한다. 복귀 시 세션 확인 전까지 화면을 가린다. 같은 계정·아이이고 PIN 미설정일 때만 원래 요청과 기한을 적용한다. 만료·재발급, 확인과 재전송의 독립 제한, 통신 실패, 계정 변경·401과 늦은 응답을 검증한다. |
| 발급·확인·저장 제한 | 429 헤더를 받은 뒤 본문 대기 중 창을 닫거나 앱을 전환해도 유효한 `Retry-After`의 최초 기한을 지킨다. 로그아웃 도중 앱을 전환하고 로그아웃이 거절돼도 같은 계정의 발급 제한을 유지한다. 기한 전에는 동작을 막고 해제 후 자동 전송하지 않는다. |
| 미전송과 재발급 오류 | 확인·재전송 전 CSRF 조회 중 이탈하면 미전송 요청을 중단한다. 복귀 시 기존 발급 건과 남은 시간만 복원하고 입력값은 비운다. 재전송 429에 유효한 기한이 없으면 같은 화면에서 제한을 알리고 기존 번호 확인을 허용한다. 유효 시간 안의 재전송 503은 만료 안내와 분리한다. |
| 접근성 초점 | 창 닫기와 저장 완료 확인 뒤 홈 재조회가 지연되는 동안 초점을 이동하지 않는다. 같은 방문의 보호자 모드 버튼이 다시 나타나면 해당 버튼으로 한 번만 초점을 돌린다. |
| 공통 PIN 폼 | 네 자리 문자열을 두 번 입력한다. 선행 0, 삭제, 재확인 불일치 시 두 번째 값만 초기화, 닫기·이탈·인증 만료 시 두 값 폐기를 확인한다. 숫자는 점으로 가리고 접근성에는 입력한 자릿수만 알린다. 재설정에서도 쓸 수 있도록 메일 인증·저장 요청과 입력 폼을 분리한다. |
| 최초 저장과 보호 | 일치한 경우에만 세션 쿠키와 CSRF 헤더를 포함한 `POST /guardian/pin`에 `pin`과 `verificationToken`만 보낸다. 연타·저장 중 뒤로 가기, 인증 만료, 403·409·429, 확정 실패와 응답 유실을 구분한다. 유실 시 자동 재저장 없이 홈에서 설정 여부를 다시 확인한다. 204 후 별도 PIN 확인을 안내하고 ‘확인’으로 아이 홈에 돌아간다. 기존 PIN 덮어쓰기·자동 잠금 해제·보호자 정보 접근은 허용하지 않는다. |

가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 한 대씩 DEV + Mock으로 메일 앱 전환·키보드·숫자 키패드·확대·초점·최근 앱 가림과 홈 복귀를 대조한다. 인증번호·PIN·토큰·전체 이메일은 로그, 영구 저장소와 증빙에 남기지 않는다. PIN 확인과 접근 제어는 SCRUM-147, 재설정 연결은 SCRUM-148 범위다. 실제 메일 수신, 세션과 설정·확인·잠금·직접 접근은 통합 배포 후 [SCRUM-151](https://dodamdodam.atlassian.net/browse/SCRUM-151)에서 QA 앱으로 별도 검증한다.

## SCRUM-147 · PIN 확인과 보호자 접근 제어

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-147)과 [V3 화면](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1263-6508)을 [앱 통합 시험](../src/guardian/GuardianAccess.integration.test.tsx), 권한 제어 단위 시험, DEV + Mock 기기 시험으로 나눠 검증한다.

| 대상 | 합격 기준 |
| --- | --- |
| 진입과 권한 | 홈과 내부 `/guardian` 진입 모두 현재 방문의 세션·계정·아이와 `hasPin`, `guardianUnlockedUntil`을 확인한다. 미설정이면 최초 설정 후 아이 홈으로 돌아가며 자동 해제하지 않는다. 설정된 경우 이메일 발송 없이 PIN을 확인한다. 확인 전과 권한 상실 후에는 보호자 기록과 이전 조회 결과가 접근성 트리에도 남지 않아야 한다. |
| 실제 클라이언트와 가상 응답 | 쿠키와 CSRF 헤더를 포함한 `POST /guardian/unlock`에 선행 0을 보존한 ASCII 숫자 네 자리 문자열 `pin`만 전송한다. 200의 `data`에는 KST 초 단위의 `guardianUnlockedUntil`만 허용한다. 30분을 넘거나 기한이 지났으면 열지 않는다. 원래 기한과 서버가 반환한 더 짧은 기한을 지키며 활동으로 연장하지 않는다. |
| 실패와 재입력 | `PIN_INVALID`만 오답으로 안내한다. 입력 형식·통신·서버 오류와 구분한다. 401은 로그인, 409 `PIN_NOT_SET`은 재조회 후 최초 설정, 403은 CSRF 복구와 보호자 재인증을 구분한다. 429 유효 기한은 창 닫기·앱 전환 후에도 지킨다. 기한이 없으면 임의 횟수·초를 표시하지 않는다. 연타·기한 경과·복귀로 POST를 반복하지 않는다. |
| 이탈과 잠금 | 앱 전환 시 먼저 가린 뒤 같은 계정과 아이의 권한을 재확인한다. 단순 전환과 보호자 내부 이동에는 잠그지 않는다. 아이 모드로 나가면 즉시 가리고 전송된 확인 뒤에 본문 0바이트 `POST /guardian/lock`을 한 번 보낸다. 204 후 기록과 현 세션의 설정·재설정 인증을 폐기하고 PIN·로그인·아이의 진행 중 대화는 유지한다. 잠금 실패 시 가림을 유지하고 잠금만 수동 재시도한다. |
| 재인증 취소 | 처음 PIN 입력을 취소하면 잠금 요청 없이 홈으로 돌아간다. 기록을 열었다가 만료된 경우 재인증 창을 닫으면 오답 여부와 무관하게 한 번 잠근다. |
| 잠금 중 앱 전환 | 응답을 기다리는 동안 기록과 재시도 버튼을 가린다. 복귀 전후에 도착한 204는 같은 계정·아이·잠금 요청을 재확인한 뒤에만 반영한다. `/auth/me`의 권한 기한이 null이어도 잠금 성공으로 단정하지 않는다. |
| 기기 시계 차이 | `/auth/me`와 `/guardian/unlock` 모두 기기 시계가 서버보다 5초 빠르거나 느린 경우를 시험한다. 정규 HTTP `Date`로 30분 상한을 먼저 검사한 뒤 응답 지연과 초 미만 절삭에 대비한 1초를 뺀다. 서버 기준 잔여 1초에 3초 늦게 도착하거나 잔여 100ms에 200ms 늦게 도착하면 기록을 열지 않는다. 헤더가 없거나 잘못되면 별도 차감 없이 기기 수신 시각 기준으로 상한을 지킨다. |
| 전송 시간 초과 | 30초 이내에는 잠금이 PIN 확인을 앞지르지 않는다. 시간 초과 후에는 수동 재시도와 재인증 후 아이 모드 전환을 허용한다. 늦은 응답이 새 요청이나 다른 계정의 상태를 덮지 않고 429 제한을 지켜야 한다. 잠금 재시도 성공 후 로그아웃은 시간 초과된 잠금 때문에 멈추지 않으며 다른 진행 중인 요청은 기다린다. |
| 미완료 표시 | `guardian.lockPending`에 `1`만 저장한다. 잠금 성공 시 지우되, PIN 확인 전송이 30초 뒤에도 미결이거나 `AbortError`로 끝나 서버 처리 여부를 모르면 204로 홈에 돌아가도 표시를 유지한다. 잠금 직후와 앱 재실행 후에는 늦은 성공이나 남아 있는 서버 권한만으로 기록을 열지 않는다. |
| DEV + Mock | `childRegistered`에서 최초 설정 → 확인 → 기록 → 아이 모드로 전환한다. 최근 15분 동안 계정별 다섯 번째 오답에 15분 제한, 성공·잠금·재로그인 후에도 오답 이력 유지, 제한 중 추가 연장 없음을 확인한다. 실제 모드에서는 서버 판정만 따른다. |

가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 한 대씩 DEV + Mock으로 키패드, 글자 확대, 초점, 시스템 뒤로 가기, 최근 앱 가림과 복귀를 확인한다. PIN·인증번호·토큰·쿠키·개인정보를 저장하거나 증빙에 남기지 않는다. 재설정은 SCRUM-148, 실제 기록 목록과 상세는 SCRUM-149·150에서 연결한다. 보호된 목적지 표시와 실제 데이터 조회를 구분하고, 통합 배포 후 SCRUM-151에서 QA 앱으로 실연동을 검증한다.

## SCRUM-126 · Google 로그인과 앱 복귀

[완료 기준](https://dodamdodam.atlassian.net/browse/SCRUM-126)에 따라 [앱 통합 시험](../src/auth/GoogleLogin.integration.test.tsx)에서 실제 클라이언트에 합성 HTTP 응답을 연결한다. DEV + Mock은 별도로 확인한다.

| 구간 | 합격 기준 |
| --- | --- |
| 진입 | ‘Google로 로그인’을 연속으로 눌러도 시스템 브라우저를 한 번만 연다. 주소는 API 서버 origin의 `/oauth2/authorization/google`이며 쿼리 없이 시작한다. 앱이 공급자 콜백을 제출하거나 임의로 계정을 연결하지 않는다. |
| 실행 실패·지연 | 브라우저 실행 실패는 연결 장애로 단정하지 않는다. 활성화 후 450ms 지연된 성공·실패를 처리하고, 800ms 동안 링크가 없으면 폼을 복원한다. 단순 닫기 후 재시도 시 새 inactive·background 전의 이전 링크는 조회를 일으키지 않는다. |
| 복귀 | 브라우저 실행, 리디렉션, 앱 활성화만으로 로그인 성공을 표시하지 않는다. 새 CSRF와 유효한 `GET /auth/me`가 모두 확인된 뒤에만 `childId`에 따라 아이 등록 또는 홈을 연다. 중복·지연 복귀가 새 화면이나 세션을 덮지 않아야 한다. |
| 실패 복귀 | `OAUTH_CANCELLED`는 오류 없이 입력 화면으로, `OAUTH_PROFILE_INCOMPLETE`는 인증된 이메일 안내로, `ACCOUNT_LINK_REQUIRED`는 기존 로그인 방법 안내로 돌아간다. `OAUTH_LOGIN_FAILED`와 명세 밖 값은 일반 실패로 안내한다. 쿼리와 서버 원문은 노출하지 않는다. |
| 세션 확인 | 미인증 401이면 다시 로그인하도록 안내한다. 통신 단절·503·잘못된 200 응답에는 ‘다시 확인’ 하나만 제공한다. 429 기한은 앱 전환에도 유지하고 해제 후 직접 누를 때만 조회한다. 조회 재시도에서 브라우저 재실행과 로그인 POST는 0회다. |
| 세션 경계 | 이전 조회의 지연 성공은 복귀 후 401을 덮지 않는다. 로그인 후 첫 로그아웃에는 갱신한 CSRF와 본문 0바이트를 사용한다. DEV + Mock 기본 진입은 미인증이며 Google 선택 후 같은 합성 세션으로 아이 등록에 진입한다. 외부 브라우저·네트워크 호출은 0회다. |
| 버튼과 화면 전환 | DEV + Mock에서 버튼 안의 세 점이 왼쪽부터 한 차례 움직이는 동안 연속 탭을 차단한다. 이때 앱이 백그라운드로 전환되면 뒤늦게 로그인되지 않아야 한다. 실제 브라우저 실행에는 연출용 대기를 두지 않는다. 세션 확인 성공 후 아이 프로필 또는 홈이 한 번만 부드럽게 나타나는지 확인한다. 동작 줄이기에서는 점을 고정하고 화면 전환 효과를 생략한다. |
| 기기 | 가로 iPad 실기기와 Android 태블릿 에뮬레이터에서 한 대씩 DEV + Mock으로 대기·실패 안내·초점 복귀·글자 확대와 이메일 로그인·가입 전환을 확인한다. 합성 화면만 캡처하고 브라우저, 복귀 URL, 인증값과 개인정보는 증빙에서 제외한다. |

실제 OS 링크와 브라우저에서 앱으로의 세션 전달, 재실행 후 쿠키 유지·만료 및 로그아웃은 통합 배포 후 SCRUM-129에서 QA 앱으로 검증한다. 로그인 이후 아이 등록과 홈까지의 실연동은 SCRUM-133에서 확인한다.

## SCRUM-128 비밀번호 재설정

- 로그인 2칸, 회원가입 3칸, 비밀번호 재설정 3칸, 관심사 직접 입력의 안내 문구·입력값·비밀번호 가림 점을 확인한다. iOS 단일행 입력은 글꼴 기본 행 높이, Android는 기존 행 높이를 유지한다. 초점·오류 전환과 글자 확대 시 잘림 및 아이 이름·애칭의 정렬도 확인한다.
- DEV Mock은 번호 발급과 인증 성공 시점부터 각각 600초를 적용한다. 같은 주소 재발급은 60초 제한을 확인한다. 다섯 번째 오답에서 429를 받고 그 번호로는 인증할 수 없다. 앱에서는 모든 확인 제한에 재발급 방법을 안내하고, 오답 횟수를 추정하지 않는다.
- 번호 확인·재전송 요청 후 통신 단절, 응답 대기 상한(30초) 초과, 재전송 메일 발송 실패 시 이메일만 유지하고 직접 새 번호를 받는다. 전송 전 연결 실패와 구분한다. 저장 시 명확한 503 `AUTH_STATE_UNAVAILABLE`은 유효한 인증으로 직접 재시도하고, 응답 유실이나 불명확한 서버 오류는 로그인으로 확인한다.

- [확정 화면 01~24](https://www.figma.com/design/4Io68b0WC6AKwKKC8JqHls?node-id=1296-8430)와 가로 iPad·Android 태블릿에서 로그인 위 단일 카드, 키보드, 확대 글씨, 초점 복원과 오류 해제를 확인한다.
- DEV Mock에서 `sample@example.com`과 `012345`로 확인한다. 발급 응답으로 가입 여부를 표시하지 않는다. 메일 앱 왕복 전후 만료 시각, 번호 앞자리 0, 재발급 시 이전 번호 폐기, 15~128 코드포인트와 양끝 공백을 확인한다. `google@example.com`은 인증 후 저장 시 Google 전용 계정 안내를 확인하는 합성 주소다.
- 실제 클라이언트에 가상 응답을 연결해 RESET_PASSWORD 발급·확인과 변경 요청의 본문, 쿠키·CSRF, 204 무본문, 409 오류 코드, 단계별 429 기한을 검증한다. 204 후 자동 로그인하지 않으며 응답 유실 시 저장을 반복하지 않는다. 닫기·만료·복귀와 지연 응답 경합을 포함한다.
- 실제 메일 수신과 새 비밀번호 로그인, 기존 비밀번호 거부 및 세션 상태는 배포 후 SCRUM-129에서 별도로 확인한다. 인증번호, 토큰 및 비밀번호를 증빙에 담지 않는다.

---
paths:
  - "mobile/**"
---
# 모바일(Expo) 규칙

## 스타일·디자인
- 스타일은 **Unistyles v3** — `StyleSheet.create(theme => ({...}))`. NativeWind `className` 을 쓰지 않는다.
- 디자인 기준 문서는 `docs/mobile_design_language.md`(토스 스타일). 새 화면·컴포넌트 작업 전에 먼저 읽는다.
- 색·간격은 토큰만 쓴다(`theme.colors.*`, `theme.gap(n)` = n×8). 하드코딩 금지. 강조색 위 글자는 `onPrimary`(흰색 하드코딩 금지). 상승=빨강(`up`)·하락=파랑(`down`).
- 공통 컴포넌트는 `mobile/src/ui/` 에 두고 재사용한다. 디자인 변경 순서: 문서 → 토큰(`mobile/unistyles.ts`) → 컴포넌트.
- Unistyles 는 네이티브 모듈이라 Expo Go 에서 실행되지 않는다. dev build 나 웹으로 실행한다. `react-native-nitro-modules` 는 Unistyles 가 빌드된 버전과 마이너를 맞춘다.

## 로컬 실행
- Metro 는 **8082** 포트: `npx expo start --port 8082`(8081 은 다른 프로젝트가 쓰는 경우가 많고, 비대화형이면 포트 질문에 답을 못 해 죽는다).
- 에뮬레이터·실기기에서 앱은 `localhost` 를 바라보므로 포트를 reverse 해야 백엔드에 닿는다:
  `adb reverse tcp:8000 tcp:8000`(blog) · `8001`(auth) · `8002`(stock graphql) · `8003`(game) · `tcp:8082 tcp:8082`(Metro).
  하지 않으면 "불러오지 못했어요" 네트워크 오류가 난다(코드 버그 아님).
- dev-client 가 없는 디버그 빌드는 기기의 8081 로 Metro 를 찾는다 → `adb reverse tcp:8081 tcp:8082`.

## 환경 변수
- `EXPO_PUBLIC_*` 는 `.env.<mode>` 파일 값이 셸 환경변수보다 우선한다(셸 export·`EXPO_NO_DOTENV=1`·`NODE_ENV` 로는 못 바꾼다).
- 디버그 앱을 운영 API 에 잠깐 붙이려면 `mobile/.env.development.local` 을 만들고 Metro 를 재시작한다. 확인이 끝나면 **Metro 를 먼저 끄고 그 파일을 지운다**(남기면 다음 개발 실행이 조용히 운영에 붙는다).
- OTA 발행 전 `mobile/.env.production.local` 이 없어야 한다.

## 검증
- `npx tsc --noEmit -p .`, `npx jest --silent`, 고친 파일 eslint.

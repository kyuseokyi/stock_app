# App Store(iOS) 출시 체크리스트

> 2026-12-04 작성. iOS 만 처음부터 끝까지 순서대로 모은 문서다. 근거·출처와 Play 공통 항목은 [`store-release.md`](store-release.md)(D·R·U 번호), 사용자 할 일 전체는 [`owner-todo.md`](owner-todo.md) 5절.
> 스토어 정책은 자주 바뀐다. App Store Connect 에서 입력할 때 원문을 다시 확인한다. 끝내면 `[x]` 로 바꾼다.

## 0. 먼저 알아 둘 것

| 항목 | 내용 |
|---|---|
| 🚫 확정 반려 | 카카오·네이버 로그인만 있으면 가이드라인 **4.8** 위반 → **애플 로그인**을 같은 위치·크기로 함께 제공해야 한다(D2) |
| 👤 실명 공개 | 개인 계정이면 판매자 이름에 실명이 나온다. 'FunNote' 로 보이려면 사업자 + D-U-N-S 번호 |
| 🔒 숨은 기능 금지 | 2.3.1·2.5.19 — 댓글은 꺼진 채 심사받고, **켤 때는 OTA 가 아니라 새 버전 심사**로 |
| 💼 금융 앱 | 3.2.1(viii)·5.1.1(ix) — 투자 관련 앱은 금융기관이 제출해야 한다는 조항. 앱 안 "정보 제공 전용 · 투자 자문 아님 · 모의투자는 가상 자금" 고지(R1, 완료)와 심사 메모로 대응 |
| 📱 기기 | **iPhone 전용**(iPad 미지원, 2026-12-02 결정) |
| 🆔 번들 ID | `com.stocknote`(Android 와 같음). 개발 앱 `com.stockapp.dev` 는 스토어에 올리지 않는다 |

## 1. 사용자: 계정과 키

- [x] **Apple Developer Program 가입**(U4) — 연 US$99, Apple ID 2단계 인증, 실명 (2026-12-08 결제)
- [x] **번들 ID 등록**(새 앱보다 먼저, 2026-12-08) — developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → + → App IDs → App
  - Description `FunNote`, Bundle ID **Explicit** `com.stocknote`
  - Capabilities: **Push Notifications**, **Sign in with Apple**(Enable as a primary App ID) 체크
  - 개발 앱 `com.stockapp.dev` 는 로컬 빌드 때 Xcode 자동 서명이 이미 만들었다(스토어에 올리지 않음)
- [x] App Store Connect → **새 앱**(2026-12-08, SKU `FUNNOTE_IOS`): 이름 FunNote, 번들 ID `com.stocknote`, 기본 언어 한국어, SKU 임의, **카테고리 금융**, 무료 앱 약관 동의
- [ ] **EU DSA 상태** — 배포 지역을 한국만으로 하면 비거래자. EU 에도 배포하면 판매자 + 공개 연락처
- [ ] **키 발급**(U9) — 받으면 Claude 에게 알려 D2·D7 진행(값은 채팅·문서에 적지 않는다)
  - [ ] 애플 로그인: App ID 에 Sign in with Apple 켜기(완료), **Sign in with Apple 키**(.p8, Key ID, Team ID) → 서버 `.env.production` 에 `APPLE_TEAM_ID`·`APPLE_KEY_ID`·`APPLE_PRIVATE_KEY`(또는 `APPLE_PRIVATE_KEY_FILE`) — 탈퇴 철회용. Services ID 는 웹 로그인을 안 하므로 불필요
  - [ ] **APNs 키** → EAS 자격 증명(`eas credentials`)에 등록 — 푸시
  - [ ] **Google OAuth 클라이언트(Drive 백업)** — 개발 `FunNote Dev`·상용 `FunNote` 프로젝트 분리, Android·iOS 함께 → [`google-drive-oauth.md`](google-drive-oauth.md)

## 2. Claude: 코드 작업

- [x] **D2 애플 로그인** — 코드 완료(2026-12-09, dev). 실기기 확인은 3절 TestFlight
  - [x] auth 서버: `POST /api/v1/auth/social/apple/native` — 애플 JWKS 로 서명·iss·aud(`APPLE_BUNDLE_IDS`)·exp·nonce 확인, `sub` 로 사용자(`APPLE`). **이름·이메일은 요청하지 않는다**(닉네임은 '유저####'). 로그인은 키 없이 동작
  - [x] 앱: `expo-apple-authentication` 공식 버튼 — 카카오·네이버 아래 **같은 높이 56·radius**, iOS 13+ 에서만 표시
  - [x] 회원 탈퇴 때 **토큰 철회**(5.1.1(v)) — 애플 토큰을 저장하지 않는 원칙 때문에, 탈퇴 직전 애플 확인 창을 한 번 더 띄워 받은 code 로 토큰을 받아 바로 철회한다(창을 닫으면 탈퇴 안 함). **키(`APPLE_TEAM_ID`·`APPLE_KEY_ID`·`APPLE_PRIVATE_KEY`)를 서버 `.env.production` 에 넣어야 실제로 철회된다** — 없으면 철회만 생략
  - [x] 네이티브 모듈이라 **새 빌드 필요**(OTA 불가). Android 지문도 바뀐다(`3b35291` → 새 값) → 다음 개발 OTA 전 새 APK
  - [ ] 개발 앱 `com.stockapp.dev` App ID 에도 Sign in with Apple 켜기(Xcode 자동 서명이 대개 켜 준다 — 실기기 빌드 때 확인)
  - 웹 애플 로그인(Services ID)은 만들지 않는다 — 4.8 은 iOS 앱에만 적용
- [ ] **D7 iOS 설정**(`mobile/app.config.js`) — 키가 필요 없는 3개 완료(2026-12-08)
  - [x] `ios.privacyManifests` — Required Reason API(UserDefaults·FileTimestamp·SystemBootTime·DiskSpace)
  - [x] `ITSAppUsesNonExemptEncryption: false`(HTTPS 만 사용 → 수출 규정 면제, `ios.config.usesNonExemptEncryption`)
  - [x] `supportsTablet: false` — Android OTA 지문이 바뀌므로 다음 OTA 전 새 APK 필요
  - [x] iOS 스크립트 샌드박스 끄기 플러그인(Debug 실기기 빌드의 `ip.txt` 쓰기 실패 해결)
  - [x] Google 로그인 `iosUrlScheme` — `app.config.js` 가 `.env.<mode>` 의 iOS 클라이언트 ID 에서 자동 계산(2026-12-09 확인: 개발·상용 모두 `unset` 아님)
- [ ] 무음 푸시 백그라운드 모드는 **유지**(펀드 공시 알림 깨우기가 실제로 사용, R4) → 심사 메모에 목적 기재

## 3. 빌드와 테스트

- [ ] EAS iOS production 빌드(`npm run build:ios:store` → `npm run submit:ios -- <ipa>`, 로컬이라 무료 횟수 차감 없음) — 상용 설정이 빠지지 않는지 Android 와 같은 방식으로 확인(D9: 상용 주소·`com.stocknote`·production 채널)
- [ ] TestFlight 내부 테스트 → 실기기 확인
  - [ ] 카카오·네이버·**애플** 로그인, 첫 로그인 약관 동의, 탈퇴(애플 토큰 철회 포함)
  - [ ] 심사 로그인 입구(버전 7번 탭)
  - [ ] 푸시 수신(APNs), 무음 푸시로 펀드 알림
  - [ ] Drive 백업·복원
  - [ ] 정책 링크 4개(`/privacy`·`/terms`·`/support`·`/account-deletion`)
- [ ] 상용 서버 심사 계정 준비 — `REVIEW_LOGIN_EMAILS` → `seed_reviewer`([`store-release.md`](store-release.md) 1절)

## 4. App Store Connect 입력

| 항목 | 값·초안 |
|---|---|
| 스크린샷 | **iPhone 6.9인치 1320×2868** 5장 — [`../brand/store/appstore/`](../brand/store/appstore/README.md). 지금은 Android 캡처 기반 → **TestFlight 빌드로 다시 찍어 교체 권장**(2.3.3) |
| 앱 아이콘 | 빌드의 1024 아이콘을 그대로 사용(`mobile/assets/images/icon.png`, 알파 없음 확인) |
| 이름·부제 | 이름 30자, 부제 30자 — "1위·최고" 같은 순위 주장·이모지 금지 |
| 키워드 | 100바이트(쉼표 구분, 한글은 글자당 3바이트) |
| 설명 | 4000자 — 정보 제공 전용, 모의투자는 가상 자금임을 포함 |
| 지원 URL | `https://app.funnotedaily.com/support` |
| 개인정보처리방침 | `https://app.funnotedaily.com/privacy` |
| 저작권 | `2026 <판매자 이름>` |
| 개인정보 라벨(U7) | 추적 없음. 수집: 사용자 ID·닉네임(계정·앱 기능), 기기 ID(푸시), 앱 활동(게임 기록), 사용자 콘텐츠(댓글). 펀드 기록은 서버에 저장하지 않음 — [`store-release.md`](store-release.md) 3절 |
| 연령 등급 | 4+ 예상(광고·사용자 콘텐츠 있음, 모의 도박 없음) — 설문 답에 따라 달라짐 |
| 수출 규정 | 면제(표준 HTTPS 만) |
| 심사 연락처 | 이름·전화(+82)·이메일 |

## 5. 심사 메모(영어, U12)

- 심사 계정 이메일·비밀번호와 진입 방법(로그아웃 상태 My 화면 → 버전 7번 탭)
- 정보 제공 전용 · 투자 자문 아님 · 모의투자는 가상 자금, 실제 거래·결제 없음
- 비로그인으로 쓸 수 있는 범위
- 댓글 기능은 코드에 있으나 현재 꺼져 있음(신고·차단·관리자 처리 구현됨)
- 백그라운드(무음 푸시) 목적: 사용자가 등록한 펀드 공시 갱신 알림
- 문구 초안은 Claude 에게 요청

## 6. 출시 뒤

- [ ] 심사가 끝나면 심사 계정을 목록에서 빼거나 비밀번호 변경
- [ ] OTA(expo-updates)는 **버그 수정 범위로만** — 기능 추가·댓글 켜기는 새 버전 심사
- [ ] 광고 실광고(AdMob)를 붙이면 ATT·개인정보 라벨·`app-ads.txt` 다시 맞추기([`../ad_monetization_setup_guide.md`](../ad_monetization_setup_guide.md))

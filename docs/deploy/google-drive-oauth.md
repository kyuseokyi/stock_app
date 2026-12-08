# Google Drive 백업 OAuth 설정 (개발·상용 분리)

> 2026-12-08 작성. 펀드 기록 Drive 백업(`mobile/src/features/fund/google-auth.ts`)에만 쓰는 Google OAuth 설정이다.
> 앱 로그인은 카카오·네이버·애플이고, Google 계정 정보는 서버로 보내지 않는다. 끝낸 항목은 `[x]` 로 바꾼다.

## 0. 먼저 알아 둘 것

| 항목 | 내용 |
|---|---|
| 프로젝트 | **개발 `FunNote Dev`, 상용 `FunNote` 두 개**로 나눈다. Gemini 용 `Default Gemini Project` 는 쓰지 않는다(동의 화면에 프로젝트 정보가 보이고, 키 관리가 섞임) |
| 같은 프로젝트 규칙 | 한 앱의 웹·Android·iOS 클라이언트는 **같은 프로젝트**에 있어야 한다. 앱은 웹 클라이언트 ID 로 요청하고, Google 은 같은 프로젝트의 Android(패키지+SHA-1)·iOS(번들 ID) 클라이언트로 앱을 확인한다 |
| 백업 데이터 분리 | Drive 앱 전용 폴더(`appDataFolder`)는 **계정 × 프로젝트**마다 따로다. 개발 앱 백업은 상용 앱에서 보이지 않는다 |
| ⚠️ 상용 프로젝트 고정 | 상용 프로젝트를 나중에 바꾸면 기존 사용자 백업이 안 보인다. **처음 만든 상용 프로젝트를 계속 쓴다** |
| 권한 범위 | `.../auth/drive.appdata` 하나(앱 전용 숨김 폴더만). 민감하지 않은 범위라 Google 보안 평가(CASA) 없이 프로덕션 게시 가능. 로고를 올리면 브랜드 확인에 며칠 걸릴 수 있다 |
| 테스트 상태 제한 | 테스트 사용자만 로그인 가능, **7일마다 로그인 만료**. 개발은 그대로 둬도 되고, 상용은 출시 전 프로덕션 게시 |
| 값 보관 | 클라이언트 ID 는 앱에 들어가는 공개값이지만 `.env` 파일에만 넣는다(문서·채팅에 적지 않음). 클라이언트 보안 비밀(secret)은 쓰지 않는다 |

## 1. 개발 프로젝트 `FunNote Dev`

- [x] 콘솔 왼쪽 위 프로젝트 선택 → **새 프로젝트** → 이름 `FunNote Dev`
- [x] API 및 서비스 → 라이브러리 → **Google Drive API** 사용 설정
- [x] **OAuth 동의 화면**(Google Auth Platform)
  - Branding: 앱 이름 `FunNote Dev`, 지원 이메일 본인
  - Audience: **External**, 게시 상태 **테스트** 유지, 테스트 사용자에 본인 Google 계정
  - Data Access: 범위 `https://www.googleapis.com/auth/drive.appdata` 추가
- [x] **Clients**(사용자 인증 정보 → OAuth 클라이언트 ID 만들기)

  | 유형 | 패키지·번들 | SHA-1 |
  |---|---|---|
  | 웹 애플리케이션 | — (리디렉션 URI 비움) | — |
  | Android | `com.stockapp.dev` | debug 키 `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25` |
  | iOS | `com.stockapp.dev` | — |

- [x] `mobile/.env.development` 에 넣기
  - `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<웹 클라이언트 ID>`
  - `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=<iOS 클라이언트 ID>`

## 2. 상용 프로젝트 `FunNote`

- [x] 새 프로젝트 `FunNote` → **Google Drive API** 사용 설정
- [x] **OAuth 동의 화면**
  - Branding: 앱 이름 `FunNote`, 지원 이메일, 홈페이지 `https://app.funnotedaily.com`, 개인정보처리방침 `https://app.funnotedaily.com/privacy`, 서비스 약관 `https://app.funnotedaily.com/terms`, 승인 도메인 `funnotedaily.com`. 로고는 게시 뒤에 올려도 된다
  - Audience: **External**, 시험하는 동안 테스트 사용자에 본인 계정
  - Data Access: 범위 `drive.appdata` 추가
- [x] **Clients** — Play 앱 서명 키 클라이언트만 남음(첫 AAB 업로드 뒤, 아래 표 4행)

  | 유형 | 패키지·번들 | SHA-1 | 쓰는 빌드 |
  |---|---|---|---|
  | 웹 애플리케이션 | — | — | 모두 |
  | Android | `com.stocknote` | debug 키(위와 같은 값) | preview APK(`npm run build:android:preview` — Gradle 로컬 빌드가 debug 키로 서명) |
  | Android | `com.stocknote` | EAS 업로드 키 `5F:C7:F0:3B:D1:83:BD:70:3B:E0:29:CB:83:EE:94:30:D5:73:B5:02`(production 프로필, 2026-12-08 확인) | EAS 로 만든 AAB 를 직접 설치해 시험할 때 |
  | Android | `com.stocknote` | **Play 앱 서명 키** | **스토어에서 받은 앱**(실제 사용자) |
  | iOS | `com.stocknote` | — | TestFlight·App Store |

  - Android 클라이언트는 SHA-1 마다 하나씩 만든다(같은 패키지로 여러 개 가능)
  - debug 키를 두 프로젝트에 모두 등록해도 패키지가 달라 충돌하지 않는다
- [x] `mobile/.env.production` 에 넣기
  - `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<상용 웹 클라이언트 ID>`
  - `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=<상용 iOS 클라이언트 ID>`
- [ ] 출시 전 동의 화면 **프로덕션 게시**(Audience → 앱 게시)

## 3. SHA-1 찾는 법

| 키 | 방법 |
|---|---|
| debug 키 | 위 값. 다시 확인: `keytool -list -v -keystore mobile/android/app/debug.keystore -storepass android -keypass android` (prebuild 뒤) |
| EAS 업로드 키 | `cd mobile && npx eas-cli credentials -p android` → **production** 프로필 → 위쪽 `Application Identifier` 가 `com.stocknote` 인지 확인 → Keystore 의 SHA1. 개발 앱 `com.stockapp.dev` 에는 EAS 키가 없다(로컬 debug 키로 빌드) |
| Play 앱 서명 키 | Play Console → 앱 → 테스트 및 출시 → 설정 → **앱 무결성** → 앱 서명 키 인증서 SHA-1. **AAB 를 처음 올린 뒤** 생긴다 |

## 4. 값을 넣은 뒤 (Claude)

- [x] 코드: `GoogleSignin.configure` 에 `iosClientId` 전달(2026-12-08). iOS 는 값이 없으면 백업 메뉴를 숨긴다. iOS 라이브러리는 이 값(또는 Firebase `GoogleService-Info.plist`)이 없으면 "failed to determine clientID" 로 로그인 실패
- [x] `app.config.js`: iOS URL 스킴을 클라이언트 ID 에서 자동 계산(`com.googleusercontent.apps.<ID 앞부분>`). `APP_ENV` 에 맞는 `.env.<mode>(.local)` 를 직접 읽는다(Expo CLI 는 NODE_ENV 기준으로 .env 를 읽어 상용 prebuild 에 개발 값이 섞일 수 있음). 값이 없으면 `…unset`
- [ ] iOS 는 URL 스킴이 네이티브 설정이라 **새 빌드** 필요. Android 는 웹 클라이언트 ID(JS 값)만 바뀌므로 OTA 로도 반영된다

## 5. 확인

- [x] 개발 APK: 펀드 목록 → 구름 아이콘 → [연결] → 계정 선택 → 백업 성공(2026-12-08, 테스트 상태라 "확인되지 않은 앱" 경고 → 계속)
- [ ] 개발 iOS 앱: 같은 순서로 성공
- [x] preview APK(`com.stocknote`): 같은 순서로 성공(2026-12-08). 처음엔 debug SHA-1 클라이언트가 빠져 실패 — gms 로그 `W/Auth … not registered to use OAuth2.0`
- [ ] TestFlight: 같은 순서로 성공
- [ ] 스토어판(Play 내부 테스트): 성공 — 실패하면 Play 앱 서명 키 SHA-1 누락
- [ ] 같은 계정으로 개발 앱 백업이 상용 앱 복원 목록에 **안 보이는지**

## 문제 해결

| 증상 | 원인 |
|---|---|
| Android `DEVELOPER_ERROR`(코드 10), 앱 문구 "처리하지 못했어요" — `adb logcat | grep W/Auth` 에 "not registered to use OAuth2.0" | 그 빌드의 SHA-1 + 패키지 클라이언트가 없음, 또는 웹 클라이언트가 다른 프로젝트 |
| iOS "failed to determine clientID" | `iosClientId` 미전달(4절 코드 작업 전) |
| iOS 계정 선택 뒤 앱으로 안 돌아옴 | URL 스킴이 iOS 클라이언트 ID 와 다름 |
| "앱이 확인되지 않음" 경고·테스트 사용자만 됨 | 동의 화면이 테스트 상태 → 상용은 프로덕션 게시 |
| 7일 뒤 백업 연결 끊김 | 테스트 상태 토큰 만료 — 개발은 정상, 상용은 게시 |
| 백업 화면 "백업 설정이 필요해요" | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` 비어 있음 |

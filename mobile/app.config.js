/* global __dirname */ // Expo CLI 가 Node(CommonJS)로 읽는 설정 파일
// APP_ENV(빌드/실행 환경)에 따라 앱 이름·번들ID를 분리해
// 개발용/상용 앱이 한 기기에 동시 설치될 수 있게 한다.
const APP_ENV = process.env.APP_ENV ?? 'development';
const isDev = APP_ENV === 'development';

// 푸시(expo-notifications) — docs/push_notification_setup.md 5장
// projectId 는 비밀이 아닌 공개 식별자(앱 바이너리에 그대로 들어감, Expo 도 eas init 시 app.json 에 커밋)라 기본값으로 둔다.
//   env 로만 받으면 운영 빌드(.env.production·eas.json 에 없음)·expo-constants 의 빌드 중 설정 생성에서 빠져 푸시가 꺼진 채 나갔다.
// google-services.json 은 git 제외(secrets/) — 파일이 있으면 자동으로 쓴다. 둘 다 env 로 덮어쓸 수 있다.
const fs = require('fs');
const path = require('path');
const DEFAULT_EAS_PROJECT_ID = 'fc55bccf-9c18-4cf5-bb8d-b9b5373c31cb'; // @kyuseokyi/stockapp
const DEFAULT_GOOGLE_SERVICES_JSON = './secrets/google-services.json';
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID || DEFAULT_EAS_PROJECT_ID;

// OTA(EAS Update) 채널 — docs/app_update_management_spec.md 5-1.
// eas.json 의 build.<profile>.channel 은 EAS 빌드에만 적용되고, 로컬 Gradle 빌드(scripts/build-dev-apk.sh·expo run)는
// prebuild 때 이 requestHeaders 가 네이티브 설정(AndroidManifest·Expo.plist)에 들어가야 채널이 붙는다.
// 기본은 APP_ENV(development→development, 그 외→production). preview 처럼 APP_ENV=production 이지만 채널이 다른 프로필은
// EXPO_UPDATES_CHANNEL 로 덮는다 — eas.json 각 프로필의 channel 과 반드시 같은 값이어야 한다.
const UPDATES_CHANNEL = process.env.EXPO_UPDATES_CHANNEL || (isDev ? 'development' : 'production');
const GOOGLE_SERVICES_JSON =
  process.env.GOOGLE_SERVICES_JSON ||
  (fs.existsSync(path.join(__dirname, DEFAULT_GOOGLE_SERVICES_JSON)) ? DEFAULT_GOOGLE_SERVICES_JSON : undefined);

// Drive 백업 iOS URL 스킴 — iOS OAuth 클라이언트 ID 를 뒤집은 값(docs/deploy/google-drive-oauth.md).
// Expo CLI 는 .env 를 NODE_ENV 기준으로 process.env 에 넣으므로 상용 prebuild 에 개발 값이 섞일 수 있다
//   → APP_ENV 에 맞는 .env.<mode>(.local) 파일만 직접 읽는다(셸 env 보다 파일 우선 — Expo 규칙과 같음).
const GOOGLE_IOS_CLIENT_ID = (() => {
  const mode = isDev ? 'development' : 'production';
  const { env } = require('@expo/env').parseProjectEnv(__dirname, { mode, silent: true });
  return env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '';
})();
const GOOGLE_IOS_CLIENT_MATCH = /^([0-9]+-[a-z0-9]+)\.apps\.googleusercontent\.com$/.exec(GOOGLE_IOS_CLIENT_ID);
// 값이 없거나 형식이 틀리면 플러그인이 요구하는 자리만 채운다(그 빌드의 iOS Drive 백업은 '설정 필요'로 숨겨짐)
const GOOGLE_IOS_URL_SCHEME = GOOGLE_IOS_CLIENT_MATCH
  ? `com.googleusercontent.apps.${GOOGLE_IOS_CLIENT_MATCH[1]}`
  : 'com.googleusercontent.apps.unset';

export default {
  expo: {
    // 앱 표시 이름 = 브랜드 FunNote(docs/brand/logo). slug·scheme·패키지 ID 의 stockapp 은 EAS 프로젝트·딥링크·스토어 식별자라 그대로 둔다.
    name: isDev ? 'FunNote Dev' : 'FunNote',
    slug: 'stockapp',
    version: '1.0.0',
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    // 딥링크 스킴도 dev/prod 분리 — 간편 로그인 복귀(stockapp[-dev]://auth)가 같은 기기의 다른 앱으로 가지 않게
    scheme: isDev ? 'stockapp-dev' : 'stockapp',
    userInterfaceStyle: 'automatic',
    ios: {
      icon: './assets/images/icon.png', // FunNote 앱 아이콘(라벤더 바탕 + 웃는 수익률 기호)
      supportsTablet: false, // iPhone 전용(2026-12-02 결정, docs/deploy/appstore-release.md)
      config: { usesNonExemptEncryption: false }, // HTTPS(OS 표준 암호화)만 사용 → 수출 규정 면제(ITSAppUsesNonExemptEncryption)
      // Required Reason API 사유 — 앱·라이브러리가 쓰는 것을 모두 선언(UserDefaults·파일 시각·부팅 시각·디스크 용량)
      privacyManifests: {
        NSPrivacyAccessedAPITypes: [
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
          { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
        ],
      },
      // 상용 패키지·번들 ID 는 com.stocknote(com.stockapp 은 Play 에서 이미 사용 중 — docs/deploy/package-rename-stocknote.md).
      // 개발은 com.stockapp.dev 그대로(기기 데이터·Firebase·EAS 설정 유지), 스킴·slug 도 그대로.
      bundleIdentifier: isDev ? 'com.stockapp.dev' : 'com.stocknote',
      // 애플 로그인(App Store 4.8 — 카카오·네이버와 함께 필수) entitlement. 네이티브 변경 → 새 빌드 필요(OTA 불가)
      usesAppleSignIn: true,
    },
    android: {
      package: isDev ? 'com.stockapp.dev' : 'com.stocknote',
      adaptiveIcon: {
        backgroundColor: '#F7F5FF',
        foregroundImage: './assets/images/android-icon-foreground.png',
        backgroundImage: './assets/images/android-icon-background.png',
        monochromeImage: './assets/images/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
      // 앱 삭제 후 재설치 때 Google 자동 백업이 펀드 파일(캐시·기록)·설정을 되살리지 않게(2026-10-23 계정별 저장 설계 '앱 삭제').
      //   expo-secure-store 플러그인이 넣는 fullBackupContent·dataExtractionRules 는 그대로 남지만 충돌하지 않는다
      //   (백업 자체가 꺼지면 규칙은 클라우드 백업에 쓰이지 않음). 네이티브 변경 → 새 APK 필요(OTA 불가).
      allowBackup: false,
      // Expo 템플릿이 넣지만 앱이 쓰지 않는 권한 — Play 민감 권한 심사 대상이라 뺀다(docs/deploy/store-release.md D6).
      //   네이티브 변경 → 새 APK/AAB 필요(OTA 불가).
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ],
      ...(GOOGLE_SERVICES_JSON ? { googleServicesFile: GOOGLE_SERVICES_JSON } : {}),
    },
    // OTA: 확인·다운로드 시점은 앱 코드(src/features/app-update)가 정한다 — 서버 정책(점검·스토어 강제면 OTA 생략,
    //   SILENT/OPTIONAL/MANDATORY)을 먼저 받은 뒤 check→fetch 하므로 네이티브 자동 확인은 끈다('NEVER').
    //   ON_LOAD_* 로 두면 정책과 무관하게 기동 시 네이티브가 먼저 내려받아(다음 실행 적용) 점검·강제 업데이트 중에도 번들이 바뀐다.
    // fallbackToCacheTimeout 0: 기동 때 새 번들을 기다리지 않고 내장/캐시 번들로 바로 뜬다.
    updates: {
      url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
      checkAutomatically: 'NEVER',
      fallbackToCacheTimeout: 0,
      requestHeaders: { 'expo-channel-name': UPDATES_CHANNEL },
    },
    // 네이티브 구성(라이브러리·플러그인·권한 등)의 지문 — 바뀌면 runtimeVersion 이 달라져 옛 바이너리는 새 OTA 를 받지 않는다(크래시 방지).
    //   즉 네이티브가 바뀐 변경은 OTA 가 아니라 새 빌드(스토어/APK)로 배포해야 한다.
    runtimeVersion: { policy: 'fingerprint' },
    web: {
      output: 'static',
      favicon: './assets/images/favicon.png',
    },
    plugins: [
      'expo-router',
      [
        'expo-splash-screen',
        {
          backgroundColor: '#F7F5FF',
          image: './assets/images/splash-icon.png',
          imageWidth: 120,
          dark: { backgroundColor: '#1A1826', image: './assets/images/splash-icon-dark.png' },
        },
      ],
      'react-native-edge-to-edge',
      'expo-secure-store',
      [
        'expo-notifications',
        {
          enableBackgroundRemoteNotifications: true, // 무음 push 로 앱 깨우기(iOS remote-notification)
          // Android 상태 표시줄·알림 아이콘: 흰색+투명만(색은 OS 가 무시하고 모양만 씀), 강조색은 브랜드 블루 — docs/brand/logo
          icon: './assets/images/notification-icon.png',
          color: '#5B7BE9',
        },
      ],
      'expo-background-task', // 정기 백그라운드 기록(Android WorkManager · iOS BGTaskScheduler)
      ['./plugins/with-apk-name', { env: APP_ENV }], // APK 이름 stockapp-<dev|prod>-<브랜치>-<일시>.apk(build.gradle outputFileName)
      './plugins/with-ios-script-sandbox-off', // iOS Debug 실기기 빌드의 ip.txt 쓰기 막힘 방지(ENABLE_USER_SCRIPT_SANDBOXING=NO)
      // Drive 백업 Google 로그인 — iOS 는 클라이언트 ID 에서 계산한 URL 스킴으로 로그인 결과를 돌려받는다
      ['@react-native-google-signin/google-signin', { iosUrlScheme: GOOGLE_IOS_URL_SCHEME }],
      'expo-apple-authentication', // iOS 애플 로그인 시트(src/features/auth/apple.ts)
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
    extra: {
      appEnv: APP_ENV,
      ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
    },
  },
};

#!/usr/bin/env bash
# iOS IPA 를 이 Mac 에서 xcodebuild 로 직접 빌드 — Android 의 Gradle 스크립트 3종과 짝.
#
#   모드      앱(번들 ID)                    서버 env                 OTA 채널     내보내기(서명)          Android 짝
#   dev      FunNote Dev(com.stockapp.dev)  개발(.env.development*)  development  debugging(등록 기기)   build-dev-apk.sh
#   preview  FunNote(com.stocknote)         상용(.env.production)    preview      debugging(등록 기기)   build-preview-apk.sh
#   store    FunNote(com.stocknote)         상용(.env.production)    production   app-store-connect      build-store-aab-local.sh
#
# 왜 eas build --local 이 아닌가: eas 는 저장소를 임시 폴더에 복사·npm ci·pod install 을 새로 해서 느리고 디스크를 많이 쓴다.
#   여기서는 작업 폴더의 ios/ 를 모드에 맞게 prebuild 해서 이미 받은 node_modules·Pods 를 그대로 쓴다.
#   (eas 로 만드는 스토어 IPA 는 build-store-ios.sh — EAS 가 인증서를 관리)
# 왜 dev 에서 env 를 옮기나(build-dev-apk.sh 와 같다): Release 번들은 Expo 가 NODE_ENV=production 으로 고정해 .env.production* 만 읽는다.
#   → 빌드 동안만 개발 env 를 .env.production.local 로 옮기고 끝나면 지운다. localhost 주소면 다른 기기에서 접속 불가라 멈춘다.
#
# 준비(한 번):
#   1) Xcode > Settings > Accounts 에 Apple 개발자 계정 로그인(자동 서명이 인증서·프로파일을 만든다)
#   2) export APPLE_TEAM_ID=<10자리 Team ID>   (~/.zshrc 등. developer.apple.com > Membership 에서 확인)
#   3) dev·preview 를 설치할 iPhone 은 개발자 계정에 등록돼 있어야 한다 — 빌드할 때 연결해 두면 스크립트가 자동 등록
#      (iPhone 의 설정 > 개인정보 보호 및 보안 > 개발자 모드 켜기, 이 Mac 신뢰)
#
# 사용: npm run build:ios:devipa | build:ios:preview | build:ios:ipa
# 결과: build/ios/stockapp-<dev|prod>-<모드>-<YYYYMMDD-HHmm>.ipa      (store 는 build/store/)
# 설치(dev·preview): xcrun devicectl list devices → xcrun devicectl device install app --device <ID> <ipa>
# 제출(store): npm run submit:ios -- <ipa>
# ⚠ ios/ 를 모드에 맞게 다시 prebuild(--clean)한다 — Xcode 로 열어 둔 ios/ 는 닫고 실행. 끝나면 ios/ 는 그 모드 상태.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-}"
TAG="ios-$MODE"
fail() { echo "[$TAG] ✗ $*" >&2; exit 1; }
LOCALHOST_URL='^EXPO_PUBLIC_[A-Z_]*_URL=https?://(localhost|127\.0\.0\.1|10\.0\.2\.2)([:/]|$)'
TMP_ENV=.env.production.local

case "$MODE" in
  dev)     APP_ENV=development; CHANNEL=development; BID=com.stockapp.dev; METHOD=debugging;         OUTDIR=build/ios;   KIND=dev ;;
  preview) APP_ENV=production;  CHANNEL=preview;     BID=com.stocknote;    METHOD=debugging;         OUTDIR=build/ios;   KIND=prod ;;
  store)   APP_ENV=production;  CHANNEL=production;  BID=com.stocknote;    METHOD=app-store-connect; OUTDIR=build/store; KIND=prod ;;
  *) echo "사용: $0 dev|preview|store" >&2; exit 2 ;;
esac

[ "$(uname)" = "Darwin" ] || fail "macOS(Xcode)에서만 됩니다"
command -v xcodebuild >/dev/null 2>&1 || fail "xcodebuild 없음 — Xcode 설치·xcode-select 확인"
[ -n "${APPLE_TEAM_ID:-}" ] || fail "APPLE_TEAM_ID 가 비어 있음 — 스크립트 맨 위 '준비' 2) 참고"
[[ "$APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]] || fail "APPLE_TEAM_ID 형식이 아님(영대문자·숫자 10자리)"
[ ! -e "$TMP_ENV" ] || fail "$TMP_ENV 가 이미 있음 — 직접 만든 파일이면 옮긴 뒤 다시(덮어쓰지 않음, 상용이면 주소를 덮어씀)"

CHK=""
cleanup() { [ "$MODE" = dev ] && rm -f "$TMP_ENV"; [ -z "$CHK" ] || rm -rf "$CHK"; }
trap cleanup EXIT

# ---- env 준비(값은 출력하지 않고 키 이름만) ----
if [ "$MODE" = dev ]; then
  [ -f .env.development ] || fail ".env.development 없음"
  SOURCES=(.env.development); [ -f .env.development.local ] && SOURCES=(.env.development.local .env.development)
  # 먼저 나온 키가 이긴다: APP_ENV 고정 → .local → 기본
  { echo "EXPO_PUBLIC_APP_ENV=development"; cat "${SOURCES[@]}"; } | awk -F= '/^[A-Z_][A-Z0-9_]*=/ && !seen[$1]++' > "$TMP_ENV"
  if grep -qE "$LOCALHOST_URL" "$TMP_ENV"; then
    echo "[$TAG] ✗ 아래 주소가 localhost 라 폰에서 접속할 수 없습니다 — .env.development.local 에 개발 서버 주소를 넣으세요:" >&2
    grep -E "$LOCALHOST_URL" "$TMP_ENV" | cut -d= -f1 | sed 's/^/  - /' >&2; exit 1
  fi
  ENV_FILE=$TMP_ENV
else
  ENV_FILE=.env.production
  [ -f "$ENV_FILE" ] || fail "$ENV_FILE 없음"
  BAD=$(grep -E '^EXPO_PUBLIC_[A-Z_]*_URL=' "$ENV_FILE" | grep -vE '=https://[a-z0-9.-]*funnotedaily\.com' | cut -d= -f1 || true)
  [ -z "$BAD" ] || fail "$ENV_FILE 의 주소가 상용(https://*.funnotedaily.com)이 아님: $BAD"
fi
echo "[$TAG] 적용 키: $(grep -oE '^[A-Z_][A-Z0-9_]*' "$ENV_FILE" | tr '\n' ' ')"

# ---- 빌드 번호(store 만): EAS 서버 값 + 1 (IOS_BUILD_NUMBER 로 직접 지정 가능) ----
if command -v eas >/dev/null 2>&1; then EAS=(eas); else EAS=(npx --yes eas-cli); fi
BN=""
if [ "$MODE" = store ]; then
  if [ -n "${IOS_BUILD_NUMBER:-}" ]; then BN="$IOS_BUILD_NUMBER"; else
    REMOTE=$("${EAS[@]}" build:version:get -p ios -e production --json 2>/dev/null | grep -oE '"buildNumber"[^0-9]*[0-9]+' | grep -oE '[0-9]+$' || true)
    [ -n "$REMOTE" ] || fail "EAS 서버 buildNumber 를 읽지 못함 — IOS_BUILD_NUMBER=<번호> 로 지정해 다시"
    BN=$((REMOTE + 1))
  fi
  [[ "$BN" =~ ^[0-9]+$ ]] || fail "빌드 번호가 숫자가 아님: $BN"
  echo "[$TAG] 빌드 번호: $BN"
fi

# ---- prebuild(모드에 맞는 번들 ID·OTA 채널) ----
export APP_ENV EXPO_UPDATES_CHANNEL="$CHANNEL"
npx expo prebuild --platform ios --clean
WS=$(ls -d ios/*.xcworkspace 2>/dev/null | head -1 || true)
[ -n "$WS" ] || fail "ios/*.xcworkspace 를 찾지 못함"
NAME=$(basename "$WS" .xcworkspace)
grep -q "PRODUCT_BUNDLE_IDENTIFIER = $BID;" "ios/$NAME.xcodeproj/project.pbxproj" || fail "prebuild 결과 번들 ID 가 $BID 가 아님"
[ -z "$BN" ] || /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BN" "ios/$NAME/Info.plist"

# ---- archive → export ----
STAMP=$(date '+%Y%m%d-%H%M')
WORK="build/ios/work-$MODE"; rm -rf "$WORK"; mkdir -p "$WORK" "$OUTDIR"
cat > "$WORK/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>$METHOD</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
echo "[$TAG] Xcode: $(xcodebuild -version | head -1) ($(xcode-select -p))"

# ---- 기기 등록(dev·preview): 개발 프로파일에 든 기기에만 설치된다(안 들면 설치 시 0xe8008012) ----
#   IOS_DEVICE_UDID=<UDID> 로 지정하거나, 없으면 USB·Wi-Fi 로 연결된 첫 iPhone 을 찾는다. 그 기기를 archive 대상으로 삼아
#   -allowProvisioningDeviceRegistration 으로 계정에 등록하고 프로파일에 넣는다(이미 등록돼 있으면 그대로). IOS_DEVICE_UDID=none 이면 건너뜀.
DEST='generic/platform=iOS'; REG=(); DEV_ID=""
if [ "$MODE" != store ] && [ "${IOS_DEVICE_UDID:-}" != none ]; then
  UDID="${IOS_DEVICE_UDID:-}"
  if [ -z "$UDID" ]; then
    J=$(mktemp)
    if xcrun devicectl list devices --json-output "$J" >/dev/null 2>&1; then
      read -r UDID DEV_ID < <(python3 - "$J" <<'PY'
import json, sys
for x in json.load(open(sys.argv[1]))["result"]["devices"]:
    h, c = x.get("hardwareProperties", {}), x.get("connectionProperties", {})
    if h.get("platform") == "iOS" and c.get("tunnelState") == "connected" and h.get("udid"):
        print(h["udid"], x.get("identifier", "")); break
PY
) || true
    fi
    rm -f "$J"
  fi
  if [ -n "$UDID" ]; then
    DEST="id=$UDID"; REG=(-allowProvisioningDeviceRegistration)
    echo "[$TAG] 기기 등록·프로파일 포함: $UDID"
  else
    echo "[$TAG] ⚠ 연결된 iPhone 이 없어 기기 등록을 건너뜀 — 이미 등록된 기기에만 설치된다(연결 후 다시 또는 IOS_DEVICE_UDID 지정)"
  fi
fi

# env 파일을 xcodebuild 환경으로도 넘긴다 — 번들 단계·expo-constants 의 app.config.js 평가가 같은 값을 보게(Android 스크립트와 같다)
(set -a; . "./$ENV_FILE"; set +a
 xcodebuild -quiet -workspace "$WS" -scheme "$NAME" -configuration Release -destination "$DEST" \
   -archivePath "$WORK/$NAME.xcarchive" -allowProvisioningUpdates ${REG[@]+"${REG[@]}"} \
   DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic archive)
xcodebuild -quiet -exportArchive -archivePath "$WORK/$NAME.xcarchive" -exportPath "$WORK/export" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -allowProvisioningUpdates
SRC=$(ls "$WORK"/export/*.ipa 2>/dev/null | head -1 || true)
[ -n "$SRC" ] || fail "IPA 를 찾지 못함($WORK/export)"

# ---- 결과 검사: 번들 ID·푸시용 projectId ----
CHK=$(mktemp -d)
unzip -q -o "$SRC" 'Payload/*.app/Info.plist' 'Payload/*.app/EXConstants.bundle/app.config' -d "$CHK" 2>/dev/null || true
PLIST=$(ls "$CHK"/Payload/*.app/Info.plist 2>/dev/null | head -1 || true)
[ -n "$PLIST" ] || fail "IPA 에서 Info.plist 를 꺼내지 못함"
GOT=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST")
[ "$GOT" = "$BID" ] || fail "IPA 번들 ID 가 $BID 가 아님: $GOT"
CFG=$(ls "$CHK"/Payload/*.app/EXConstants.bundle/app.config 2>/dev/null | head -1 || true)
if [ -n "$CFG" ]; then grep -q '"projectId"' "$CFG" || fail "앱 설정에 projectId 없음 — 푸시가 꺼진 앱"
else echo "[$TAG] ⚠ EXConstants.bundle/app.config 를 찾지 못해 projectId 검사를 건너뜀"; fi
VER=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$PLIST")
BNO=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$PLIST")

OUT="$OUTDIR/stockapp-$KIND-$MODE-$STAMP.ipa"
cp "$SRC" "$OUT"
echo "[$TAG] ✓ $OUT  ($GOT $VER ($BNO), OTA 채널 $CHANNEL)"

if [ "$MODE" = store ]; then
  echo "[$TAG] EAS 서버 buildNumber 를 $BN 으로 맞춥니다(다음 EAS 빌드와 번호가 겹치지 않게)."
  if [ -t 0 ]; then
    echo "[$TAG]   입력 창이 뜨면 $BN 을 입력하세요."
    "${EAS[@]}" build:version:set -p ios -e production || echo "[$TAG] ⚠ 실패 — 직접 실행: npx eas-cli build:version:set -p ios -e production → $BN" >&2
  else
    echo "[$TAG] ⚠ 터미널이 아니라 입력 창을 띄울 수 없음 — 직접 실행: npx eas-cli build:version:set -p ios -e production → $BN" >&2
  fi
  echo "[$TAG] 다음: npm run submit:ios -- $OUT"
else
  echo "[$TAG] 설치: xcrun devicectl device install app --device ${DEV_ID:-<ID: xcrun devicectl list devices>} $OUT"
fi

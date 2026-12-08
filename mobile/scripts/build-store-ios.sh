#!/usr/bin/env bash
# 스토어 제출용 iOS IPA(상용 com.stocknote, EAS production 프로필) — eas build --local + 결과 검사.
#
# build-store-android.sh 와 같은 이유(docs/deploy/store-release.md D9): eas build 는 저장소를 묶어 따로 빌드하므로
#   저장소 루트 .easignore 가 mobile/.env.production 을 예외로 넣어야 상용 주소가 실린다. 그 전제를 확인하고,
#   빌드 뒤 IPA 를 열어 번들 ID 가 com.stocknote 인지 본다. 하나라도 틀리면 실패(업로드 금지).
# 서명: 인증서·프로비저닝 프로파일은 EAS 가 관리한다(처음 한 번 Apple 계정 로그인 — 터미널에서 실행).
# 빌드 번호: eas.json production 의 autoIncrement + appVersionSource remote 로 EAS 서버가 올린다.
#
# 사용: npm run build:ios:store
# 결과: build/store/stockapp-prod-ios-<YYYYMMDD-HHmm>.ipa   (build/ 는 git·EAS 묶음 제외)
# 다음: npm run submit:ios -- <결과 .ipa>   → App Store Connect(TestFlight)
set -euo pipefail
cd "$(dirname "$0")/.."

TAG=ios-store
fail() { echo "[$TAG] ✗ $*" >&2; exit 1; }
[ "$(uname)" = "Darwin" ] || fail "iOS 빌드는 macOS(Xcode)에서만 됩니다"
command -v xcodebuild >/dev/null 2>&1 || fail "xcodebuild 없음 — Xcode 설치·xcode-select 확인"
[ -f ../.easignore ] || fail "저장소 루트 .easignore 가 없음 — 상용 설정이 빌드 묶음에서 빠진다"
[ -f .env.production ] || fail "mobile/.env.production 이 없음"
# 상용 주소가 아니면 멈춘다(값은 출력하지 않고 키 이름만)
BAD=$(grep -E '^EXPO_PUBLIC_[A-Z_]*_URL=' .env.production | grep -vE '=https://[a-z0-9.-]*funnotedaily\.com' | cut -d= -f1 || true)
[ -z "$BAD" ] || fail ".env.production 의 주소가 상용(https://*.funnotedaily.com)이 아님: $BAD"

if command -v eas >/dev/null 2>&1; then EAS=(eas); else EAS=(npx --yes eas-cli); fi
echo "[$TAG] Xcode: $(xcodebuild -version | head -1) ($(xcode-select -p))"
mkdir -p build/store
OUT="build/store/stockapp-prod-ios-$(date '+%Y%m%d-%H%M').ipa"
"${EAS[@]}" build --platform ios --profile production --local --output "$OUT"
[ -f "$OUT" ] || fail "IPA 를 찾지 못함: $OUT"

# IPA(zip) 안의 Info.plist 로 번들 ID 확인
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
unzip -q -o "$OUT" 'Payload/*.app/Info.plist' -d "$TMP" || fail "IPA 에서 Info.plist 를 꺼내지 못함"
PLIST=$(ls "$TMP"/Payload/*.app/Info.plist | head -1)
BID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$PLIST")
[ "$BID" = "com.stocknote" ] || fail "번들 ID 가 com.stocknote 가 아님: $BID"
VER=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$PLIST")
BN=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$PLIST")
echo "[$TAG] ✓ $OUT  ($BID $VER ($BN))"
echo "[$TAG] 다음: npm run submit:ios -- $OUT"

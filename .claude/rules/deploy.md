# 배포 규칙

절차 문서: `docs/deploy/` (무중단 배포는 `docs/deploy/single-node-swarm.md`)

## 무엇을 배포하나
- "배포해줘"·"개발만 배포" = **개발 서버만**: dev·main push + `deploy/YYYY-MM-DD-N` 태그, 앱 변경이 있으면 `npm run ota:dev`.
- `release/vX.Y.Z` 태그(상용 자동 배포)는 사용자가 **"상용 배포"** 라고 말할 때만 단다. env 만 바꾼 상용 재배포도 같은 커밋에 새 release 태그를 단다.
- "상용 OTA" = `npm run ota:preview` (preview 채널 — 기기의 상용 테스트 앱이 받는 채널). production 채널은 스토어 출시 전이라 받는 앱이 없다.

## 배포 전 점검
- `origin/main` 과 보낼 커밋의 양방향 차이를 본다(남이 먼저 올린 커밋이 있으면 멈추고 확인).
- 보낼 변경에 env·비밀 파일이 없는지, 추가된 줄에 IP·호스트·계정이 없는지 본다. **저장소는 공개다.**
- 서버 env 원본은 각 서버 호스트에 있고 배포 때 복사된다. env 값은 출력하지 않는다.
- 서버 env 는 `docker --env-file` 로 읽히므로 값은 **한 줄, 따옴표 없이** 쓴다(여러 줄 키는 줄바꿈을 `\n` 두 글자로).

## 서버 쪽
- 서버는 단일 노드 Docker Swarm(start-first)이다. celery_beat·game_ws 는 중복 실행 금지라 stop-first.
- Actions 러너 작업 폴더에서 `git pull` 하지 않는다.
- 클라이언트 재시도는 조회(GET·GraphQL query)만. 주문·보상 같은 쓰기는 중복 위험이라 재시도하지 않는다.

## 앱 빌드·OTA 함정
- `eas build`(로컬 포함)는 `.gitignore` 규칙대로 파일을 복사해 `.env.production`·`secrets/` 가 빠진다. 상용 테스트 APK 는 `npm run build:android:preview`.
- `eas update --environment` 는 `.env` 를 무시한다 → 반드시 `scripts/publish-ota.sh`(`npm run ota:*`)로 발행한다.
- `.env.*` 의 BLOG/AUTH 주소는 도메인까지만 쓴다(코드가 `/api/v1` 를 붙인다).
- APK 는 **메인 폴더에서** 빌드한다(worktree 의 심볼릭 링크로 빌드하면 지문이 달라져 OTA 를 못 받는다).
- Play 스토어 제출: `npm run build:android:prod`(EAS 키로 서명, versionCode 자동 증가) → `APP_ENV=production npx eas-cli submit -p android --profile production --path <aab> --non-interactive`(기본 트랙 internal). `APP_ENV` 를 빼면 개발 앱(`com.stockapp.dev`) 자격 증명을 찾는다. 제출 설정을 위해 `eas.json` 을 고치지 않는다(지문이 바뀌어 이미 낸 스토어 앱이 OTA 를 못 받는다). 스토어 앱의 OTA 채널은 production(`npm run ota:prod`).
- 네이티브 모듈을 추가하면 지문(runtime version)이 바뀐다 → 새 APK 를 깔아야 OTA 를 받는다. 설치 전 `unzip -p <apk> assets/fingerprint` 를 `eas update:list` 의 runtimeVersion 과 대조한다(OTA 쪽 값만 보고 "일치"라 하지 않는다).

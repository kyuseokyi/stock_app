# 시장 데이터 독립 웹(`market_web`) 분리 — 확정 설계

- 작성일: 2026-12-01
- 기준 명세: `docs/market_web_separation_spec_and_plan.md` (이하 "명세")
- 이 문서는 명세를 코드와 대조해 **그대로 따르는 부분**, **보완·변경한 부분**, **브레인스토밍에서 확정한 결정**만 적는다. 세부 파일 목록·마이그레이션 코드·배포 파일 목록은 명세를 따른다.

## 1. 확정 결정

| 항목 | 결정 |
|---|---|
| 구현 방식 | **A. 목록 복사 + 타입 검사로 의존 채우기.** 명세 4-1의 파일 목록을 복사한 뒤 `tsc`가 "모듈을 찾을 수 없음"으로 알려 주는 import만 추가로 가져온다. admin_web 통째 복사(B), npm workspaces 공용 패키지(C)는 쓰지 않는다. |
| CLAUDE.md 8번 규칙 | market_web 기준으로 갱신한다. "모든 스크리너 기능은 `market_web` 사이드바에 상시 노출하고, `admin_web` 사이드바에는 '시장 분석 웹 ↗' 링크를 둔다." |
| admin_web 복사본 | **동결.** 지우지 않고 롤백용으로만 보존한다. 이후 수정은 market_web에서만 한다. 상용이 안정되면 사용자 요청을 받아 삭제한다. |
| 범위 밖 | 기술적 전략 화면(`/tech-strategy`), admin_web 복사본 삭제, 모바일·web_client 변경 |

## 2. 코드 대조 결과 (명세 전제 확인)

- alembic 단일 head = `5ee4ded7e917` — 명세 3-1과 일치. 새 마이그레이션은 이 다음에 붙인다.
- `SESSION_PLATFORMS = ("web", "app", "admin")` — 여기에 `market`을 더한다.
- `/login` 라우터가 `issue_login_token(db, redis, user, "admin")`으로 플랫폼을 **하드코딩**하고 있다(`backend/apps/auth/routers/auth.py` 67행 부근). → 3절 확인 1.
- `refresh_tokens`는 앱(APP_PLATFORM) 전용이다. 관리자·시장 웹은 갱신 토큰을 쓰지 않는다. → 갱신 쪽은 고치지 않는다.
- 포트 3002는 비어 있다. admin_web은 React 18 · Vite 5 · Tailwind 4.3.5 — market_web도 같은 버전을 쓴다.
- 이관 규모 약 6,500줄(leaders 2,142 · components/market 1,343 · aiLab 946 · ui 863 등).
- 블로그·게임 화면(ChartSnapshotModal, QuizChartPreview)은 시장 코드를 import하지 않는다. 시장 코드 밖에서 시장 API를 쓰는 곳은 `api/maScreener.ts`, `api/finder.ts`뿐이다 — admin_web에서 지우지 않으므로 영향 없음.
- `navPermissions.ts`의 `NAV_PERMS`에 `/market/*` 10개가 있다.

## 3. 백엔드 (명세 3절 + 보완)

명세 3-1~3-3을 그대로 따른다: `user_sessions` 플랫폼 CHECK 제약에 `market` 추가 마이그레이션, `SESSION_PLATFORMS`에 `market` 추가, `LoginRequest.platform: Literal["admin","market"] = "admin"`, CORS 오리진에 `market.haezean.com`(개발)·상용 도메인 추가.

- **확인 1:** 현재 `/login`은 `"admin"`을 고정으로 넘긴다. 명세 3-2대로 `payload.platform`으로 바꾸는 것이 핵심 변경이다. 기본값이 `admin`이므로 기존 admin_web 요청(필드 없음)은 그대로 동작한다.
- **보완:** 갱신 토큰 흐름(앱 전용)은 건드리지 않는다.
- **이유:** 단일 세션 정책 때문에 두 웹이 같은 `admin` 플랫폼을 쓰면 한쪽 로그인 시 다른 쪽이 `SESSION_REPLACED`로 끊긴다. 플랫폼을 나누면 두 웹에 동시에 로그인할 수 있다.
- **테스트:** 플랫폼 미지정 → admin 세션, `market` 지정 → market 세션, admin·market 동시 유효, 허용 안 된 값 → 422, 권한 없는 사용자 거부.
- API 형식이 바뀌므로 `api-contract-reviewer`에 이번에 고친 파일만 넘겨 검토한다.

## 4. market_web (명세 4절 + 방식 A)

- 명세 4-1의 디렉터리·설정 파일, 4-2 의존성, 4-3 환경변수 fail-fast, 4-4 로그인·권한 가드를 따른다. 로그인 요청은 `platform: "market"`을 보낸다.
- 이관 절차: 명세 목록 복사 → `tsc --noEmit` → 빠진 모듈만 추가 → 통과할 때까지 반복. 쓰지 않는 의존성은 `package.json`에 넣지 않는다.
- 오늘 반영된 AI 종목 분석 간소화(기본적 분석 모드, 일괄 분석 결과 칸)가 그대로 따라온다.
- admin_web에 있던 시장 화면 테스트도 함께 옮겨 market_web에서 통과시킨다.
- 내부 링크는 명세 2-2 경로 호환 규칙을 따른다.

## 5. admin_web (명세 2-3 + 동결)

- 사이드바에서 시장 메뉴 9개를 숨기고 '시장 분석 웹 ↗' 외부 링크를 단다. 명세 2-3대로 `VITE_MARKET_WEB_URL`이 있고 `SCREENER_VIEW` 또는 `DATA_PIPELINE` 권한이 있을 때만 보이며, 새 탭(`noopener noreferrer`)으로 연다.
- 첫 화면을 고르는 `firstAllowedPath`가 숨긴 경로를 건너뛰도록 고친다(시장 권한만 있는 관리자가 숨은 화면으로 떨어지지 않게).
- 라우트·페이지 코드는 지우지 않는다(Zero Deletion). 주소를 직접 입력하면 계속 열린다 — 롤백 경로.
- 동결 표시: 시장 페이지 9개와 그 페이지만 쓰는 하위 폴더 파일 머리에 다음 주석을 넣는다.
  `// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.`
- CLAUDE.md 8번 규칙을 1절 결정대로 고친다.

## 6. 배포 (명세 5절)

- 명세 5-2 목록(compose, `deploy/swarm/{single-node.yml, deploy.sh, cutover.sh, rollback-to-compose.sh}`, `.github/workflows/{deploy-web,deploy-prod,deploy-server}.yml`, README)을 따른다. 포트 3002. 배포 순서는 백엔드(마이그레이션·auth·stock·CORS) 먼저, market_web 나중이다(명세 7절).
- **순서상 제약:** 개발 서버 Cloudflare 설정(`market.haezean.com` → 3002)은 사용자가 한다. 첫 배포 뒤 이 설정이 끝날 때까지 market_web은 도메인으로 접속되지 않는다. admin_web 직접 주소 접근은 유지되므로 공백 기간에도 시장 화면은 쓸 수 있다.
- **상용:** 서버 `.env.production`의 `CORS_ORIGINS`에 상용 market 도메인을 추가하고 Cloudflare를 설정한 **다음에** "상용 배포"를 한다. 실제 env 파일은 Claude가 고치지 않는다 — 운영자 작업 목록(명세 5-3)에 적는다.

## 7. 검증

| 단계 | 검증 |
|---|---|
| 백엔드 | `pytest`(인증·세션 테스트), `ruff`, `alembic heads` 단일 head 확인(로컬 `upgrade`는 하지 않음) |
| market_web | `tsc`, `vitest`, `vite build`(가짜 env 값으로 빌드만 확인) |
| admin_web | `tsc`, `vitest`, `vite build` — 사이드바·`firstAllowedPath` 테스트 포함 |
| 실서버 | 두 웹 동시 로그인은 개발 서버 배포 뒤 사용자에게 확인을 부탁한다(로컬에는 개발 DB가 없음). |

## 8. 작업 단위 (브랜치)

1. `feature/market-session-platform` — 백엔드 3절
2. `feature/market-web-app` — market_web 4절
3. `feature/admin-web-market-link` — admin_web 5절 + CLAUDE.md
4. `feature/market-web-deploy` — 배포 6절 + README

각 단위를 dev에 `--no-ff`로 머지한다. 배포는 사용자가 요청할 때 한다.

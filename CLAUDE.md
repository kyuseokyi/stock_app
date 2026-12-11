# Stock App Monorepo (Claude Code Instructions)

> 🇰🇷 **[최우선 규칙] 사용자에게 보이는 모든 글은 반드시 한국어로 쓴다.** 최종 답변뿐 아니라 도구 호출 사이의 한 줄 진행 안내,
> 확인 요청, 표·요약, 커밋 메시지 본문까지 전부 한국어. 영어는 코드 식별자·명령어·파일 경로·고유 명사만 원문 그대로 둔다.
> (사용자가 영어로 나오는 응답을 여러 차례 지적함 — 예외 없음)
> 화면에 그대로 보이는 도구 요청도 한국어로: 웹 조회(WebFetch) 질문, 하위 에이전트 지시·보고 요청, 생각 과정 메모.
> 출처 표기는 "Sources:" 가 아니라 "출처:". 영어 문서를 인용할 때는 한국어로 옮겨 설명한다.

이 파일은 Claude Code CLI 환경이 이 프로젝트에서 동작할 때 기본적으로 숙지해야 하는 지시문서입니다. 프로젝트 구조와 주요 실행 명령어, 개발 규칙을 담고 있습니다.

## 📌 Project Overview
본 프로젝트는 **한국투자증권 API** 기반의 주식 시계열 데이터 파이프라인, 모바일 큐레이션 앱, 그리고 관리자 웹페이지를 포함하는 풀스택 주식 애플리케이션 모노레포입니다.

## 📈 KIS 데이터 수집 규칙 (필수 준수)
1. **국내 시세는 `UN`(통합) 우선 → 빈 응답이면 `J`(KRX) 폴백** — `FID_COND_MRKT_DIV_CODE`.
   - `J`=KRX 단독, `NX`=넥스트레이드(NXT) 단독, `UN`=KRX+NXT 통합(거래량=합산).
   - 넥스트레이드(2025-03 출범) 이후 **한투 MTS 차트는 UN 통합 시세**를 표시하므로 `J`로 수집하면 OHLC·거래량이 MTS와 달라진다(검증: 005930 2026-08-05 J C246000/V22.5M vs UN C242000/V43.3M=MTS 일치).
   - ⚠️ **단 NXT 미상장 종목은 UN 조회 시 빈 응답**(예: 293490 UN 0행 / J 13행). 따라서 **UN 먼저, 비면 J 폴백**해야 전종목이 빠짐없이 MTS와 일치한다. → `apps/collector/kis/fetcher.py`
   - 신규 시세 엔드포인트(현재가/스크리너/차트 등) 추가 시에도 이 UN→J 폴백 규칙 적용.
   - 실시간(WS) 체결은 H0UNCNT0(통합), NXT 미상장 종목은 H0STCNT0 — `apps/collector/game_ws/tr_select.py`.
2. **수정주가**: `FID_ORG_ADJ_PRC='0'`. 단 KIS 수정주가는 액면분할/병합만 반영, **배당 미반영**(수정=원주가 동일). 배당 수정주가는 별개 이슈.
3. **전종목 마스터**: KIS 시세 API는 전종목 목록을 주지 않는다. KRX `.mst`(코드 마스터) 다운로드/파싱으로 확보하며, KIS가 매일 갱신하므로 **매 수집마다 재로드**해야 신규상장/상장폐지가 반영된다. `apps/collector/stock_master.py`(`STOCK_MASTER_SOURCE=mst|fallback|auto`).
4. **멱등 적재**: ClickHouse `daily_prices`는 `ReplacingMergeTree(ingested_at)`. 조회는 항상 `FINAL`. 겹침 재수집해도 FINAL 기준 날짜당 1행.

## 📂 Directory Structure & Tech Stack
*   `backend/`: Python FastAPI (API Server), Strawberry (GraphQL), Celery. PostgreSQL & ClickHouse 사용. (`uv`)
*   `mobile/`: React Native (Expo). 주식 차트(`react-native-echarts`) 및 GraphQL(`graphql-request`).
*   `admin_web/`, `web_client/`: React (Vite) + TailwindCSS. REST/GraphQL 혼용.
*   `docs/prompts/`: 각 기능별 세부 구현 지시서(AI 프롬프트) 모음.

## 💻 Common Commands
코드를 수정하거나 검증할 때 아래의 명령어를 활용하세요.

### 1. Backend (FastAPI / Celery) — 용도별 독립 서비스(apps/)
```bash
# 모든 백엔드 작업 전 Conda 가상환경 활성화 필수
conda activate stock_app

cd backend
uv sync                     # 의존성 설치 및 동기화

# 각 마이크로서비스는 독립 포트로 실행 (운영은 Cloudflare Tunnel이 서브도메인별로 라우팅)
uv run uvicorn apps.auth.main:app      --reload --port 8001  # 인증 서버
uv run uvicorn apps.blog.main:app      --reload --port 8000  # 블로그(게시판/댓글) 서버
uv run uvicorn apps.stock_api.main:app --reload --port 8002  # 주식 API 서버(스켈레톤)

# 데이터 수집/알림 워커 (Celery)
uv run celery -A apps.collector.celery_app worker --loglevel=info  # 워커 실행
uv run celery -A apps.collector.celery_app beat --loglevel=info    # 스케줄러 실행

# 관리자 시드 (최초 1회)
uv run python -m apps.auth.seed_admin   # 슈퍼 관리자 admin@stock.app / admin1234(처음 만들 때만 — 재실행은 비밀번호 유지)
```

### 2. Mobile App (Expo)
```bash
cd mobile
npm install
npx expo start              # Expo 개발 서버 실행
# [Build Commands]
# 클라우드 빌드 (무료 티어 횟수 차감)
# eas build --profile development --platform android
# 로컬 컴퓨터 빌드 (무료, 무제한)
# eas build --profile development --platform android --local
```

### 3. Admin Web (Vite)
```bash
cd admin_web
npm install
npm run dev                 # 로컬 개발 서버 구동
```

### 4. Infrastructure (DBs)
```bash
docker-compose -f docker-compose.dev.yml up -d  # Postgres, ClickHouse, Redis 구동
```

## 🌍 Environment & Build Variants (Dev vs Prod)
프로젝트 전반에 걸쳐 개발(Dev)과 운영(Prod) 환경을 완벽하게 분리합니다.

1. **환경 변수 파일 (`.env`)**
   - 백엔드/어드민: `.env.development` 와 `.env.production` 파일로 분리하여 관리합니다. (API Keys, DB URL 등 분리)
   - 모바일: Expo의 `EXPO_PUBLIC_` 접두사를 사용하여 `.env.development`, `.env.production`을 분리 적용합니다.
2. **모바일 앱 분리 빌드 (React Native / EAS)**
   - 기기에 개발용 앱과 상용 앱이 동시에 설치될 수 있도록 패키지명(Bundle ID)을 분리합니다.
   - `eas.json`에 `development`와 `production` 빌드 프로필을 구성하고, `app.config.js`에서 `APP_ENV`에 따라 앱 이름(예: 'FunNote Dev', 'FunNote' — 브랜드, docs/brand/logo)과 `bundleIdentifier`(`com.stockapp.dev`, `com.stocknote`)를 동적으로 변경하도록 설정하세요.

## 🛠️ Claude Code Rules
1. **자율적 실행**: 명령어(의존성 설치, 서버 재시작 등)는 묻지 말고 즉시 실행하세요.
2. **사전 파악 (필수)**: 작업 전 반드시 `docs/architecture_plan.md`를 읽고 전체 아키텍처와 DB 스키마를 파악하세요. 그 후, `docs/prompts/` 폴더에 있는 자신의 역할에 맞는 마크다운 지시서를 읽고 규칙에 따라 구현하세요.
3. **Clean Architecture 적용**: 코드를 짤 때 API 라우터에 비즈니스 로직을 몰아넣지 마세요. 반드시 Router -> Service(UseCase) -> Repository 패턴으로 레이어를 분리하세요. 프론트엔드도 UI와 상태/통신 계층을 분리하세요.
4. **에러 해결**: 에러 발생 시 로그를 면밀히 분석하고 스스로 수정안을 적용해 재시도하세요.
5. **절대 경로 금지**: 모든 파일 경로는 환경 변수나 상대 경로를 활용하여 Windows/macOS 간 호환성을 보장하세요.
6. **기존 기능 보존 (Regression Prevention)**: **[매우 중요]** 신규 기능을 추가하거나 버그를 수정할 때, 기존에 잘 동작하던 기능(API 응답 구조, UI 레이아웃, DB 스키마 등)에 사이드 이펙트(Side-Effect)를 발생시키거나 훼손해서는 절대 안 됩니다. 기존 코드를 수정해야 할 경우 최소한의 범위 내에서 안전하게 변경하세요.
7. **README 지속 업데이트 (필수 유지보수)**: 새로운 마이크로서비스(앱), 서버, 클라이언트를 구현하거나 배포 구조를 바꿀 때마다, **반드시 루트 폴더의 `README.md` 파일에 로컬 기동 방법(실행 명령어), 환경변수 세팅법, 배포 정보를 지속적으로 업데이트**하세요.
8. **스크리너 기능은 시장 데이터 웹(`market_web`) 상시 포함**: 사용자 웹(`web_client`)·모바일(`mobile`)에서 스크리너 탭이 스위치(`screener_features`)로 숨겨져 있거나 비노출이더라도, **모든 스크리너 관련 기능(`주도주`, `5·20 정배열 스크리너`, `조건검색`, `차트 패턴` 및 향후 추가되는 모든 스크리너 항목)은 `market_web` 사이드바(`종목 분석` 그룹)에 항상 추가·노출**하여 관리자가 상시 열람할 수 있게 하세요. 관리자 웹(`admin_web`) 사이드바에는 `시장 분석 웹 ↗` 링크를 두고, admin_web 의 옛 시장 화면(파일 첫 줄 `// 동결(`)은 고치지 않습니다(상용 안정화 후 삭제 예정). 스크리너 탭 노출 스위치 설정(`/market/screener`)은 admin_web 에 남습니다.

## 🧩 Micro-Step Development (토큰 최적화 개발 컨벤션)
대규모 파일 변경이나 복잡한 아키텍처 설계를 한 번의 프롬프트나 턴(Turn)에 모두 생성하려고 시도하지 마세요. (토큰 초과 및 Context 윈도우 한계 방지)
1. **작은 단위 분할**: 기능을 "컴포넌트 하나", "API 엔드포인트 하나", "DB 모델 하나" 등 가장 작은 단위로 쪼개어 하나씩 순차적으로 작성하고 커밋(확인)합니다.
2. **점진적 통합**: 작은 단위의 코드가 정상 작동함을 테스트(단위 테스트)를 통해 확인한 후, 다음 단위 작업을 진행하여 점진적으로 완성된 시스템을 구축하세요.
3. **불필요한 코드 출력 자제**: 코드를 수정할 때 전체 코드를 다시 출력하지 말고, 변경된 부분이나 필수적인 요약만 콘솔에 출력하세요.

## 🧰 하네스 (자동 검사·안전장치) — `.claude/`
- **규칙** (`.claude/rules/`): 항상 읽힘 — `git-workflow`·`deploy`·`product`·`local-dev`. 경로별(`paths:`) — `mobile`(mobile/**)·`backend-data`(backend/**)·`web`(web_client·admin_web·market_web). 새 규칙은 이 폴더에 추가한다(호스트·계정·IP 금지 — 저장소 공개).
- **훅** (`.claude/settings.json`, `.claude/hooks/`)
  - 파일 수정 직후: backend `.py` 는 ruff(문법 오류·정의 안 된 이름만), mobile·web_client 는 eslint 오류만 검사. 실패 메시지가 오면 바로 고친다.
  - 작업 종료 직전: 이번 세션에 고친 하위 프로젝트만 테스트·타입검사(backend `pytest`, mobile `tsc`+`jest`, web_client `tsc`+`vitest`, admin_web `tsc`). 실패하면 고친다. **이번 작업과 무관한 기존 실패는 고치지 말고 사용자에게 알린다.**
  - main push(=운영 배포), 운영 빌드/OTA/배포 스크립트, `.env`·`mobile/secrets` 접근은 실행 전에 사용자 확인을 받는다.
- **Skill** `kis-quote-endpoint`: KIS 시세 호출 추가·수정 절차.
- **에이전트** (모두 읽기 전용, 호출할 때 **이번 세션에 고친 파일 목록을 넘긴다** — 다른 세션의 변경을 검토하지 않도록)
  - `market-data-reviewer`: 시세·지표·스크리너·게임 계산 변경 후 검토.
  - `api-contract-reviewer`: API 응답·요청 형식(REST·GraphQL·WS·SSE·푸시) 변경 후, 세 클라이언트와 **구버전 앱** 호환 검토.
- **리뷰어 고르기**: 위 두 영역은 해당 프로젝트 에이전트를 쓴다. 그 밖의 변경은 리뷰어를 **하나만** 쓴다(superpowers code-review 또는 ECC 리뷰어 중 하나). 같은 변경을 여러 리뷰어에게 중복으로 맡기지 않는다.
- **전역 플러그인 훅과의 관계**: ECC 의 `stop:format-typecheck`·`stop:check-console-log` 는 위 종료 훅·eslint 와 겹쳐 이 프로젝트에서 끈다(`.claude/settings.json` 의 `env.ECC_DISABLED_HOOKS`).

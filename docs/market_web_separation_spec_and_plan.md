# 관리자 시장 데이터 독립 웹(`market_web`) 분리 설계 및 구현 플랜

> 작성일: 2026-12-01  
> 목적: 기존 `admin_web`에 혼재되어 있던 **서비스 운영 관리**와 **시장 데이터 분석·리서치 워크벤치**를 분리하여, 모노레포 루트에 독립 프론트엔드 앱 **`market_web/`**을 신설하고 Cloudflare Tunnel 별도 서브도메인(`market.haezean.com` / `market.funnotedaily.com`)으로 운영한다.

---

## 1. 배경 및 확정 결정 사항

### 1-1. 분리 배경
- 현재 `admin_web`은 **서비스 운영 관리**(블로그·게시판·신고·트레이딩 게임·펀드 알림·앱 버전·광고·회원/관리자 계정)와 **개인/분석가용 시장 데이터 리서치 도구**(급등락·테마 분석, AI 종목 심층 분석, 주도주, 5·20 정배열, 조건검색, 차트 패턴, 테마 보정, 데이터 현황/검증)가 한 곳에 섞여 있다.
- 향후 AI 기본적 분석과 별도로 SEPA·CANSLIM·VCP 등 기술적 전략 화면을 확장할 예정이므로, 시장 데이터 전용 독립 웹(`market_web`)을 분리해 전용 UX·레이아웃·배포 사이클을 확보한다.

### 1-2. 확정된 핵심 결정 (2026-12-01)
| 항목 | 확정 방향 | 비고 |
|---|---|---|
| **분리 메뉴 범위** | **`시장 데이터` 10개 중 분석·데이터 9개 분리**, `스크리너 탭 설정`(`/market/screener`)만 `admin_web` 유지 | `스크리너 탭 설정`은 사용자 웹/앱 시세 노출 스위치(`MARKET_DATA`, `MARKET_INDEX_KR`, `STOCK_FINDER`, `FINDER`, `PATTERNS`)이므로 서비스 운영 관리자인 `admin_web`에 남긴다. |
| **프로젝트 구조** | **모노레포 루트에 독립 앱 `market_web/` 신설** | Vite 5 + React 18 + TypeScript(strict) + Tailwind CSS v4 + shadcn/ui + Zustand v5 + TanStack Query v5 + Vitest. 향후 기술적 전략(SEPA·CANSLIM·VCP) 등 전용 UX를 자유롭게 확장. |
| **기존 `admin_web` 처리** | **사이드바에서 분리된 9개 메뉴 숨김 (Zero Deletion)** | 기존 코드·컴포넌트·API·차트(`ChartSnapshotModal`, `QuizChartPreview` 등)는 삭제하지 않아 블로그·게임 회귀를 원천 차단한다. |
| **동시 로그인 정책** | **백엔드 `platform="market"` 세션 추가** | 기존 `user_sessions(user_id, platform)` 단일 세션 정책에서 `admin`과 `market`을 분리해, 브라우저 탭 2개로 `admin.*`과 `market.*`을 동시에 열어두고 작업해도 서로 로그아웃되지 않는다. |
| **도메인 & 라우팅** | **Cloudflare Tunnel 별도 서브도메인** | 개발: `https://market.haezean.com` → `localhost:3002`<br>상용: `https://market.funnotedaily.com` → `localhost:3002`<br>로컬 개발: `http://localhost:5174` |
| **인증·권한·약관 준수** | **관리자 인증 + 기존 RBAC 유지** | 비로그인 차단(`role == ADMIN`), `SCREENER_VIEW`·`DATA_PIPELINE` 권한 가드 유지. 시세 라이선스(A안) 및 네이버 검색 API 약관(AI 미입력·저장 금지·원문 바로보기 전용) 100% 준수. |

---

## 2. 메뉴 배치 및 라우팅 설계

### 2-1. `market_web` 메뉴 구성 (9개 — 목적별 2그룹)

| 그룹 | 메뉴명 | 신규 경로 | 레거시 호환 경로 | 필요 권한 (`NAV_PERMS`) | 원본 페이지 |
|---|---|---|---|---|---|
| **종목 분석** | 급등락·테마 분석 | `/daily-surge` | `/market/daily-surge` | `SCREENER_VIEW` | `MarketDailySurge` |
| **종목 분석** | AI 종목 심층 분석 | `/ai-lab` | `/market/ai-lab` | `SCREENER_VIEW` | `MarketAiLab` |
| **종목 분석** | 주도주 | `/leaders` | `/market/leaders` | `SCREENER_VIEW` | `MarketLeaders` |
| **종목 분석** | 5·20 정배열 스크리너 | `/ma-screener` | `/market/ma-screener` | `SCREENER_VIEW` | `MarketMaScreener` |
| **종목 분석** | 조건검색 | `/finder` | `/market/finder` | `SCREENER_VIEW` | `MarketFinder` |
| **종목 분석** | 차트 패턴 | `/patterns` | `/market/patterns` | `SCREENER_VIEW` | `MarketPatterns` |
| **데이터 운영** | 테마 보정 | `/themes` | `/market/themes` | `DATA_PIPELINE` | `MarketThemes` |
| **데이터 운영** | 데이터 현황 | `/status` | `/market/status` | `SCREENER_VIEW`, `DATA_PIPELINE` | `MarketStatus` |
| **데이터 운영** | 데이터 검증 | `/verify` | `/market/verify` | `SCREENER_VIEW` | `MarketVerify` |

> **향후 확장 슬롯**: 직전 명세([`docs/ai_lab_fundamental_simplification_spec.md`](ai_lab_fundamental_simplification_spec.md))에서 분리해 둔 SEPA·CANSLIM(RS)·VCP·셋업 백테스트·포지션 사이징은 추후 `종목 분석` 그룹 하위에 `/tech-strategy`(예칭) 메뉴로 독립 추가할 수 있다.

### 2-2. 경로 호환성 및 내부 링크 규칙
1. **기본 진입 경로(`HomeRedirect`)**: 권한이 있는 첫 메뉴로 이동(`SCREENER_VIEW` 보유 시 `/daily-surge`, `DATA_PIPELINE`만 보유 시 `/themes`, 둘 다 없으면 권한 안내 화면 `/no-access` 표시).
2. **`/market/*` 자동 리다이렉트(쿼리스트링 보존)**:
   - 기존 북마크나 내부 링크(`/market/ai-lab?ticker=005930`, `/market/verify?ticker=005930`, `/market/status` 등)가 들어와도 404 없이 `/{rest}{search}`로 `replace` 리다이렉트하는 헬퍼 라우트(`<Route path="market/*" element={<LegacyMarketRedirect />} />`)를 둔다.
3. **`market_web` 내부 `<Link>` 정리**:
   - 이관된 파일 내부의 `/market/ai-lab`, `/market/verify`, `/market/status` 링크를 `/ai-lab`, `/verify`, `/status`로 정리한다:
     - `src/components/dailySurge/DetailPanel.tsx` (`/ai-lab?ticker=...`)
     - `src/leaders/components/screener/CanslimDetail.tsx` (`/verify?ticker=...`, `/ai-lab?ticker=...`)
     - `src/leaders/components/screener/TodayPicks.tsx` (`/verify?ticker=...`)
     - `src/pages/MarketLeaders.tsx` (`/status`)
     - `src/pages/MarketMaScreener.tsx` (`/status`)
     - `src/components/finder/FinderDetail.tsx`, `src/components/maScreener/MaScreenerDetail.tsx`, `src/components/patterns/PatternDetail.tsx` (종목 검증 링크 존재 시 `/verify?ticker=...`)

### 2-3. `admin_web` 사이드바 및 홈 리다이렉트 변경 (`Zero Deletion`)
- **`admin_web/src/components/Sidebar.tsx`**:
  - `시장 데이터` 그룹에서 분리된 9개 항목을 제거하고 **`스크리너 탭 설정`(`/market/screener`)만 유지**한다(그룹명은 `시장 설정` 또는 `시장 데이터` 유지).
  - 환경변수 `VITE_MARKET_WEB_URL`이 설정되어 있고 사용자가 `SCREENER_VIEW` 또는 `DATA_PIPELINE` 권한을 가지면, 사이드바 하단(또는 헤더 우측)에 **`시장 분석 웹 ↗`** 외부 링크(`target="_blank" rel="noopener noreferrer"`)를 노출해 원클릭 이동을 지원한다.
- **`admin_web/src/lib/navPermissions.ts`**:
  - `firstAllowedPath(user)`가 숨긴 9개 경로를 반환하지 않도록, 자동 첫 화면 탐색 대상에서 숨긴 9개 경로를 제외한다(예: `VISIBLE_NAV_ORDER` 기준 탐색).
  - 단, `NAV_PERMS` 엔트리와 `admin_web/src/App.tsx`의 기존 라우트/페이지/API 코드는 **삭제하지 않고 유지(Zero Deletion)**하여 블로그 차트(`ChartSnapshotModal`), 게임 퀴즈(`QuizChartPreview`), 기존 단위 테스트 및 긴급 롤백 안전성을 100% 보장한다.

---

## 3. 백엔드 변경 설계 (동시 세션 `market` + CORS)

> 기존 `stock_api`의 모든 시장 데이터 REST/GraphQL API와 RBAC 권한 가드는 그대로 재사용한다. 백엔드 변경은 **인증 플랫폼 확장**과 **CORS 허용 오리진 추가** 두 가지만 최소 범위로 수행한다.

### 3-1. DB 마이그레이션 (`user_sessions` 플랫폼 제약 확장)
- 현재 [`backend/shared/models.py`](../backend/shared/models.py#L160-L176):
  - `SESSION_PLATFORMS = ("web", "app", "admin")`
  - `CheckConstraint("platform IN ('web', 'app', 'admin')", name="ck_user_sessions_platform")`
- **신규 Alembic 리비전** (`down_revision = '5ee4ded7e917'`, 단일 head 유지):
  - `upgrade()`:
    ```python
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform",
        "user_sessions",
        "platform IN ('web', 'app', 'admin', 'market')",
    )
    ```
  - `downgrade()`:
    ```python
    op.execute("DELETE FROM user_sessions WHERE platform = 'market'")
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform",
        "user_sessions",
        "platform IN ('web', 'app', 'admin')",
    )
    ```
- **무중단 배포 안전성**: 제약 완화(`IN` 값 추가)는 기존 행(`web`, `app`, `admin`)을 건드리지 않으며, 배포 순서상 `alembic upgrade head` → 백엔드 롤링 업데이트 → `market_web` 배포 순으로 실행되므로 무중단으로 안전하다.

### 3-2. 인증 모델·스키마·라우터 수정
1. **`backend/shared/models.py`**:
   - `SESSION_PLATFORMS = ("web", "app", "admin", "market")`
   - `UserSession.__table_args__` 체크 제약을 `platform IN ('web', 'app', 'admin', 'market')`로 갱신.
2. **`backend/apps/auth/schemas.py`**:
   - `LoginRequest`에 선택 필드 추가(기본값 `"admin"` → 기존 `admin_web` 100% 하위 호환):
     ```python
     class LoginRequest(BaseModel):
         email: str = Field(..., description="관리자 아이디(기존 시드 관리자는 이메일 형식)")
         password: str = Field(..., description="비밀번호")
         platform: Literal["admin", "market"] = Field(
             "admin",
             description="로그인 플랫폼(미지정 시 admin — 기존 admin_web 호환)",
         )
     ```
3. **`backend/apps/auth/routers/auth.py`**:
   - `POST /api/v1/auth/login` (67행):
     ```python
     tokens = await issue_login_token(db, redis, user, payload.platform)
     ```
   - `platform="market"`으로 발급된 JWT는 `plt="market"`을 가지며, `shared/auth.py`의 `get_current_user` → `shared/sessions.py`의 `check_session`이 `SESSION_PLATFORMS` 기반으로 자동 검증한다.
   - `admin_accounts_repo.py`의 계정 비활성화/삭제 시 `delete(UserSession).where(UserSession.user_id == user_id)`가 `admin`과 `market` 세션을 모두 일괄 폐기하므로 보안 공백이 없다.
   - `POST /api/v1/auth/login`에 일반 회원(`role != ADMIN`)이 로그인할 경우 기존 동작을 유지하되, `market_web` 프론트엔드(`LoginPage`·`RequireAuth`)에서 `user.role !== 'ADMIN'` 차단 + `stock_api` 서버 가드(`require_admin` / `require_permission`)가 이중으로 방어한다.

### 3-3. CORS 허용 오리진 확장 (`backend/shared/cors.py`)
- `_LOCAL_ORIGINS`에 로컬 `market_web` 오리진 추가:
  - `"http://localhost:5174"`, `"http://127.0.0.1:5174"` (Vite dev)
  - `"http://localhost:3002"`, `"http://127.0.0.1:3002"` (로컬 Docker/serve 미리보기)
- `_DEPLOY_ORIGINS`에 개발 서버 도메인 추가:
  - `"https://market.haezean.com"`
- 상용 서버 도메인 `"https://market.funnotedaily.com"`은 기존 정책(`docs/deploy/environments.md` §3)에 따라 상용 서버 `/opt/stock_app/env/.env.production`의 `CORS_ORIGINS` 환경변수에 추가한다.

---

## 4. 신규 프론트엔드 앱 `market_web/` 구조 설계

### 4-1. 디렉터리 및 설정 파일
```text
market_web/
├── .dockerignore
├── .env.development          # (로컬 참고용/선택) VITE_AUTH_BASE_URL, VITE_STOCK_API_URL
├── Dockerfile                # node:20-alpine 2-stage 빌드 + serve -s dist -l 3000
├── index.html                # <title>FunNote Market</title>
├── package.json              # admin_web 현대화 스택 동일(TipTap 제외 경량화)
├── package-lock.json
├── public/
│   └── favicon.svg           # admin_web/public/favicon.svg 복사
├── tsconfig.json             # strict: true, @/* alias
├── vite.config.js            # REQUIRED=['VITE_AUTH_BASE_URL','VITE_STOCK_API_URL'], port=5174
└── src/
    ├── App.tsx               # /login, /no-access, 9개 시장 라우트 + /market/* 호환 리다이렉트
    ├── config.ts             # AUTH_BASE_URL, STOCK_API_URL, ADMIN_WEB_URL(선택)
    ├── index.css             # Tailwind v4 + 파스텔 C안/shadcn 토큰 + tabular-nums (ProseMirror 제외)
    ├── main.tsx              # QueryClientProvider + BrowserRouter
    ├── vite-env.d.ts
    ├── api/
    │   ├── auth.ts           # login()에 platform: 'market' 전달
    │   ├── client.ts         # authClient, stockAdminClient (blog/game 제외)
    │   ├── stockAuth.ts
    │   ├── stockClient.ts
    │   ├── aiLab.ts
    │   ├── dailySurge.ts
    │   ├── finder.ts
    │   ├── marketAdmin.ts
    │   └── maScreener.ts
    ├── components/
    │   ├── Layout.tsx        # FunNote Market 헤더 + 관리자 콘솔 ↗ 링크 + 넓은 max-w-7xl 기본 본문
    │   ├── Sidebar.tsx       # 2그룹(종목 분석 6개 · 데이터 운영 3개) + 모바일 Radix Dialog 드로어
    │   ├── NotificationToaster.tsx
    │   ├── Pagination.tsx
    │   ├── RequireAuth.tsx
    │   ├── RequirePermission.tsx
    │   ├── aiLab/*           # admin_web/src/components/aiLab/* 이관
    │   ├── dailySurge/*      # admin_web/src/components/dailySurge/* 이관
    │   ├── finder/*          # admin_web/src/components/finder/* 이관
    │   ├── market/*          # admin_web/src/components/market/* 이관
    │   ├── maScreener/*      # admin_web/src/components/maScreener/* 이관
    │   ├── patterns/*        # admin_web/src/components/patterns/* 이관
    │   └── ui/*              # admin_web/src/components/ui/* 이관
    ├── leaders/              # admin_web/src/leaders/* 전체 이관
    ├── lib/
    │   ├── aiLab.ts
    │   ├── apiError.ts
    │   ├── chunkReload.ts
    │   ├── confirm.tsx
    │   ├── dailySurge.ts
    │   ├── finder.ts
    │   ├── marketFormat.ts
    │   ├── maScreener.ts
    │   ├── navPermissions.ts # market_web 전용 9개 경로 매핑 + firstAllowedPath
    │   ├── permissions.ts
    │   ├── queryClient.ts
    │   ├── toast.ts
    │   └── utils.ts
    ├── pages/
    │   ├── LoginPage.tsx     # FunNote Market 로그인 (platform='market', role==='ADMIN' 검사)
    │   ├── NoAccessPage.tsx  # 시장 데이터 권한 없음 안내 + 관리자 콘솔 이동/로그아웃
    │   ├── MarketDailySurge.tsx (+ .test.tsx)
    │   ├── MarketAiLab.tsx      (+ .test.tsx)
    │   ├── MarketLeaders.tsx    (+ .test.tsx)
    │   ├── MarketMaScreener.tsx (+ .test.tsx)
    │   ├── MarketFinder.tsx     (+ .test.tsx)
    │   ├── MarketPatterns.tsx   (+ .test.tsx)
    │   ├── MarketThemes.tsx
    │   ├── MarketStatus.tsx
    │   └── MarketVerify.tsx
    ├── queries/
    │   └── screenerQueries.ts
    ├── store/
    │   ├── me.ts
    │   └── ui.ts
    ├── test/
    │   ├── aiLabFixtures.ts
    │   ├── query.tsx
    │   └── setup.ts
    └── types/
        ├── api.ts
        ├── finder.ts
        ├── marketAdmin.ts
        └── stock.ts
```

### 4-2. 의존성 정리 (`market_web/package.json`)
- `admin_web/package.json`의 패키지 버전을 그대로 고정하여 일관성을 유지하되, 시장 데이터 화면에서 사용하지 않는 블로그 리치 에디터 의존성은 제거한다:
  - 제거: `@tiptap/extension-image`, `@tiptap/extension-link`, `@tiptap/pm`, `@tiptap/react`, `@tiptap/starter-kit`, `@tailwindcss/typography`
  - (`marked`, `dompurify`는 이관 대상 파일에서 실제로 import하지 않는 것을 확인한 뒤 미사용 시 제거)
- 필수 유지: `react`, `react-dom`, `react-router-dom`, `axios`, `graphql`, `graphql-request`, `lightweight-charts`, `echarts`, `echarts-for-react`, `@tanstack/react-query`, `@tanstack/react-virtual`, `zustand`, `@radix-ui/*`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `tailwindcss` v4, `@tailwindcss/vite`, `vitest`, `@testing-library/*`.

### 4-3. `market_web` 환경변수 & fail-fast 규칙
- `market_web/vite.config.js`:
  - `REQUIRED = ['VITE_AUTH_BASE_URL', 'VITE_STOCK_API_URL']`
  - `command === 'build'` 시 누락되면 즉시 throw (`green-but-broken` 차단).
  - `server: { port: 5174, host: true }`
- `market_web/src/config.ts`:
  - `DEV_FALLBACK`:
    - `VITE_AUTH_BASE_URL`: `'http://localhost:8001/api/v1'`
    - `VITE_STOCK_API_URL`: `'http://localhost:8002/graphql'`
  - 선택 변수 `ADMIN_WEB_URL`: `import.meta.env.VITE_ADMIN_WEB_URL || (import.meta.env.DEV ? 'http://localhost:5173' : undefined)` (헤더 우측 `관리자 콘솔 ↗` 링크용).
- `market_web/Dockerfile`:
  - `serve` SPA 딥링크 새로고침(`/daily-surge`, `/ai-lab` 등) 404 방지를 위해 **`CMD ["serve", "-s", "dist", "-l", "3000"]`** 사용.

### 4-4. `market_web` 로그인 및 권한 가드 세부 규칙
- `market_web/src/api/auth.ts`:
  ```ts
  export const login = async (email: string, password: string): Promise<TokenResponse> => {
    const { data } = await authClient.post<TokenResponse>('/auth/login', {
      email,
      password,
      platform: 'market',
    })
    localStorage.setItem('token', data.access_token)
    localStorage.setItem('user', JSON.stringify(data.user))
    return data
  }
  ```
- 일반 회원 계정으로 로그인 시도 시 `data.user.role !== 'ADMIN'`이면 즉시 `logout()` 후 `"관리자 권한이 필요합니다."` 오류를 표시한다(기존 `admin_web/src/pages/LoginPage.tsx`와 동일).
- 관리자 계정이지만 `SCREENER_VIEW`와 `DATA_PIPELINE` 권한이 모두 없는 경우(예: `EDITOR` 등급) `/no-access` 화면을 표시하여 무한 리다이렉트를 방지한다.

---

## 5. Docker · Swarm · CI/CD · Cloudflare 배포 설계

### 5-1. 포트 및 서브도메인 매핑

| 서비스 | 컨테이너명 | Docker 이미지 | 호스트 포트 | 개발 URL (`haezean.com`) | 상용 URL (`funnotedaily.com`) |
|---|---|---|---|---|---|
| `web_client` | `stock_web_client` | `stock-app-web` | `3000` | `https://app.haezean.com` | `https://app.funnotedaily.com` |
| `admin_web` | `stock_admin_web` | `stock-app-admin` | `3001` | `https://admin.haezean.com` | `https://admin.funnotedaily.com` |
| **`market_web`** (신규) | **`stock_market_web`** | **`stock-app-market`** | **`3002`** | **`https://market.haezean.com`** | **`https://market.funnotedaily.com`** |

### 5-2. 코드/인프라 파일별 변경 목록

1. **`docker-compose.prod.yml`**:
   - `admin_web.build.args`에 선택 변수 추가:
     - `VITE_MARKET_WEB_URL: ${ADMIN_MARKET_WEB_URL:-https://market.haezean.com}`
   - `market_web` 서비스 추가:
     ```yaml
     market_web:
       image: stock-app-market:${TAG:-latest}
       build:
         context: ./market_web
         args:
           VITE_AUTH_BASE_URL: ${MARKET_AUTH_BASE_URL:-https://auth.haezean.com/api/v1}
           VITE_STOCK_API_URL: ${MARKET_STOCK_API_URL:-https://api.haezean.com/graphql}
           VITE_ADMIN_WEB_URL: ${MARKET_ADMIN_WEB_URL:-https://admin.haezean.com}
       container_name: stock_market_web
       ports:
         - "3002:3000"
       restart: unless-stopped
     ```
2. **`deploy/swarm/single-node.yml`**:
   - `market_web` 서비스 추가 (`stock-app-market:${WEB_TAG:?WEB_TAG 필요}`, `ports: [{target: 3000, published: 3002, mode: ingress}]`, `healthcheck` `http://localhost:3000`, `networks: [stock_net]`, `deploy: *rolling`).
3. **`deploy/swarm/deploy.sh`**:
   - `web)` 분기:
     - `docker compose -f docker-compose.prod.yml build web_client admin_web market_web`
     - `CANDIDATES="web_client admin_web market_web"`
   - 오래된 이미지 정리 루프에 `stock-app-market` 추가.
4. **`deploy/swarm/cutover.sh` & `deploy/swarm/rollback-to-compose.sh`**:
   - `cutover.sh`: `APP_CONTAINERS`에 `stock_market_web`, 빌드 목록에 `market_web`, 헬스체크 포트 목록에 `3002`(`3000..3002` → `path=/`) 추가.
   - `rollback-to-compose.sh`: `APPS`에 `market_web` 추가.
5. **`.github/workflows/deploy-web.yml`**:
   - `on.push.paths`에 `"market_web/**"` 추가.
   - Vitest 단계에 `market_web` 단위 테스트 실행 추가(실패 시 배포 중단).
   - compose 폴백 명령에 `market_web` 포함(`docker compose -f docker-compose.prod.yml up -d --build web_client admin_web market_web`).
6. **`.github/workflows/deploy-prod.yml`**:
   - `env`에 상용 빌드 인자 추가:
     - `MARKET_AUTH_BASE_URL: https://auth.funnotedaily.com/api/v1`
     - `MARKET_STOCK_API_URL: https://api.funnotedaily.com/graphql`
     - `MARKET_ADMIN_WEB_URL: https://admin.funnotedaily.com`
     - `ADMIN_MARKET_WEB_URL: https://market.funnotedaily.com`
   - Vitest 단계에 `market_web` 테스트 추가.
   - compose 폴백 `build` / `up -d` 서비스 목록에 `market_web` 추가.
7. **`docs/deploy/environments.md`**:
   - `market.` 서브도메인, `MARKET_*_URL` 빌드 인자, 상용 `CORS_ORIGINS` 목록 업데이트.

### 5-3. 운영자 1회 수동 작업 (Cloudflare & 상용 env)
코드 배포와 별도로 운영자가 Cloudflare 대시보드 및 서버에서 아래 항목을 1회 설정한다:
1. **개발 서버 Cloudflare Tunnel (`haezean.com`)**:
   - Public Hostname 추가: `market.haezean.com` → `HTTP` → `localhost:3002`
2. **상용 서버 Cloudflare Tunnel (`funnotedaily.com`)**:
   - Public Hostname 추가: `market.funnotedaily.com` → `HTTP` → `localhost:3002`
3. **상용 서버 `/opt/stock_app/env/.env.production`**:
   - `CORS_ORIGINS`에 `https://market.funnotedaily.com` 추가:
     `CORS_ORIGINS=https://app.funnotedaily.com,https://admin.funnotedaily.com,https://market.funnotedaily.com`
   - 적용 후 상용 백엔드 재배포(또는 재기동)하여 CORS 반영.
   - *(개발 서버 `haezean.com`은 `backend/shared/cors.py` 기본 목록에 포함되므로 별도 env 수정 불필요.)*

---

## 6. 단계별 구현 플랜 (Claude Code 실행 순서)

### Step 1 — 백엔드 `market` 세션 플랫폼 + CORS + 단위 테스트
1. Alembic 마이그레이션 추가 (`down_revision = '5ee4ded7e917'`, `ck_user_sessions_platform`에 `'market'` 추가).
2. `backend/shared/models.py` (`SESSION_PLATFORMS`, `UserSession` CheckConstraint) 수정.
3. `backend/apps/auth/schemas.py` (`LoginRequest.platform`), `backend/apps/auth/routers/auth.py` (`issue_login_token(..., payload.platform)`) 수정.
4. `backend/shared/cors.py` (`_LOCAL_ORIGINS`에 5174/3002, `_DEPLOY_ORIGINS`에 `https://market.haezean.com`) 수정.
5. `backend/tests/test_single_session.py`에 테스트 추가:
   - `platform="market"` 로그인 시 `plt == "market"` 발급 확인
   - 동일 계정으로 `admin` 로그인 후 `market` 로그인 시 양쪽 토큰 모두 유효(동시 접속 허용)
   - `market` 재로그인 시 이전 `market` 토큰만 `SESSION_REPLACED` 되고 `admin` 토큰은 유지
   - `platform` 생략 시 기본 `"admin"` 하위 호환 확인
   - 허용 외 플랫폼(`"web"` 등) 전달 시 422 거부 확인
   - `backend/tests/` CORS 테스트가 있다면 `https://market.haezean.com`·`localhost:5174` 포함 확인
6. 검증: `pytest` 전체 통과 + `ruff check` 통과 + `alembic heads` 단일 head 확인.

### Step 2 — 신규 독립 앱 `market_web/` 구축 및 9개 화면 이관
1. `market_web/` 기본 설정 파일 생성(`package.json`, `tsconfig.json`, `vite.config.js`, `index.html`, `Dockerfile`, `.dockerignore`, `public/favicon.svg`, `src/index.css`, `src/config.ts`, `src/main.tsx`).
2. 인증/클라이언트/스토어/공통 UI/테스트 유틸 이관(`api/auth.ts`에 `platform: 'market'` 반영, `api/client.ts`는 `authClient`·`stockAdminClient`만 포함).
3. 9개 시장 데이터 화면 및 하위 모듈(`pages/Market*`, `components/aiLab|dailySurge|finder|market|maScreener|patterns`, `leaders/`, `queries/screenerQueries.ts`, 관련 `api/*`, `lib/*`, `types/*`) 이관.
4. `App.tsx`, `Layout.tsx`, `Sidebar.tsx`, `LoginPage.tsx`, `NoAccessPage.tsx`, `lib/navPermissions.ts` 작성:
   - 2그룹 사이드바(`종목 분석` 6개 + `데이터 운영` 3개)
   - `/market/*` → `/*` 쿼리스트링 보존 리다이렉트
   - 이관된 내부 `<Link to="/market/...">`를 `/ai-lab`, `/verify`, `/status`로 정리
   - 헤더 우측 `관리자 콘솔 ↗` (`ADMIN_WEB_URL` 설정 시 노출)
5. 검증:
   - `cd market_web && npm ci && npm test && npm run build` (TypeScript strict + Vitest + Vite 프로덕션 빌드 모두 통과)
   - `VITE_AUTH_BASE_URL` / `VITE_STOCK_API_URL` 누락 시 빌드 fail-fast 동작 확인

### Step 3 — `admin_web` 사이드바 정리(Zero Deletion) + Docker/Swarm/CI/CD 연동
1. `admin_web`:
   - `admin_web/src/config.ts`에 선택 변수 `MARKET_WEB_URL` (`VITE_MARKET_WEB_URL`) 추가.
   - `admin_web/Dockerfile`에 `ARG VITE_MARKET_WEB_URL` / `ENV` 추가.
   - `admin_web/src/components/Sidebar.tsx`: `시장 데이터` 그룹에서 분리된 9개 항목을 숨기고 `스크리너 탭 설정`(`/market/screener`)만 유지 + `MARKET_WEB_URL` 존재 시 `시장 분석 웹 ↗` 외부 링크 표시.
   - `admin_web/src/lib/navPermissions.ts`: `firstAllowedPath`가 숨긴 9개 경로를 건너뛰도록 보정(기존 `NAV_PERMS` 및 `App.tsx` 라우트·컴포넌트 코드는 보존).
   - `cd admin_web && npm test && npm run build` 회귀 테스트 통과 확인.
2. 인프라·CI/CD·문서:
   - `docker-compose.prod.yml`, `deploy/swarm/single-node.yml`, `deploy/swarm/deploy.sh`, `deploy/swarm/cutover.sh`, `deploy/swarm/rollback-to-compose.sh` 갱신.
   - `.github/workflows/deploy-web.yml`, `.github/workflows/deploy-prod.yml` 갱신.
   - `docs/deploy/environments.md` 갱신.
3. 통합 스모크 검증:
   - 로컬에서 `admin_web`(5173)과 `market_web`(5174)을 동시 실행해 동일 관리자 계정으로 양쪽 동시 로그인 → 양쪽 API 호출 모두 정상 동작(서로 로그아웃되지 않음) 확인.
   - `admin_web`에서 블로그 에디터 차트 삽입(`ChartSnapshotModal`), 게임 퀴즈 차트(`QuizChartPreview`), `스크리너 탭 설정`(`/market/screener`) 정상 동작 확인.
   - `market_web`에서 9개 메뉴 전부 진입, 급등락/주도주 → AI 심층 분석 링크 이동, `/market/ai-lab?ticker=005930` 직접 진입 시 리다이렉트 정상 동작 확인.

---

## 7. 리스크 및 주의사항 체크리스트

- [ ] **배포 순서(필수)**: 백엔드(`alembic upgrade head` + `auth_api` + `stock_api` + `cors.py`)가 먼저 배포된 뒤 `market_web`을 사용해야 `platform="market"` 로그인 및 CORS가 성공한다. (`deploy-prod.yml`은 이미 backend → web 순서이며, 개발 서버는 `main` 머지 시 `deploy-server.yml` 완료 후 `market.haezean.com` 확인.)
- [ ] **Zero Deletion 준수**: `admin_web`의 기존 `Market*` 페이지·`leaders/`·`ChartSnapshotModal`·`QuizChartPreview` 코드는 이번 작업에서 삭제하지 않는다. `market_web` 상용 안정화 이후 별도 정리 작업으로 분리한다.
- [ ] **Alembic 단일 head 유지**: 마이그레이션 생성 시 `alembic heads`가 1개인지 반드시 검증한다.
- [ ] **SPA 새로고침 404 방지**: `market_web/Dockerfile`의 `serve` 명령에 `-s` 플래그를 반드시 포함해 `/ai-lab` 등에서 새로고침해도 `index.html`이 반환되도록 한다.
- [ ] **네이버 검색 API 약관 & 시세 비노출 정책**: `market_web`은 관리자 인증 없이는 어떤 시세/공시/뉴스 데이터도 조회할 수 없으며, 네이버 뉴스는 기존과 동일하게 AI 입력·DB 저장 없이 원문 바로보기 카드로만 표시한다.

# 시장 데이터 독립 웹(market_web) 분리 구현 계획

> **에이전트 실행자용:** 필수 하위 스킬 — superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans 로 작업 단위마다 실행한다. 단계는 체크박스(`- [ ]`)로 추적한다.

**목표:** admin_web 의 시장 데이터 화면 9개를 새 앱 `market_web`(포트 3002, `market.haezean.com`)으로 옮기고, 같은 관리자 계정으로 두 웹에 동시에 로그인할 수 있게 한다.

**구조:** 백엔드는 로그인 플랫폼 `market` 을 추가해 admin 세션과 따로 관리한다. market_web 은 admin_web 의 시장 코드를 import 전이 폐포(시장 화면에서 닿는 파일 전부) 그대로 복사하고, 껍데기(App·Layout·Sidebar·로그인·권한)만 새로 쓴다. admin_web 의 원본은 지우지 않고 사이드바에서 숨긴 뒤 "동결" 주석을 단다.

**기술:** FastAPI·SQLAlchemy·Alembic(백엔드), React 18·Vite 5·Tailwind 4.3.5·TanStack Query·vitest(웹), Docker Swarm 단일 노드·GitHub Actions(배포).

**기준 문서:** 설계 `docs/superpowers/specs/2026-12-01-market-web-separation-design.md`, 명세 `docs/market_web_separation_spec_and_plan.md`.

---

## 공통 규칙 (모든 작업에 적용)

- 사용자에게 보이는 글·커밋 메시지는 한국어로 쓴다.
- 브랜치마다 worktree 를 만든다: `git worktree add -b <브랜치> ../wt-<이름> dev`. 의존성은 worktree 안에서 설치한다(`uv sync`, `npm ci`).
- 커밋 꼬리말(아래 명령의 `<꼬리말>` 자리):
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_013MeFnUBS6sftEbAG76GtNS
  ```
- 금지: `git add -A`·`git add .`·`git stash`·`git reset`·`git checkout --`·`rm -rf`(빌드 확인용 `dist` 삭제는 `rm -r dist`). 파일을 이름이나 `git add -u <경로>` 로 고른다.
- 커밋하지 않는 파일: `.serena/project.yml`, `.codex/`, `.github/hooks/`, `.claude/`, `web_client` 임시 파일 3개, `docs/deploy/prod-release.md`, `vite.proxy.local.mjs`.
- 로컬에서 `alembic upgrade` 를 하지 않는다(`alembic heads` 는 괜찮다). 실제 env 파일을 읽거나 고치지 않는다.
- 각 브랜치는 끝나면 dev 에 `git merge --no-ff` 하고 worktree·브랜치를 지운다. push·배포는 하지 않는다(사용자 요청 때만).

## 파일 지도

| 부분 | 만들기 | 고치기 |
|---|---|---|
| 백엔드 | `backend/alembic/versions/b3f1c7a9d2e6_user_sessions_market_platform.py` | `backend/shared/models.py`, `backend/apps/auth/schemas.py`, `backend/apps/auth/routers/auth.py`, `backend/shared/cors.py`, `backend/tests/test_single_session.py`, `backend/tests/test_cors.py` |
| market_web | `market_web/` 전체: 설정(작업 6) + admin_web 에서 복사한 시장 코드(작업 7) + 새 파일 `App.tsx`·`Layout.tsx`·`Sidebar.tsx`·`LoginPage.tsx`·`NoAccessPage.tsx`·`navPermissions.ts`·`config.ts`·줄인 `api/client.ts` + 새 테스트 4개 | — |
| admin_web | `src/components/Sidebar.test.tsx`, `src/lib/navPermissions.test.ts` | `config.ts`, `vite-env.d.ts`, `Dockerfile`, `lib/navPermissions.ts`, `components/Sidebar.tsx`, 시장 전용 파일 88개 첫 줄 주석, 루트 `CLAUDE.md` |
| 배포 | — | `docker-compose.prod.yml`, `deploy/swarm/{single-node.yml,deploy.sh,cutover.sh,rollback-to-compose.sh}`, `.github/workflows/{deploy-web,deploy-prod}.yml`, `docs/deploy/environments.md`, `docs/deploy/owner-todo.md`, `README.md` |

`.github/workflows/deploy-server.yml` 은 고치지 않는다. 백엔드만 배포하고, `deploy/swarm/**` 변경 때도 돌지만 아래 작업 21의 설명대로 안전하다.

---

# 1부. 백엔드 — 로그인 플랫폼 `market` (브랜치 `feature/market-session-platform`)

### 작업 1: worktree 와 실패하는 테스트

**파일:**
- 고치기: `backend/tests/test_single_session.py` (파일 끝에 추가)
- 고치기: `backend/tests/test_cors.py` (파일 끝에 추가)

- [ ] **1단계: worktree 만들기·의존성 설치**

```bash
cd <저장소 루트>
git worktree add -b feature/market-session-platform ../wt-market-session dev
cd ../wt-market-session/backend && conda activate stock_app && uv sync
```

- [ ] **2단계: 세션 테스트 추가** — `backend/tests/test_single_session.py` 끝에 붙인다(기존 `auth_ctx`·`maker` 픽스처, `User`·`UserRole`·`sessions`·`decode_token` import 를 그대로 쓴다).

```python
# ---------------------------------------------------------------- market_web 로그인 플랫폼
# 설계: docs/superpowers/specs/2026-12-01-market-web-separation-design.md 3절
async def _seed_admin(maker) -> None:
    from shared.security import hash_password

    async with maker() as db:
        db.add(User(email="admin@stock.app", nickname="관리자", role=UserRole.ADMIN, is_active=True,
                    password_hash=hash_password("pw1234")))
        await db.commit()


async def _login(c, **extra) -> dict:
    r = await c.post("/api/v1/auth/login", json={"email": "admin@stock.app", "password": "pw1234", **extra})
    assert r.status_code == 200, r.text
    return decode_token(r.json()["access_token"])


async def _state(maker, payload: dict) -> str:
    async with maker() as db:
        return await sessions.check_session(db, int(payload["sub"]), payload)


async def test_login_market_platform_issues_market_token(maker, auth_ctx):
    await _seed_admin(maker)
    c, _ = auth_ctx
    assert (await _login(c, platform="market"))["plt"] == "market"


async def test_login_without_platform_stays_admin(maker, auth_ctx):
    await _seed_admin(maker)
    c, _ = auth_ctx
    assert (await _login(c))["plt"] == "admin"


async def test_admin_and_market_sessions_coexist(maker, auth_ctx):
    """같은 계정으로 admin_web·market_web 에 동시에 로그인해도 서로 끊지 않는다."""
    await _seed_admin(maker)
    c, _ = auth_ctx
    admin = await _login(c)
    market = await _login(c, platform="market")
    assert await _state(maker, admin) == sessions.SESSION_OK
    assert await _state(maker, market) == sessions.SESSION_OK


async def test_market_relogin_replaces_only_market(maker, auth_ctx):
    await _seed_admin(maker)
    c, _ = auth_ctx
    admin = await _login(c)
    market1 = await _login(c, platform="market")
    market2 = await _login(c, platform="market")
    assert await _state(maker, market1) == sessions.SESSION_STATE_REPLACED
    assert await _state(maker, market2) == sessions.SESSION_OK
    assert await _state(maker, admin) == sessions.SESSION_OK


async def test_login_rejects_other_platforms(maker, auth_ctx):
    await _seed_admin(maker)
    c, _ = auth_ctx
    for bad in ("web", "app", "x"):
        r = await c.post("/api/v1/auth/login",
                         json={"email": "admin@stock.app", "password": "pw1234", "platform": bad})
        assert r.status_code == 422, bad
```

- [ ] **3단계: CORS 테스트 추가** — `backend/tests/test_cors.py` 끝에 붙인다.

```python
def test_includes_market_web_origins(monkeypatch):
    # market_web — 로컬 Vite(5174)·로컬 serve(3002)·개발 서버 도메인
    origins = _reload_with_env(monkeypatch, None)
    assert "http://localhost:5174" in origins
    assert "http://127.0.0.1:5174" in origins
    assert "http://localhost:3002" in origins
    assert "http://127.0.0.1:3002" in origins
    assert "https://market.haezean.com" in origins
```

- [ ] **4단계: 실패 확인**

실행: `uv run pytest tests/test_single_session.py tests/test_cors.py -q`
기대: market 관련 3개는 `plt == "admin"` 이라 실패, `test_login_rejects_other_platforms` 는 200 이라 실패, `test_includes_market_web_origins` 실패. `test_login_without_platform_stays_admin` 은 통과.

### 작업 2: 모델과 마이그레이션

**파일:**
- 고치기: `backend/shared/models.py:160-169`
- 만들기: `backend/alembic/versions/b3f1c7a9d2e6_user_sessions_market_platform.py`

- [ ] **1단계: 모델 수정** — `backend/shared/models.py`

```python
SESSION_PLATFORMS = ("web", "app", "admin", "market")


class UserSession(Base, TimestampMixin):
    """플랫폼(web/app/admin/market)별 현재 유효 로그인 1개. 새 로그인이 sid 를 덮어써 같은 플랫폼의 이전 토큰을 무효화한다.

    market = 시장 데이터 독립 웹(market_web). admin_web 과 따로 세어 두 웹에 동시에 로그인할 수 있다.
    """

    __tablename__ = "user_sessions"
    __table_args__ = (
        CheckConstraint("platform IN ('web', 'app', 'admin', 'market')", name="ck_user_sessions_platform"),
    )
```

- [ ] **2단계: 마이그레이션 만들기**

```python
"""user_sessions 플랫폼에 market 추가 — 시장 데이터 독립 웹(market_web) 동시 로그인

- CHECK 제약만 넓힌다(기존 web/app/admin 행은 그대로). 무중단 배포 중 옛 컨테이너와 함께 떠도 안전.
- 되돌릴 때는 market 세션을 지운 뒤 제약을 원래대로 좁힌다.
설계: docs/superpowers/specs/2026-12-01-market-web-separation-design.md 3절

Revision ID: b3f1c7a9d2e6
Revises: 5ee4ded7e917
Create Date: 2026-12-01
"""
from __future__ import annotations

from alembic import op

revision = "b3f1c7a9d2e6"
down_revision = "5ee4ded7e917"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform", "user_sessions", "platform IN ('web', 'app', 'admin', 'market')"
    )


def downgrade() -> None:
    op.execute("DELETE FROM user_sessions WHERE platform = 'market'")
    op.drop_constraint("ck_user_sessions_platform", "user_sessions", type_="check")
    op.create_check_constraint(
        "ck_user_sessions_platform", "user_sessions", "platform IN ('web', 'app', 'admin')"
    )
```

- [ ] **3단계: head 확인**

실행: `uv run alembic heads`
기대: `b3f1c7a9d2e6 (head)` 한 줄.

### 작업 3: 로그인 요청·라우터

**파일:**
- 고치기: `backend/apps/auth/schemas.py:16-18`
- 고치기: `backend/apps/auth/routers/auth.py:67`

- [ ] **1단계: 스키마** — `LoginRequest` 를 다음으로 바꾼다(`Literal` 은 이미 import 돼 있다).

```python
class LoginRequest(BaseModel):
    email: str = Field(..., description="관리자 아이디(기존 시드 관리자는 이메일 형식)")
    password: str = Field(..., description="비밀번호")
    # admin = admin_web, market = market_web. 미지정이면 admin — 지금 배포된 admin_web 은 이 필드를 보내지 않는다
    platform: Literal["admin", "market"] = Field("admin", description="로그인 플랫폼(미지정 시 admin)")
```

- [ ] **2단계: 라우터** — `auth.py` 67행

```python
    tokens = await issue_login_token(db, redis, user, payload.platform)  # admin_web=admin, market_web=market
```

참고: `/login` 은 서버에서 일반 회원(`role != ADMIN`)을 막지 않는다(기존 동작 유지). market_web 은 작업 9의 로그인 화면에서 막고, 시장 API 는 `require_permission` 이 서버에서 막는다.

- [ ] **3단계: 통과 확인**

실행: `uv run pytest tests/test_single_session.py -q`
기대: 전부 통과.

### 작업 4: CORS

**파일:** 고치기 `backend/shared/cors.py`

- [ ] **1단계:** 두 목록을 다음으로 바꾼다.

```python
# 로컬 개발 오리진(Vite 5173·5174 / CRA·serve 3000·3002 / Expo 웹 8081·8082)
_LOCAL_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://localhost:8082",
    "http://127.0.0.1:8082",
    "http://localhost:5174",   # market_web(Vite dev)
    "http://127.0.0.1:5174",
    "http://localhost:3002",   # market_web(로컬 serve·Docker)
    "http://127.0.0.1:3002",
]

# develop 배포(미니PC, Cloudflare 터널) 프론트 오리진 — 공개 도메인
_DEPLOY_ORIGINS = [
    "https://admin.haezean.com",   # 관리자 웹(admin_web)
    "https://app.haezean.com",     # 클라이언트 웹(web_client)
    "https://market.haezean.com",  # 시장 데이터 웹(market_web)
]
```

모듈 docstring 의 `localhost:5173/3000/8081/8082` 를 `localhost:5173/5174/3000/3002/8081/8082` 로 고친다.

- [ ] **2단계: 통과 확인**

실행: `uv run pytest tests/test_cors.py -q`
기대: 전부 통과.

### 작업 5: 전체 검증·리뷰·머지

- [ ] **1단계: 전체 테스트·린트**

```bash
uv run pytest -q
uv run ruff check apps shared alembic tests
uv run alembic heads
```
기대: 실패 0, ruff 오류 0, head 한 줄(`b3f1c7a9d2e6`).

- [ ] **2단계: 계약 리뷰** — `api-contract-reviewer` 에이전트에 이번에 고친 파일만 넘긴다: `backend/apps/auth/schemas.py`, `backend/apps/auth/routers/auth.py`, `backend/shared/models.py`, `backend/shared/cors.py`, 마이그레이션 파일. 질문: "`LoginRequest.platform`(기본 admin) 추가가 admin_web·web_client·mobile·구버전 앱을 깨는지, 롤링 배포 중 옛 컨테이너가 market 토큰을 만나도 안전한지". 지적이 있으면 고친다.

- [ ] **3단계: 커밋**

```bash
cd ..
git add backend/shared/models.py backend/apps/auth/schemas.py backend/apps/auth/routers/auth.py \
  backend/shared/cors.py backend/alembic/versions/b3f1c7a9d2e6_user_sessions_market_platform.py \
  backend/tests/test_single_session.py backend/tests/test_cors.py
git commit -m "feat: 로그인 플랫폼 market 추가 — admin_web·market_web 동시 로그인, CORS 오리진 추가

<꼬리말>"
```

- [ ] **4단계: 머지·정리**

```bash
cd <저장소 루트>
git merge --no-ff feature/market-session-platform -m "Merge feature/market-session-platform: 로그인 플랫폼 market

<꼬리말>"
git worktree remove --force ../wt-market-session && git branch -d feature/market-session-platform
```
(`--force` 는 worktree 안의 `.venv` 때문 — 커밋된 내용은 브랜치에 있다.)

---

# 2부. market_web 새 앱 (브랜치 `feature/market-web-app`)

### 작업 6: 설정 파일

**파일(모두 만들기):** `market_web/{package.json, package-lock.json, tsconfig.json, vite.config.js, index.html, Dockerfile, .dockerignore, public/*}`, `market_web/src/{vite-env.d.ts, config.ts, index.css}`

- [ ] **1단계: worktree**

```bash
cd <저장소 루트>
git worktree add -b feature/market-web-app ../wt-market-web dev
cd ../wt-market-web && mkdir -p market_web/src market_web/public
```

- [ ] **2단계: 그대로 복사하는 설정**

```bash
cp admin_web/tsconfig.json admin_web/.dockerignore admin_web/package-lock.json market_web/
cp admin_web/public/favicon.ico admin_web/public/favicon.svg admin_web/public/apple-touch-icon.png admin_web/public/serve.json market_web/public/
```

`serve.json` 이 SPA 딥링크(`/ai-lab` 새로고침)를 처리한다. 명세 4-3 의 `serve -s` 는 쓰지 않는다 — `-s` 는 없는 `/assets/*.js` 요청에도 index.html 을 돌려줘, 배포 직후 옛 화면을 들고 있던 인앱 브라우저가 "데이터를 못 받음"으로 깨진다. `serve.json` 은 `/assets/` 밖 경로만 index.html 로 보내고 HTML 에 no-cache 를 건다(admin_web 과 같은 방식).

- [ ] **3단계: `market_web/package.json`** — admin_web 버전 그대로, 시장 화면이 쓰지 않는 패키지(TipTap 5개, `@tailwindcss/typography`, `marked`, `dompurify`, `echarts`·`echarts-for-react`, radix `popover`·`tooltip`)를 뺀다. import 폐포에서 쓰는 외부 패키지를 계산해 확인한 목록이다(`graphql` 은 `graphql-request` 의 짝 의존성이라 둔다).

```json
{
  "name": "market_web",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run"
  },
  "dependencies": {
    "@radix-ui/react-dialog": "1.3.1",
    "@radix-ui/react-select": "2.4.1",
    "@radix-ui/react-slot": "1.5.0",
    "@radix-ui/react-switch": "1.4.1",
    "@radix-ui/react-tabs": "1.2.1",
    "@tanstack/react-query": "5.107.1",
    "@tanstack/react-virtual": "3.14.26",
    "axios": "^1.7.7",
    "class-variance-authority": "0.7.1",
    "clsx": "2.1.1",
    "graphql": "^16.14.2",
    "graphql-request": "^7.4.0",
    "lightweight-charts": "^4.2.3",
    "lucide-react": "1.72.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.2",
    "tailwind-merge": "3.7.0",
    "zustand": "5.1.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "4.3.5",
    "@tanstack/react-query-devtools": "5.107.1",
    "@testing-library/jest-dom": "6.6.3",
    "@testing-library/react": "16.3.3",
    "@testing-library/user-event": "14.6.10",
    "@types/react": "^18.3.31",
    "@types/react-dom": "^18.3.7",
    "@vitejs/plugin-react": "^4.3.2",
    "jsdom": "25.0.1",
    "tailwindcss": "4.3.5",
    "typescript": "~5.6.3",
    "vite": "^5.4.8",
    "vitest": "2.1.9"
  }
}
```

- [ ] **4단계: lock 정리** — admin_web lock 을 복사해 두었으므로 남는 패키지의 버전은 그대로 유지된다.

```bash
cd market_web && npm install --no-audit --no-fund && npm ci --no-audit --no-fund && cd ..
grep -c '"node_modules/@tiptap' market_web/package-lock.json
```
기대: 설치 오류 없음, 마지막 숫자 `0`.

- [ ] **5단계: `market_web/vite.config.js`**

```js
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 배포 빌드 시 반드시 주입돼야 하는 공개 설정(누락 시 빌드 실패 → 'green-but-broken' 차단)
const REQUIRED = ['VITE_AUTH_BASE_URL', 'VITE_STOCK_API_URL']

export default defineConfig(({ command, mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '')
  if (command === 'build') {
    const missing = REQUIRED.filter((k) => !fileEnv[k] && !process.env[k])
    if (missing.length) {
      throw new Error(
        `[vite build] 필수 환경변수 누락: ${missing.join(', ')} (mode=${mode}). ` +
          `docker build args(VITE_*) 또는 .env.${mode} 를 확인하세요.`,
      )
    }
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], include: ['src/**/*.test.{ts,tsx}'], css: false },
    // admin_web(5173)과 동시에 띄우므로 5174
    server: { port: 5174, host: true },
  }
})
```

- [ ] **6단계: `market_web/index.html`**

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="/favicon.ico" sizes="48x48" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <title>FunNote Market - 시장 데이터</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **7단계: `market_web/Dockerfile`**

```dockerfile
# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# VITE_* 는 빌드타임에 정적 파일로 인라인된다 → docker build args 로 주입.
ARG VITE_AUTH_BASE_URL
ARG VITE_STOCK_API_URL
# 헤더 '관리자 콘솔 ↗' 링크(선택): 비면 링크를 숨긴다
ARG VITE_ADMIN_WEB_URL
ENV VITE_AUTH_BASE_URL=$VITE_AUTH_BASE_URL \
    VITE_STOCK_API_URL=$VITE_STOCK_API_URL \
    VITE_ADMIN_WEB_URL=$VITE_ADMIN_WEB_URL
RUN npm run build

# ---- serve stage (정적 SPA 서버) ----
# 딥링크·캐시 규칙은 dist/serve.json(public/serve.json). '-s' 를 쓰지 않는다(없는 /assets 에 index.html 을 주지 않게)
FROM node:20-alpine
WORKDIR /app
RUN npm install -g serve@14.2.6
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["serve", "dist", "-l", "3000"]
```

- [ ] **8단계: `market_web/src/vite-env.d.ts`**

```ts
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AUTH_BASE_URL?: string
  readonly VITE_STOCK_API_URL?: string
  readonly VITE_ADMIN_WEB_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
```

- [ ] **9단계: `market_web/src/config.ts`**

```ts
// 프론트 공개 설정 — 빌드 타임에 VITE_* 로 주입된다(번들에 그대로 실림). 규칙은 admin_web/src/config.ts 와 같다.
//   local  : `npm run dev`(vite serve). VITE_* 없으면 DEV_FALLBACK(localhost) 사용.
//   develop/product: docker build args 로 주입. 배포 빌드에서 비면 즉시 throw(green-but-broken 차단).
type EnvKey = 'VITE_AUTH_BASE_URL' | 'VITE_STOCK_API_URL'

const DEV_FALLBACK: Record<EnvKey, string> = {
  VITE_AUTH_BASE_URL: 'http://localhost:8001/api/v1', // auth(8001)
  VITE_STOCK_API_URL: 'http://localhost:8002/graphql', // stock(8002)
}

function readEnv(name: EnvKey): string {
  const v = import.meta.env[name]
  if (v) return v
  if (import.meta.env.DEV) return DEV_FALLBACK[name]
  throw new Error(`[config] ${name} 이(가) 빌드에 주입되지 않았습니다. docker build args(VITE_*) 또는 .env 를 확인하세요.`)
}

// auth 서비스(로그인/JWT)
export const AUTH_BASE_URL = readEnv('VITE_AUTH_BASE_URL')
// stock 서비스(GraphQL — 차트/검색. REST 는 /graphql 을 뗀 주소)
export const STOCK_API_URL = readEnv('VITE_STOCK_API_URL')
// 관리자 콘솔(admin_web) 주소 — 선택. 비면 헤더·권한 안내의 링크를 숨긴다
export const ADMIN_WEB_URL: string | undefined =
  import.meta.env.VITE_ADMIN_WEB_URL || (import.meta.env.DEV ? 'http://localhost:5173' : undefined)
```

- [ ] **10단계: `market_web/src/index.css`** — admin_web 것을 바탕으로 블로그 전용 구간(typography 플러그인, prose 색, TipTap 서식)을 지운다.

```bash
python3 - <<'EOF'
src = open('admin_web/src/index.css', encoding='utf-8').read()
src = src.replace("@plugin '@tailwindcss/typography';\n\n", "", 1)
a = src.index("/* 5) typography(prose)")
b = src.index("body {", a)
src = src[:a] + src[b:]
a = src.index("/* TipTap 에디터 본문 서식")
b = src.index("/* 표 숫자 정렬")
src = src[:a] + src[b:]
assert "prose" not in src and "ProseMirror" not in src and "typography" not in src
open('market_web/src/index.css', 'w', encoding='utf-8').write(src)
EOF
```
기대: 오류 없이 끝남(assert 통과).

### 작업 7: 시장 코드 복사

admin_web 의 시장 화면 9개에서 import 를 끝까지 따라가 계산한 파일을 같은 경로로 복사한다(2026-12-01 dev `0c3c35a3` 기준). 계산 결과에서 블로그 알림용 `components/NotificationToaster.tsx` 와 작업 6에서 새로 쓴 `config.ts` 는 뺐다.

- [ ] **1단계: 폴더째 복사** — 아래 폴더의 파일은 전부 시장 화면이 쓴다(계산으로 확인).

```bash
cd ../wt-market-web
for d in components/aiLab components/dailySurge components/finder components/market components/maScreener components/patterns components/ui leaders; do
  mkdir -p "market_web/src/$d" && cp -R "admin_web/src/$d/." "market_web/src/$d/"
done
```

- [ ] **2단계: 낱개 파일 복사**

```bash
cd admin_web
for f in \
  src/main.tsx \
  src/pages/MarketDailySurge.tsx src/pages/MarketDailySurge.test.tsx \
  src/pages/MarketAiLab.tsx src/pages/MarketAiLab.test.tsx \
  src/pages/MarketLeaders.tsx src/pages/MarketLeaders.test.tsx \
  src/pages/MarketMaScreener.tsx src/pages/MarketMaScreener.test.tsx \
  src/pages/MarketFinder.tsx src/pages/MarketFinder.test.tsx \
  src/pages/MarketPatterns.tsx src/pages/MarketPatterns.test.tsx \
  src/pages/MarketThemes.tsx src/pages/MarketStatus.tsx src/pages/MarketVerify.tsx \
  src/api/aiLab.ts src/api/auth.ts src/api/client.ts src/api/dailySurge.ts src/api/finder.ts \
  src/api/maScreener.ts src/api/marketAdmin.ts src/api/stockAuth.ts src/api/stockClient.ts \
  src/components/Pagination.tsx src/components/RequireAuth.tsx src/components/RequirePermission.tsx \
  src/lib/aiLab.ts src/lib/apiError.ts src/lib/chunkReload.ts src/lib/confirm.tsx src/lib/confirm.test.tsx \
  src/lib/dailySurge.ts src/lib/finder.ts src/lib/maScreener.ts src/lib/marketFormat.ts src/lib/permissions.ts \
  src/lib/queryClient.ts src/lib/queryClient.test.ts src/lib/queryClient.server.test.ts \
  src/lib/toast.ts src/lib/utils.ts src/lib/utils.test.ts \
  src/queries/screenerQueries.ts \
  src/store/me.ts src/store/ui.ts src/store/no-whole-store.test.ts \
  src/test/aiLabFixtures.ts src/test/query.tsx src/test/setup.ts \
  src/types/api.ts src/types/finder.ts src/types/marketAdmin.ts src/types/stock.ts; do
  mkdir -p "../market_web/$(dirname "$f")" && cp "$f" "../market_web/$f"
done
cd ..
```

- [ ] **3단계: `market_web/src/api/client.ts` 를 줄인다** — 블로그·게임 클라이언트를 빼고 인증·stock REST 만 둔다. 복사한 파일 중 `blogClient`·`gameClient`·default export·`API_BASE_URL`·`GAME_API_URL` 을 쓰는 곳은 없다(계획 작성 때 grep 으로 확인 — 쓰던 것은 뺀 `NotificationToaster` 하나).

```ts
import axios, { type AxiosError, type AxiosInstance } from 'axios'
import { AUTH_BASE_URL, STOCK_API_URL } from '../config'

// 마이크로서비스별 base URL(빌드 타임 주입, 폴백/fail-fast 는 ../config 참조).
function makeClient(baseURL: string): AxiosInstance {
  const instance = axios.create({ baseURL, headers: { 'Content-Type': 'application/json' } })

  // 요청마다 저장된 JWT 를 Authorization 헤더에 첨부
  instance.interceptors.request.use((config) => {
    const token = localStorage.getItem('token')
    if (token) config.headers.Authorization = `Bearer ${token}`
    return config
  })

  // 401 응답 시 토큰 정리 후 로그인 화면으로
  instance.interceptors.response.use(
    (res) => res,
    (error: AxiosError) => {
      if (error.response?.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        if (!window.location.pathname.startsWith('/login')) window.location.href = '/login'
      }
      return Promise.reject(error)
    },
  )
  return instance
}

// 인증 서비스(로그인/JWT)
export const authClient = makeClient(AUTH_BASE_URL)
// stock_api REST(테마 보정·데이터 현황 등) — GraphQL 엔드포인트에서 /graphql 을 뗀 주소
export const stockAdminClient = makeClient(STOCK_API_URL.replace(/\/graphql\/?$/, ''))
```

- [ ] **4단계: 로그인 플랫폼 테스트 먼저** — `market_web/src/api/auth.test.ts`

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.fn()
vi.mock('./client', () => ({ authClient: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }))

import { login } from './auth'

describe('login', () => {
  beforeEach(() => {
    post.mockReset()
    localStorage.clear()
  })

  it('market 플랫폼으로 로그인한다(admin_web 세션을 끊지 않게)', async () => {
    post.mockResolvedValue({ data: { access_token: 't', token_type: 'bearer', user: { id: 1, role: 'ADMIN' } } })
    await login('a@b.c', 'pw')
    expect(post).toHaveBeenCalledWith('/auth/login', { email: 'a@b.c', password: 'pw', platform: 'market' })
    expect(localStorage.getItem('token')).toBe('t')
  })
})
```

실행: `cd market_web && npx vitest run src/api/auth.test.ts`
기대: 실패(요청 본문에 `platform` 없음).

- [ ] **5단계: `market_web/src/api/auth.ts` 의 `login` 수정**

```ts
// 인증 API + 로컬 토큰/유저 저장 관리. platform=market — admin_web(admin)과 세션을 따로 세어 두 웹에 동시에 로그인한다
export const login = async (email: string, password: string): Promise<TokenResponse> => {
  const { data } = await authClient.post<TokenResponse>('/auth/login', { email, password, platform: 'market' })
  localStorage.setItem('token', data.access_token)
  localStorage.setItem('user', JSON.stringify(data.user))
  return data
}
```

실행: `npx vitest run src/api/auth.test.ts` → 통과.

### 작업 8: 메뉴·권한 표 (`navPermissions`)

**파일:** 만들기 `market_web/src/lib/navPermissions.ts`, `market_web/src/lib/navPermissions.test.ts`

- [ ] **1단계: 테스트 먼저**

```ts
import { describe, expect, it } from 'vitest'
import type { AdminPermissionKey, UserOut } from '../types/api'
import { MARKET_NAV, NAV_PERMS, firstAllowedPath } from './navPermissions'

const user = (permissions: AdminPermissionKey[]): UserOut =>
  ({ id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions })

describe('navPermissions', () => {
  it('메뉴 9개 — 종목 분석 6 · 데이터 운영 3', () => {
    expect(MARKET_NAV.map((g) => g.items.length)).toEqual([6, 3])
    expect(Object.keys(NAV_PERMS)).toHaveLength(9)
  })
  it('SCREENER_VIEW 면 급등락·테마 분석부터', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW']))).toBe('/daily-surge')
  })
  it('DATA_PIPELINE 만 있으면 테마 보정부터', () => {
    expect(firstAllowedPath(user(['DATA_PIPELINE']))).toBe('/themes')
  })
  it('시장 권한이 없으면 /no-access', () => {
    expect(firstAllowedPath(user(['CONTENT_MANAGE']))).toBe('/no-access')
    expect(firstAllowedPath(null)).toBe('/no-access')
  })
})
```

실행: `npx vitest run src/lib/navPermissions.test.ts` → 실패(모듈 없음).

- [ ] **2단계: 구현**

```ts
import { hasPermission } from './permissions'
import type { AdminPermissionKey, UserOut } from '../types/api'

// market_web 메뉴(경로) → 필요한 권한(하나라도 있으면 열림). 서버 가드와 같은 대응 — 명세 2-1 표
export interface MarketNavItem {
  to: string
  label: string
  icon: string
  perms: AdminPermissionKey[]
}
export interface MarketNavGroup {
  title: string
  items: MarketNavItem[]
}

// 사이드바 순서 = 첫 화면 탐색 순서. 스크리너는 사용자 화면 노출 스위치와 무관하게 항상 보인다(CLAUDE.md 8번)
export const MARKET_NAV: MarketNavGroup[] = [
  {
    title: '종목 분석',
    items: [
      { to: '/daily-surge', label: '급등락·테마 분석', icon: '🔥', perms: ['SCREENER_VIEW'] },
      { to: '/ai-lab', label: 'AI 종목 심층 분석', icon: '🧠', perms: ['SCREENER_VIEW'] },
      { to: '/leaders', label: '주도주', icon: '🏆', perms: ['SCREENER_VIEW'] },
      { to: '/ma-screener', label: '5·20 정배열 스크리너', icon: '📈', perms: ['SCREENER_VIEW'] },
      { to: '/finder', label: '조건검색', icon: '🔎', perms: ['SCREENER_VIEW'] },
      { to: '/patterns', label: '차트 패턴', icon: '📐', perms: ['SCREENER_VIEW'] },
    ],
  },
  {
    title: '데이터 운영',
    items: [
      { to: '/themes', label: '테마 보정', icon: '🏷️', perms: ['DATA_PIPELINE'] },
      { to: '/status', label: '데이터 현황', icon: '🩺', perms: ['SCREENER_VIEW', 'DATA_PIPELINE'] },
      { to: '/verify', label: '데이터 검증', icon: '🔍', perms: ['SCREENER_VIEW'] },
    ],
  },
]

export const NAV_PERMS: Record<string, AdminPermissionKey[]> = Object.fromEntries(
  MARKET_NAV.flatMap((g) => g.items.map((i) => [i.to, i.perms])),
)

/** 로그인 직후·없는 주소 → 이 관리자가 열 수 있는 첫 메뉴. 하나도 없으면 권한 안내(/no-access — 가드 밖이라 반복 이동 없음) */
export function firstAllowedPath(user: UserOut | null): string {
  const hit = MARKET_NAV.flatMap((g) => g.items).find((i) => hasPermission(user, ...i.perms))
  return hit ? hit.to : '/no-access'
}
```

실행: `npx vitest run src/lib/navPermissions.test.ts` → 통과.

### 작업 9: 로그인·권한 안내 화면

**파일:** 만들기 `market_web/src/pages/LoginPage.tsx`, `market_web/src/pages/LoginPage.test.tsx`, `market_web/src/pages/NoAccessPage.tsx`

- [ ] **1단계: 테스트 먼저** — `LoginPage.test.tsx`

```tsx
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const login = vi.fn()
const logout = vi.fn()
vi.mock('../api/auth', () => ({ login: (...a: unknown[]) => login(...a), logout: () => logout(), getUser: () => null }))

import LoginPage from './LoginPage'
import { useMeStore } from '../store/me'

function renderLogin() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<p>홈</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function submit() {
  await userEvent.type(screen.getByPlaceholderText('아이디'), 'a@b.c')
  await userEvent.type(screen.getByPlaceholderText('비밀번호'), 'pw')
  await userEvent.click(screen.getByRole('button', { name: '로그인' }))
}

describe('LoginPage', () => {
  beforeEach(() => {
    login.mockReset()
    logout.mockReset()
    useMeStore.setState({ user: null })
  })

  it('관리자가 아니면 로그인을 취소하고 안내한다', async () => {
    login.mockResolvedValue({ access_token: 't', token_type: 'bearer', user: { id: 2, role: 'FREE' } })
    renderLogin()
    await submit()
    expect(await screen.findByText('관리자 권한이 필요합니다.')).toBeInTheDocument()
    expect(logout).toHaveBeenCalled()
    expect(useMeStore.getState().user).toBeNull()
  })

  it('관리자면 원래 가려던 곳(기본 /)으로 이동한다', async () => {
    login.mockResolvedValue({ access_token: 't', token_type: 'bearer', user: { id: 1, role: 'ADMIN' } })
    renderLogin()
    await submit()
    expect(await screen.findByText('홈')).toBeInTheDocument()
  })
})
```

실행: `npx vitest run src/pages/LoginPage.test.tsx` → 실패(모듈 없음).

- [ ] **2단계: `LoginPage.tsx`** — admin_web 로그인 화면을 바탕으로 제목을 바꾸고 role 검사를 더한다. admin_web 로그인 화면에는 이 검사가 없고(명세 4-4 의 "기존과 동일"은 사실과 다름), 서버 `/login` 도 일반 회원에게 토큰을 주므로 여기서 막는다. 원래 가려던 주소의 쿼리(`?ticker=`)도 지킨다.

```tsx
import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import type { AxiosError } from 'axios'
import { login, logout } from '../api/auth'
import { useMeStore } from '../store/me'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: Location } | null)?.from
  const target = from ? `${from.pathname}${from.search ?? ''}` : '/'

  const setMe = useMeStore((s) => s.setUser)
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await login(loginId.trim(), password)
      // 서버 /login 은 일반 회원도 토큰을 준다 — 시장 데이터 웹은 관리자 전용이라 여기서 되돌린다
      if (res.user.role !== 'ADMIN') {
        logout()
        setError('관리자 권한이 필요합니다.')
        return
      }
      setMe(res.user)
      navigate(target, { replace: true })
    } catch (caught) {
      const err = caught as AxiosError
      if (!err.response) setError('서버에 연결할 수 없습니다. 인증 서버(8001)가 실행 중인지 확인하세요.')
      else if (err.response.status === 401) setError('아이디 또는 비밀번호가 올바르지 않습니다.')
      else if (err.response.status === 403) setError('사용 중지된 계정입니다. 슈퍼 관리자에게 문의하세요.')
      else setError(`로그인 실패 (HTTP ${err.response.status})`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <h1 className="mb-1 text-center text-xl font-bold text-slate-900">
          <img src="/favicon.svg" alt="" aria-hidden className="mr-1 inline-block h-6 w-6 align-[-5px]" />FunNote <span className="text-indigo-600">Market</span>
        </h1>
        <p className="mb-6 text-center text-sm text-slate-400">시장 데이터 관리자 로그인</p>

        {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-600">{error}</p>}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-600">아이디</label>
            <input
              type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="아이디"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-600">비밀번호</label>
            <input
              type="password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} placeholder="비밀번호"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
            />
          </div>
          <button
            type="submit" disabled={loading}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? '로그인 중…' : '로그인'}
          </button>
        </form>
      </div>
    </div>
  )
}
```

실행: `npx vitest run src/pages/LoginPage.test.tsx` → 통과.

- [ ] **3단계: `NoAccessPage.tsx`**

```tsx
import { useNavigate } from 'react-router-dom'
import { logout } from '../api/auth'
import { ADMIN_WEB_URL } from '../config'
import { useMeStore } from '../store/me'

// 관리자지만 시장 권한(SCREENER_VIEW·DATA_PIPELINE)이 하나도 없을 때 — 가드 밖에 두어 반복 이동이 없다
export default function NoAccessPage() {
  const navigate = useNavigate()
  const setUser = useMeStore((s) => s.setUser)
  const onLogout = () => {
    logout()
    setUser(null)
    navigate('/login', { replace: true })
  }
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-3xl">🔒</p>
        <p className="mt-2 font-bold text-slate-800">시장 데이터를 볼 권한이 없어요</p>
        <p className="mt-1 text-sm text-slate-500">필요하면 슈퍼 관리자에게 '스크리너 보기' 또는 '데이터 파이프라인' 권한을 요청하세요.</p>
        <div className="mt-6 flex justify-center gap-2">
          {ADMIN_WEB_URL && (
            <a href={ADMIN_WEB_URL} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              관리자 콘솔로
            </a>
          )}
          <button onClick={onLogout} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
            로그아웃
          </button>
        </div>
      </div>
    </div>
  )
}
```

### 작업 10: 사이드바·레이아웃

**파일:** 만들기 `market_web/src/components/Sidebar.tsx`, `market_web/src/components/Layout.tsx`

- [ ] **1단계: `Sidebar.tsx`** — 구조는 admin_web 사이드바(데스크톱 고정 + 모바일 Radix Dialog 드로어)와 같고, 메뉴는 `MARKET_NAV` 를 쓴다.

```tsx
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { hasPermission } from '../lib/permissions'
import { MARKET_NAV } from '../lib/navPermissions'
import { useMeStore } from '../store/me'
import { useUiStore } from '../store/ui'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
    isActive ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
  }`

function SidebarContent() {
  const closeSidebar = useUiStore((s) => s.closeSidebar)
  const user = useMeStore((s) => s.user)
  // 권한 없는 메뉴는 숨기고, 다 숨겨진 묶음은 제목까지 뺀다
  const groups = MARKET_NAV
    .map((g) => ({ ...g, items: g.items.filter((i) => hasPermission(user, ...i.perms)) }))
    .filter((g) => g.items.length > 0)
  return (
    <nav className="flex flex-col gap-6 p-4">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{group.title}</p>
          <div className="flex flex-col gap-1">
            {group.items.map((item) => (
              <NavLink key={item.to} to={item.to} className={linkClass} onClick={closeSidebar}>
                <span>{item.icon}</span>
                {item.label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}

export default function Sidebar() {
  const { sidebarOpen, closeSidebar } = useUiStore(useShallow((s) => ({ sidebarOpen: s.sidebarOpen, closeSidebar: s.closeSidebar })))

  // 드로어를 연 채 넓은 화면(lg)이 되면 닫는다 — 열린 채 남으면 넓은 화면에서도 스크롤 잠금이 걸린다
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = () => { if (mq.matches) closeSidebar() }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [closeSidebar])

  return (
    <>
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white lg:block">
        <SidebarContent />
      </aside>
      <DialogPrimitive.Root open={sidebarOpen} onOpenChange={(o) => { if (!o) closeSidebar() }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/40 lg:hidden" />
          <DialogPrimitive.Content asChild aria-describedby={undefined}>
            <aside className="fixed left-0 top-0 z-40 h-full w-64 border-r border-slate-200 bg-white shadow-xl lg:hidden">
              <DialogPrimitive.Title className="sr-only">메뉴</DialogPrimitive.Title>
              <SidebarContent />
            </aside>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  )
}
```

- [ ] **2단계: `Layout.tsx`** — 시장 화면은 모두 표·2단 구성이라 본문 폭은 항상 `max-w-7xl`. 블로그 알림(`NotificationToaster`)은 넣지 않는다.

```tsx
import { useEffect } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { logout, refreshMe } from '../api/auth'
import { ADMIN_WEB_URL } from '../config'
import { tierLabel } from '../lib/permissions'
import { useMeStore } from '../store/me'
import { useUiStore } from '../store/ui'
import Sidebar from './Sidebar'

export default function Layout() {
  const navigate = useNavigate()
  const user = useMeStore((s) => s.user)
  const setUser = useMeStore((s) => s.setUser)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)

  // 저장된 로그인 정보의 권한이 바뀌었을 수 있어 화면을 열 때 한 번 최신으로 맞춘다
  useEffect(() => {
    let alive = true
    refreshMe().then((u) => {
      if (alive && u) setUser(u)
    })
    return () => {
      alive = false
    }
  }, [setUser])

  const onLogout = () => {
    logout()
    setUser(null)
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <button onClick={toggleSidebar} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="메뉴">
              ☰
            </button>
            <h1 className="text-lg font-bold text-slate-900">
              <img src="/favicon.svg" alt="" aria-hidden className="mr-1 inline-block h-6 w-6 align-[-5px]" />FunNote <span className="text-indigo-600">Market</span>
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {ADMIN_WEB_URL && (
              <a href={ADMIN_WEB_URL} target="_blank" rel="noopener noreferrer" className="hidden text-sm font-medium text-indigo-600 hover:underline sm:inline">
                관리자 콘솔 ↗
              </a>
            )}
            {user && (
              <span className="hidden truncate text-sm text-slate-500 md:inline">
                {user.nickname || user.email}
                <span className="ml-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-600">{tierLabel(user)}</span>
              </span>
            )}
            <button onClick={onLogout} className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              로그아웃
            </button>
          </div>
        </div>
      </header>
      <div className="flex flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
```

### 작업 11: 라우트(App) — 첫 화면·옛 주소 이동

**파일:** 만들기 `market_web/src/App.tsx`, `market_web/src/App.test.tsx`

- [ ] **1단계: 테스트 먼저** — 무거운 화면·레이아웃은 가짜로 바꾸고 라우팅만 본다.

```tsx
import { render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminPermissionKey } from './types/api'

function Probe({ name }: { name: string }) {
  const { pathname, search } = useLocation()
  return <p>{`${name}|${pathname}${search}`}</p>
}
vi.mock('./components/Layout', async () => {
  const { Outlet } = await import('react-router-dom')
  return { default: () => <Outlet /> }
})
vi.mock('./pages/MarketDailySurge', () => ({ default: () => <Probe name="급등락" /> }))
vi.mock('./pages/MarketAiLab', () => ({ default: () => <Probe name="AI" /> }))
vi.mock('./pages/MarketLeaders', () => ({ default: () => <Probe name="주도주" /> }))
vi.mock('./pages/MarketMaScreener', () => ({ default: () => <Probe name="정배열" /> }))
vi.mock('./pages/MarketFinder', () => ({ default: () => <Probe name="조건검색" /> }))
vi.mock('./pages/MarketPatterns', () => ({ default: () => <Probe name="패턴" /> }))
vi.mock('./pages/MarketThemes', () => ({ default: () => <Probe name="테마" /> }))
vi.mock('./pages/MarketStatus', () => ({ default: () => <Probe name="현황" /> }))
vi.mock('./pages/MarketVerify', () => ({ default: () => <Probe name="검증" /> }))

import App from './App'
import { useMeStore } from './store/me'

function signIn(permissions: AdminPermissionKey[]) {
  localStorage.setItem('token', 't')
  useMeStore.setState({ user: { id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions } })
}
const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

describe('App 라우트', () => {
  beforeEach(() => localStorage.clear())

  it('옛 주소 /market/ai-lab?ticker= 는 쿼리를 지닌 채 /ai-lab 으로', async () => {
    signIn(['SCREENER_VIEW'])
    at('/market/ai-lab?ticker=005930')
    expect(await screen.findByText('AI|/ai-lab?ticker=005930')).toBeInTheDocument()
  })

  it('첫 화면 — SCREENER_VIEW 면 급등락', async () => {
    signIn(['SCREENER_VIEW'])
    at('/')
    expect(await screen.findByText('급등락|/daily-surge')).toBeInTheDocument()
  })

  it('첫 화면 — DATA_PIPELINE 만 있으면 테마 보정', async () => {
    signIn(['DATA_PIPELINE'])
    at('/')
    expect(await screen.findByText('테마|/themes')).toBeInTheDocument()
  })

  it('시장 권한이 없으면 권한 안내에서 멈춘다', async () => {
    signIn(['CONTENT_MANAGE'])
    at('/')
    expect(await screen.findByText('시장 데이터를 볼 권한이 없어요')).toBeInTheDocument()
  })

  it('토큰이 없으면 로그인 화면', async () => {
    at('/leaders')
    expect(await screen.findByRole('button', { name: '로그인' })).toBeInTheDocument()
  })
})
```

실행: `npx vitest run src/App.test.tsx` → 실패(모듈 없음).

- [ ] **2단계: `App.tsx`**

```tsx
import type { ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import RequireAuth from './components/RequireAuth'
import RequirePermission from './components/RequirePermission'
import { firstAllowedPath, NAV_PERMS } from './lib/navPermissions'
import { useMeStore } from './store/me'
import LoginPage from './pages/LoginPage'
import NoAccessPage from './pages/NoAccessPage'
import MarketDailySurge from './pages/MarketDailySurge'
import MarketAiLab from './pages/MarketAiLab'
import MarketLeaders from './pages/MarketLeaders'
import MarketMaScreener from './pages/MarketMaScreener'
import MarketFinder from './pages/MarketFinder'
import MarketPatterns from './pages/MarketPatterns'
import MarketThemes from './pages/MarketThemes'
import MarketStatus from './pages/MarketStatus'
import MarketVerify from './pages/MarketVerify'

// 첫 화면 — 권한 있는 첫 메뉴로(없으면 /no-access)
function HomeRedirect() {
  const user = useMeStore((s) => s.user)
  return <Navigate to={firstAllowedPath(user)} replace />
}

// admin_web 시절 주소(/market/…)·북마크 → 같은 화면으로(쿼리·해시 보존)
function LegacyMarketRedirect() {
  const { pathname, search, hash } = useLocation()
  return <Navigate to={`/${pathname.replace(/^\/market\/?/, '')}${search}${hash}`} replace />
}

const guard = (path: string, page: ReactElement) => (
  <RequirePermission perms={NAV_PERMS[path] ?? []}>{page}</RequirePermission>
)

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/no-access" element={<RequireAuth><NoAccessPage /></RequireAuth>} />
      <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<HomeRedirect />} />
        <Route path="daily-surge" element={guard('/daily-surge', <MarketDailySurge />)} />
        <Route path="ai-lab" element={guard('/ai-lab', <MarketAiLab />)} />
        <Route path="leaders" element={guard('/leaders', <MarketLeaders />)} />
        <Route path="ma-screener" element={guard('/ma-screener', <MarketMaScreener />)} />
        <Route path="finder" element={guard('/finder', <MarketFinder />)} />
        <Route path="patterns" element={guard('/patterns', <MarketPatterns />)} />
        <Route path="themes" element={guard('/themes', <MarketThemes />)} />
        <Route path="status" element={guard('/status', <MarketStatus />)} />
        <Route path="verify" element={guard('/verify', <MarketVerify />)} />
        <Route path="market/*" element={<LegacyMarketRedirect />} />
        <Route path="*" element={<HomeRedirect />} />
      </Route>
    </Routes>
  )
}
```

실행: `npx vitest run src/App.test.tsx` → 통과.

### 작업 12: 내부 링크 정리

**파일(market_web 안에서만 고친다):**
`src/pages/MarketLeaders.tsx:163`, `src/pages/MarketMaScreener.tsx:223`, `src/components/market/ScreenDatasetStatus.tsx:63`, `src/components/dailySurge/DetailPanel.tsx:94`, `src/components/finder/FinderDetail.tsx:52,55`, `src/components/patterns/PatternDetail.tsx:106,109`, `src/components/maScreener/MaScreenerDetail.tsx:49,52`, `src/leaders/components/screener/TodayPicks.tsx:62`, `src/leaders/components/screener/CanslimDetail.tsx:106,110`
(명세 2-2 목록에는 `ScreenDatasetStatus.tsx` 가 빠져 있어 더했다. 옛 주소가 와도 작업 11의 이동이 받아 주지만, 내부 링크는 바로 새 주소를 쓰게 한다.)

- [ ] **1단계: 일괄 치환** (market_web 폴더에서)

```bash
grep -rlE "['\"\`]/market/(ai-lab|verify|status)" src | grep -v '\.test\.' | while read -r f; do
  sed -i '' -E "s#(['\"\`])/market/(ai-lab|verify|status)#\1/\2#g" "$f"
done
grep -rnE "['\"\`]/market/" src | grep -v '\.test\.' | grep -v 'App.tsx'
```
기대: 마지막 grep 출력 없음. 리눅스에서는 `sed -i ''` 대신 `sed -i`.

### 작업 13: 검증·커밋·머지

- [ ] **1단계: 타입·테스트·빌드** (market_web 폴더에서)

```bash
npx tsc --noEmit
npm test
VITE_AUTH_BASE_URL=https://build-check.invalid/api/v1 VITE_STOCK_API_URL=https://build-check.invalid/graphql npm run build
```
기대: tsc 오류 0. vitest 전부 통과(복사한 테스트 파일 20개 + 새 테스트 4개 파일). 빌드 성공.
tsc 가 "모듈을 찾을 수 없음"을 내면 admin_web 에서 그 파일을 같은 경로로 복사하고 다시 돌린다(계획 작성 때 계산으로는 0개).

- [ ] **2단계: env 누락 시 빌드 실패 확인**

```bash
env -u VITE_AUTH_BASE_URL -u VITE_STOCK_API_URL npx vite build; echo "exit=$?"
rm -r dist
```
기대: `[vite build] 필수 환경변수 누락: VITE_AUTH_BASE_URL, VITE_STOCK_API_URL` 과 `exit=1`.

- [ ] **3단계: 커밋** — `node_modules`·`dist` 가 커밋되지 않는지 먼저 확인한다.

```bash
cd ..
git status --short --untracked-files=all market_web | grep -E "node_modules|/dist/" && echo "제외 안 됨 — .gitignore 확인" || echo "ok"
git add market_web
git commit -m "feat: 시장 데이터 독립 웹 market_web — 화면 9개 이관, market 플랫폼 로그인, 옛 /market/ 주소 이동

<꼬리말>"
```
기대: `ok`. 아니면 `market_web/.gitignore` 에 `node_modules`·`dist` 두 줄을 만들고 다시 확인한다.

- [ ] **4단계: 리뷰** — 리뷰어 하나(`ecc:react-reviewer`)에 이번에 새로 쓴 파일만 넘긴다: `market_web/src/{App.tsx, components/Layout.tsx, components/Sidebar.tsx, pages/LoginPage.tsx, pages/NoAccessPage.tsx, lib/navPermissions.ts, config.ts, api/client.ts, api/auth.ts}`, `market_web/vite.config.js`, `market_web/Dockerfile`. 복사한 파일은 기존 코드라 넘기지 않는다. 지적을 고친 뒤 다시 커밋한다.

- [ ] **5단계: 머지·정리**

```bash
cd <저장소 루트>
git merge --no-ff feature/market-web-app -m "Merge feature/market-web-app: 시장 데이터 독립 웹 market_web

<꼬리말>"
git worktree remove --force ../wt-market-web && git branch -d feature/market-web-app
```
(`--force` 는 worktree 안의 `node_modules` 때문 — 커밋된 내용은 브랜치에 있다.)

---

# 3부. admin_web 정리 (브랜치 `feature/admin-web-market-link`)

### 작업 14: 설정 — `MARKET_WEB_URL`

**파일:** `admin_web/src/config.ts`(끝에 추가), `admin_web/src/vite-env.d.ts`, `admin_web/Dockerfile`

- [ ] **1단계: worktree**

```bash
cd <저장소 루트>
git worktree add -b feature/admin-web-market-link ../wt-admin-market dev
cd ../wt-admin-market/admin_web && npm ci --no-audit --no-fund
```

- [ ] **2단계: `config.ts` 끝에 추가**

```ts
// 시장 데이터 웹(market_web) 주소 — 선택. 사이드바 '시장 분석 웹 ↗' 링크용.
//   dev(vite serve): 미설정 시 localhost:5174 / 배포 빌드: 미설정이면 링크를 숨긴다(빌드는 깨지 않음)
export const MARKET_WEB_URL: string | undefined =
  import.meta.env.VITE_MARKET_WEB_URL || (import.meta.env.DEV ? 'http://localhost:5174' : undefined)
```

- [ ] **3단계: `vite-env.d.ts`** — `ImportMetaEnv` 의 `VITE_GAME_API_URL` 다음 줄에 `readonly VITE_MARKET_WEB_URL?: string` 추가.

- [ ] **4단계: `Dockerfile`** — `ARG VITE_GAME_API_URL` 줄부터 `ENV` 블록 끝까지를 다음으로 바꾼다.

```dockerfile
ARG VITE_GAME_API_URL
# 시장 데이터 웹 링크(선택): 비면 사이드바 링크를 숨김
ARG VITE_MARKET_WEB_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_AUTH_BASE_URL=$VITE_AUTH_BASE_URL \
    VITE_STOCK_API_URL=$VITE_STOCK_API_URL \
    VITE_GAME_API_URL=$VITE_GAME_API_URL \
    VITE_MARKET_WEB_URL=$VITE_MARKET_WEB_URL
```

### 작업 15: 첫 화면에서 옮긴 메뉴 건너뛰기

**파일:** 고치기 `admin_web/src/lib/navPermissions.ts`, 만들기 `admin_web/src/lib/navPermissions.test.ts`

- [ ] **1단계: 테스트 먼저**

```ts
import { describe, expect, it } from 'vitest'
import type { AdminPermissionKey, UserOut } from '../types/api'
import { MOVED_TO_MARKET_WEB, NAV_PERMS, firstAllowedPath } from './navPermissions'

const user = (permissions: AdminPermissionKey[]): UserOut =>
  ({ id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions })

describe('admin_web firstAllowedPath', () => {
  it('market_web 으로 옮긴 9개 경로는 NAV_PERMS 에 남아 있다(Zero Deletion — 직접 주소로 열린다)', () => {
    expect(MOVED_TO_MARKET_WEB.size).toBe(9)
    for (const p of MOVED_TO_MARKET_WEB) expect(NAV_PERMS[p]).toBeDefined()
  })
  it('시장 권한만 있으면 옮긴 화면이 아니라 비밀번호 변경으로', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW', 'DATA_PIPELINE']))).toBe('/account/password')
  })
  it('스크리너 탭 설정 권한은 그대로 첫 화면이 된다', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW', 'SCREENER_SETTINGS']))).toBe('/market/screener')
  })
  it('콘텐츠 권한은 기존대로 게시판부터', () => {
    expect(firstAllowedPath(user(['CONTENT_MANAGE']))).toBe('/boards')
  })
})
```

실행: `npx vitest run src/lib/navPermissions.test.ts` → 실패(`MOVED_TO_MARKET_WEB` 없음).

- [ ] **2단계: 구현** — `NAV_PERMS` 는 그대로 두고, 그 아래에 집합을 더하고 `firstAllowedPath` 를 바꾼다.

```ts
// market_web 으로 옮긴 화면(2026-12-01) — 사이드바·첫 화면에서만 뺀다. 라우트·NAV_PERMS 는 롤백용으로 남긴다
export const MOVED_TO_MARKET_WEB = new Set<string>([
  '/market/daily-surge',
  '/market/ai-lab',
  '/market/themes',
  '/market/status',
  '/market/verify',
  '/market/leaders',
  '/market/ma-screener',
  '/market/finder',
  '/market/patterns',
])

/** 로그인 직후·없는 주소 → 이 관리자가 열 수 있는 첫 메뉴(표 순서, 옮긴 화면 제외). 하나도 없으면 비밀번호 변경 */
export function firstAllowedPath(user: UserOut | null): string {
  const hit = Object.entries(NAV_PERMS).find(
    ([path, perms]) => !MOVED_TO_MARKET_WEB.has(path) && hasPermission(user, ...perms),
  )
  return hit ? hit[0] : '/account/password'
}
```

실행: `npx vitest run src/lib/navPermissions.test.ts` → 통과.

### 작업 16: 사이드바 — 옮긴 메뉴 숨기고 링크 달기

**파일:** 고치기 `admin_web/src/components/Sidebar.tsx`, 만들기 `admin_web/src/components/Sidebar.test.tsx`

- [ ] **1단계: 테스트 먼저**

```tsx
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { AdminPermissionKey } from '../types/api'

vi.mock('../config', async (orig) => ({ ...(await orig<typeof import('../config')>()), MARKET_WEB_URL: 'https://market.example' }))

import Sidebar from './Sidebar'
import { useMeStore } from '../store/me'

function show(permissions: AdminPermissionKey[]) {
  useMeStore.setState({ user: { id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions } })
  render(<MemoryRouter><Sidebar /></MemoryRouter>)
}

describe('admin_web 사이드바', () => {
  it('market_web 으로 옮긴 메뉴는 보이지 않는다', () => {
    show(['SCREENER_VIEW', 'DATA_PIPELINE', 'SCREENER_SETTINGS'])
    for (const label of ['급등락·테마 분석', 'AI 종목 심층 분석', '주도주', '조건검색', '차트 패턴', '테마 보정', '데이터 현황', '데이터 검증', '5·20 정배열 스크리너']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
    expect(screen.getByText('스크리너 탭 설정')).toBeInTheDocument()
  })

  it('시장 권한이 있으면 시장 분석 웹 링크를 새 탭으로 단다', () => {
    show(['SCREENER_VIEW'])
    const link = screen.getByRole('link', { name: /시장 분석 웹/ })
    expect(link).toHaveAttribute('href', 'https://market.example')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('시장 권한이 없으면 링크도 없다', () => {
    show(['CONTENT_MANAGE'])
    expect(screen.queryByRole('link', { name: /시장 분석 웹/ })).not.toBeInTheDocument()
  })
})
```

실행: `npx vitest run src/components/Sidebar.test.tsx` → 실패(메뉴가 보이고 링크가 없음).

- [ ] **2단계: `Sidebar.tsx` 수정**
  1. import 추가: `import { MARKET_WEB_URL } from '../config'`
  2. `'시장 데이터'` 그룹을 다음으로 바꾼다(옮긴 9개 항목만 뺀다 — 화면 코드는 남는다).

  ```tsx
  {
    title: '시장 데이터',
    // 급등락·AI 분석·스크리너 등 9개는 market_web 으로 옮겼다(2026-12-01) — 아래 '시장 분석 웹 ↗' 링크로 연다.
    // admin_web 의 해당 라우트·화면 코드는 롤백용으로 남아 있다(주소 직접 입력 시 열림)
    items: [{ to: '/market/screener', label: '스크리너 탭 설정', icon: '🗂️' }],
  },
  ```
  3. `SidebarContent` 의 `</nav>` 바로 앞(그룹 목록 `map` 다음)에 넣는다.

  ```tsx
      {MARKET_WEB_URL && hasPermission(user, 'SCREENER_VIEW', 'DATA_PIPELINE') && (
        <div>
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">시장 분석</p>
          <a
            href={MARKET_WEB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass({ isActive: false })}
            onClick={closeSidebar}
          >
            <span>📊</span>
            시장 분석 웹 ↗
          </a>
        </div>
      )}
  ```

실행: `npx vitest run src/components/Sidebar.test.tsx` → 통과.

### 작업 17: 동결 주석

**대상:** admin_web 의 시장 전용 소스 88개(테스트 제외). 계획 작성 때 "시장 화면에서 닿는 파일 − 다른 화면(`main.tsx` 에서 시장 화면을 빼고 닿는 파일)에서 닿는 파일"로 계산한 결과이고, 아래 규칙과 정확히 같다. 공용 UI(`components/ui/*`, `components/Pagination.tsx`)와 다른 화면도 쓰는 `lib/marketFormat.ts`·`types/api.ts`·`types/stock.ts`·`api/client.ts` 등은 넣지 않는다 — 동결하면 다른 세션이 admin_web 공용 코드를 못 고치게 된다.

- [ ] **1단계: 주석 넣기** (worktree 의 admin_web 폴더에서)

```bash
LINE='// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.'
{ ls src/pages/Market*.tsx | grep -v '\.test\.'
  find src/components/aiLab src/components/dailySurge src/components/finder src/components/market \
       src/components/maScreener src/components/patterns src/leaders -type f ! -name '*.test.*'
  ls src/api/{aiLab,dailySurge,finder,maScreener,marketAdmin}.ts src/lib/{aiLab,dailySurge,finder,maScreener}.ts \
     src/queries/screenerQueries.ts src/types/{finder,marketAdmin}.ts
} | while read -r f; do
  head -1 "$f" | grep -q '^// 동결(' || { printf '%s\n' "$LINE" | cat - "$f" > "$f.tmp" && mv "$f.tmp" "$f"; }
done
grep -rl '^// 동결(' src | wc -l
```
기대: `88`(다시 돌려도 늘지 않음).

### 작업 18: CLAUDE.md 8번 규칙

**파일:** 고치기 루트 `CLAUDE.md` (Claude Code Rules 8번)

- [ ] **1단계:** 8번 항목 전체를 다음으로 바꾼다.

```markdown
8. **스크리너 기능은 시장 데이터 웹(`market_web`) 상시 포함**: 사용자 웹(`web_client`)·모바일(`mobile`)에서 스크리너 탭이 스위치(`screener_features`)로 숨겨져 있거나 비노출이더라도, **모든 스크리너 관련 기능(`주도주`, `5·20 정배열 스크리너`, `조건검색`, `차트 패턴` 및 향후 추가되는 모든 스크리너 항목)은 `market_web` 사이드바(`종목 분석` 그룹)에 항상 추가·노출**하여 관리자가 상시 열람할 수 있게 하세요. 관리자 웹(`admin_web`) 사이드바에는 `시장 분석 웹 ↗` 링크를 두고, admin_web 의 옛 시장 화면(파일 첫 줄 `// 동결(`)은 고치지 않습니다(상용 안정화 후 삭제 예정). 스크리너 탭 노출 스위치 설정(`/market/screener`)은 admin_web 에 남습니다.
```

### 작업 19: 검증·커밋·머지

- [ ] **1단계** (worktree 의 admin_web 폴더에서)

```bash
npx tsc --noEmit
npm test
VITE_API_BASE_URL=https://build-check.invalid/api/v1 VITE_AUTH_BASE_URL=https://build-check.invalid/api/v1 \
  VITE_STOCK_API_URL=https://build-check.invalid/graphql npm run build && rm -r dist
```
기대: 오류 0, 테스트 전부 통과(새 테스트 2개 파일 포함), 빌드 성공.

- [ ] **2단계: 커밋** — 이미 추적 중인 파일 변경(`-u`)과 새 테스트 2개만 넣는다.

```bash
cd ..
git add -u CLAUDE.md admin_web
git add admin_web/src/lib/navPermissions.test.ts admin_web/src/components/Sidebar.test.tsx
git status --short
git commit -m "feat: admin_web 시장 메뉴 9개를 market_web 링크로 대체 — 옛 화면은 동결 보존, CLAUDE.md 8번 갱신

<꼬리말>"
```
기대: `git status --short` 에 스테이징 안 된 변경·낯선 파일이 없다.

- [ ] **3단계: 머지·정리**

```bash
cd <저장소 루트>
git merge --no-ff feature/admin-web-market-link -m "Merge feature/admin-web-market-link: admin_web 시장 메뉴 → market_web 링크

<꼬리말>"
git worktree remove --force ../wt-admin-market && git branch -d feature/admin-web-market-link
```

---

# 4부. 배포 (브랜치 `feature/market-web-deploy`)

### 작업 20: compose·Swarm 스택

**파일:** `docker-compose.prod.yml`, `deploy/swarm/single-node.yml`

- [ ] **1단계: worktree** — `git worktree add -b feature/market-web-deploy ../wt-market-deploy dev && cd ../wt-market-deploy`

- [ ] **2단계: `docker-compose.prod.yml`** — `admin_web.build.args` 의 `VITE_GAME_API_URL` 줄 다음에 한 줄을 넣고, `admin_web` 서비스 다음(`volumes:` 앞)에 새 서비스를 넣는다.

```yaml
        VITE_MARKET_WEB_URL: ${ADMIN_MARKET_WEB_URL:-https://market.haezean.com}
```

```yaml
  market_web:
    image: stock-app-market:${TAG:-latest}
    build:
      context: ./market_web
      args:
        # 서버별 주소 — 값이 없으면 개발 서버(haezean). 상용은 deploy-prod.yml 이 funnotedaily 로 넘긴다
        VITE_AUTH_BASE_URL: ${MARKET_AUTH_BASE_URL:-https://auth.haezean.com/api/v1}
        VITE_STOCK_API_URL: ${MARKET_STOCK_API_URL:-https://api.haezean.com/graphql}
        VITE_ADMIN_WEB_URL: ${MARKET_ADMIN_WEB_URL:-https://admin.haezean.com}
    container_name: stock_market_web
    ports:
      - "3002:3000"
    restart: unless-stopped
```

- [ ] **3단계: `deploy/swarm/single-node.yml`** — `admin_web` 서비스 다음(`networks:` 앞)에 추가한다.

```yaml
  market_web:
    image: stock-app-market:${WEB_TAG:?WEB_TAG 필요}
    ports: [{target: 3000, published: 3002, mode: ingress}]
    healthcheck:
      test: ["CMD", "node", "-e", "require('http').get('http://localhost:3000',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"]
      interval: 5s
      timeout: 3s
      retries: 3
      start_period: 10s
    networks: [stock_net]
    deploy: *rolling
```

- [ ] **4단계: 문법 확인**

```bash
python3 -c "import yaml; [yaml.safe_load(open(f)) for f in ('docker-compose.prod.yml','deploy/swarm/single-node.yml')]; print('yaml ok')"
```
기대: `yaml ok`.

### 작업 21: 배포 스크립트 — 새 서비스 첫 배포 대기 수정 포함

**파일:** `deploy/swarm/deploy.sh`, `deploy/swarm/cutover.sh`, `deploy/swarm/rollback-to-compose.sh`

- [ ] **1단계: `deploy.sh` 웹 분기·대상·이미지 정리**

```bash
  web)
    export WEB_TAG="$TAG"
    BACKEND_TAG=$(current_tag auth_api); export BACKEND_TAG=${BACKEND_TAG:-latest}
    echo "🔨 웹 이미지 stock-app-web:$TAG · stock-app-admin:$TAG · stock-app-market:$TAG"
    TAG="$TAG" docker compose -f docker-compose.prod.yml build web_client admin_web market_web
    ;;
```
그리고
- `CANDIDATES="web_client admin_web"; NEW="$WEB_TAG"` → `CANDIDATES="web_client admin_web market_web"; NEW="$WEB_TAG"`
- `for repo in stock-app-backend stock-app-web stock-app-admin; do` → `for repo in stock-app-backend stock-app-web stock-app-admin stock-app-market; do`
- 머리 주석 `# 웹·관리자 이미지 빌드` → `# 웹·관리자·시장 이미지 빌드`

- [ ] **2단계: `deploy.sh` 새 서비스 대기 수정** — 처음 만들어지는 서비스는 `UpdateStatus` 가 없어 `state` 가 빈 문자열이다. 지금 루프는 `completed` 만 완료로 봐서, market_web 첫 배포는 5분을 기다린 뒤 실패로 끝난다(서비스는 떠 있어도). 대상을 고를 때 "원래 없던 서비스"를 따로 적어 두고, 그 서비스는 `state` 가 비어 있어도 실행 중 태스크가 전부 새 태그·Running 이면 완료로 본다.

`EXPECT` 를 만드는 부분

```bash
EXPECT=""
for s in $CANDIDATES; do
  [ "$(current_tag "$s")" != "$NEW" ] && EXPECT="$EXPECT ${STACK}_$s"
done
```
을 다음으로 바꾼다.

```bash
EXPECT=""; CREATED=""
for s in $CANDIDATES; do
  cur=$(current_tag "$s")
  [ "$cur" != "$NEW" ] && EXPECT="$EXPECT ${STACK}_$s"
  # 원래 없던 서비스(첫 배포) — UpdateStatus 가 생기지 않으므로 아래 대기에서 따로 판정한다
  [ -z "$cur" ] && CREATED="$CREATED ${STACK}_$s"
done
```

대기 루프의 완료 조건 줄

```bash
    if [ "$state" = completed ] && [ -n "$tasks" ] && ! printf '%s\n' "$tasks" | grep -qv ":$NEW|Running"; then
```
을 다음으로 바꾼다.

```bash
    # 갱신은 state=completed, 새로 만든 서비스는 UpdateStatus 가 없어 state 가 비어 있다
    done_state=0
    [ "$state" = completed ] && done_state=1
    case " $CREATED " in *" $svc "*) [ -z "$state" ] && done_state=1 ;; esac
    if [ "$done_state" = 1 ] && [ -n "$tasks" ] && ! printf '%s\n' "$tasks" | grep -qv ":$NEW|Running"; then
```

참고 — 같은 push 로 `deploy-server.yml`(백엔드)이 먼저 돌면, 스택 갱신이 `market_web` 을 아직 없는 `stock-app-market:<지금 웹 태그>` 이미지로 만든다. 태스크는 이미지가 없어 거부되지만, 백엔드 배포는 `market_web` 을 기다리지 않으므로 실패하지 않는다. 이어서 웹 배포가 이미지를 만들고 서비스를 갱신하면 `UpdateStatus` 가 생겨 기존 `completed` 조건으로 끝난다. 웹 배포가 먼저 돌면 위 수정이 처리한다. 어느 순서든 안전하다.

- [ ] **3단계: 문법 확인** — `bash -n deploy/swarm/deploy.sh && echo ok`

- [ ] **4단계: `cutover.sh`·`rollback-to-compose.sh`** (두 서버 모두 전환이 끝나 지금은 쓰지 않지만, 다시 전환할 때를 위해 맞춘다)
  - `cutover.sh` `APP_CONTAINERS="… stock_admin_web"` 끝에 ` stock_market_web` 추가.
  - `build auth_api web_client admin_web` → `build auth_api web_client admin_web market_web`.
  - `for port in 8001 8002 8003 8004 3000 3001; do` → `for port in 8001 8002 8003 8004 3000 3001 3002; do`, `[ "$port" -le 3001 ]` → `[ "$port" -le 3002 ]`.
  - `rollback-to-compose.sh` `APPS="… web_client admin_web"` 끝에 ` market_web` 추가.
  - `bash -n deploy/swarm/cutover.sh && bash -n deploy/swarm/rollback-to-compose.sh && echo ok`

### 작업 22: 워크플로

**파일:** `.github/workflows/deploy-web.yml`, `.github/workflows/deploy-prod.yml`

- [ ] **1단계: `deploy-web.yml`**
  - `name: Deploy Web (Client & Admin)` → `name: Deploy Web (Client, Admin & Market)`, 머리 주석 대상 줄에 `+ market_web(3002)` 추가.
  - `paths` 의 `- "admin_web/**"` 다음에 `- "market_web/**"` 추가.
  - 기존 `Web unit tests` 단계 다음에 추가:

  ```yaml
    - name: Market web unit tests (Vitest — 실패하면 배포 중단)
      run: |
        docker run --rm -v "$PWD/market_web:/src:ro" node:20-alpine sh -c \
          'mkdir /app && cp -r /src/. /app && rm -rf /app/node_modules && cd /app && npm ci --no-audit --no-fund && npm test'
  ```
  - compose 폴백 `up -d --build web_client admin_web` → `up -d --build web_client admin_web market_web`, 안내 `(client + admin)` → `(client + admin + market)`.

- [ ] **2단계: `deploy-prod.yml`**
  - `env` 의 `ADMIN_GAME_API_URL` 다음에 추가:

  ```yaml
      ADMIN_MARKET_WEB_URL: https://market.funnotedaily.com
      MARKET_AUTH_BASE_URL: https://auth.funnotedaily.com/api/v1
      MARKET_STOCK_API_URL: https://api.funnotedaily.com/graphql
      MARKET_ADMIN_WEB_URL: https://admin.funnotedaily.com
  ```
  - 기존 `Web unit tests` 단계 다음에 1단계와 같은 market_web 테스트 단계 추가.
  - compose 폴백 `Build all images` 와 `Deploy all services` 의 서비스 목록 끝(`admin_web` 다음)에 ` market_web` 추가.

- [ ] **3단계: 문법 확인**

```bash
python3 -c "import yaml; [yaml.safe_load(open(f)) for f in ('.github/workflows/deploy-web.yml','.github/workflows/deploy-prod.yml')]; print('yaml ok')"
grep -n "market" .github/workflows/deploy-web.yml .github/workflows/deploy-prod.yml
```
기대: `yaml ok`, deploy-web 4곳 이상·deploy-prod 7곳 이상.

### 작업 23: 문서·머지

**파일:** `docs/deploy/environments.md`, `docs/deploy/owner-todo.md`, `README.md`

- [ ] **1단계: `environments.md`**
  - 3절 표 `CORS_ORIGINS` 상용 칸: `https://app.funnotedaily.com,https://admin.funnotedaily.com,https://market.funnotedaily.com`.
  - 표 아래 서브도메인 문장에 `` `market.`(시장 데이터 웹) `` 추가.
  - 4절(상용 전환 때 바꿀 곳)에 빌드 인자 설명 추가: `MARKET_AUTH_BASE_URL`·`MARKET_STOCK_API_URL`·`MARKET_ADMIN_WEB_URL`(market_web), `ADMIN_MARKET_WEB_URL`(admin_web 링크). 기본값은 haezean, 상용은 `deploy-prod.yml` 이 넘긴다.

- [ ] **2단계: `owner-todo.md`** — 끝에 추가한다.

```markdown
## market_web(시장 데이터 웹) 열기 — 2026-12-01

순서가 중요하다. 백엔드(로그인 플랫폼 market·CORS)가 먼저 배포돼야 market_web 로그인이 된다.

1. 개발 서버 Cloudflare Tunnel: Public Hostname `market.haezean.com` → `HTTP` → `localhost:3002`
2. 개발 확인: `https://market.haezean.com` 로그인 → 같은 계정으로 `https://admin.haezean.com` 도 로그인 → 두 탭 모두 새로고침해도 로그아웃되지 않는지
3. 상용 서버 `/opt/stock_app/env/.env.production` 의 `CORS_ORIGINS` 에 `https://market.funnotedaily.com` 추가
4. 상용 서버 Cloudflare Tunnel: `market.funnotedaily.com` → `HTTP` → `localhost:3002`
5. 그다음 "상용 배포"(release 태그) — 백엔드 → 웹 순서로 배포된다
```

- [ ] **3단계: `README.md`**
  - 폴더 구조의 `admin_web/` 줄 다음에 `market_web/          # 시장 데이터 웹 (React + Vite + Tailwind v4, TypeScript) — 관리자 시장 화면 9개  (포트 5174, 배포 3002)` 추가.
  - 로컬 실행 절의 `cd ../admin_web  && npm run dev` 줄 다음에 `cd ../market_web && npm run dev   # 시장 데이터 5174 (auth 8001 + stock_api 8002 필요)` 추가, 포트 주석 줄에 `· 5174 market_web` 추가.
  - admin_web 설명 절 다음에 market_web 절 추가: 설치(`npm ci`), 테스트(`npm test`), 빌드 필수 env(`VITE_AUTH_BASE_URL`, `VITE_STOCK_API_URL`, 선택 `VITE_ADMIN_WEB_URL`), 배포 주소(개발 `https://market.haezean.com`, 상용 `https://market.funnotedaily.com`), 로그인 플랫폼 `market`(admin_web 과 동시 로그인 가능), 옛 `/market/…` 주소 자동 이동.

- [ ] **4단계: 커밋·머지**

```bash
git add docker-compose.prod.yml deploy/swarm/single-node.yml deploy/swarm/deploy.sh deploy/swarm/cutover.sh \
  deploy/swarm/rollback-to-compose.sh .github/workflows/deploy-web.yml .github/workflows/deploy-prod.yml \
  docs/deploy/environments.md docs/deploy/owner-todo.md README.md
git commit -m "feat: market_web 배포 연결 — compose·Swarm(3002)·워크플로, 새 서비스 첫 배포 대기 수정, 운영자 작업 문서

<꼬리말>"
cd <저장소 루트>
git merge --no-ff feature/market-web-deploy -m "Merge feature/market-web-deploy: market_web 배포 연결

<꼬리말>"
git worktree remove ../wt-market-deploy && git branch -d feature/market-web-deploy
```

---

## 끝난 뒤 (사용자 요청 때만)

- "배포해줘" → 개발 서버 배포. 첫 배포 뒤 사용자가 Cloudflare `market.haezean.com` 을 연결하면 두 웹 동시 로그인을 확인받는다(owner-todo 2번).
- "상용 배포" → owner-todo 3·4번이 끝난 뒤에만.
- 모바일은 바뀌지 않으므로 OTA 는 없다.

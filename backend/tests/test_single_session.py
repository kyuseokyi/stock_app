"""플랫폼별 단일 세션(중복 로그인 처리) — 스펙 docs/superpowers/specs/2026-10-16-single-session-per-platform-design.md.

DB 는 sqlite in-memory, Redis 는 fakeredis.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json

import fakeredis
import httpx
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from fakeredis import aioredis as fake_aioredis
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.websockets import WebSocketDisconnect

from apps.auth.deps import get_redis as auth_get_redis
from apps.auth.main import app as auth_app
from apps.auth.social.store import SocialStore, get_social_store
from apps.trading_game.routers import ws_gateway
from apps.trading_game.services import ws_bus
from apps.trading_game.services.connection_manager import ConnectionManager
from shared import sessions
from shared.auth import get_current_user
from shared.database import get_db
from shared.models import Base, User, UserRole, UserSession
from shared.security import create_access_token, decode_token


@pytest.fixture
async def maker():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


async def _user(maker, uid: int = 1, role: UserRole = UserRole.FREE) -> User:
    async with maker() as db:
        u = User(id=uid, email=f"u{uid}@t.local", nickname=f"u{uid}", role=role, is_active=True)
        db.add(u)
        await db.commit()
        return u


def test_token_without_session_has_no_sid_claims():
    p = decode_token(create_access_token(subject=1, role="FREE"))
    assert "sid" not in p and "plt" not in p


def test_token_with_session_carries_sid_and_platform():
    p = decode_token(create_access_token(subject=1, role="FREE", sid="abc", platform="web"))
    assert p["sid"] == "abc" and p["plt"] == "web"


async def test_user_session_row_roundtrip(maker):
    await _user(maker)
    async with maker() as db:
        db.add(UserSession(user_id=1, platform="web", sid="s1"))
        await db.commit()
        row = await db.get(UserSession, (1, "web"))
    assert row is not None and row.sid == "s1"


async def test_start_session_replaces_sid_per_platform(maker):
    await _user(maker)
    async with maker() as db:
        s1 = await sessions.start_session(db, 1, "web")
        s2 = await sessions.start_session(db, 1, "web")
        a1 = await sessions.start_session(db, 1, "app")
    assert s1 != s2
    async with maker() as db:
        assert (await db.get(UserSession, (1, "web"))).sid == s2
        assert (await db.get(UserSession, (1, "app"))).sid == a1


@pytest.mark.parametrize(
    "payload, stored, ok",
    [
        ({"sub": "1"}, None, "ok"),                                   # 레거시 토큰(sid 없음) 허용
        ({"sub": "1", "sid": "x", "plt": "web"}, None, "ended"),      # 행 없음 → 종료(로그아웃 등)
        ({"sub": "1", "sid": "x", "plt": "web"}, "y", "replaced"),    # sid 다름 → 교체
        ({"sub": "1", "sid": "x", "plt": "web"}, "x", "ok"),          # 일치 → 허용
        ({"sub": "1", "sid": "x"}, "x", "replaced"),                  # plt 누락 sid 토큰 → 거부(교체로 분류, 기존 유지)
    ],
)
async def test_check_session_rules(maker, payload, stored, ok):
    await _user(maker)
    if stored is not None:
        async with maker() as db:
            db.add(UserSession(user_id=1, platform="web", sid=stored))
            await db.commit()
    async with maker() as db:
        assert await sessions.check_session(db, 1, payload) == ok


async def test_publish_session_replaced_sends_new_sid():
    r = fake_aioredis.FakeRedis(decode_responses=True)
    ps = r.pubsub()
    await ps.subscribe(sessions.SESSION_REPLACED_CHANNEL)
    await ps.get_message(timeout=1)  # subscribe 확인 메시지
    await sessions.publish_session_replaced(r, 1, "web", "new-sid")
    msg = await ps.get_message(ignore_subscribe_messages=True, timeout=1)
    assert json.loads(msg["data"]) == {"user_id": 1, "platform": "web", "sid": "new-sid"}


async def test_publish_failure_is_swallowed():
    class Broken:
        async def publish(self, *_a):
            raise ConnectionError("down")

    await sessions.publish_session_replaced(Broken(), 1, "web", "s")  # 예외 없이 끝나야 함


@pytest.fixture
async def me_client(maker):
    """get_current_user 만 거치는 최소 앱 — GET /whoami."""
    app = FastAPI()

    @app.get("/whoami")
    async def whoami(user: User = Depends(get_current_user)):
        return {"id": user.id}

    async def _db():
        async with maker() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        yield c


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def test_relogin_same_platform_rejects_old_token(maker, me_client):
    await _user(maker)
    async with maker() as db:
        old = create_access_token(subject=1, role="FREE", sid=await sessions.start_session(db, 1, "web"), platform="web")
        new = create_access_token(subject=1, role="FREE", sid=await sessions.start_session(db, 1, "web"), platform="web")
    r_old = await me_client.get("/whoami", headers=_bearer(old))
    assert r_old.status_code == 401
    assert r_old.json()["detail"]["code"] == "SESSION_REPLACED"
    assert (await me_client.get("/whoami", headers=_bearer(new))).status_code == 200


async def test_other_platform_token_stays_valid(maker, me_client):
    await _user(maker)
    async with maker() as db:
        app_tok = create_access_token(subject=1, role="FREE", sid=await sessions.start_session(db, 1, "app"), platform="app")
        await sessions.start_session(db, 1, "web")
    assert (await me_client.get("/whoami", headers=_bearer(app_tok))).status_code == 200


async def test_legacy_token_without_sid_is_allowed(maker, me_client):
    await _user(maker)
    legacy = create_access_token(subject=1, role="FREE")
    assert (await me_client.get("/whoami", headers=_bearer(legacy))).status_code == 200


@pytest.fixture
async def auth_ctx(maker, monkeypatch):
    """auth 앱 + 공유 fakeredis(발행 확인용). 게스트 게이트는 켠다."""
    monkeypatch.setenv("AUTH_GUEST_ENABLED", "true")
    redis = fake_aioredis.FakeRedis(decode_responses=True)

    async def _db():
        async with maker() as s:
            yield s

    auth_app.dependency_overrides[get_db] = _db
    auth_app.dependency_overrides[auth_get_redis] = lambda: redis
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=auth_app), base_url="http://t") as c:
        yield c, redis
    auth_app.dependency_overrides.clear()


async def test_guest_default_platform_is_web(auth_ctx):
    c, _ = auth_ctx
    r = await c.post("/api/v1/auth/guest", json={"nickname": "주린이"})
    assert r.status_code == 200
    assert decode_token(r.json()["access_token"])["plt"] == "web"


async def test_guest_app_platform_and_relogin_publishes(auth_ctx):
    c, redis = auth_ctx
    ps = redis.pubsub()
    await ps.subscribe(sessions.SESSION_REPLACED_CHANNEL)
    await ps.get_message(timeout=1)
    r = await c.post("/api/v1/auth/guest", json={"nickname": "주린이", "platform": "app"})
    p = decode_token(r.json()["access_token"])
    assert p["plt"] == "app"
    msg = await ps.get_message(ignore_subscribe_messages=True, timeout=1)
    assert json.loads(msg["data"])["sid"] == p["sid"]


async def test_guest_rejects_admin_platform(auth_ctx):
    c, _ = auth_ctx
    r = await c.post("/api/v1/auth/guest", json={"nickname": "x", "platform": "admin"})
    assert r.status_code == 422


async def test_admin_login_uses_admin_platform(maker, auth_ctx):
    from shared.security import hash_password

    async with maker() as db:
        db.add(User(email="admin@stock.app", nickname="관리자", role=UserRole.ADMIN, is_active=True,
                    password_hash=hash_password("pw1234")))
        await db.commit()
    c, _ = auth_ctx
    r = await c.post("/api/v1/auth/login", json={"email": "admin@stock.app", "password": "pw1234"})
    assert r.status_code == 200
    assert decode_token(r.json()["access_token"])["plt"] == "admin"


async def test_login_succeeds_when_redis_publish_fails(auth_ctx):
    class Broken:
        async def publish(self, *_a):
            raise ConnectionError("down")

    c, _ = auth_ctx
    auth_app.dependency_overrides[auth_get_redis] = lambda: Broken()
    r = await c.post("/api/v1/auth/guest", json={"nickname": "주린이"})
    assert r.status_code == 200


async def test_grant_keeps_client_and_old_grant_defaults_to_web():
    r = fake_aioredis.FakeRedis(decode_responses=True)
    store = SocialStore(r)
    code = await store.issue_exchange_code(7, "cc", "app")
    assert (await store.consume_exchange_code(code)).client == "app"
    # 배포 전 발급된 grant(client 없음) → web
    await r.set("auth:social:code:old", json.dumps({"user_id": 7, "cc": "cc"}))
    assert (await store.consume_exchange_code("old")).client == "web"


async def test_exchange_uses_grant_client_not_body(maker):
    verifier = "dBjftJeZ4CVP-mJ0z9-iFGc8Ld2ZRY0kbtiYn3sV1mA"
    cc = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    await _user(maker, uid=5)
    store = SocialStore(fake_aioredis.FakeRedis(decode_responses=True))
    code = await store.issue_exchange_code(5, cc, "app")

    async def _db():
        async with maker() as s:
            yield s

    auth_app.dependency_overrides[get_db] = _db
    auth_app.dependency_overrides[get_social_store] = lambda: store
    auth_app.dependency_overrides[auth_get_redis] = lambda: fake_aioredis.FakeRedis(decode_responses=True)
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=auth_app), base_url="http://t") as c:
            r = await c.post("/api/v1/auth/social/exchange",
                             json={"code": code, "code_verifier": verifier, "platform": "web"})
    finally:
        auth_app.dependency_overrides.clear()
    assert r.status_code == 200
    assert decode_token(r.json()["access_token"])["plt"] == "app"


async def test_delete_account_removes_sessions(maker):
    from apps.auth.services.account_deletion import CONFIRM_PHRASE, delete_account

    await _user(maker, uid=9)
    async with maker() as db:
        await sessions.start_session(db, 9, "web")
        await sessions.start_session(db, 9, "app")
    async with maker() as db:
        user = await db.get(User, 9)
        await delete_account(db, user, confirm=CONFIRM_PHRASE, redis=fake_aioredis.FakeRedis(decode_responses=True))
    async with maker() as db:
        assert await db.get(UserSession, (9, "web")) is None
        assert await db.get(UserSession, (9, "app")) is None


# ── trading_game WS 게이트웨이 ──────────────────────────────────────────────
class _WS:
    def __init__(self):
        self.closed: tuple[int, str] | None = None

    async def accept(self):
        pass

    async def send_text(self, _t):
        pass

    async def close(self, code=1000, reason=""):
        self.closed = (code, reason)


async def test_close_replaced_closes_only_stale_same_platform_sockets():
    m = ConnectionManager()
    old_web, new_web, app_ws, legacy = _WS(), _WS(), _WS(), _WS()
    await m.connect(1, old_web, platform="web", sid="old")
    await m.connect(1, new_web, platform="web", sid="new")
    await m.connect(1, app_ws, platform="app", sid="a")
    await m.connect(1, legacy)  # 레거시 토큰(플랫폼 모름)
    await m.close_replaced(1, "web", "new")
    assert old_web.closed == (4401, "SESSION_REPLACED")
    assert new_web.closed is None and app_ws.closed is None and legacy.closed is None
    assert m.has_user(1)  # 나머지 소켓은 유지


async def test_bus_payload_channel_calls_async_handler():
    server = fakeredis.FakeServer()

    def factory():
        return fake_aioredis.FakeRedis(server=server, decode_responses=True)

    got: list[dict] = []

    async def handler(data: dict) -> None:
        got.append(data)

    stop, ready = asyncio.Event(), asyncio.Event()
    task = asyncio.create_task(ws_bus.run_subscriber(
        ConnectionManager(), stop, factory, ready=ready,
        payload_channels={sessions.SESSION_REPLACED_CHANNEL: handler},
    ))
    await asyncio.wait_for(ready.wait(), 2)
    await sessions.publish_session_replaced(factory(), 1, "web", "s2")
    for _ in range(200):
        if got:
            break
        await asyncio.sleep(0.01)
    stop.set()
    await asyncio.wait_for(task, 3)
    assert got == [{"user_id": 1, "platform": "web", "sid": "s2"}]


class _Row:
    def __init__(self, sid):
        self.sid = sid


class _ActiveUser:
    is_active = True


class _SessionDB:
    """User 는 활성, UserSession 은 현재 sid='cur' 로 응답하는 가짜 세션."""

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def get(self, model, _id):
        return _Row("cur") if model is UserSession else _ActiveUser()


def test_ws_handshake_rejects_replaced_token_with_reason(monkeypatch):
    monkeypatch.setattr(ws_gateway, "manager", ConnectionManager())
    monkeypatch.setattr(ws_gateway, "AsyncSessionLocal", lambda: _SessionDB())

    async def _close_now(ws):  # 검증이 빠져 연결되면 대기 대신 1000 으로 바로 닫아 테스트가 멈추지 않고 실패하게
        await ws.close(code=1000)

    monkeypatch.setattr(ws_gateway, "_keepalive", _close_now)
    app = FastAPI()
    app.include_router(ws_gateway.router)
    stale = create_access_token(subject=1, role="FREE", sid="old", platform="web")
    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as ei:
            with client.websocket_connect(f"/ws/game/stream?token={stale}") as ws:
                ws.receive_text()
    assert ei.value.code == 4401
    assert ei.value.reason == "SESSION_REPLACED"


async def test_on_session_replaced_closes_old_socket_and_ignores_malformed(monkeypatch):
    m = ConnectionManager()
    monkeypatch.setattr(ws_gateway, "manager", m)
    monkeypatch.setattr(ws_gateway, "AsyncSessionLocal", lambda: _SessionDB())  # DB 현재 sid = 'cur'
    old = _WS()
    await m.connect(1, old, platform="web", sid="old")
    await ws_gateway.on_session_replaced({})  # 잘못된 데이터는 무시(예외 없음)
    assert old.closed is None
    await ws_gateway.on_session_replaced({"user_id": 1, "platform": "web", "sid": "cur"})
    assert old.closed == (4401, "SESSION_REPLACED")


async def test_on_session_replaced_uses_db_sid_when_events_arrive_out_of_order(monkeypatch):
    """동시 로그인 A·B 중 B 가 마지막 커밋(DB='cur')인데 A 알림이 늦게 와도 B(현재) 소켓은 유지."""
    m = ConnectionManager()
    monkeypatch.setattr(ws_gateway, "manager", m)
    monkeypatch.setattr(ws_gateway, "AsyncSessionLocal", lambda: _SessionDB())
    current, stale = _WS(), _WS()
    await m.connect(1, current, platform="web", sid="cur")
    await m.connect(1, stale, platform="web", sid="a")
    await ws_gateway.on_session_replaced({"user_id": 1, "platform": "web", "sid": "a"})
    assert current.closed is None
    assert stale.closed == (4401, "SESSION_REPLACED")


class _FlipDB(_SessionDB):
    """첫 UserSession 조회는 토큰 sid('old')와 같고, 이후엔 'cur' — 검증 직후 새 로그인이 끼어든 상황."""

    calls = 0

    async def get(self, model, _id):
        if model is UserSession:
            type(self).calls += 1
            return _Row("old" if type(self).calls == 1 else "cur")
        return _ActiveUser()


def test_ws_rechecks_session_after_register(monkeypatch):
    _FlipDB.calls = 0
    monkeypatch.setattr(ws_gateway, "manager", ConnectionManager())
    monkeypatch.setattr(ws_gateway, "AsyncSessionLocal", lambda: _FlipDB())

    async def _close_now(ws):  # 재확인이 빠지면 대기 대신 1000 으로 닫아 멈추지 않고 실패
        await ws.close(code=1000)

    monkeypatch.setattr(ws_gateway, "_keepalive", _close_now)
    app = FastAPI()
    app.include_router(ws_gateway.router)
    tok = create_access_token(subject=1, role="FREE", sid="old", platform="web")
    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as ei:
            with client.websocket_connect(f"/ws/game/stream?token={tok}") as ws:
                ws.receive_text()
    assert ei.value.code == 4401
    assert ei.value.reason == "SESSION_REPLACED"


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

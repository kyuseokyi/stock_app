"""애플 로그인(네이티브) — identity token 검증·엔드포인트·탈퇴 철회.

애플 서버 대신 테스트용 RSA 키로 토큰을 서명하고 JWKS 는 httpx.MockTransport 로 준다(실 네트워크 미사용).
"""
from __future__ import annotations

import json
import time
from types import SimpleNamespace

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fakeredis import aioredis as fake_aioredis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from apps.auth import deps as auth_deps
from apps.auth.main import app
from apps.auth.social import apple
from apps.auth.social.config import SocialSettings, get_social_settings, load_social_settings
from apps.auth.social.providers import get_http_transport
from apps.auth.social.store import SocialStore, get_social_store
from shared.database import get_db
from shared.models import AuthProvider, Base, User
from shared.security import create_access_token

BASE = "/api/v1/auth/social"
KID = "test-kid"
NONCE = "raw-nonce-0123456789abcdef"
OTHER_NONCE = "another-raw-nonce-0123456789"
REAUTH_NONCE = "reauth-nonce-0123456789abcdef"
SUB = "001234.abcdef.0001"

_rsa = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_jwk = {**json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(_rsa.public_key())), "kid": KID, "alg": "RS256", "use": "sig"}
_ec_pem = (
    ec.generate_private_key(ec.SECP256R1())
    .private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    .decode()
)
TEAM, KEY_ID = "TEAM123456", "KEY1234567"


def _token(kid: str = KID, signer=None, **over) -> str:
    now = int(time.time())
    claims = {
        "iss": apple.ISSUER,
        "aud": "com.stocknote",
        "sub": SUB,
        "iat": now,
        "exp": now + 600,
        "nonce": apple.nonce_hash(NONCE),
        **over,
    }
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, signer or _rsa, algorithm="RS256", headers={"kid": kid})


class _Apple:
    """가짜 애플 서버 — JWKS·토큰·철회. calls 에 (경로, 폼) 기록."""

    def __init__(self):
        self.calls: list[tuple[str, dict[str, str]]] = []
        self.token_status, self.revoke_status = 200, 200
        self.code_sub = SUB  # code 교환 응답 id_token 의 sub(=code 를 받은 애플 계정)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        form = dict(httpx.QueryParams(request.content.decode())) if request.content else {}
        self.calls.append((request.url.path, form))
        if request.url.path == "/auth/keys":
            return httpx.Response(200, json={"keys": [_jwk]})
        if request.url.path == "/auth/token":
            body = {"refresh_token": "apple-rt", "access_token": "apple-at", "id_token": _token(sub=self.code_sub, nonce=None)}
            return httpx.Response(self.token_status, json=body)
        if request.url.path == "/auth/revoke":
            return httpx.Response(self.revoke_status)
        return httpx.Response(404)

    def paths(self) -> list[str]:
        return [p for p, _ in self.calls]


@pytest.fixture(autouse=True)
def _fresh_jwks():
    apple.reset_jwks_cache()
    yield
    apple.reset_jwks_cache()


@pytest.fixture
async def ctx():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    fake = _Apple()
    redis = fake_aioredis.FakeRedis(decode_responses=True)
    state = SimpleNamespace(
        settings=SocialSettings(),
        apple=fake,
        transport=httpx.MockTransport(fake),
        redis=redis,
        store=SocialStore(redis),
        maker=maker,
    )

    async def _db():
        async with maker() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_social_settings] = lambda: state.settings
    app.dependency_overrides[get_social_store] = lambda: state.store
    app.dependency_overrides[get_http_transport] = lambda: state.transport
    app.dependency_overrides[auth_deps.get_redis] = lambda: state.redis
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        state.client = client
        yield state
    app.dependency_overrides.clear()
    await engine.dispose()


async def _login(ctx, token: str | None = None, nonce: str = NONCE) -> httpx.Response:
    return await ctx.client.post(f"{BASE}/apple/native", json={"identity_token": token or _token(), "nonce": nonce})


async def _apple_users(ctx) -> int:
    async with ctx.maker() as s:
        stmt = select(func.count()).select_from(User).where(User.provider == AuthProvider.APPLE)
        return (await s.execute(stmt)).scalar_one()


# ------------------------------------------------------------------ 로그인
async def test_login_creates_user_and_returns_app_tokens(ctx):
    r = await _login(ctx)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["access_token"] and body["refresh_token"]  # 앱 플랫폼 → refresh 포함
    assert r.headers["cache-control"] == "no-store"
    async with ctx.maker() as s:
        user = (await s.execute(select(User).where(User.provider_id == SUB))).scalar_one()
    assert user.provider == AuthProvider.APPLE and user.email is None
    assert user.nickname.startswith("유저")  # 이름을 요청하지 않으므로 기본 닉네임


async def test_same_sub_logs_into_same_user(ctx):
    assert (await _login(ctx)).status_code == 200
    assert (await _login(ctx, _token(nonce=apple.nonce_hash(OTHER_NONCE)), nonce=OTHER_NONCE)).status_code == 200
    assert await _apple_users(ctx) == 1


async def test_dev_bundle_is_accepted(ctx):
    assert (await _login(ctx, _token(aud="com.stockapp.dev"))).status_code == 200


@pytest.mark.parametrize(
    "over",
    [
        {"aud": "com.other.app"},
        {"iss": "https://evil.example.com"},
        {"exp": int(time.time()) - 3600},
        {"nonce": apple.nonce_hash("different-nonce-0123456789")},
        {"nonce": None},
        {"kid": "unknown-kid"},
    ],
    ids=["aud", "iss", "expired", "nonce", "no-nonce", "unknown-kid"],
)
async def test_invalid_tokens_rejected(ctx, over):
    r = await _login(ctx, _token(**over))
    assert r.status_code == 401
    assert r.json()["detail"]["code"] == "APPLE_TOKEN_INVALID"
    assert await _apple_users(ctx) == 0


async def test_raw_nonce_mismatch_rejected(ctx):
    assert (await _login(ctx, nonce=OTHER_NONCE)).status_code == 401


async def test_forged_signature_rejected(ctx):
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert (await _login(ctx, _token(signer=other))).status_code == 401


async def test_replayed_nonce_rejected(ctx):
    token = _token()
    assert (await _login(ctx, token)).status_code == 200
    assert (await _login(ctx, token)).status_code == 401


async def test_jwks_failure_is_401_not_500(ctx):
    ctx.transport = httpx.MockTransport(lambda req: httpx.Response(503))
    assert (await _login(ctx)).status_code == 401


async def test_jwks_cached_between_logins(ctx):
    await _login(ctx)
    await _login(ctx, _token(nonce=apple.nonce_hash(OTHER_NONCE)), nonce=OTHER_NONCE)
    assert ctx.apple.paths().count("/auth/keys") == 1


def test_settings_from_env(monkeypatch):
    monkeypatch.setenv("APPLE_BUNDLE_IDS", " com.a , com.b ")
    monkeypatch.setenv("APPLE_PRIVATE_KEY", "-----BEGIN-----\\nabc\\n-----END-----")
    s = load_social_settings()
    assert s.apple_bundle_ids == ("com.a", "com.b")
    assert "\n" in s.apple_private_key and "\\n" not in s.apple_private_key
    monkeypatch.delenv("APPLE_BUNDLE_IDS")
    assert load_social_settings().apple_bundle_ids == ("com.stocknote", "com.stockapp.dev")


# ------------------------------------------------------------------ 탈퇴 철회
async def _apple_login_token(ctx) -> str:
    r = await _login(ctx)
    assert r.status_code == 200
    return r.json()["access_token"]


def _keyed(ctx):
    ctx.settings = SocialSettings(apple_team_id=TEAM, apple_key_id=KEY_ID, apple_private_key=_ec_pem)


async def _delete(ctx, token: str, **apple_fields) -> httpx.Response:
    return await ctx.client.request(
        "DELETE", "/api/v1/auth/me", json={"confirm": "탈퇴", **apple_fields}, headers={"Authorization": f"Bearer {token}"}
    )


def _reauth(**over) -> dict[str, str]:
    return {
        "apple_identity_token": _token(nonce=apple.nonce_hash(REAUTH_NONCE), **over),
        "apple_authorization_code": "fresh-code",
        "apple_nonce": REAUTH_NONCE,
    }


async def test_delete_revokes_apple_token(ctx):
    _keyed(ctx)
    token = await _apple_login_token(ctx)
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert "/auth/token" in ctx.apple.paths() and "/auth/revoke" in ctx.apple.paths()
    exchange = next(f for p, f in ctx.apple.calls if p == "/auth/token")
    assert exchange["code"] == "fresh-code" and exchange["client_id"] == "com.stocknote"
    secret = jwt.decode(exchange["client_secret"], options={"verify_signature": False})
    assert secret["iss"] == TEAM and secret["sub"] == "com.stocknote" and secret["aud"] == apple.ISSUER
    assert jwt.get_unverified_header(exchange["client_secret"])["kid"] == KEY_ID
    revoke = next(f for p, f in ctx.apple.calls if p == "/auth/revoke")
    assert revoke["token"] == "apple-rt" and revoke["token_type_hint"] == "refresh_token"
    assert await _apple_users(ctx) == 0


async def test_delete_without_keys_skips_revoke_but_deletes(ctx):
    token = await _apple_login_token(ctx)
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert "/auth/token" not in ctx.apple.paths()
    assert await _apple_users(ctx) == 0


async def test_delete_with_other_apple_account_skips_revoke(ctx):
    _keyed(ctx)
    token = await _apple_login_token(ctx)
    assert (await _delete(ctx, token, **_reauth(sub="someone-else"))).status_code == 204
    assert "/auth/token" not in ctx.apple.paths()
    assert await _apple_users(ctx) == 0


async def test_delete_without_reauth_still_deletes(ctx):
    _keyed(ctx)
    token = await _apple_login_token(ctx)
    assert (await _delete(ctx, token)).status_code == 204
    assert "/auth/token" not in ctx.apple.paths()
    assert await _apple_users(ctx) == 0


@pytest.mark.parametrize("mode", ["token", "revoke", "network"])
async def test_revoke_failure_still_deletes(ctx, mode):
    _keyed(ctx)
    token = await _apple_login_token(ctx)
    if mode == "network":
        fake = ctx.apple

        def handler(req: httpx.Request) -> httpx.Response:
            if req.url.path == "/auth/keys":
                return fake(req)
            raise httpx.ConnectError("down")

        ctx.transport = httpx.MockTransport(handler)
    elif mode == "token":
        ctx.apple.token_status = 400
    else:
        ctx.apple.revoke_status = 500
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert await _apple_users(ctx) == 0


async def test_apple_fields_ignored_for_kakao_user(ctx):
    _keyed(ctx)
    async with ctx.maker() as s:
        u = User(provider=AuthProvider.KAKAO, provider_id="k1", nickname="카카오", is_active=True)
        s.add(u)
        await s.commit()
        await s.refresh(u)
    token = create_access_token(subject=u.id, role=u.role.value)
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert not ctx.apple.calls


async def test_broken_private_key_returns_false():
    keys = apple.AppleKeys(TEAM, KEY_ID, "not-a-pem")
    ok = await apple.revoke_with_code(
        "c", client_id="com.stocknote", keys=keys, expected_sub=SUB, transport=httpx.MockTransport(_Apple())
    )
    assert ok is False


# ------------------------------------------------------------------ 리뷰 반영
async def test_code_from_other_account_is_not_revoked(ctx):
    """identity token 은 본인 것이어도 code 가 다른 계정 것이면(교환 id_token sub 불일치) 철회하지 않는다."""
    _keyed(ctx)
    token = await _apple_login_token(ctx)
    ctx.apple.code_sub = "someone-else"
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert "/auth/token" in ctx.apple.paths() and "/auth/revoke" not in ctx.apple.paths()
    assert await _apple_users(ctx) == 0


async def test_unknown_kid_refetch_is_rate_limited(ctx):
    assert (await _login(ctx)).status_code == 200  # 첫 조회
    for _ in range(5):
        assert (await _login(ctx, _token(kid="random-kid"))).status_code == 401
    assert ctx.apple.paths().count("/auth/keys") == 1  # 쿨다운 안에서는 다시 받지 않는다


async def test_stale_keys_used_when_refetch_fails(ctx, monkeypatch):
    assert (await _login(ctx)).status_code == 200
    apple._jwks["at"] -= apple.JWKS_TTL_SECONDS + 1  # 만료
    ctx.transport = httpx.MockTransport(lambda req: httpx.Response(503))
    r = await _login(ctx, _token(nonce=apple.nonce_hash(OTHER_NONCE)), nonce=OTHER_NONCE)
    assert r.status_code == 200


async def test_nonce_kept_until_token_expiry(ctx):
    long_exp = int(time.time()) + 3600
    assert (await _login(ctx, _token(exp=long_exp))).status_code == 200
    key = f"auth:social:nonce:apple:{apple.nonce_hash(NONCE)}"
    assert await ctx.redis.ttl(key) >= 3600


async def test_revoke_exception_does_not_turn_into_500(ctx, monkeypatch):
    _keyed(ctx)
    token = await _apple_login_token(ctx)

    async def boom(*a, **k):
        raise RuntimeError("unexpected")

    monkeypatch.setattr("apps.auth.services.account_deletion.verify_identity_token", boom)
    assert (await _delete(ctx, token, **_reauth())).status_code == 204
    assert await _apple_users(ctx) == 0

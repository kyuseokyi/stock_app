"""애플 로그인(네이티브) — identity token 검증 + 탈퇴 때 토큰 철회.

카카오·네이버와 달리 웹 리다이렉트가 없다. 앱(iOS)이 애플 시트에서 받은 identity token(JWT)을 보내면
애플 공개키(JWKS)로 서명·발급자·대상(번들 ID)·만료·nonce 를 확인하고 sub 를 사용자 식별자로 쓴다.
로그인에는 비밀 키가 필요 없다. 이름·이메일은 요청하지 않는다(이메일을 받지 않는 원칙).

탈퇴 철회(App Store 5.1.1(v)): 애플 토큰을 저장하지 않는 원칙을 지키려고, 탈퇴할 때 앱이 애플 로그인을
한 번 더 받아 새 authorization code 를 보낸다 → 서버가 토큰으로 바꾼 뒤 바로 철회한다.
이때만 Sign in with Apple 키(.p8)로 만든 client_secret 이 필요하다. 키가 없으면 철회를 건너뛴다(탈퇴는 성공).
"""

from __future__ import annotations

import hashlib
import logging
import time
from dataclasses import dataclass
from typing import Any

import httpx
import jwt

log = logging.getLogger("auth.social.apple")

ISSUER = "https://appleid.apple.com"
JWKS_URL = "https://appleid.apple.com/auth/keys"
TOKEN_URL = "https://appleid.apple.com/auth/token"
REVOKE_URL = "https://appleid.apple.com/auth/revoke"
HTTP_TIMEOUT_SECONDS = 5.0
JWKS_TTL_SECONDS = 3600
CLIENT_SECRET_TTL_SECONDS = 300
LEEWAY_SECONDS = 60


class AppleTokenError(Exception):
    """identity token 검증 실패(서명·발급자·대상·만료·nonce·키 조회)."""


@dataclass(frozen=True)
class AppleIdentity:
    sub: str  # 애플 사용자 식별자(팀마다 고정) — users.provider_id
    audience: str  # 토큰을 받은 앱의 번들 ID — 철회 때 client_id


def nonce_hash(raw: str) -> str:
    """앱은 sha256(원문) hex 를 애플에 넘기고 원문을 서버로 보낸다 → 토큰의 nonce 와 비교."""
    return hashlib.sha256(raw.encode()).hexdigest()


# ── JWKS(공개키) — 프로세스 캐시. 모르는 kid 가 오면(애플 키 교체) 다시 받는다 ──
_jwks: dict[str, Any] = {"at": 0.0, "keys": {}}


def reset_jwks_cache() -> None:
    _jwks["at"], _jwks["keys"] = 0.0, {}


async def _fetch_jwks(transport: httpx.AsyncBaseTransport | None) -> dict[str, dict[str, Any]]:
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT_SECONDS, transport=transport) as http:
            resp = await http.get(JWKS_URL)
        resp.raise_for_status()
        keys = resp.json().get("keys")
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        raise AppleTokenError(f"애플 공개키 조회 실패: {type(exc).__name__}") from exc
    if not isinstance(keys, list):
        raise AppleTokenError("애플 공개키 형식 오류")
    return {k["kid"]: k for k in keys if isinstance(k, dict) and isinstance(k.get("kid"), str)}


async def _signing_key(kid: str, transport: httpx.AsyncBaseTransport | None) -> Any:
    fresh = time.time() - _jwks["at"] < JWKS_TTL_SECONDS
    if not fresh or kid not in _jwks["keys"]:
        _jwks["keys"], _jwks["at"] = await _fetch_jwks(transport), time.time()
    jwk = _jwks["keys"].get(kid)
    if jwk is None:
        raise AppleTokenError("알 수 없는 애플 키")
    try:
        return jwt.PyJWK(jwk, algorithm="RS256").key
    except jwt.PyJWTError as exc:
        raise AppleTokenError("애플 키 형식 오류") from exc


async def verify_identity_token(
    token: str,
    *,
    raw_nonce: str,
    audiences: tuple[str, ...],
    transport: httpx.AsyncBaseTransport | None = None,
) -> AppleIdentity:
    """서명(RS256)·iss·aud(허용 번들)·exp·nonce 확인 → AppleIdentity. 실패는 AppleTokenError."""
    if not audiences:
        raise AppleTokenError("허용 번들 ID 없음")
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise AppleTokenError("토큰 형식 오류") from exc
    if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str):
        raise AppleTokenError("토큰 헤더 오류")
    key = await _signing_key(header["kid"], transport)
    try:
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            audience=list(audiences),
            issuer=ISSUER,
            leeway=LEEWAY_SECONDS,
            options={"require": ["exp", "iat", "sub", "aud", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise AppleTokenError(f"토큰 검증 실패: {type(exc).__name__}") from exc
    if claims.get("nonce") != nonce_hash(raw_nonce):
        raise AppleTokenError("nonce 불일치")
    sub, aud = claims.get("sub"), claims.get("aud")
    if not isinstance(sub, str) or not sub or not isinstance(aud, str):
        raise AppleTokenError("sub·aud 없음")
    return AppleIdentity(sub=sub, audience=aud)


# ── 탈퇴 철회 ──
@dataclass(frozen=True)
class AppleKeys:
    team_id: str = ""
    key_id: str = ""
    private_key: str = ""  # .p8 PEM(env 의 \n 이스케이프는 풀어서 넘긴다)

    @property
    def complete(self) -> bool:
        return bool(self.team_id and self.key_id and self.private_key)


def client_secret(keys: AppleKeys, client_id: str, now: float | None = None) -> str:
    """애플 토큰·철회 API 용 client_secret — .p8 키로 서명한 ES256 JWT(5분)."""
    iat = int(now if now is not None else time.time())
    return jwt.encode(
        {"iss": keys.team_id, "iat": iat, "exp": iat + CLIENT_SECRET_TTL_SECONDS, "aud": ISSUER, "sub": client_id},
        keys.private_key,
        algorithm="ES256",
        headers={"kid": keys.key_id},
    )


async def revoke_with_code(
    code: str, *, client_id: str, keys: AppleKeys, transport: httpx.AsyncBaseTransport | None = None
) -> bool:
    """authorization code → 토큰 → 철회. 베스트 에포트(실패는 경고 로그 + False). 토큰은 어디에도 남기지 않는다."""
    if not keys.complete:
        log.warning("애플 키 미설정 — 토큰 철회 건너뜀")
        return False
    try:
        secret = client_secret(keys, client_id)
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT_SECONDS, transport=transport) as http:
            resp = await http.post(
                TOKEN_URL,
                data={"grant_type": "authorization_code", "code": code, "client_id": client_id, "client_secret": secret},
            )
            if not resp.is_success:
                log.warning("애플 토큰 교환 실패 status=%s", resp.status_code)
                return False
            body = resp.json()
            token, hint = body.get("refresh_token"), "refresh_token"
            if not isinstance(token, str) or not token:
                token, hint = body.get("access_token"), "access_token"
            if not isinstance(token, str) or not token:
                log.warning("애플 토큰 교환 응답에 토큰 없음")
                return False
            resp = await http.post(
                REVOKE_URL,
                data={"client_id": client_id, "client_secret": secret, "token": token, "token_type_hint": hint},
            )
        if not resp.is_success:
            log.warning("애플 토큰 철회 실패 status=%s", resp.status_code)
            return False
        return True
    except (httpx.HTTPError, ValueError, AttributeError, TypeError, jwt.PyJWTError) as exc:
        # 키 형식 오류(PEM 깨짐)도 여기서 — 메시지에 키가 섞이지 않도록 타입명만
        log.warning("애플 토큰 철회 요청 실패: %s", type(exc).__name__)
        return False

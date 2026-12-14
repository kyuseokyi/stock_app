"""관리자 신고 관리·회원 관리(D8·R2) — 신고 묶음 목록, resolve 3종, 댓글 금지, 닉네임 변경, 회원 목록, 권한 403.

설계: docs/superpowers/specs/2026-11-13-comment-report-block-design.md §2·§3
"""
from __future__ import annotations

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from apps.auth.terms import TERMS_VERSION
from apps.blog.main import app as blog_app
from shared.database import get_db
from shared.models import AuthProvider, Base, BlogComment, BlogPost, Board, CommentReport, User, UserRole
from shared.security import create_access_token

REPORTS = "/api/v1/admin/comment-reports"


@pytest.fixture
async def maker():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
async def client(maker):
    async def _db():
        async with maker() as s:
            yield s

    blog_app.dependency_overrides[get_db] = _db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=blog_app), base_url="http://test") as c:
        yield c
    blog_app.dependency_overrides.clear()


async def _user(maker, name: str, *, role=UserRole.FREE, nickname: str | None = None, super_: bool = False,
                admin_tier: str | None = None) -> User:
    async with maker() as db:
        u = User(email=f"{name}@test.local", nickname=nickname or name, role=role, is_active=True,
                 terms_version=TERMS_VERSION, is_super_admin=super_, admin_tier=admin_tier)
        db.add(u)
        await db.commit()
        await db.refresh(u)
        return u


def _auth(u: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(subject=u.id, role=u.role.value)}"}


@pytest.fixture
async def world(maker, client):
    """게시글 1, 작성자 1, 신고자 3, 관리자 1. 댓글 a 는 abuse 2·spam 1, 댓글 b 는 spam 1."""
    async with maker() as db:
        board = Board(name="자유", order_index=0, comments_enabled=True)
        db.add(board)
        await db.commit()
        post = BlogPost(board_id=board.id, title="오늘 시황", content="<p>x</p>")
        db.add(post)
        await db.commit()
        await db.refresh(post)
    author = await _user(maker, "작성자")
    r1, r2, r3 = [await _user(maker, f"신고{i}") for i in range(3)]
    admin = await _user(maker, "관리", role=UserRole.ADMIN, super_=True)  # 시세 열람 권한 부여는 슈퍼 관리자 전용
    async with maker() as db:
        a = BlogComment(post_id=post.id, author_id=author.id, content="나쁜 댓글")
        b = BlogComment(post_id=post.id, author_id=author.id, content="광고 댓글")
        db.add_all([a, b])
        await db.commit()
        await db.refresh(a)
        await db.refresh(b)
    for u, reason in ((r1, "abuse"), (r2, "abuse"), (r3, "spam")):
        r = await client.post(f"/api/v1/comments/{a.id}/reports", json={"reason": reason}, headers=_auth(u))
        assert r.status_code == 201
    r = await client.post(f"/api/v1/comments/{b.id}/reports", json={"reason": "spam"}, headers=_auth(r1))
    assert r.status_code == 201
    return {"post": post, "author": author, "reporters": (r1, r2, r3), "admin": admin, "a": a, "b": b}


# ── 목록 ──────────────────────────────────────────────


async def test_admin_list_grouped(client, world):
    r = await client.get(REPORTS, headers=_auth(world["admin"]))
    assert r.status_code == 200, r.text
    body = r.json()
    assert [x["comment_id"] for x in body] == [world["b"].id, world["a"].id]  # 최근 신고순
    a = body[1]
    assert a["content"] == "나쁜 댓글" and a["post_id"] == world["post"].id and a["post_title"] == "오늘 시황"
    assert a["author_id"] == world["author"].id and a["author_nickname"] == "작성자"
    assert a["author_comment_banned"] is False
    assert a["report_count"] == 3 and a["reason_counts"] == {"abuse": 2, "spam": 1}
    assert a["hidden"] is True and a["last_reported_at"]
    assert body[0]["report_count"] == 1 and body[0]["hidden"] is False


async def test_admin_list_paged(client, maker, world):
    """page 를 주면 쪽 응답 {items,total,page,page_size,pages}, 없으면 기존 배열 그대로."""
    reporter = world["reporters"][0]
    async with maker() as db:
        extra = [BlogComment(post_id=world["post"].id, author_id=world["author"].id, content=f"추가 {i}") for i in range(5)]
        db.add_all(extra)
        await db.commit()
        for c in extra:
            await db.refresh(c)
    for c in extra:
        r = await client.post(f"/api/v1/comments/{c.id}/reports", json={"reason": "spam"}, headers=_auth(reporter))
        assert r.status_code == 201

    legacy = await client.get(REPORTS, headers=_auth(world["admin"]))
    assert legacy.status_code == 200 and isinstance(legacy.json(), list)
    order = [x["comment_id"] for x in legacy.json()]
    assert len(order) == 7

    p1 = (await client.get(REPORTS, params={"page": 1, "page_size": 5}, headers=_auth(world["admin"]))).json()
    assert (p1["total"], p1["page"], p1["page_size"], p1["pages"]) == (7, 1, 5, 2)
    p2 = (await client.get(REPORTS, params={"page": 2, "page_size": 5}, headers=_auth(world["admin"]))).json()
    assert p2["page"] == 2 and len(p2["items"]) == 2
    assert [x["comment_id"] for x in p1["items"] + p2["items"]] == order  # 배열과 같은 순서
    a = next(x for x in p1["items"] + p2["items"] if x["comment_id"] == world["a"].id)
    assert a["report_count"] == 3 and a["reason_counts"] == {"abuse": 2, "spam": 1}  # 묶음 그대로

    over = (await client.get(REPORTS, params={"page": 9, "page_size": 5}, headers=_auth(world["admin"]))).json()
    assert over["page"] == 2 and len(over["items"]) == 2  # 넘친 쪽은 마지막 쪽으로

    none = (await client.get(REPORTS, params={"status": "dismissed", "page": 1}, headers=_auth(world["admin"]))).json()
    assert none == {"items": [], "total": 0, "page": 1, "page_size": 30, "pages": 1}

    bad = await client.get(REPORTS, params={"page": 1, "page_size": 3}, headers=_auth(world["admin"]))
    assert bad.status_code == 422


async def test_admin_endpoints_forbidden_for_users(client, world):
    user = world["reporters"][0]
    a = world["a"]
    assert (await client.get(REPORTS, headers=_auth(user))).status_code == 403
    r = await client.post(f"{REPORTS}/{a.id}/resolve", json={"action": "delete"}, headers=_auth(user))
    assert r.status_code == 403
    r = await client.patch(f"/api/v1/admin/users/{user.id}/comment-ban", json={"banned": True}, headers=_auth(user))
    assert r.status_code == 403
    r = await client.patch(f"/api/v1/admin/users/{user.id}/nickname", json={"nickname": "x"}, headers=_auth(user))
    assert r.status_code == 403
    assert (await client.get("/api/v1/admin/users", headers=_auth(user))).status_code == 403
    assert (await client.get(REPORTS)).status_code == 401


# ── resolve ───────────────────────────────────────────


async def test_resolve_delete(client, maker, world):
    a = world["a"]
    r = await client.post(f"{REPORTS}/{a.id}/resolve", json={"action": "delete"}, headers=_auth(world["admin"]))
    assert r.status_code == 200 and r.json() == {"ok": True, "action": "delete"}
    async with maker() as db:
        assert await db.get(BlogComment, a.id) is None
    ids = [x["comment_id"] for x in (await client.get(REPORTS, headers=_auth(world["admin"]))).json()]
    assert ids == [world["b"].id]  # 처리 후 목록에서 빠진다


async def test_resolve_dismiss(client, maker, world):
    a, admin = world["a"], world["admin"]
    r = await client.post(f"{REPORTS}/{a.id}/resolve", json={"action": "dismiss"}, headers=_auth(admin))
    assert r.status_code == 200
    async with maker() as db:
        row = await db.get(BlogComment, a.id)
        assert row is not None and row.hidden_at is None
        statuses = (await db.execute(select(CommentReport.status).where(CommentReport.comment_id == a.id))).scalars()
        assert set(statuses) == {"dismissed"}
    pending = [x["comment_id"] for x in (await client.get(REPORTS, headers=_auth(admin))).json()]
    assert pending == [world["b"].id]
    dismissed = (await client.get(REPORTS, params={"status": "dismissed"}, headers=_auth(admin))).json()
    assert [x["comment_id"] for x in dismissed] == [a.id] and dismissed[0]["hidden"] is False
    all_ = (await client.get(REPORTS, params={"status": "all"}, headers=_auth(admin))).json()
    assert {x["comment_id"] for x in all_} == {a.id, world["b"].id}
    # 다시 공개 — 일반 사용자 목록에 원문으로
    anon = (await client.get(f"/api/v1/blogs/{world['post'].id}/comments")).json()
    assert [x["content"] for x in anon] == ["나쁜 댓글", "광고 댓글"]


async def test_resolve_ban_author(client, maker, world):
    a, admin, author = world["a"], world["admin"], world["author"]
    r = await client.post(f"{REPORTS}/{a.id}/resolve", json={"action": "ban_author"}, headers=_auth(admin))
    assert r.status_code == 200
    async with maker() as db:
        assert await db.get(BlogComment, a.id) is None
        assert (await db.get(User, author.id)).comment_banned_at is not None
    item = (await client.get(REPORTS, headers=_auth(admin))).json()[0]
    assert item["comment_id"] == world["b"].id and item["author_comment_banned"] is True
    r = await client.post(f"/api/v1/blogs/{world['post'].id}/comments", json={"content": "또"}, headers=_auth(author))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "COMMENT_BANNED"


async def test_resolve_invalid_and_missing(client, world):
    admin = world["admin"]
    r = await client.post(f"{REPORTS}/{world['a'].id}/resolve", json={"action": "nuke"}, headers=_auth(admin))
    assert r.status_code == 422
    r = await client.post(f"{REPORTS}/9999/resolve", json={"action": "delete"}, headers=_auth(admin))
    assert r.status_code == 404


async def test_status_filter_invalid_422(client, world):
    r = await client.get(REPORTS, params={"status": "bogus"}, headers=_auth(world["admin"]))
    assert r.status_code == 422


# ── 회원: 댓글 금지·닉네임·목록 ───────────────────────


async def test_comment_ban_toggle(client, maker, world):
    admin, author = world["admin"], world["author"]
    url = f"/api/v1/admin/users/{author.id}/comment-ban"
    r = await client.patch(url, json={"banned": True}, headers=_auth(admin))
    assert r.status_code == 200, r.text
    assert r.json()["comment_banned"] is True and r.json()["comment_banned_at"]
    first = r.json()["comment_banned_at"]
    r = await client.patch(url, json={"banned": True}, headers=_auth(admin))
    assert r.json()["comment_banned_at"] == first  # 최초 시각 유지
    r = await client.patch(url, json={"banned": False}, headers=_auth(admin))
    assert r.json()["comment_banned"] is False and r.json()["comment_banned_at"] is None
    async with maker() as db:
        assert (await db.get(User, author.id)).comment_banned_at is None


async def test_comment_ban_admin_400_and_404(client, world):
    admin = world["admin"]
    r = await client.patch(f"/api/v1/admin/users/{admin.id}/comment-ban", json={"banned": True}, headers=_auth(admin))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "CANNOT_BAN_ADMIN"
    r = await client.patch("/api/v1/admin/users/9999/comment-ban", json={"banned": True}, headers=_auth(admin))
    assert r.status_code == 404


async def test_admin_set_nickname(client, maker, world):
    admin, author = world["admin"], world["author"]
    url = f"/api/v1/admin/users/{author.id}/nickname"
    r = await client.patch(url, json={"nickname": "  관리자  "}, headers=_auth(admin))  # 금칙어 검사 없음(관리자 판단)
    assert r.status_code == 200, r.text
    assert r.json()["nickname"] == "관리자"
    async with maker() as db:
        assert (await db.get(User, author.id)).nickname == "관리자"
    for bad in ("", "   ", "가" * 21):
        assert (await client.patch(url, json={"nickname": bad}, headers=_auth(admin))).status_code == 422
    r = await client.patch("/api/v1/admin/users/9999/nickname", json={"nickname": "x"}, headers=_auth(admin))
    assert r.status_code == 404


async def test_admin_list_users(client, world):
    admin = world["admin"]
    r = await client.get("/api/v1/admin/users", params={"size": 2}, headers=_auth(admin))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] == 5 and body["page"] == 1 and body["size"] == 2 and len(body["items"]) == 2
    assert body["items"][0]["id"] == admin.id  # 최근 가입순
    assert set(body["items"][0].keys()) == {"id", "email", "nickname", "role", "provider", "is_active",
                                            "comment_banned", "comment_banned_at", "market_data_access", "created_at"}
    found = (await client.get("/api/v1/admin/users", params={"q": "작성"}, headers=_auth(admin))).json()
    assert found["total"] == 1 and found["items"][0]["id"] == world["author"].id


# ── 회원: 시세 열람 권한(A안 — 운영자 본인 확인용) ─────


async def test_market_data_access_toggle_and_filter(client, maker, world):
    admin, author = world["admin"], world["author"]
    url = f"/api/v1/admin/users/{author.id}/market-data-access"
    listed = (await client.get("/api/v1/admin/users", headers=_auth(admin))).json()
    assert all(u["market_data_access"] is False for u in listed["items"])  # 기본 false
    r = await client.patch(url, json={"enabled": True}, headers=_auth(admin))
    assert r.status_code == 200, r.text
    assert r.json()["market_data_access"] is True
    async with maker() as db:
        assert (await db.get(User, author.id)).market_data_access is True
    only = (await client.get("/api/v1/admin/users", params={"market_data_access": "true"}, headers=_auth(admin))).json()
    assert only["total"] == 1 and only["items"][0]["id"] == author.id
    r = await client.patch(url, json={"enabled": False}, headers=_auth(admin))
    assert r.json()["market_data_access"] is False
    only = (await client.get("/api/v1/admin/users", params={"market_data_access": "true"}, headers=_auth(admin))).json()
    assert only["total"] == 0


async def test_market_data_access_admin_400_404_403(client, world):
    admin, author = world["admin"], world["author"]
    r = await client.patch(f"/api/v1/admin/users/{admin.id}/market-data-access", json={"enabled": False},
                           headers=_auth(admin))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "ADMIN_ALWAYS_ALLOWED"
    r = await client.patch("/api/v1/admin/users/9999/market-data-access", json={"enabled": True}, headers=_auth(admin))
    assert r.status_code == 404
    # 일반 회원은 자기 자신에게도 권한을 줄 수 없다
    r = await client.patch(f"/api/v1/admin/users/{author.id}/market-data-access", json={"enabled": True},
                           headers=_auth(author))
    assert r.status_code == 403


# ── 회원: 회원 번호 검색·로그인 방식 필터 ─────────────


async def _set_provider(maker, user: User, provider: AuthProvider, provider_id: str) -> None:
    async with maker() as db:
        u = await db.get(User, user.id)
        u.provider, u.provider_id = provider, provider_id
        await db.commit()


async def test_admin_list_users_search_by_id(client, world):
    admin, author = world["admin"], world["author"]
    for q in (str(author.id), f"#{author.id}", f" # {author.id} "):
        found = (await client.get("/api/v1/admin/users", params={"q": q}, headers=_auth(admin))).json()
        assert author.id in [u["id"] for u in found["items"]], q
    # 닉네임·이메일 부분 검색은 그대로
    found = (await client.get("/api/v1/admin/users", params={"q": "신고"}, headers=_auth(admin))).json()
    assert found["total"] == 3
    # 범위 밖 큰 숫자 — ID 비교에서 빠져 DB 오류 없이 200(0건)
    r = await client.get("/api/v1/admin/users", params={"q": "9" * 20}, headers=_auth(admin))
    assert r.status_code == 200 and r.json()["total"] == 0
    r = await client.get("/api/v1/admin/users", params={"q": "#"}, headers=_auth(admin))
    assert r.status_code == 200


def test_user_id_from_query():
    from apps.blog.services.moderation import user_id_from_query
    assert user_id_from_query("12") == 12
    assert user_id_from_query("#12") == 12
    assert user_id_from_query(" #12 ") == 12
    for bad in (None, "", "#", "0", "12a", "-3", "１２", "9" * 20, "1.5"):
        assert user_id_from_query(bad) is None, bad


async def test_admin_list_users_provider_filter(client, maker, world):
    admin, author = world["admin"], world["author"]
    r1, r2, _ = world["reporters"]
    await _set_provider(maker, author, AuthProvider.KAKAO, "k-1")
    await _set_provider(maker, r1, AuthProvider.NAVER, "n-1")
    await _set_provider(maker, r2, AuthProvider.KAKAO, "k-2")

    def ids(body):
        return {u["id"] for u in body["items"]}

    kakao = (await client.get("/api/v1/admin/users", params={"provider": "KAKAO"}, headers=_auth(admin))).json()
    assert kakao["total"] == 2 and ids(kakao) == {author.id, r2.id}
    assert all(u["provider"] == "KAKAO" for u in kakao["items"])
    naver = (await client.get("/api/v1/admin/users", params={"provider": "NAVER"}, headers=_auth(admin))).json()
    assert ids(naver) == {r1.id}
    local = (await client.get("/api/v1/admin/users", params={"provider": "LOCAL"}, headers=_auth(admin))).json()
    assert local["total"] == 2 and admin.id in ids(local) and all(u["provider"] is None for u in local["items"])
    # 시세 열람 필터·검색어와 함께(AND)
    r = await client.patch(f"/api/v1/admin/users/{author.id}/market-data-access", json={"enabled": True},
                           headers=_auth(admin))
    assert r.status_code == 200
    both = (await client.get("/api/v1/admin/users", params={"provider": "KAKAO", "market_data_access": "true"},
                             headers=_auth(admin))).json()
    assert ids(both) == {author.id}
    none = (await client.get("/api/v1/admin/users", params={"provider": "NAVER", "market_data_access": "true"},
                             headers=_auth(admin))).json()
    assert none["total"] == 0
    by_id = (await client.get("/api/v1/admin/users", params={"provider": "KAKAO", "q": f"#{r2.id}"},
                              headers=_auth(admin))).json()
    assert ids(by_id) == {r2.id}
    # 모르는 값은 422
    r = await client.get("/api/v1/admin/users", params={"provider": "FACEBOOK"}, headers=_auth(admin))
    assert r.status_code == 422


async def test_market_data_access_requires_super_admin(client, maker, world):
    """시세 열람 권한 부여는 시세 재배포 계약과 연결돼 슈퍼 관리자만 — 운영 관리자도 403."""
    op = await _user(maker, "운영", role=UserRole.ADMIN, admin_tier="OPERATOR")
    r = await client.patch(f"/api/v1/admin/users/{world['author'].id}/market-data-access", json={"enabled": True},
                           headers=_auth(op))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "SUPER_ADMIN_REQUIRED"
    # 회원 목록·닉네임 등 나머지 회원 관리는 운영 관리자도 된다(CONTENT_MANAGE)
    assert (await client.get("/api/v1/admin/users", headers=_auth(op))).status_code == 200


async def test_editor_without_content_permission_policy_blocked(client, maker, world):
    """등급 표에서 에디터의 CONTENT_MANAGE 를 빼면 신고 목록이 바로 403."""
    from shared.models import AdminTierPolicy

    ed = await _user(maker, "에디터", role=UserRole.ADMIN, admin_tier="EDITOR")
    assert (await client.get(REPORTS, headers=_auth(ed))).status_code == 200
    async with maker() as db:
        db.add(AdminTierPolicy(tier="EDITOR", permissions_json='["GAME_MANAGE"]'))
        await db.commit()
    r = await client.get(REPORTS, headers=_auth(ed))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "INSUFFICIENT_ADMIN_PERMISSION"

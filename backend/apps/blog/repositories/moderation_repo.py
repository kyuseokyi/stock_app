"""댓글 신고·차단·작성 금지·회원 관리 DB 접근(async). 커밋은 서비스가 한다(여러 단계를 한 번에 확정)."""
from __future__ import annotations

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from shared.models import AuthProvider, BlogComment, BlogPost, CommentReport, User, UserBlock


# --------------------------------------------------------------------------- #
# 조회 보조
# --------------------------------------------------------------------------- #
async def get_user(db: AsyncSession, user_id: int) -> User | None:
    return await db.get(User, user_id)


async def blocked_ids(db: AsyncSession, blocker_id: int) -> set[int]:
    rows = await db.execute(select(UserBlock.blocked_id).where(UserBlock.blocker_id == blocker_id))
    return set(rows.scalars().all())


async def reported_comment_ids(db: AsyncSession, reporter_id: int, post_id: int) -> set[int]:
    """reporter 가 이 게시글에서 신고한 댓글 id(상태 무관 — 신고자 본인에게는 계속 빠진다)."""
    stmt = (
        select(CommentReport.comment_id)
        .join(BlogComment, BlogComment.id == CommentReport.comment_id)
        .where(CommentReport.reporter_id == reporter_id, BlogComment.post_id == post_id)
    )
    return set((await db.execute(stmt)).scalars().all())


def _visible_comments(stmt, post_id: int, viewer_id: int | None):
    """글의 댓글 중 viewer 에게 보이는 것 — 차단한 사람의 댓글·본인이 신고한 댓글을 뺀다(목록 파이썬 필터와 같은 규칙).

    작성자가 없는(탈퇴) 댓글은 차단 목록과 무관하게 남긴다 — NOT IN 은 NULL 을 빼 버리므로 is_(None) 을 함께 둔다.
    """
    stmt = stmt.where(BlogComment.post_id == post_id)
    if viewer_id is not None:
        blocked = select(UserBlock.blocked_id).where(UserBlock.blocker_id == viewer_id)
        reported = select(CommentReport.comment_id).where(CommentReport.reporter_id == viewer_id)
        stmt = stmt.where(
            or_(BlogComment.author_id.is_(None), BlogComment.author_id.notin_(blocked)),
            BlogComment.id.notin_(reported),
        )
    return stmt


async def count_visible_comments(db: AsyncSession, post_id: int, viewer_id: int | None) -> int:
    stmt = _visible_comments(select(func.count(BlogComment.id)), post_id, viewer_id)
    return int(await db.scalar(stmt) or 0)


async def visible_comments_page(db: AsyncSession, post_id: int, viewer_id: int | None,
                                offset: int, limit: int) -> list[BlogComment]:
    """오래된순(같은 시각이면 id 순 — 쪽 경계가 결정적) 한 쪽. 기존 배열 목록과 같은 정렬."""
    stmt = (
        _visible_comments(select(BlogComment), post_id, viewer_id)
        .options(selectinload(BlogComment.author))
        .order_by(BlogComment.created_at.asc(), BlogComment.id.asc())
        .offset(offset)
        .limit(limit)
    )
    return list((await db.execute(stmt)).scalars().all())


# --------------------------------------------------------------------------- #
# 신고
# --------------------------------------------------------------------------- #
async def has_report(db: AsyncSession, comment_id: int, reporter_id: int) -> bool:
    stmt = select(CommentReport.id).where(
        CommentReport.comment_id == comment_id, CommentReport.reporter_id == reporter_id
    )
    return (await db.execute(stmt)).first() is not None


async def add_report(db: AsyncSession, *, comment_id: int, reporter_id: int, reason: str,
                     detail: str | None) -> None:
    """flush 까지만 — UNIQUE 위반(IntegrityError)은 호출자가 처리한다."""
    db.add(CommentReport(comment_id=comment_id, reporter_id=reporter_id, reason=reason, detail=detail))
    await db.flush()


async def count_pending_reporters(db: AsyncSession, comment_id: int) -> int:
    """대기(pending) 신고의 서로 다른 신고자 수. 기각된 신고는 세지 않는다."""
    stmt = select(func.count(func.distinct(CommentReport.reporter_id))).where(
        CommentReport.comment_id == comment_id, CommentReport.status == "pending"
    )
    return int((await db.execute(stmt)).scalar_one())


async def set_reports_status(db: AsyncSession, comment_id: int, *, from_status: str, to_status: str) -> None:
    await db.execute(
        update(CommentReport)
        .where(CommentReport.comment_id == comment_id, CommentReport.status == from_status)
        .values(status=to_status)
    )


async def reported_comment_rows(db: AsyncSession, status: str | None, comment_ids: list[int] | None = None) -> list:
    """(댓글 × 사유) 단위 집계 행. status=None 이면 전체 상태. comment_ids 를 주면 그 댓글만(쪽 조회용).

    댓글·게시글·작성자와 inner join — 이미 지워진 댓글의 신고는 나오지 않는다.
    """
    stmt = (
        select(
            BlogComment.id.label("comment_id"),
            BlogComment.content,
            BlogComment.post_id,
            BlogPost.title.label("post_title"),
            BlogComment.author_id,
            User.nickname.label("author_nickname"),
            User.comment_banned_at,
            BlogComment.hidden_at,
            CommentReport.reason,
            func.count(CommentReport.id).label("n"),
            func.max(CommentReport.created_at).label("last_at"),
        )
        .join(BlogComment, BlogComment.id == CommentReport.comment_id)
        .join(BlogPost, BlogPost.id == BlogComment.post_id)
        .join(User, User.id == BlogComment.author_id)
        .group_by(
            BlogComment.id, BlogComment.content, BlogComment.post_id, BlogPost.title, BlogComment.author_id,
            User.nickname, User.comment_banned_at, BlogComment.hidden_at, CommentReport.reason,
        )
    )
    if status is not None:
        stmt = stmt.where(CommentReport.status == status)
    if comment_ids is not None:
        stmt = stmt.where(BlogComment.id.in_(comment_ids))
    return list((await db.execute(stmt)).all())


def _reported_base(stmt, status: str | None):
    """신고 목록과 같은 inner join·상태 조건 — total·쪽 id 가 목록과 어긋나지 않게 한 곳에서."""
    stmt = (
        stmt.select_from(CommentReport)
        .join(BlogComment, BlogComment.id == CommentReport.comment_id)
        .join(BlogPost, BlogPost.id == BlogComment.post_id)
        .join(User, User.id == BlogComment.author_id)
    )
    if status is not None:
        stmt = stmt.where(CommentReport.status == status)
    return stmt


async def count_reported_comments(db: AsyncSession, status: str | None) -> int:
    """신고된 댓글 수(댓글 단위)."""
    stmt = _reported_base(select(func.count(func.distinct(BlogComment.id))), status)
    return int(await db.scalar(stmt) or 0)


async def reported_comment_page_ids(db: AsyncSession, status: str | None, offset: int, limit: int) -> list[int]:
    """최근 신고순(같으면 댓글 id 큰 순) 한 쪽의 댓글 id."""
    stmt = (
        _reported_base(select(BlogComment.id), status)
        .group_by(BlogComment.id)
        .order_by(func.max(CommentReport.created_at).desc(), BlogComment.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return list((await db.execute(stmt)).scalars().all())


# --------------------------------------------------------------------------- #
# 차단
# --------------------------------------------------------------------------- #
async def get_block(db: AsyncSession, blocker_id: int, blocked_id: int) -> UserBlock | None:
    return await db.get(UserBlock, (blocker_id, blocked_id))


async def add_block(db: AsyncSession, blocker_id: int, blocked_id: int) -> None:
    db.add(UserBlock(blocker_id=blocker_id, blocked_id=blocked_id))
    await db.flush()


async def delete_block(db: AsyncSession, blocker_id: int, blocked_id: int) -> None:
    await db.execute(
        delete(UserBlock).where(UserBlock.blocker_id == blocker_id, UserBlock.blocked_id == blocked_id)
    )


async def list_blocks(db: AsyncSession, blocker_id: int) -> list:
    """[(blocked_id, nickname, created_at)] 최신순."""
    stmt = (
        select(UserBlock.blocked_id, User.nickname, UserBlock.created_at)
        .join(User, User.id == UserBlock.blocked_id)
        .where(UserBlock.blocker_id == blocker_id)
        .order_by(UserBlock.created_at.desc(), UserBlock.blocked_id.desc())
    )
    return list((await db.execute(stmt)).all())


# --------------------------------------------------------------------------- #
# 회원(관리자)
# --------------------------------------------------------------------------- #
async def list_users(db: AsyncSession, *, q: str | None, page: int, size: int,
                     market_data_access: bool | None = None, user_id: int | None = None,
                     provider: AuthProvider | None = None, local_only: bool = False) -> tuple[int, list[User]]:
    """user_id 가 있으면 닉네임·이메일 부분 검색에 회원 ID 일치를 OR 로 더한다.
    provider 는 해당 공급자만, local_only 는 provider 없는 계정(관리자 LOCAL·게스트·심사)만."""
    base = select(User)
    count_stmt = select(func.count()).select_from(User)
    if q:
        like = f"%{q}%"
        conds = [User.nickname.ilike(like), User.email.ilike(like)]
        if user_id is not None:
            conds.append(User.id == user_id)
        cond = or_(*conds)
        base = base.where(cond)
        count_stmt = count_stmt.where(cond)
    if provider is not None or local_only:
        cond = User.provider.is_(None) if local_only else User.provider == provider
        base = base.where(cond)
        count_stmt = count_stmt.where(cond)
    if market_data_access is not None:  # 시세 열람 권한 보유 회원만(또는 없는 회원만) 보기
        cond = User.market_data_access.is_(market_data_access)
        base = base.where(cond)
        count_stmt = count_stmt.where(cond)
    total = int((await db.execute(count_stmt)).scalar_one())
    stmt = base.order_by(User.id.desc()).offset((page - 1) * size).limit(size)
    return total, list((await db.execute(stmt)).scalars().all())


"""급등락·테마 분석 관리자 REST — 관리자 웹 '급등락·테마 분석'(/market/daily-surge) 화면이 쓴다.

권한: 조회·메모·뉴스·원인 키워드 수정 = SCREENER_VIEW, 재집계 = DATA_PIPELINE.
설계: docs/superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md 4·5절
"""
from __future__ import annotations

from datetime import date as Date
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from apps.collector.celery_app import celery_app
from apps.collector.tasks.daily_surge import TASK_NAME, lock_key
from apps.stock_api.services import daily_surge_news as news
from apps.stock_api.services import daily_surge_query as svc
from shared import admin_permissions as P
from shared import market_calendar
from shared.auth import require_permission
from shared.database import get_db
from shared.models import User
from shared.sync_redis import get_sync_redis

router = APIRouter(prefix="/api/v1/admin/market/daily-surge", tags=["daily-surge-admin"])

KST = ZoneInfo("Asia/Seoul")
_view = require_permission(P.SCREENER_VIEW)
Mode = Literal["surge", "plunge", "value", "surge_value", "plunge_value"]
Band = Literal["all", "10_15", "15_25", "25_30"]
Sort = Literal["name", "close", "change_price", "change_rate", "volume", "volume_ratio", "trading_value",
               "dart_count"]
Direction = Literal["up", "down"]


def _404() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "NOT_FOUND", "message": "자료가 없습니다."})


class NoteIn(BaseModel):
    date: Date
    scope: Literal["theme", "stock"]
    target: str = Field(min_length=1, max_length=20)
    note: str = Field(max_length=300)

    @field_validator("note")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("메모가 비어 있습니다.")
        return v

    @model_validator(mode="after")
    def _theme_target(self) -> "NoteIn":
        # 테마 메모의 대상은 테마 id(숫자) — 조회가 str(theme_id) 로 찾는다
        if self.scope == "theme" and not self.target.isdigit():
            raise ValueError("테마 메모의 대상은 테마 번호여야 합니다.")
        return self


KEYWORD_MAX = 5
KEYWORD_MAX_LEN = 20


class KeywordOverrideIn(BaseModel):
    date: Date
    ticker: str = Field(min_length=1, max_length=20)
    keywords: list[str] = Field(default_factory=list, max_length=20)  # 정리 전 입력 상한(정리 뒤 5개는 아래에서)
    summary: str | None = Field(None, max_length=300)
    us_linked: bool = False

    @field_validator("keywords")
    @classmethod
    def _clean_keywords(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for raw in v:
            k = raw.strip().lstrip("#").strip()
            if not k:
                continue
            if len(k) > KEYWORD_MAX_LEN:
                raise ValueError(f"키워드는 {KEYWORD_MAX_LEN}자 이하여야 합니다.")
            if k.lower() not in {x.lower() for x in out}:
                out.append(k)
        if len(out) > KEYWORD_MAX:
            raise ValueError(f"키워드는 {KEYWORD_MAX}개까지입니다.")
        return out

    @field_validator("summary")
    @classmethod
    def _strip_summary(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


@router.get("/dates")
async def list_dates(limit: int = Query(60, ge=1, le=250), _a: User = Depends(_view),
                     db: AsyncSession = Depends(get_db)):
    return await svc.dates(db, limit)


SessionKind = Literal["pre", "close_bet"]


@router.get("/premarket/dates")
async def list_premarket_dates(limit: int = Query(60, ge=1, le=250), session: SessionKind = "pre",
                               _a: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    """세션별 집계 날짜와 종목 수 — 최신 날짜부터. session: pre(장전 08:32, 기본) · close_bet(15시 종가매매)."""
    return await svc.premarket_dates(db, limit, session)


@router.get("/premarket")
async def list_premarket(date: Date, session: SessionKind = "pre", _a: User = Depends(_view),
                         db: AsyncSession = Depends(get_db)):
    """그날 세션 변동 종목(거래대금 큰 순) — 시세·테마·동반 묶음(groups)·공시·원인 키워드."""
    return await svc.premarket_list(db, date, session)


@router.get("")
async def list_stocks(date: Date, mode: Mode = "surge", band: Band = "all",
                      market: Literal["ALL", "KOSPI", "KOSDAQ"] = "ALL", dart_only: bool = False,
                      sort: Sort | None = None, order: Literal["asc", "desc"] | None = None,
                      page: int = Query(1, ge=1), page_size: int = Query(30, ge=5, le=100),
                      keyword: str | None = Query(None, max_length=40),
                      _a: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    return await svc.list_stocks(db, date, mode=mode, band=band, market=market, dart_only=dart_only,
                                 sort=sort, order=order, page=page, page_size=page_size, keyword=keyword)


@router.get("/groups")
async def list_groups(date: Date, direction: Direction | None = None, page: int | None = Query(None, ge=1),
                      page_size: int = Query(20, ge=5, le=100), _a: User = Depends(_view),
                      db: AsyncSession = Depends(get_db)):
    # page 없이 부르면 예전처럼 배열 전체(이미 배포된 화면 호환), page 를 주면 {items, total, page, …}
    if page is None:
        return await svc.groups(db, date, direction)
    return await svc.groups_page(db, date, direction, page=page, page_size=page_size)


@router.get("/news")
async def news_search(kind: Literal["stock", "theme"], date: Date, target: str = Query(min_length=1, max_length=20),
                      variant: Literal["feature", "exclusive"] = "feature",
                      _a: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    """variant(종목만): feature = "{이름} 특징주"(기본·예전 그대로), exclusive = "[단독] {이름}" — 목록은 따로(약관 N3)."""
    name = await svc.name_for(db, date, kind, target)
    if not name:
        raise _404()
    return await run_in_threadpool(news.fetch, kind, name, date, variant if kind == "stock" else "feature")


@router.put("/notes")
async def put_note(body: NoteIn, admin: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    return await svc.put_note(db, body.date, body.scope, body.target, body.note, getattr(admin, "id", None))


@router.delete("/notes", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(date: Date, scope: Literal["theme", "stock"], target: str = Query(min_length=1, max_length=20),
                      _a: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    await svc.delete_note(db, date, scope, target)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/keywords")
async def put_keywords(body: KeywordOverrideIn, admin: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    out = await svc.put_keywords(db, body.date, body.ticker, body.keywords, body.summary, body.us_linked,
                                 getattr(admin, "id", None))
    if out is None:
        raise _404()
    return out


@router.delete("/keywords", status_code=status.HTTP_204_NO_CONTENT)
async def delete_keywords(date: Date, ticker: str = Query(min_length=1, max_length=20), _a: User = Depends(_view),
                          db: AsyncSession = Depends(get_db)):
    await svc.delete_keywords(db, date, ticker)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/rebuild", status_code=status.HTTP_202_ACCEPTED)
async def rebuild(date: Date, _a: User = Depends(require_permission(P.DATA_PIPELINE))):
    if date > datetime.now(KST).date() or not market_calendar.is_trading_day(date):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail={"code": "NOT_TRADING_DAY", "message": "거래일(오늘 이전)만 집계할 수 있습니다."})
    day = date.isoformat()
    running = await run_in_threadpool(lambda: bool(get_sync_redis().exists(lock_key(day))))
    if running:
        raise HTTPException(status.HTTP_409_CONFLICT,
                            detail={"code": "ALREADY_RUNNING", "message": "이 날짜를 집계하는 중입니다."})
    res = celery_app.send_task(TASK_NAME, kwargs={"date": day})
    return {"task_id": res.id, "date": day}


@router.get("/{date}/stocks/{ticker}")
async def stock_detail(date: Date, ticker: str, _a: User = Depends(_view), db: AsyncSession = Depends(get_db)):
    out = await svc.stock_detail(db, date, ticker)
    if out is None:
        raise _404()
    return out


@router.get("/{date}/themes/{theme_id}")
async def theme_detail(date: Date, theme_id: int, direction: Direction, _a: User = Depends(_view),
                       db: AsyncSession = Depends(get_db)):
    out = await svc.theme_detail(db, date, theme_id, direction)
    if out is None:
        raise _404()
    return out

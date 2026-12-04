"""신용잔고·시장 자금 관리자 REST — market_web '신용·자금 현황'(/credit)·종목 상세 신용잔고 카드가 쓴다.

권한: SCREENER_VIEW(KIS 시세 기반 종목별 신용잔고는 시세 비노출 정책상 관리자 전용).
- GET /overview?days=180          → 금투협 신용융자(전체·코스피·코스닥)·투자자예탁금 요약·추이
- GET /ranking?mode&market&sort&order&page&page_size → 종목별 신용잔고 순위(최신 매매일)
- GET /stocks/{ticker}?days=120   → 종목 신용잔고 추이(오래된 순)
설계: docs/superpowers/specs/2026-12-04-credit-balance-design.md · 기준 명세 6절
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool

from apps.stock_api.services import credit_query as svc
from apps.stock_api.services import verify_ticker
from shared import admin_permissions as P
from shared.auth import require_permission
from shared.models import User

router = APIRouter(prefix="/api/v1/admin/market/credit", tags=["credit-admin"])
_view = require_permission(P.SCREENER_VIEW)

Mode = Literal["rate_high", "amt_high", "surge_5d", "drop_5d"]
Market = Literal["ALL", "KOSPI", "KOSDAQ"]
Sort = Literal["loan_bal_rate", "loan_bal_amt", "loan_bal_qty", "chg5_pct", "name"]
Order = Literal["asc", "desc"]


@router.get("/overview")
async def overview(days: int = Query(180, ge=30, le=730), _admin: User = Depends(_view)):
    """금투협 시장 신용융자·투자자예탁금(억원). 미수집·키 없음이면 latest_date·summary 가 null, series 는 []."""
    return await run_in_threadpool(svc.overview, days)


@router.get("/ranking")
async def ranking(mode: Mode = "rate_high", market: Market = "ALL", sort: Sort | None = None,
                  order: Order | None = None, page: int = Query(1, ge=1),
                  page_size: int = Query(svc.DEFAULT_PAGE_SIZE, ge=5, le=100), _admin: User = Depends(_view)):
    """종목별 신용잔고 순위 — 최신 매매일(결제일 기준이라 2거래일 늦음) 전 종목, None 은 맨 뒤, 서버 페이징."""
    return await run_in_threadpool(lambda: svc.ranking(mode=mode, market=market, sort=sort, order=order, page=page,
                                                       page_size=page_size))


@router.get("/stocks/{ticker}")
async def stock(ticker: str, days: int = Query(svc.STOCK_DEFAULT_DAYS, ge=1, le=500), _admin: User = Depends(_view)):
    """종목 신용잔고 추이(오래된 순). 데이터 없으면 items=[]."""
    try:
        t = verify_ticker.normalize_ticker(ticker)
    except verify_ticker.InvalidTicker:
        raise HTTPException(422, detail={"code": "INVALID_TICKER", "message": "종목 코드는 영문·숫자 6자리예요."})
    return await run_in_threadpool(svc.stock, t, days)

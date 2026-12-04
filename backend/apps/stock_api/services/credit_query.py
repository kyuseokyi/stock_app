"""신용잔고·시장 자금 관리자 조회 — market_web '신용·자금 현황'(/credit)·종목 상세의 신용잔고 카드가 쓴다.

- 시장 전체(금투협): macro_series 의 KOFIA:*(억원) — collector.collect_kofia_market_funds
- 종목별(KIS): stock_credit_daily(날짜 = 매매일, 결제일 기준이라 최신 행은 2거래일 늦다) — collector.collect_credit_daily
읽기는 시장 데이터 CH(get_client — ECOS·FRED 화면과 같은 경로). 테이블이 아직 없거나 행이 없으면 빈 결과(500 아님).
설계 docs/superpowers/specs/2026-12-04-credit-balance-design.md, 응답 모양 docs/credit_balance_and_market_funds_spec_and_plan.md 6절.
"""
from __future__ import annotations

import math
from datetime import date, timedelta

from apps.collector.kofia import client as kofia
from apps.stock_api.services import screener_query
from shared import market_repo
from shared.clickhouse_schema import CLICKHOUSE_DB, get_client
from shared.database import SyncSessionLocal

KOFIA_FIELDS = {"KOFIA:CREDIT_TOTAL": "credit_total", "KOFIA:CREDIT_KOSPI": "credit_kospi",
                "KOFIA:CREDIT_KOSDAQ": "credit_kosdaq", "KOFIA:DEPOSIT": "deposit"}
SERIES_KEYS = tuple(KOFIA_FIELDS.values())
CHG_DAYS = 5
# mode → (기본 정렬 키, 기본 방향, chg5_pct 가 있는 행만)
MODES = {"rate_high": ("loan_bal_rate", "desc", False), "amt_high": ("loan_bal_amt", "desc", False),
         "surge_5d": ("chg5_pct", "desc", True), "drop_5d": ("chg5_pct", "asc", True)}
SORT_KEYS = ("loan_bal_rate", "loan_bal_amt", "loan_bal_qty", "chg5_pct", "name")
DEFAULT_PAGE_SIZE = 30
DATE_LOOKBACK_DAYS = 60   # 순위 기준 날짜를 고를 최근 범위(테이블 전체를 훑지 않게)
FULL_DAY_RATIO = 0.5      # 종목 수가 최근 최대치의 이 비율 이상인 날만 — 수집 중·limit 실행으로 덜 찬 날 제외
STOCK_DEFAULT_DAYS = 120


def _query(sql: str, params: dict | None = None) -> list:
    return get_client().query(sql, parameters=params or {}).result_rows


def _missing_table(exc: Exception) -> bool:
    return getattr(exc, "code", None) == 60 or "UNKNOWN_TABLE" in str(exc)


def _rows(sql: str, params: dict | None = None) -> list:
    """테이블이 아직 없으면(첫 수집 전) 빈 목록."""
    try:
        return _query(sql, params)
    except Exception as exc:
        if _missing_table(exc):
            return []
        raise


def _meta() -> dict[str, tuple[str, str, str | None]]:
    """{ticker: (종목명, 시장, 업종 이름)} — 분석 대상 보통주만(신용잔고 수집 대상과 같음)."""
    with SyncSessionLocal() as db:
        universe = market_repo.analysis_universe(db)
        profiles = market_repo.group_profile_map(db)
    codes = {t: (profiles.get(t) or ("", ""))[1] for t, _n, _m in universe}
    sectors = screener_query._sector_names(sorted({c for c in codes.values() if c}))
    return {t: (n, m, sectors.get(codes[t])) for t, n, m in universe}


# ---------------------------------------------------------------- 시장 전체(금투협)
def overview(days: int = 180, today: date | None = None) -> dict:
    """{configured, latest_date, summary, series} — series 는 날짜별 신용융자(전체·코스피·코스닥)·예탁금(억원), 오래된 순."""
    since = (today or date.today()) - timedelta(days=int(days))
    rows = _rows(f"SELECT series_id, date, value FROM {CLICKHOUSE_DB}.macro_series FINAL "
                 "WHERE series_id IN %(ids)s AND date >= %(since)s ORDER BY date",
                 {"ids": tuple(KOFIA_FIELDS), "since": since})
    by_date: dict[date, dict] = {}
    for sid, d, v in rows:
        if sid in KOFIA_FIELDS and v is not None:
            by_date.setdefault(d, {})[KOFIA_FIELDS[sid]] = float(v)
    series = [{"date": d.isoformat(), **{k: by_date[d].get(k) for k in SERIES_KEYS}} for d in sorted(by_date)]
    out = {"configured": kofia.api_key() is not None, "latest_date": None, "summary": None, "series": series}
    totals = [p for p in series if p["credit_total"] is not None]
    if not totals:
        return out
    summary: dict = {}
    for k in SERIES_KEYS:
        vals = [p[k] for p in series if p[k] is not None]
        summary[k] = vals[-1] if vals else None
        summary[f"{k}_diff"] = vals[-1] - vals[-2] if len(vals) > 1 else None
    total, deposit = summary["credit_total"], summary["deposit"]
    summary["credit_to_deposit_pct"] = round(total / deposit * 100, 2) if total is not None and deposit else None
    out.update(latest_date=totals[-1]["date"], summary=summary)
    return out


# ---------------------------------------------------------------- 종목 랭킹(KIS)
def _chg(cur: int | None, base: int | None) -> float | None:
    if cur is None or base is None or base <= 0:
        return None
    return (cur - base) / base * 100


def _full_dates(today: date | None = None) -> list[date]:
    """최근 DATE_LOOKBACK_DAYS 안에서 종목 수가 충분한 매매일(최신 → 과거)."""
    since = (today or date.today()) - timedelta(days=DATE_LOOKBACK_DAYS)
    counts = _rows(f"SELECT date, uniqExact(ticker) FROM {CLICKHOUSE_DB}.stock_credit_daily "
                   "WHERE date >= %(since)s GROUP BY date ORDER BY date DESC", {"since": since})
    if not counts:
        return []
    top = max(int(n) for _d, n in counts)
    return [d for d, n in counts if int(n) >= top * FULL_DAY_RATIO]


def ranking(mode: str = "rate_high", market: str = "ALL", sort: str | None = None, order: str | None = None,
            page: int = 1, page_size: int = DEFAULT_PAGE_SIZE) -> dict:
    """최신 매매일 전 종목 신용잔고 순위. chg5_pct = 최신일 대비 5거래일 전(신용 테이블 날짜 기준) 잔고 주수 증감률."""
    key, default_order, need_chg = MODES.get(mode, MODES["rate_high"])
    key = sort if sort in SORT_KEYS else key
    order = order if order in ("asc", "desc") else ("asc" if sort == "name" else default_order)
    page, page_size = max(1, int(page)), max(1, int(page_size))
    empty = {"date": None, "total": 0, "page": page, "page_size": page_size, "pages": 0, "items": []}
    dates = _full_dates()
    if not dates:
        return empty
    latest = dates[0]
    base = dates[CHG_DAYS] if len(dates) > CHG_DAYS else None
    want = (latest,) if base is None else (latest, base)
    rows = _rows(f"SELECT ticker, date, loan_bal_qty, loan_bal_amt, loan_bal_rate "
                 f"FROM {CLICKHOUSE_DB}.stock_credit_daily FINAL WHERE date IN %(ds)s", {"ds": want})
    cur: dict[str, tuple] = {}
    old: dict[str, int] = {}
    for t, d, qty, amt, rate in rows:
        if d == latest:
            cur[t] = (int(qty), int(amt), float(rate))
        else:
            old[t] = int(qty)
    meta = _meta()
    items = []
    for t, (qty, amt, rate) in cur.items():
        if t not in meta:
            continue
        name, mkt, sector = meta[t]
        if market in ("KOSPI", "KOSDAQ") and mkt != market:
            continue
        chg = _chg(qty, old.get(t))
        if need_chg and chg is None:
            continue
        items.append({"ticker": t, "name": name, "market": mkt, "sector_name": sector, "loan_bal_rate": rate,
                      "loan_bal_amt": amt, "loan_bal_qty": qty, "chg5_pct": chg})
    present = [i for i in items if i[key] is not None]
    absent = [i for i in items if i[key] is None]
    present.sort(key=lambda i: (i[key], i["ticker"]), reverse=(order == "desc"))
    ordered = present + sorted(absent, key=lambda i: i["ticker"])  # None 은 방향과 무관하게 맨 뒤
    total = len(ordered)
    start = (page - 1) * page_size
    out_items = [{"rank": start + n + 1, **i} for n, i in enumerate(ordered[start:start + page_size])]
    return {"date": latest.isoformat(), "total": total, "page": page, "page_size": page_size,
            "pages": math.ceil(total / page_size), "items": out_items}


# ---------------------------------------------------------------- 종목 추이(KIS)
_STOCK_COLS = ("loan_new_qty", "loan_repay_qty", "loan_bal_qty", "loan_bal_amt", "loan_bal_rate", "short_bal_qty",
               "short_bal_amt")


def stock(ticker: str, days: int = STOCK_DEFAULT_DAYS) -> dict:
    """{ticker, latest_date, latest_rate, latest_amt, chg5_pct, items} — items 는 최근 days 행, 오래된 순."""
    rows = _rows(f"SELECT date, {', '.join(_STOCK_COLS)} FROM {CLICKHOUSE_DB}.stock_credit_daily FINAL "
                 "WHERE ticker = %(t)s ORDER BY date DESC LIMIT %(n)s", {"t": ticker, "n": int(days)})
    items = [{"date": r[0].isoformat(), **{c: (float(v) if c == "loan_bal_rate" else int(v))
                                           for c, v in zip(_STOCK_COLS, r[1:])}} for r in reversed(rows)]
    if not items:
        return {"ticker": ticker, "latest_date": None, "latest_rate": None, "latest_amt": None, "chg5_pct": None,
                "items": []}
    last = items[-1]
    base = items[-1 - CHG_DAYS]["loan_bal_qty"] if len(items) > CHG_DAYS else None
    return {"ticker": ticker, "latest_date": last["date"], "latest_rate": last["loan_bal_rate"],
            "latest_amt": last["loan_bal_amt"], "chg5_pct": _chg(last["loan_bal_qty"], base), "items": items}

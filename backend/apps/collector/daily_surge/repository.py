"""급등락·테마 분석 입출력 — CH 일봉(읽기), PG 프로필·이름·테마(읽기), PG 결과 표(날짜 단위 교체).

일봉은 get_client()(개발 서버에서는 상용 CH 읽기 전용 터널)로 읽는다. 결과는 PG 에만 쓴다(CH 쓰기 없음).
"""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from shared import market_repo
from shared.clickhouse_schema import CLICKHOUSE_DB, get_client
from shared.daily_surge_models import DailySurgeStock, DailySurgeThemeGroup
from shared.market_models import StockProfile, Theme, ThemeStock

_STOCK_FIELDS = (
    "name", "market", "close", "prev_close", "change_price", "change_rate", "volume", "volume_ratio",
    "trading_value", "is_surge", "is_plunge", "is_top_value", "surge_rank", "plunge_rank", "value_rank",
    "primary_theme_id", "primary_theme_name", "is_theme_leader", "dart_items", "dart_keywords",
    "themes", "sector_name",
)


# ---------------------------------------------------------------- CH 일봉
def _ch_rows(sql: str, params: dict | None = None, client=None) -> list:
    return (client or get_client()).query(sql, parameters=params or {}).result_rows


def latest_trade_date(client=None) -> date | None:
    rows = _ch_rows(f"SELECT max(date) FROM {CLICKHOUSE_DB}.daily_prices", client=client)
    d = rows[0][0] if rows else None
    return d if isinstance(d, date) and d.year > 1970 else None


def prev_trade_date(d: date, client=None) -> date | None:
    rows = _ch_rows(f"SELECT max(date) FROM {CLICKHOUSE_DB}.daily_prices WHERE date < %(d)s", {"d": d}, client)
    p = rows[0][0] if rows else None
    return p if isinstance(p, date) and p.year > 1970 else None


PREV_LOOKBACK_DAYS = 30


def load_prev_last(d: date, client=None) -> dict[str, tuple[float, float, date]]:
    """{ticker: (종가, 거래량, 그 일봉 날짜)} — 종목마다 기준일 전 30일 안의 마지막 일봉.

    시장 전체 직전 거래일 하나로 자르면 그날 일봉이 빠진 종목·거래정지 후 재개 종목이 사라진다(KRX 기준가도 마지막 종가).
    """
    rows = _ch_rows(
        "SELECT ticker, argMax(close, date), argMax(volume, date), max(date) FROM ("
        f"SELECT ticker, date, close, volume FROM {CLICKHOUSE_DB}.daily_prices FINAL "
        "WHERE date < %(d)s AND date >= %(since)s) GROUP BY ticker",
        {"d": d, "since": d - timedelta(days=PREV_LOOKBACK_DAYS)}, client)
    return {str(t): (float(c), float(v), last) for t, c, v, last in rows}


def load_day(d: date, client=None) -> dict[str, tuple[float, float]]:
    """{ticker: (close, volume)} — 그 날짜 일봉(FINAL)."""
    rows = _ch_rows(f"SELECT ticker, close, volume FROM {CLICKHOUSE_DB}.daily_prices FINAL WHERE date = %(d)s",
                    {"d": d}, client)
    return {str(t): (float(c), float(v)) for t, c, v in rows}


US_INDEX_CODES: tuple[tuple[str, str], ...] = (("US:SPX", "S&P500"), ("US:COMP", "나스닥 종합"), ("US:SOX", "필라델피아 반도체"))


def us_index_changes(d: date, client=None) -> list[tuple[str, float]]:
    """기준일 전 미국 지수 마지막 등락률 [(이름, %)] — 원인 키워드의 '전날 미국장' 문맥(노트 19번 ②)."""
    rows = _ch_rows(
        f"SELECT code, date, close FROM {CLICKHOUSE_DB}.market_index_daily FINAL "
        "WHERE code IN %(codes)s AND date < %(d)s AND date >= %(since)s",
        {"codes": [c for c, _n in US_INDEX_CODES], "d": d, "since": d - timedelta(days=10)}, client)
    series: dict[str, list[tuple[date, float]]] = {}
    for code, day, close in rows:
        series.setdefault(str(code), []).append((day, float(close)))
    out: list[tuple[str, float]] = []
    for code, name in US_INDEX_CODES:
        pts = sorted(series.get(code) or [], reverse=True)[:2]  # 최근 두 날(기준일 전)
        if len(pts) == 2 and pts[1][1]:
            out.append((name, round((pts[0][1] / pts[1][1] - 1) * 100, 2)))
    return out


# ---------------------------------------------------------------- PG 참조
def load_profiles(session: Session) -> dict[str, tuple[str, bool]]:
    """{ticker: (시장, 보통주 여부)} — ETF·ETN·SPAC·우선주는 보통주 아님.

    거래정지(is_halted)는 '지금' 상태라 과거 날짜를 다시 집계할 때 그날 거래한 종목까지 뺀다 → 쓰지 않는다
    (그날 정지된 종목은 거래량 0·등락 0 이라 어차피 분류되지 않는다).
    """
    rows = session.execute(select(StockProfile.ticker, StockProfile.market, StockProfile.is_etp,
                                  StockProfile.is_spac, StockProfile.is_preferred)).all()
    return {t: (m or "", not (etp or spac or pref)) for t, m, etp, spac, pref in rows}


def load_sectors(session: Session) -> dict[str, str]:
    """{ticker: 업종 이름} — KIS 마스터 업종(중분류, 없으면 대분류 — shared.sector_group 규칙)."""
    names = market_repo.sector_name_map(session)
    return {t: names[code] for t, (_m, code, _k, _h) in market_repo.group_profile_map(session).items()
            if code and code in names}


def load_names(session: Session, tickers: list[str]) -> dict[str, str]:
    return market_repo.names_for(session, tickers)


def load_fallback_themes(session: Session) -> dict[int, tuple[str, list[str]]]:
    """보충용 KIS 테마 — 지금 출처가 키움일 때만(키움 테마에 없는 종목을 KIS 로 채움). KIS 가 출처면 빈 dict."""
    if market_repo.active_theme_source(session)["source"] != market_repo.THEME_SOURCE_KIWOOM:
        return {}
    rows = session.execute(
        select(Theme.id, Theme.name, ThemeStock.ticker)
        .join(ThemeStock, ThemeStock.theme_id == Theme.id)
        .where(Theme.source == market_repo.THEME_SOURCE_KIS, Theme.is_hidden.is_(False),
               ThemeStock.is_excluded.is_(False))
        .order_by(Theme.id, ThemeStock.ticker)
    ).all()
    out: dict[int, tuple[str, list[str]]] = {}
    for tid, name, ticker in rows:
        out.setdefault(int(tid), (name, []))[1].append(ticker)
    return out


def load_themes(session: Session) -> tuple[dict[int, tuple[str, list[str]]], str]:
    """지금 쓰는 출처(키움 우선, 없으면 KIS)의 테마와 관리자 테마 — 숨김·제외 빼고. (묶음, 출처)."""
    source = market_repo.active_theme_source(session)["source"]
    groups = market_repo.theme_groups(session)
    return {int(k): (name, list(tickers)) for k, (name, tickers) in groups.items()}, source


# ---------------------------------------------------------------- PG 결과
def stored_count(session: Session, trade_date: date) -> int:
    return int(session.scalar(select(func.count()).select_from(DailySurgeStock)
                              .where(DailySurgeStock.trade_date == trade_date)) or 0)


def replace_day(session: Session, trade_date: date, stocks: list[dict], groups: list[dict], source: str) -> int:
    """그 날짜의 종목·묶음 행을 지우고 다시 넣는다(한 트랜잭션). 메모 표는 건드리지 않는다.

    dart_items 가 None 인 행(이번에 공시 조회 실패)은 예전에 저장한 공시를 그대로 이어 쓴다(빈 값으로 덮지 않게).
    reason_keywords 가 없는(None) 행도 같다 — 원인 키워드 대상 아님·조회 실패·스위치 끔이면 예전 키워드를 이어 쓴다.
    """
    old_rows = {s.ticker: s for s in session.scalars(
        select(DailySurgeStock).where(DailySurgeStock.trade_date == trade_date))}
    keep = {t: (s.dart_items, s.dart_keywords) for t, s in old_rows.items()}
    keep_reason = {t: (list(s.reason_keywords or []), s.reason_summary, bool(s.reason_us_linked), s.reason_meta)
                   for t, s in old_rows.items()}
    session.execute(delete(DailySurgeStock).where(DailySurgeStock.trade_date == trade_date))
    session.execute(delete(DailySurgeThemeGroup).where(DailySurgeThemeGroup.trade_date == trade_date))
    for r in stocks:
        values = {k: r.get(k) for k in _STOCK_FIELDS}
        values["themes"] = values["themes"] or []
        if values["dart_items"] is None:
            old_items, old_keywords = keep.get(r["ticker"], ([], []))
            values["dart_items"], values["dart_keywords"] = list(old_items or []), list(old_keywords or [])
        if r.get("reason_keywords") is None:  # 원인 키워드 대상 아님·조회 실패·스위치 끔 → 이전 값(없으면 빈 값)
            (values["reason_keywords"], values["reason_summary"], values["reason_us_linked"],
             values["reason_meta"]) = keep_reason.get(r["ticker"], ([], None, False, None))
        else:
            values["reason_keywords"] = list(r["reason_keywords"])
            values["reason_summary"] = r.get("reason_summary")
            values["reason_us_linked"] = bool(r.get("reason_us_linked"))
            values["reason_meta"] = r.get("reason_meta")
        session.add(DailySurgeStock(trade_date=trade_date, ticker=r["ticker"], **values))
    for g in groups:
        session.add(DailySurgeThemeGroup(
            trade_date=trade_date, theme_id=g["theme_id"], direction=g["direction"], theme_name=g["theme_name"],
            stock_count=g["stock_count"], avg_change_rate=g["avg_change_rate"], value_sum=g["value_sum"],
            leader_ticker=g["leader_ticker"], leader_name=g["leader_name"], members=list(g["members"]),
            theme_size=g.get("theme_size"),
            theme_source=source,
        ))
    session.commit()
    return len(stocks)

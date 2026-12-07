"""장전 분석 입출력 — PG premarket_movers(날짜 단위 교체), 멀티종목 조회용 보통주 코드.

공시·원인 키워드가 없는(None) 행은 같은 날 이전 실행의 값을 이어 쓴다(장 마감 급등락 replace_day 와 같은 규칙).
"""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from shared.daily_surge_models import PremarketMover
from shared.market_models import StockProfile

_FIELDS = ("name", "market", "price", "prev_close", "change_rate", "volume", "trading_value",
           "is_up", "is_down", "is_top_value", "sector_name", "primary_theme_id", "primary_theme_name")


def common_tickers(session: Session) -> list[str]:
    """보통주(ETF·ETN·SPAC·우선주 제외) 종목코드 — 멀티종목 시세(NX) 조회 대상."""
    rows = session.execute(select(StockProfile.ticker, StockProfile.is_etp, StockProfile.is_spac,
                                  StockProfile.is_preferred)).all()
    return sorted(t for t, etp, spac, pref in rows if not (etp or spac or pref))


def replace_day(session: Session, trade_date: date, rows: list[dict], source: str, captured_at: datetime,
                kind: str = "pre") -> int:
    """그 날짜·세션(kind: pre | close_bet) 행을 지우고 다시 넣는다 — 다른 세션 행은 건드리지 않는다."""
    same = (PremarketMover.trade_date == trade_date, PremarketMover.session == kind)
    old = {m.ticker: m for m in session.scalars(select(PremarketMover).where(*same))}
    session.execute(delete(PremarketMover).where(*same))
    for r in rows:
        values = {k: r.get(k) for k in _FIELDS}
        values["themes"] = list(r.get("themes") or [])
        values["is_theme_leader"] = bool(r.get("is_theme_leader"))
        o = old.get(r["ticker"])
        if r.get("dart_items") is None:  # 이번에 공시 조회 실패 → 같은 날 이전 공시(없으면 빈 값)
            values["dart_items"] = list(o.dart_items or []) if o else []
            values["dart_keywords"] = list(o.dart_keywords or []) if o else []
        else:
            values["dart_items"] = list(r["dart_items"])
            values["dart_keywords"] = list(r.get("dart_keywords") or [])
        if r.get("reason_keywords") is None:  # 대상 아님·조회 실패·스위치 끔 → 같은 날 이전 값(없으면 빈 값)
            values["reason_keywords"] = list(o.reason_keywords or []) if o else []
            values["reason_summary"] = o.reason_summary if o else None
            values["reason_us_linked"] = bool(o.reason_us_linked) if o else False
            values["reason_meta"] = o.reason_meta if o else None
        else:
            values["reason_keywords"] = list(r["reason_keywords"])
            values["reason_summary"] = r.get("reason_summary")
            values["reason_us_linked"] = bool(r.get("reason_us_linked"))
            values["reason_meta"] = r.get("reason_meta")
        session.add(PremarketMover(trade_date=trade_date, session=kind, ticker=r["ticker"], source=source,
                                   captured_at=captured_at, **values))
    session.commit()
    return len(rows)

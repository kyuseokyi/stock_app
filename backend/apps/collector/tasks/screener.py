"""스크리너(조건검색) 계산 태스크 — 일일 파이프라인 맨 끝(시장 그룹 뒤), 60일 백필.

과거 기준일 백필도 재무는 최신 연간 값, 상장주식수·업종은 현재 프로필을 쓴다(근사).
"""
from __future__ import annotations

import logging
from datetime import date

from apps.collector.celery_app import celery_app
from apps.collector.repositories import clickhouse_market as chm
from apps.collector.repositories import clickhouse_screener as cs
from apps.collector.screener.compute import compute_day
from shared import market_repo
from shared.database import SyncSessionLocal
from shared.clickhouse_schema import readonly_skip

log = logging.getLogger(__name__)


def _universe() -> list[tuple[str, str, str]]:
    with SyncSessionLocal() as db:
        return market_repo.analysis_universe(db)


def _profiles() -> dict:
    with SyncSessionLocal() as db:
        return market_repo.group_profile_map(db)


BARS_DAYS = 400            # load_bars 기본 범위(달력일)
FLOW_DAYS = 90             # 수급 연속 일수에 읽는 범위(달력일)
MAX_FAIL_RATIO = 0.05      # 계산 시도한 종목 중 이 비율 이상 실패하면 그 날은 실패로 기록


def _run_day(as_of: date, universe, profiles, bars, fundamentals, flows=None) -> dict:
    """하루 계산·적재. 대상이 있는데 행이 0이거나 실패 비율이 MAX_FAIL_RATIO 이상이면 결과에 error 를 붙인다
    (예외는 던지지 않는다 — 파이프라인 기록에 실패로 남기되 다음 단계는 계속)."""
    rows, failed, skipped = compute_day(as_of, universe, profiles, bars, fundamentals, flows)
    n = cs.upsert_rows(rows)
    out = {"date": as_of.isoformat(), "rows": n, "failed": failed, "skipped_no_bar": skipped,
           "new_high": sum(1 for r in rows if r["is_new_high"]),
           "golden_cross": sum(1 for r in rows if r["gc_days"] is not None)}
    attempted = len(rows) + failed
    if universe and n == 0:
        out["error"] = f"스크리너 계산 결과 0행(대상 {len(universe)}종목, 실패 {failed}, 기준일 봉 없음 {skipped})"
    elif attempted and failed / attempted >= MAX_FAIL_RATIO:
        out["error"] = f"스크리너 종목 계산 실패 과다({failed}/{attempted}, 기준 {MAX_FAIL_RATIO:.0%} 이상)"
    return out


def _load_flows(as_of: date, days: int, tickers: list[str]) -> dict:
    """외국인·기관(investor_daily) + 연기금(investor_detail_daily) 수급 + 대차잔고(stock_lending_daily) + 신용잔고(stock_credit_daily)를 종목별 한 묶음으로
    — 하루 계산·백필이 같이 쓴다."""
    flows = cs.load_investor_flows(as_of, days=days, tickers=tickers)
    for ticker, by_date in cs.load_pension_flows(as_of, days=days, tickers=tickers).items():
        flows.setdefault(ticker, {"frgn": {}, "orgn": {}})["pension"] = by_date
    for ticker, by_date in cs.load_lending_balances(as_of, days=days, tickers=tickers).items():
        flows.setdefault(ticker, {"frgn": {}, "orgn": {}})["lending"] = by_date
    for ticker, by_date in cs.load_credit(as_of, days=days, tickers=tickers).items():
        flows.setdefault(ticker, {"frgn": {}, "orgn": {}})["credit"] = by_date
    return flows


def _tickers(universe) -> list[str]:
    return [u[0] for u in universe]


def _prepare():
    chm.ensure_market_tables()  # 재무 테이블이 아직 없어도 로드가 실패하지 않게
    cs.ensure_screener_table()
    return _universe(), _profiles(), cs.load_fundamentals()


@celery_app.task(name="collector.compute_screener")
def compute_screener(as_of: str | None = None) -> dict:
    """기준일(기본: 일봉 최신 거래일) 스크리너 지표 계산·저장 — 같은 날을 다시 돌려도 멱등."""
    if (skip := readonly_skip("collector.compute_screener")) is not None:
        return skip
    universe, profiles, fundamentals = _prepare()
    d = date.fromisoformat(as_of) if as_of else cs.latest_trading_date()
    if d is None:
        return {"skipped": "일봉 없음"}
    bars = cs.load_bars(d, tickers=_tickers(universe))
    flows = _load_flows(d, FLOW_DAYS, _tickers(universe))
    out = _run_day(d, universe, profiles, bars, fundamentals, flows)
    log.info("스크리너 계산: %s", out)
    return out


@celery_app.task(name="collector.backfill_screener")
def backfill_screener(days: int = 60) -> dict:
    """최근 days 거래일을 채운다(날짜별 실패 격리)."""
    if (skip := readonly_skip("collector.backfill_screener")) is not None:
        return skip
    universe, profiles, fundamentals = _prepare()
    latest = cs.latest_trading_date()
    if latest is None:
        return {"skipped": "일봉 없음"}
    dates = cs.trading_dates(latest, int(days))
    if not dates:
        return {"ok": [], "failed": [], "days": []}
    # 봉은 한 번만 읽는다 — 가장 이른 날 기준 BARS_DAYS 전부터 가장 늦은 날까지, 날짜별로 잘라 쓴다
    span = (max(dates) - min(dates)).days + BARS_DAYS
    all_bars = cs.load_bars(max(dates), days=span, tickers=_tickers(universe))
    # 수급은 자르지 않아도 된다 — 연속 일수는 그 날까지 잘린 봉의 날짜만 따라 센다
    flows = _load_flows(max(dates), (max(dates) - min(dates)).days + FLOW_DAYS, _tickers(universe))
    ok, failed, results = [], [], []
    for d in dates:
        try:
            r = _run_day(d, universe, profiles, cs.slice_bars(all_bars, d, BARS_DAYS), fundamentals, flows)
            results.append(r)
            if "error" in r:
                failed.append({"date": d.isoformat(), "error": r["error"]})
            else:
                ok.append(d.isoformat())
        except Exception as e:  # noqa: BLE001
            log.exception("스크리너 백필 실패 date=%s", d)
            failed.append({"date": d.isoformat(), "error": repr(e)[:300]})
    log.info("스크리너 백필: ok=%d failed=%d", len(ok), len(failed))
    return {"ok": ok, "failed": failed, "days": results}

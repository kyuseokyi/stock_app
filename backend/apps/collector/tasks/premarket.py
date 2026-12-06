"""장전(NXT 프리마켓) 변동 종목 분석 Celery 작업 — 평일 08:32 + 관리자 수동 실행.

- 출처: PREMARKET_SOURCE(auto|rank|multi). auto = 멀티종목 시세(NX)로 직접 정렬, 비면 NX 거래대금 순위.
- 08:00~09:00 KST 밖에서는 돌지 않는다 — 장중에는 NX 누적 거래량·대금이 프리마켓 값이 아니라 그날 누적이다.
- 원인 키워드: 장 마감 급등락과 같은 파이프라인·스위치, 기사 창만 직전 거래일 15:30 ~ 오늘 08:30.
- 휴장일·스위치 꺼짐이면 KIS 를 부르지 않는다. 같은 날 중복 실행은 Redis 잠금(20분)으로 막는다.
설계: docs/superpowers/specs/2026-12-07-premarket-movers-design.md
"""
from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from apps.collector.celery_app import celery_app
from apps.collector.daily_surge import repository as surge_repo
from apps.collector.premarket import repository as repo
from apps.collector.premarket.run import UNTIL, Deps, keyword_targets, run_premarket
from apps.collector.tasks.daily_surge import _dart_fetcher, _keywords
from shared import config, market_calendar
from shared.database import SyncSessionLocal
from shared.sync_redis import get_sync_redis

log = logging.getLogger(__name__)

TASK_NAME = "collector.analyze_premarket"
LOCK_PREFIX = "lock:premarket:"
LOCK_TTL = 1200
KST = ZoneInfo("Asia/Seoul")


WINDOW_START, WINDOW_END = time(8, 0), time(9, 0)  # 프리마켓 08:00~08:50 + 여유 — 정규장 누적값과 섞이지 않게


def _now_kst() -> datetime:
    return datetime.now(KST)


def _today_kst() -> date:
    return _now_kst().date()


def _with_session(fn):
    def call(*args):
        with SyncSessionLocal() as db:
            return fn(db, *args)
    return call


def _quotes():
    """KIS 클라이언트는 실제로 부를 때 만든다(자격 증명이 없으면 그때 예외 → 작업 결과에 남는다)."""
    from apps.collector.kis.client import KISClient
    from apps.collector.premarket.sources import choose, multi_source, rank_source
    from apps.collector.rate_limit import RateLimiter
    from apps.collector.tasks.universe import _DEFAULT_RATE

    def fetch():
        client = KISClient(limiter=RateLimiter(_DEFAULT_RATE))
        try:
            return choose(config.premarket_source(), rank_source(client),
                          multi_source(client, _with_session(repo.common_tickers)))
        finally:
            client.close()

    return fetch


def _premarket_keywords():
    try:
        return _keywords(select=keyword_targets, until=UNTIL)
    except Exception:  # noqa: BLE001 — 원인 키워드 준비 실패가 장전 집계를 막지 않게
        log.exception("장전 원인 키워드 준비 실패 — 이번 집계는 키워드 없이")
        return None


def build_deps() -> Deps:
    return Deps(
        today=_today_kst,
        prev_date=surge_repo.prev_trade_date,
        quotes=_quotes(),
        profiles=_with_session(surge_repo.load_profiles),
        sectors=_with_session(surge_repo.load_sectors),
        dart=_dart_fetcher(),
        store=_with_session(repo.replace_day),
        now=_now_kst,
        keywords=_premarket_keywords(),
    )


def lock_key(day: str) -> str:
    return f"{LOCK_PREFIX}{day}"


@celery_app.task(name=TASK_NAME)
def analyze_premarket(scheduled: bool = False) -> dict:
    today = _today_kst()
    if not config.premarket_enabled():
        return {"skipped": "스위치 꺼짐(PREMARKET_ENABLED)"}
    if scheduled and not market_calendar.is_trading_day(today):
        return {"skipped": f"휴장일({today.isoformat()})"}
    now = _now_kst().time()
    if not (WINDOW_START <= now < WINDOW_END):
        return {"skipped": f"장전 시간 아님({now.strftime('%H:%M')} — {WINDOW_START:%H:%M}~{WINDOW_END:%H:%M} 만)"}
    day = today.isoformat()
    r = get_sync_redis()
    token = uuid.uuid4().hex
    if not r.set(lock_key(day), token, nx=True, ex=LOCK_TTL):
        return {"skipped": f"실행 중({day})"}
    try:
        out = run_premarket(build_deps(), min_value=config.premarket_min_value(),
                            min_move=config.premarket_min_move(), limit=config.premarket_max())
        log.info("장전 분석 %s: %s", day, out)
        return out
    finally:
        try:
            if r.get(lock_key(day)) == token:
                r.delete(lock_key(day))
        except Exception:  # noqa: BLE001 — 잠금은 TTL 로도 풀린다
            log.warning("장전 분석 잠금 해제 실패(%s)", day)

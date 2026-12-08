"""장중 세션 변동 종목 분석 Celery 작업 — 장전(평일 08:32)·15시 종가매매(평일 15:00).

- 장전(pre): NXT 프리마켓 시세(NX), 08:00~09:00 KST 에만. 동시호가는 쓰지 않는다.
- 15시(close_bet): 통합 시세(UN, 거래 없던 종목만 J 로 다시) 상승 종목, 14:40~15:20 KST 에만 — 종가 단일가 전에 본다.
- 출처: *_SOURCE(auto|rank|multi). auto = 멀티종목 시세로 직접 정렬, 비면 같은 시장코드 순위 API.
- 시간대 밖에서는 돌지 않는다 — 다른 시각의 누적 거래량·대금이 그 세션 값처럼 섞이지 않게.
- 원인 키워드: 장 마감 급등락과 같은 파이프라인·스위치, 기사 창만 직전 거래일 15:30 ~ 세션 시각.
- 휴장일·스위치 꺼짐이면 KIS 를 부르지 않는다. 같은 날·같은 세션 중복 실행은 Redis 잠금(20분)으로 막는다.
설계: docs/superpowers/specs/2026-12-07-premarket-movers-design.md · 2026-12-07-close-bet-design.md
"""
from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from apps.collector.celery_app import celery_app
from apps.collector.daily_surge import repository as surge_repo
from apps.collector.premarket import repository as repo
from apps.collector.premarket.run import Deps, keyword_targets, run_premarket
from apps.collector.tasks.daily_surge import _dart_fetcher, _keywords
from shared import config, market_calendar
from shared.database import SyncSessionLocal
from shared.sync_redis import get_sync_redis

log = logging.getLogger(__name__)

TASK_NAME = "collector.analyze_premarket"
CLOSE_BET_TASK_NAME = "collector.analyze_close_bet"
LOCK_PREFIX = "lock:premarket:"
LOCK_TTL = 1200
KST = ZoneInfo("Asia/Seoul")


@dataclass(frozen=True)
class Spec:
    kind: str  # premarket_movers.session
    label: str
    market: str  # 멀티종목·순위 시장코드
    fallback: str | None  # 거래 없던 종목만 다시 물을 시장코드
    window: tuple[time, time]  # 이 시각(KST)에만 실행
    until: time  # 기사 창의 끝(오늘)
    up_only: bool
    enabled: Callable[[], bool]
    source: Callable[[], str]
    min_value: Callable[[], float]
    min_move: Callable[[], float]
    max_rows: Callable[[], int]
    keyword_max: Callable[[], int]  # 원인 키워드 대상 최대(거래대금 큰 순) — 저장 수보다 작으면 나머지는 키워드 없이 저장


PRE = Spec("pre", "장전", "NX", None, (time(8, 0), time(9, 0)), time(8, 30), False,
           config.premarket_enabled, config.premarket_source, config.premarket_min_value,
           config.premarket_min_move, config.premarket_max, config.premarket_max)
CLOSE_BET = Spec("close_bet", "15시 종가매매", "UN", "J", (time(14, 40), time(15, 20)), time(15, 0), True,
                 config.close_bet_enabled, config.close_bet_source, config.close_bet_min_value,
                 config.close_bet_min_move, config.close_bet_max, config.close_bet_keyword_max)
WINDOW_START, WINDOW_END = PRE.window  # 예전 이름(테스트·문서 호환)


def _now_kst() -> datetime:
    return datetime.now(KST)


def _today_kst() -> date:
    return _now_kst().date()


def _with_session(fn):
    def call(*args):
        with SyncSessionLocal() as db:
            return fn(db, *args)
    return call


def _quotes(spec: Spec):
    """KIS 클라이언트는 실제로 부를 때 만든다(자격 증명이 없으면 그때 예외 → 작업 결과에 남는다)."""
    from apps.collector.kis.client import KISClient
    from apps.collector.premarket.sources import choose, multi_source, rank_source
    from apps.collector.rate_limit import RateLimiter
    from apps.collector.tasks.universe import _DEFAULT_RATE

    def fetch():
        client = KISClient(limiter=RateLimiter(_DEFAULT_RATE))
        try:
            return choose(spec.source(), rank_source(client, spec.market),
                          multi_source(client, _with_session(repo.common_tickers), market=spec.market,
                                       fallback=spec.fallback))
        finally:
            client.close()

    return fetch


def _session_keywords(spec: Spec):
    try:
        n = spec.keyword_max()
        return _keywords(select=lambda rows: keyword_targets(rows, n), until=spec.until)
    except Exception:  # noqa: BLE001 — 원인 키워드 준비 실패가 집계를 막지 않게
        log.exception("%s 원인 키워드 준비 실패 — 이번 집계는 키워드 없이", spec.label)
        return None


def build_deps(spec: Spec = PRE) -> Deps:
    store = _with_session(repo.replace_day)
    return Deps(
        today=_today_kst,
        prev_date=surge_repo.prev_trade_date,
        quotes=_quotes(spec),
        profiles=_with_session(surge_repo.load_profiles),
        sectors=_with_session(surge_repo.load_sectors),
        dart=_dart_fetcher(),
        store=lambda d, rows, source, at: store(d, rows, source, at, spec.kind),
        now=_now_kst,
        keywords=_session_keywords(spec),
        themes=_with_session(surge_repo.load_themes),
        fallback_themes=_with_session(surge_repo.load_fallback_themes),
    )


def lock_key(day: str, kind: str = "pre") -> str:
    return f"{LOCK_PREFIX}{day}" if kind == "pre" else f"{LOCK_PREFIX}{kind}:{day}"


def _stored_today(kind: str, d: date) -> int:
    from sqlalchemy import func, select

    from shared.daily_surge_models import PremarketMover

    with SyncSessionLocal() as db:
        return int(db.scalar(select(func.count()).select_from(PremarketMover)
                             .where(PremarketMover.trade_date == d, PremarketMover.session == kind)) or 0)


def _analyze(spec: Spec, scheduled: bool, only_if_missing: bool = False) -> dict:
    today = _today_kst()
    if not spec.enabled():
        return {"skipped": f"스위치 꺼짐({spec.label})"}
    if scheduled and not market_calendar.is_trading_day(today):
        return {"skipped": f"휴장일({today.isoformat()})"}
    now = _now_kst().time()
    start, end = spec.window
    if not (start <= now < end):
        return {"skipped": f"{spec.label} 시간 아님({now.strftime('%H:%M')} — {start:%H:%M}~{end:%H:%M} 만)"}
    day = today.isoformat()
    if only_if_missing and _stored_today(spec.kind, today) > 0:
        return {"skipped": f"이미 집계됨({spec.label} {day})"}
    r = get_sync_redis()
    token = uuid.uuid4().hex
    key = lock_key(day, spec.kind)
    if not r.set(key, token, nx=True, ex=LOCK_TTL):
        return {"skipped": f"실행 중({spec.label} {day})"}
    try:
        out = run_premarket(build_deps(spec), min_value=spec.min_value(), min_move=spec.min_move(),
                            limit=spec.max_rows(), up_only=spec.up_only, label=spec.label)
        out["session"] = spec.kind
        log.info("%s 분석 %s: %s", spec.label, day, out)
        return out
    finally:
        try:
            if r.get(key) == token:
                r.delete(key)
        except Exception:  # noqa: BLE001 — 잠금은 TTL 로도 풀린다
            log.warning("%s 분석 잠금 해제 실패(%s)", spec.label, day)


@celery_app.task(name=TASK_NAME)
def analyze_premarket(scheduled: bool = False) -> dict:
    """로그 머리말 '장전 분석' 은 운영 확인 명령(grep)이 쓴다 — 바꾸지 않는다."""
    return _analyze(PRE, scheduled)


@celery_app.task(name=CLOSE_BET_TASK_NAME)
def analyze_close_bet(scheduled: bool = False, only_if_missing: bool = False) -> dict:
    """15:01 본 실행 + 15:08 보충(only_if_missing — 본 실행이 KIS 한도·일부 실패로 저장을 못 했을 때만)."""
    return _analyze(CLOSE_BET, scheduled, only_if_missing)


__all__ = ["CLOSE_BET", "PRE", "analyze_close_bet", "analyze_premarket", "build_deps"]

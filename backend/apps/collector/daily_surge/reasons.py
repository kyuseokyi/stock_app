"""급등락 원인 키워드 — 대상 선별 → 기사 수집(국내 피드·Google) → 1차 규칙 → Gemini 정제 → 종목 행에 reason_* 채우기.

run_day 의 `Deps.keywords` 로 주입된다(tasks/daily_surge.py). 종목 행(dict)을 그 자리에서 고친다:
- 대상이 아니거나 Google 조회가 실패했거나 키워드를 하나도 못 찾은 종목은 reason_* 를 넣지 않는다 → 저장 때 이전 값 유지.
- 국내 피드는 피드마다 덮는 날 수 안의 기준일에만 쓴다(rss_fetcher.feeds_for) — 하루치 피드를 과거 날짜에 쓰면 엉뚱한 기사다.
- 국내 피드에서 종목 기사를 충분히(pool_is_enough — 특징주·방향 기사 포함, 창 전체를 덮을 때) 찾으면 그 종목은 Google 을 부르지 않는다.
네이버 검색 결과는 쓰지 않는다(약관). 설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md
"""
from __future__ import annotations

import logging
import re
from collections.abc import Callable
from datetime import date, datetime, time

from apps.collector.daily_surge import gemini_refiner as G
from apps.collector.daily_surge import keywords as K
from apps.collector.daily_surge import rss_fetcher as R

log = logging.getLogger(__name__)

MAX_TARGETS = 100
TOP_VALUE_MIN_MOVE = 5.0  # 거래대금 상위 중 보합권 대형주는 원인 찾기 대상에서 뺀다
US_HEADLINES = 3
POOL_ENOUGH = 3  # 국내 피드에서 그 종목 기사를 이만큼 찾고
POOL_RELEVANT = 2  # 그중 특징주·방향 단어 기사가 이만큼 있고, 피드가 기사 창 시작까지 덮으면 Google 을 건너뛴다
_DIRECTION_WORDS = {"up": re.compile(r"특징주|급등|상한가|강세|신고가"), "down": re.compile(r"특징주|급락|하한가|약세|신저가")}


def pool_is_enough(arts: list[R.Article], direction: str, covers_window: bool) -> bool:
    """국내 피드 기사만으로 원인을 찾을 만한지 — 일반 기사(신제품·노조 등)만 많은 대형주가 Google 을 건너뛰지 않게."""
    if not covers_window or len(arts) < POOL_ENOUGH:
        return False
    return sum(1 for a in arts if _DIRECTION_WORDS[direction].search(a.title)) >= POOL_RELEVANT


def select_targets(rows: list[dict], limit: int = MAX_TARGETS) -> list[dict]:
    """급등·급락 전부(거래대금 큰 순) → 거래대금 상위 중 |등락률| ≥ 5(거래대금 큰 순), 최대 limit."""
    moved = sorted((r for r in rows if r["is_surge"] or r["is_plunge"]), key=lambda r: -r["trading_value"])
    big = sorted((r for r in rows if not (r["is_surge"] or r["is_plunge"]) and r["is_top_value"]
                  and abs(r["change_rate"]) >= TOP_VALUE_MIN_MOVE), key=lambda r: -r["trading_value"])
    return (moved + big)[:limit]


def direction(r: dict) -> str:
    return "down" if r["is_plunge"] or r["change_rate"] < 0 else "up"


def group_key(r: dict):
    if r.get("primary_theme_id") is not None:
        return r["primary_theme_id"]
    return ("sector", r["sector_name"]) if r.get("sector_name") else None


def _us_context(fetcher: R.RssFetcher, us_indices: Callable[[date], list[tuple[str, float]]],
                prev_date: date, trade_date: date, until: time = K.CLOSE_UNTIL) -> dict:
    try:
        indices = [{"name": n, "change_rate": round(float(c), 2)} for n, c in us_indices(trade_date)]
    except Exception:  # noqa: BLE001 — 미국 지수는 보조 정보
        log.exception("원인 키워드: 미국 지수 조회 실패")
        indices = []
    arts = fetcher.fetch(R.us_close_url(prev_date, trade_date), "Google") or []
    heads = [a.title for a in K.pick_articles(arts, prev_date, trade_date, limit=US_HEADLINES, until=until)]
    return {"indices": indices, "headlines": heads}


def build_keywords(*, fetcher_factory: Callable[[], R.RssFetcher], client,
                   us_indices: Callable[[date], list[tuple[str, float]]],
                   today: Callable[[], date],
                   select: Callable[[list[dict]], list[dict]] = select_targets,
                   until: time = K.CLOSE_UNTIL) -> Callable[[date, date, list[dict]], dict]:
    """client: GeminiClient 또는 None(규칙만). 반환 함수는 (직전 거래일, 기준일, 저장 대상 행) → 요약 통계.

    select·until 은 장전 분석(apps.collector.premarket)용 — 대상 선별과 기사 시각 창의 끝(기본 20:00).
    """

    def run(prev_date: date, trade_date: date, rows: list[dict]) -> dict:
        targets = select(rows)
        if not targets:
            return {"targets": 0}
        # 보조 출처(국내 피드·미국 마감)와 종목 검색은 수집기를 따로 쓴다 — 보조 출처 실패가 종목 검색을 멈추지 않게
        side = fetcher_factory()
        fetcher = fetcher_factory()
        names = {r["name"] for r in rows if r.get("name")}

        # 미국 마감을 먼저 — 국내 피드가 연달아 실패해 수집기가 멈춰도 미국 문맥은 받게
        us = _us_context(side, us_indices, prev_date, trade_date, until)
        pool: list[R.Article] = []
        for press, url in R.feeds_for(trade_date, today()):
            pool += side.fetch(url, press) or []
        # 피드는 건수로 잘린다 — 가장 오래된 기사가 기사 창 시작(직전 거래일 15:30)보다 앞서야 창 전체를 덮는다
        covers = bool(pool) and min(a.published for a in pool) <= datetime.combine(prev_date, time(15, 30), K.KST)

        articles: dict[str, list[R.Article]] = {}
        failed: set[str] = set()
        skipped = 0
        for r in targets:
            own = [a for a in pool if K.mentions(a.title, r["name"])]
            picked = K.pick_articles(own, prev_date, trade_date, until=until)
            if pool_is_enough(picked, direction(r), covers):
                articles[r["ticker"]] = picked
                skipped += 1
                continue
            got = fetcher.fetch(R.google_news_url(r["name"], direction(r), prev_date, trade_date), "Google")
            if got is None:
                failed.add(r["ticker"])
                continue
            articles[r["ticker"]] = K.pick_articles(got + own, prev_date, trade_date, until=until)

        ok = [r for r in targets if r["ticker"] not in failed]
        stocks = [{"ticker": r["ticker"], "name": r["name"], "direction": direction(r), "group_key": group_key(r),
                   "dart_keywords": r.get("dart_keywords") or [], "change_rate": r["change_rate"],
                   "primary_theme": r.get("primary_theme_name"), "sector_name": r.get("sector_name"),
                   "dart_titles": [d.get("title") for d in (r.get("dart_items") or []) if d.get("title")]}
                  for r in ok]
        rule = K.rule_keywords(stocks, articles, names)
        reasons = G.refine(trade_date, stocks, articles, rule, us, client)
        filled = hybrid = 0
        for r in ok:
            x = reasons[r["ticker"]]
            if not x["keywords"]:  # 찾은 게 없으면 이전 키워드를 지우지 않는다(자정 넘긴 재집계·일시적 빈 응답)
                continue
            r["reason_keywords"], r["reason_summary"] = x["keywords"], x["summary"]
            r["reason_us_linked"], r["reason_meta"] = x["us_linked"], x["meta"]
            filled += 1
            hybrid += x["meta"]["mode"] == "hybrid"
        return {"targets": len(targets), "failed": len(failed), "filled": filled,
                "articles": sum(len(v) for v in articles.values()), "hybrid": hybrid,
                "mode": "hybrid" if hybrid else "rule", "requests": side.requests + fetcher.requests,
                "pool": len(pool), "google_skipped": skipped}

    return run

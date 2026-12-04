"""급등락 원인 키워드 — 대상 선별 → 기사 수집(국내 피드·Google) → 1차 규칙 → Gemini 정제 → 종목 행에 reason_* 채우기.

run_day 의 `Deps.keywords` 로 주입된다(tasks/daily_surge.py). 종목 행(dict)을 그 자리에서 고친다:
- 대상이 아니거나 Google 조회가 실패한 종목은 reason_* 를 넣지 않는다 → 저장 때 이전 값 유지(공시와 같은 규칙).
- 국내 피드는 집계일이 오늘(KST)일 때만 쓴다 — 피드가 '지금부터 하루 남짓'만 주므로 과거 날짜에는 엉뚱한 기사다.
네이버 검색 결과는 쓰지 않는다(약관). 설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md
"""
from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import date

from apps.collector.daily_surge import gemini_refiner as G
from apps.collector.daily_surge import keywords as K
from apps.collector.daily_surge import rss_fetcher as R

log = logging.getLogger(__name__)

MAX_TARGETS = 100
TOP_VALUE_MIN_MOVE = 5.0  # 거래대금 상위 중 보합권 대형주는 원인 찾기 대상에서 뺀다
US_HEADLINES = 3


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
                prev_date: date, trade_date: date) -> dict:
    try:
        indices = [{"name": n, "change_rate": round(float(c), 2)} for n, c in us_indices(trade_date)]
    except Exception:  # noqa: BLE001 — 미국 지수는 보조 정보
        log.exception("원인 키워드: 미국 지수 조회 실패")
        indices = []
    arts = fetcher.fetch(R.us_close_url(prev_date, trade_date), "Google") or []
    heads = [a.title for a in K.pick_articles(arts, prev_date, trade_date, limit=US_HEADLINES)]
    return {"indices": indices, "headlines": heads}


def build_keywords(*, fetcher_factory: Callable[[], R.RssFetcher], client,
                   us_indices: Callable[[date], list[tuple[str, float]]],
                   today: Callable[[], date]) -> Callable[[date, date, list[dict]], dict]:
    """client: GeminiClient 또는 None(규칙만). 반환 함수는 (직전 거래일, 기준일, 저장 대상 행) → 요약 통계."""

    def run(prev_date: date, trade_date: date, rows: list[dict]) -> dict:
        targets = select_targets(rows)
        if not targets:
            return {"targets": 0}
        fetcher = fetcher_factory()
        names = {r["name"] for r in rows if r.get("name")}

        pool: list[R.Article] = []
        if trade_date == today():
            for press, url in R.DOMESTIC_FEEDS:
                pool += fetcher.fetch(url, press) or []
        us = _us_context(fetcher, us_indices, prev_date, trade_date)

        articles: dict[str, list[R.Article]] = {}
        failed: set[str] = set()
        for r in targets:
            got = fetcher.fetch(R.google_news_url(r["name"], direction(r), prev_date, trade_date), "Google")
            if got is None:
                failed.add(r["ticker"])
                continue
            own = [a for a in pool if len(r["name"]) >= 2 and r["name"] in a.title]
            articles[r["ticker"]] = K.pick_articles(got + own, prev_date, trade_date)

        ok = [r for r in targets if r["ticker"] not in failed]
        stocks = [{"ticker": r["ticker"], "name": r["name"], "direction": direction(r), "group_key": group_key(r),
                   "dart_keywords": r.get("dart_keywords") or [], "change_rate": r["change_rate"],
                   "primary_theme": r.get("primary_theme_name"), "sector_name": r.get("sector_name"),
                   "dart_titles": [d.get("title") for d in (r.get("dart_items") or []) if d.get("title")]}
                  for r in ok]
        rule = K.rule_keywords(stocks, articles, names)
        reasons = G.refine(trade_date, stocks, articles, rule, us, client)
        for r in ok:
            x = reasons[r["ticker"]]
            r["reason_keywords"], r["reason_summary"] = x["keywords"], x["summary"]
            r["reason_us_linked"], r["reason_meta"] = x["us_linked"], x["meta"]
        hybrid = sum(1 for r in ok if r["reason_meta"]["mode"] == "hybrid")
        return {"targets": len(targets), "failed": len(failed), "articles": sum(len(v) for v in articles.values()),
                "hybrid": hybrid, "mode": "hybrid" if hybrid else "rule", "requests": fetcher.requests}

    return run

"""장중 세션 변동 종목 분석(장전 NXT 프리마켓·15시 종가매매) — 시세 → 거르기 → 테마 → DART → 원인 키워드 → 저장.

KIS·PG·RSS 는 Deps 로 주입한다(tasks/premarket.py). 원인 키워드는 장 마감 급등락의 파이프라인을 그대로 쓰고,
기사 시각 창만 직전 거래일 15:30 ~ 오늘 08:30 으로 바꾼다(reasons.build_keywords(until=...)).
설계: docs/superpowers/specs/2026-12-07-premarket-movers-design.md
"""
from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time

from apps.collector.daily_surge import compute as C
from apps.collector.premarket.sources import IncompleteQuotes, Quote

log = logging.getLogger(__name__)

UNTIL = time(8, 30)  # 기사 시각 창의 끝(오늘)
TOP_VALUE_N = 20
DART_MAX_CONSECUTIVE_FAIL = 5


@dataclass
class Deps:
    today: Callable[[], date]
    prev_date: Callable[[date], date | None]  # 오늘 전 마지막 거래일(CH 일봉)
    quotes: Callable[[], tuple[list[Quote], str]]  # (시세, 출처 rank|multi)
    profiles: Callable[[], dict[str, tuple[str, bool]]]  # {ticker: (시장, 보통주 여부)}
    sectors: Callable[[], dict[str, str]]
    dart: Callable[[str, date, date], list[tuple[str, str, str]]] | None
    store: Callable[[date, list[dict], str, datetime], int]
    now: Callable[[], datetime]
    keywords: Callable[[date, date, list[dict]], dict] | None = None
    # 테마(키움, 없으면 빈 값) → 종목별 소속 테마·동반 상승 묶음 대표 테마·대장. None 이면 테마 단계를 건너뛴다
    themes: Callable[[], tuple[dict[int, tuple[str, list[str]]], str]] | None = None
    fallback_themes: Callable[[], dict[int, tuple[str, list[str]]]] = lambda: {}  # noqa: E731


def qualified(quotes: list[Quote], profiles: dict[str, tuple[str, bool]], *, min_value: float,
              min_move: float, up_only: bool = False) -> list[Quote]:
    """문턱(보통주·거래대금·등락률)을 넘은 종목 전부, 거래대금 큰 순 — 상한(limit) 자르기 전."""
    out = [q for q in quotes
           if profiles.get(q.ticker, ("", False))[1] and q.trading_value >= min_value
           and (q.change_rate >= min_move if up_only else abs(q.change_rate) >= min_move)]
    out.sort(key=lambda q: -q.trading_value)
    return out


def select_rows(quotes: list[Quote], profiles: dict[str, tuple[str, bool]], *, min_value: float,
                min_move: float, limit: int, top_n: int = TOP_VALUE_N, up_only: bool = False) -> list[dict]:
    """보통주 중 거래대금 ≥ min_value 이고 |등락률| ≥ min_move 인 종목을 거래대금 큰 순으로 최대 limit.

    up_only(15시 종가매매): 상승 종목만(등락률 ≥ min_move).
    is_surge/is_plunge 는 원인 키워드·테마 묶음(방향 판단)이 읽는 이름이라 is_up/is_down 과 함께 채운다.
    """
    picked = qualified(quotes, profiles, min_value=min_value, min_move=min_move, up_only=up_only)
    rows: list[dict] = []
    for i, q in enumerate(picked[:limit]):
        up, down = q.change_rate > 0, q.change_rate < 0
        rows.append({
            "ticker": q.ticker, "name": q.name or q.ticker, "market": profiles[q.ticker][0],
            "price": q.price, "prev_close": q.prev_close, "change_rate": round(q.change_rate, 2),
            "volume": q.volume, "trading_value": q.trading_value,
            "is_up": up, "is_down": down, "is_top_value": i < top_n,
            "is_surge": up, "is_plunge": down,
        })
    return rows


def keyword_targets(rows: list[dict], limit: int | None = None) -> list[dict]:
    """원인 찾기 대상 — 거래대금 큰 순 그대로 앞에서 limit 개(None 이면 전부: 장전은 50개 안팎이라 전부).
    대상이 아닌 행은 reason_* 가 비어 저장 때 같은 날 이전 값 유지."""
    return list(rows) if limit is None else list(rows[:limit])


def _attach_dart(rows: list[dict], dart, p: date, t: date) -> int:
    failed = streak = 0
    for r in rows:
        r["dart_items"], r["dart_keywords"] = [], []
        if dart is None:
            continue
        if streak >= DART_MAX_CONSECUTIVE_FAIL:
            r["dart_items"] = r["dart_keywords"] = None  # 저장 때 같은 날 이전 공시 유지
            failed += 1
            continue
        try:
            disclosures = dart(r["ticker"], p, t)
        except Exception:  # noqa: BLE001 — 한 종목 실패가 전체를 막지 않게('공시 없음'과 구분해 이전 값 유지)
            r["dart_items"] = r["dart_keywords"] = None
            failed += 1
            streak += 1
            continue
        streak = 0
        r["dart_items"] = C.dart_items(disclosures, t)
        r["dart_keywords"] = C.dart_keywords([d[2] for d in disclosures])
    return failed


def _attach_themes(rows: list[dict], deps: Deps, out: dict) -> None:
    """소속 테마·동반 상승(하락) 묶음 — 장 마감 급등락과 같은 계산(compute.theme_groups·assign_primary)."""
    for r in rows:
        r["themes"], r["primary_theme_id"], r["primary_theme_name"], r["is_theme_leader"] = [], None, None, False
    if deps.themes is None:
        return
    try:
        themes, source = deps.themes()
    except Exception as e:  # noqa: BLE001 — 테마가 없어도 시세·원인은 저장한다
        log.exception("장중 세션 분석: 테마 조회 실패")
        out["theme_error"] = repr(e)[:200]
        return
    groups = C.theme_groups(rows, themes)
    C.assign_primary(rows, groups)
    C.stock_theme_lists(rows, themes, groups, source=source)
    out["theme_source"], out["groups"] = source, len(groups)
    try:
        out["theme_fallback"] = C.fill_fallback_themes(rows, rows, deps.fallback_themes())
    except Exception:  # noqa: BLE001 — 보충은 보조 정보
        log.exception("장중 세션 분석: 보충 테마(KIS) 조회 실패")


def run_premarket(deps: Deps, *, min_value: float, min_move: float, limit: int, up_only: bool = False,
                  label: str = "장전") -> dict:
    t = deps.today()
    p = deps.prev_date(t)
    if p is None:
        return {"skipped": f"직전 거래일 없음({t.isoformat()})"}
    try:
        quotes, source = deps.quotes()
    except IncompleteQuotes as e:  # 일부만 모였으면 저장하지 않는다(같은 날 앞선 결과 보존)
        log.warning("%s 분석: %s — 저장하지 않음", label, e)
        return {"skipped": f"{label} 시세 일부 실패 — 저장 안 함({e})", "date": t.isoformat()}
    if not quotes:
        return {"skipped": f"{label} 시세 없음({source})", "date": t.isoformat()}
    profiles = deps.profiles()
    rows = select_rows(quotes, profiles, min_value=min_value, min_move=min_move, limit=limit, up_only=up_only)
    n_ok = len(qualified(quotes, profiles, min_value=min_value, min_move=min_move, up_only=up_only))
    # qualified > picked 이면 상한(limit)에 걸려 거래대금 작은 종목이 빠진 것 — 문턱·상한 조정 근거
    out: dict = {"date": t.isoformat(), "prev_date": p.isoformat(), "source": source,
                 "quotes": len(quotes), "qualified": n_ok, "picked": len(rows)}
    if not rows:
        out["skipped"] = "문턱을 넘은 종목 없음"
        return out
    try:
        sectors = deps.sectors()
    except Exception:  # noqa: BLE001 — 업종 이름은 보조 정보
        log.exception("%s 분석: 업종 조회 실패", label)
        sectors = {}
    for r in rows:
        r["sector_name"] = sectors.get(r["ticker"]) or None
    _attach_themes(rows, deps, out)  # 원인 키워드보다 먼저 — 같은 묶음 공통 키워드 가중(group_key)이 대표 테마를 쓴다
    out["dart_failed"] = _attach_dart(rows, deps.dart, p, t)
    if deps.dart is None:
        out["dart"] = "키 없음"
    if deps.keywords is not None:
        try:
            out["keywords"] = deps.keywords(p, t, rows)
        except Exception as e:  # noqa: BLE001 — 원인 키워드는 보조 정보(실패해도 시세는 저장, 이전 키워드 유지)
            log.exception("%s 분석: 원인 키워드 실패", label)
            out["keywords_error"] = repr(e)[:200]
    out["saved"] = deps.store(t, rows, source, deps.now())
    out["up"] = sum(1 for r in rows if r["is_up"])
    out["down"] = sum(1 for r in rows if r["is_down"])
    return out

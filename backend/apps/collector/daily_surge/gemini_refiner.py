"""급등락 원인 키워드 — 2차 Gemini 배치 정제(25종목씩, 하루 몇 번). 응답은 믿지 않고 파이썬이 다시 거른다.

- 입력: 종목·방향·등락률·대표 테마·업종·공시 제목·기사(번호·언론사·시각·제목)·1차 후보 + 미국장 문맥. **URL 은 보내지 않는다.**
- 출력 검증: 입력에 없는 종목·중복 답 버림 / 키워드 '#'·공백 정리·1~15자·상투어 제거·중복 제거·최대 3·입력 제목에 근거 /
  기사·공시가 모두 없는 종목은 Gemini 응답 무시(지어내기 차단) / 첫 보도는 Gemini 가 고른 '번호'로 파이썬이 입력 기사에서 꺼냄 /
  요약 120자 절단.
- 배치 하나가 실패(None·예외)하면 그 배치만 1차 규칙 결과(mode=rule). 집계는 멈추지 않는다.
네이버 검색 결과는 입력으로 쓰지 않는다(약관). 설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md
"""
from __future__ import annotations

import json
import logging
from datetime import date

from pydantic import BaseModel, Field

from apps.collector.daily_surge.keywords import KEYWORDS_PER_STOCK, clean_keyword, tokens
from apps.collector.daily_surge.rss_fetcher import Article

log = logging.getLogger(__name__)

BATCH_SIZE = 25
SUMMARY_MAX = 120
US_NOTE_MAX = 100

SYSTEM = (
    "너는 한국 주식 시장의 그날 급등·급락 원인을 정리하는 도우미다. 각 종목에 대해 입력으로 준 기사 제목과 공시 제목에 "
    "실제로 나온 사실만 근거로 핵심 원인 키워드 2~3개(명사, '#' 없이, 15자 이내)와 한 줄 요약(120자 이내)을 쓴다. "
    "'급등·상한가·강세·관련주·수혜주' 같은 시세 표현은 키워드로 쓰지 않는다. 같은 묶음 종목들이 함께 움직인 공통 원인이 있으면 같은 키워드로 맞춘다. "
    "근거가 부족하면 keywords 를 빈 배열로 둔다. 추측하거나 지어내지 않는다. 매수·매도 권유, 목표가, 전망은 쓰지 않는다. "
    "us_market 의 미국 지수·기사와 직접 이어지는 원인이면 us_linked=true 와 짧은 us_note 를 쓴다. "
    "source_article_idx 에는 원인을 가장 먼저·잘 보여 주는 기사의 idx 를 쓰고, 없으면 -1."
)


class ItemOut(BaseModel):
    ticker: str
    keywords: list[str] = Field(default_factory=list)
    summary: str = ""
    us_linked: bool = False
    us_note: str = ""
    source_article_idx: int = -1


class BatchOut(BaseModel):
    items: list[ItemOut] = Field(default_factory=list)


def source_of(a: Article) -> dict:
    return {"press": a.press, "date": a.published.date().isoformat(), "time": a.published.strftime("%H:%M"),
            "title": a.title, "url": a.url}


def rule_reason(arts: list[Article], keywords: list[str]) -> dict:
    return {"keywords": list(keywords), "summary": None, "us_linked": False,
            "meta": {"mode": "rule", "first_source": source_of(arts[0]) if arts else None, "us_note": None}}


def _prompt(trade_date: date, batch: list[dict], articles: dict[str, list[Article]], rule: dict[str, list[str]],
            us_context: dict) -> str:
    stocks = []
    for s in batch:
        arts = articles.get(s["ticker"], [])
        stocks.append({
            "ticker": s["ticker"], "name": s["name"], "direction": s["direction"],
            "change_rate": s.get("change_rate"), "primary_theme": s.get("primary_theme"),
            "sector_name": s.get("sector_name"), "dart_titles": list(s.get("dart_titles") or [])[:5],
            "articles": [{"idx": i, "press": a.press, "time": a.published.strftime("%m-%d %H:%M"), "title": a.title}
                         for i, a in enumerate(arts)],
            "rule_candidates": list(rule.get(s["ticker"], [])),
        })
    return json.dumps({"trade_date": trade_date.isoformat(), "us_market": us_context, "stocks": stocks},
                      ensure_ascii=False)


def _squash(text: str) -> str:
    return "".join(text.split()).lower()


def _grounded(keyword: str, evidence: str, evidence_tokens: set[str], rule: list[str]) -> bool:
    """키워드가 입력 제목에 실제로 나오거나(띄어쓰기 무시), 제목의 낱말(2자 이상)을 품거나, 1차 후보에 있으면 근거 있음."""
    k = _squash(keyword)
    if k in evidence or k in {_squash(r) for r in rule}:
        return True
    return any(len(t) >= 2 and _squash(t) in k for t in evidence_tokens)


def _apply(item: ItemOut, stock: dict, arts: list[Article], rule: list[str], has_us: bool) -> dict | None:
    """검증을 통과하면 hybrid 결과, 아니면 None(규칙 결과 유지)."""
    titles = [a.title for a in arts] + list(stock.get("dart_titles") or [])
    if not titles:
        return None  # 근거 없음 — 지어내기 차단
    evidence = _squash(" ".join(titles))
    evidence_tokens = {t for title in titles for t in tokens(title, {stock.get("name") or ""})}
    kws: list[str] = []
    for raw in item.keywords:
        k = clean_keyword(raw)
        if k and k not in kws and _grounded(k, evidence, evidence_tokens, rule):
            kws.append(k)
        if len(kws) >= KEYWORDS_PER_STOCK:
            break
    if not kws:
        return None
    first = source_of(arts[item.source_article_idx]) if 0 <= item.source_article_idx < len(arts) else None
    summary = item.summary.strip()[:SUMMARY_MAX] or None
    us_linked = bool(item.us_linked) and has_us  # 미국장 문맥을 주지 않았으면 연동 판정도 받지 않는다
    note = item.us_note.strip()[:US_NOTE_MAX] if us_linked else ""
    return {"keywords": kws, "summary": summary, "us_linked": us_linked,
            "meta": {"mode": "hybrid", "first_source": first, "us_note": note or None}}


def refine(trade_date: date, stocks: list[dict], articles: dict[str, list[Article]], rule: dict[str, list[str]],
           us_context: dict, client) -> dict[str, dict]:
    """stocks: [{ticker, name, direction, change_rate, primary_theme, sector_name, dart_titles}].
    client: `.generate_json(prompt, BatchOut, system=...)` 를 가진 객체(GeminiClient) 또는 None(규칙만)."""
    out = {s["ticker"]: rule_reason(articles.get(s["ticker"], []), rule.get(s["ticker"], [])) for s in stocks}
    if client is None:
        return out
    for i in range(0, len(stocks), BATCH_SIZE):
        batch = stocks[i:i + BATCH_SIZE]
        try:
            res = client.generate_json(_prompt(trade_date, batch, articles, rule, us_context), BatchOut, system=SYSTEM)
        except Exception as e:  # noqa: BLE001 — 배치 하나 실패는 그 배치만 규칙 결과
            log.warning("원인 키워드 Gemini 배치 실패(%s)", type(e).__name__)
            continue
        if res is None:
            continue
        by_ticker = {s["ticker"]: s for s in batch}
        has_us = bool(us_context.get("indices") or us_context.get("headlines"))
        done: set[str] = set()
        for item in res.items:
            stock = by_ticker.get(item.ticker)
            if stock is None or item.ticker in done:  # 입력에 없는 종목·같은 종목 두 번째 답은 버린다
                continue
            done.add(item.ticker)
            got = _apply(item, stock, articles.get(item.ticker, []), rule.get(item.ticker, []), has_us)
            if got is not None:
                out[item.ticker] = got
    return out

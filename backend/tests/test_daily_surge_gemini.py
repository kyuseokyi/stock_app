"""급등락 원인 키워드 — Gemini 배치 정제(가짜 client, 실제 호출 없음): 묶음 크기·사후 검증·폴백."""
from __future__ import annotations

import json
from datetime import date, datetime
from zoneinfo import ZoneInfo

from apps.collector.daily_surge import gemini_refiner as G
from apps.collector.daily_surge.rss_fetcher import Article

KST = ZoneInfo("Asia/Seoul")
T = date(2026, 12, 4)


def _art(i: int, title: str = "미 NSA권고 양자내성암호 전환에 사이버보안 소식") -> Article:
    return Article(press=f"언론{i}", published=datetime(2026, 12, 4, 9, i, tzinfo=KST), title=f"{title}{i}",
                   url=f"https://news.example/{i}")


def _stock(tk: str, *, dart=()) -> dict:
    return {"ticker": tk, "name": f"이름{tk}", "direction": "up", "change_rate": 12.3, "primary_theme": "보안",
            "sector_name": "소프트웨어", "dart_titles": list(dart)}


class FakeClient:
    def __init__(self, respond):
        self.respond = respond
        self.prompts: list[dict] = []

    def generate_json(self, prompt, schema, *, system=None):
        assert schema is G.BatchOut and system
        payload = json.loads(prompt)
        self.prompts.append(payload)
        out = self.respond(payload)
        return None if out is None else G.BatchOut.model_validate(out)


def _echo(payload):
    return {"items": [{"ticker": s["ticker"], "keywords": ["양자내성암호"], "summary": "요약",
                       "source_article_idx": 0} for s in payload["stocks"]]}


def test_batches_of_25_and_prompt_has_no_urls():
    stocks = [_stock(f"{i:06d}") for i in range(30)]
    arts = {s["ticker"]: [_art(1)] for s in stocks}
    c = FakeClient(_echo)
    out = G.refine(T, stocks, arts, {s["ticker"]: ["규칙"] for s in stocks}, {"indices": [], "headlines": []}, c)
    assert [len(p["stocks"]) for p in c.prompts] == [25, 5]
    assert "news.example" not in json.dumps(c.prompts, ensure_ascii=False)  # URL 은 Gemini 에 보내지 않는다
    assert all(v["meta"]["mode"] == "hybrid" for v in out.values())


def test_validation_rules():
    stocks = [_stock("A"), _stock("B"), _stock("C", dart=["단일판매ㆍ공급계약체결"])]
    arts = {"A": [_art(1), _art(2)], "B": [], "C": []}
    rule = {"A": ["규칙A"], "B": ["규칙B"], "C": ["공급계약"]}

    def respond(payload):
        return {"items": [
            {"ticker": "A", "keywords": ["#양자내성암호", "급등", "가" * 16, "양자내성암호", "NSA권고", "사이버보안", "넷째"],
             "summary": "가" * 121, "us_linked": True, "us_note": "PANW 급등", "source_article_idx": 1},
            {"ticker": "B", "keywords": ["지어낸말"], "summary": "근거 없음", "source_article_idx": 0},
            {"ticker": "C", "keywords": ["공급계약", "대형수주"], "summary": "공시", "source_article_idx": 3},
            {"ticker": "ZZZ", "keywords": ["가짜"]},
        ]}

    out = G.refine(T, stocks, arts, rule, {"indices": [{"name": "S&P500", "change_rate": 1.0}], "headlines": []},
                   FakeClient(respond))
    a = out["A"]
    assert a["keywords"] == ["양자내성암호", "NSA권고", "사이버보안"]
    assert a["summary"] == "가" * 120
    assert a["us_linked"] is True and a["meta"]["us_note"] == "PANW 급등"
    assert a["meta"]["first_source"] == {"press": "언론2", "date": "2026-12-04", "time": "09:02",
                                         "title": "미 NSA권고 양자내성암호 전환에 사이버보안 소식2",
                                         "url": "https://news.example/2"}
    assert a["meta"]["mode"] == "hybrid"
    # B: 기사·공시 모두 없음 → Gemini 무시, 규칙 결과
    assert out["B"]["keywords"] == ["규칙B"] and out["B"]["meta"]["mode"] == "rule" and out["B"]["summary"] is None
    # C: 공시만 있음 → 받아들임(근거 없는 '대형수주'는 버림), 기사 번호 범위 밖 → 출처 없음
    assert out["C"]["keywords"] == ["공급계약"] and out["C"]["meta"]["first_source"] is None
    assert "ZZZ" not in out


def test_empty_keywords_from_gemini_keep_rule():
    stocks = [_stock("A")]
    out = G.refine(T, stocks, {"A": [_art(1)]}, {"A": ["규칙"]}, {"indices": [], "headlines": []},
                   FakeClient(lambda p: {"items": [{"ticker": "A", "keywords": ["급등"], "summary": "x"}]}))
    assert out["A"]["keywords"] == ["규칙"] and out["A"]["meta"]["mode"] == "rule"


def test_failed_batch_falls_back_to_rule_only_for_that_batch():
    stocks = [_stock(f"{i:06d}") for i in range(30)]
    arts = {s["ticker"]: [_art(1)] for s in stocks}
    calls = {"n": 0}

    def respond(payload):
        calls["n"] += 1
        return None if calls["n"] == 1 else _echo(payload)

    out = G.refine(T, stocks, arts, {s["ticker"]: ["규칙"] for s in stocks}, {"indices": [], "headlines": []},
                   FakeClient(respond))
    modes = [out[s["ticker"]]["meta"]["mode"] for s in stocks]
    assert modes[:25] == ["rule"] * 25 and modes[25:] == ["hybrid"] * 5
    first = out[stocks[0]["ticker"]]
    assert first["keywords"] == ["규칙"]
    assert first["meta"]["first_source"]["title"].endswith("소식1")  # 규칙 결과도 맨 앞 기사를 첫 보도로


def test_no_client_is_rule_only():
    out = G.refine(T, [_stock("A")], {"A": []}, {"A": []}, {"indices": [], "headlines": []}, None)
    assert out["A"] == {"keywords": [], "summary": None, "us_linked": False,
                        "meta": {"mode": "rule", "first_source": None, "us_note": None}}


def test_client_exception_is_contained():
    class Boom:
        def generate_json(self, *a, **k):
            raise RuntimeError("x")

    out = G.refine(T, [_stock("A")], {"A": [_art(1)]}, {"A": ["규칙"]}, {"indices": [], "headlines": []}, Boom())
    assert out["A"]["meta"]["mode"] == "rule"


def test_ungrounded_keywords_dropped_and_us_linked_needs_context():
    stocks = [_stock("A")]
    arts = {"A": [_art(1, "가나 보안 협약 체결")]}

    def respond(payload):
        return {"items": [{"ticker": "A", "keywords": ["지어낸테마", "사이버보안", "협약"], "us_linked": True,
                           "us_note": "x"},
                          {"ticker": "A", "keywords": ["두번째답"]}]}

    out = G.refine(T, stocks, arts, {"A": ["규칙"]}, {"indices": [], "headlines": []}, FakeClient(respond))
    # '사이버보안' 은 제목 낱말 '보안' 을 품어 통과, '지어낸테마' 는 버림, 같은 종목 두 번째 답은 무시
    assert out["A"]["keywords"] == ["사이버보안", "협약"]
    assert out["A"]["us_linked"] is False and out["A"]["meta"]["us_note"] is None  # 미국 문맥 없음

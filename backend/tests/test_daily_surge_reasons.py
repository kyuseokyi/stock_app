"""급등락 원인 키워드 — 대상 선별·출처 조합·실패 시 이전 값 유지(네트워크·Gemini 없음)."""
from __future__ import annotations

from datetime import date
from urllib.parse import parse_qs, urlparse

from apps.collector.daily_surge import reasons as RS
from apps.collector.daily_surge import rss_fetcher as R

P, T = date(2026, 12, 3), date(2026, 12, 4)


def _row(tk, name, rate, value, *, surge=False, plunge=False, top=False, theme=None, dart=()):
    return {"ticker": tk, "name": name, "change_rate": rate, "trading_value": value, "is_surge": surge,
            "is_plunge": plunge, "is_top_value": top, "primary_theme_id": theme, "primary_theme_name": None,
            "sector_name": None, "dart_keywords": [], "dart_items": [{"title": t} for t in dart]}


def test_select_targets_order_and_filter():
    rows = [
        _row("A", "가", 12, 10, surge=True),
        _row("B", "나", -15, 50, plunge=True),
        _row("C", "다", 6, 999, top=True),
        _row("D", "라", 2, 1000, top=True),       # 보합권 대형주 — 빠짐
        _row("E", "마", -7, 500, top=True),
        _row("F", "바", 11, 5, surge=True, top=True),
    ]
    assert [r["ticker"] for r in RS.select_targets(rows)] == ["B", "A", "F", "C", "E"]
    assert len(RS.select_targets([_row(f"{i}", "x", 12, i, surge=True) for i in range(150)])) == RS.MAX_TARGETS


def _google_xml(title: str, gmt: str = "Fri, 04 Dec 2026 00:30:00 GMT") -> str:
    return (f'<rss><channel><item><title>{title} - 뉴스핌</title><link>https://g/1</link>'
            f'<pubDate>{gmt}</pubDate><source url="x">뉴스핌</source></item></channel></rss>')


DOMESTIC = ('<rss><channel><item><title>가나보안 보안 협약 체결</title><link>https://d/1</link>'
            '<pubDate>Fri, 04 Dec 2026 08:00:00 +0900</pubDate></item>'
            '<item><title>다른 회사 이야기</title><link>https://d/2</link>'
            '<pubDate>Fri, 04 Dec 2026 08:00:00 +0900</pubDate></item></channel></rss>')


class FakeGet:
    def __init__(self, *, fail_names=()):
        self.urls: list[str] = []
        self.fail_names = set(fail_names)

    def __call__(self, url):
        self.urls.append(url)
        if url.startswith(R.GOOGLE_NEWS):
            q = parse_qs(urlparse(url).query)["q"][0]
            if "미국 증시 마감" in q:
                return _google_xml("뉴욕증시 보안주 급등 마감")
            name = q.split('"')[1]
            if name in self.fail_names:
                raise OSError("down")
            return _google_xml(f"[특징주] {name}, 양자내성암호 NSA 권고에 상한가")
        return DOMESTIC


def _run(rows, *, today=T, fail_names=(), client=None, us=lambda d: [("S&P500", 1.2)]):
    get = FakeGet(fail_names=fail_names)
    fn = RS.build_keywords(fetcher_factory=lambda: R.RssFetcher(get=get, sleep=lambda s: None),
                           client=client, us_indices=us, today=lambda: today)
    stats = fn(P, T, rows)
    return get, stats


def test_fills_reason_fields_for_targets_only():
    rows = [_row("A", "가나보안", 12, 10, surge=True, theme=1), _row("B", "다라시큐", 13, 9, surge=True, theme=1),
            _row("D", "라", 2, 1000, top=True)]
    get, stats = _run(rows)
    a, b, d = rows
    assert a["reason_keywords"][0] == "양자내성암호" and a["reason_meta"]["mode"] == "rule"
    assert a["reason_meta"]["first_source"]["press"] == "뉴스핌"
    assert a["reason_us_linked"] is False and a["reason_summary"] is None
    assert "reason_keywords" not in d  # 대상 아님 → 저장 때 이전 값 유지
    assert stats["targets"] == 2 and stats["mode"] == "rule"
    # 오늘 쓰는 국내 피드 7곳 + 미국 마감 1 + 종목 2
    assert len(get.urls) == len(R.DOMESTIC_FEEDS) + 3


def test_domestic_feed_assigned_by_name_and_only_today():
    rows = [_row("A", "가나보안", 12, 10, surge=True)]
    _, stats = _run(rows)
    assert stats["articles"] == 2  # Google 1 + 이름이 낱말로 나온 국내 기사 1('다른 회사 이야기'는 안 붙음)
    rows2 = [_row("A", "가나보안", 12, 10, surge=True)]
    get, stats2 = _run(rows2, today=date(2026, 12, 10))  # 과거 날짜 재집계 → 국내 피드 안 부름
    assert all(u.startswith(R.GOOGLE_NEWS) for u in get.urls) and stats2["articles"] == 1


def test_name_must_be_whole_word_in_domestic_feed():
    rows = [_row("A", "가나", 12, 10, surge=True)]  # '가나보안' 기사에 '가나' 가 걸리면 안 된다
    _, stats = _run(rows)
    assert stats["articles"] == 1


def test_empty_result_keeps_previous_and_non_rss_is_failure():
    class Html(FakeGet):
        def __call__(self, url):
            self.urls.append(url)
            return "<html><body>동의가 필요합니다</body></html>"

    rows = [_row("A", "가나보안", 12, 10, surge=True)]
    get = Html()
    fn = RS.build_keywords(fetcher_factory=lambda: R.RssFetcher(get=get, sleep=lambda s: None), client=None,
                           us_indices=lambda d: [], today=lambda: T)
    stats = fn(P, T, rows)
    assert "reason_keywords" not in rows[0] and stats["failed"] == 1


def test_side_feed_failures_do_not_stop_stock_search():
    class SideDown(FakeGet):
        def __call__(self, url):
            if not url.startswith(R.GOOGLE_NEWS) or "미국" in url or "%EB%AF%B8%EA%B5%AD" in url:
                self.urls.append(url)
                raise OSError("down")
            return super().__call__(url)

    rows = [_row("A", "가나보안", 12, 10, surge=True)]
    get = SideDown()
    fn = RS.build_keywords(fetcher_factory=lambda: R.RssFetcher(get=get, sleep=lambda s: None, max_fail=3),
                           client=None, us_indices=lambda d: [], today=lambda: T)
    fn(P, T, rows)
    assert rows[0]["reason_keywords"]  # 국내 4곳·미국 마감 5번 실패해도 종목 검색은 따로


def test_google_failure_keeps_previous_value():
    rows = [_row("A", "가나보안", 12, 10, surge=True), _row("B", "다라시큐", 13, 9, surge=True)]
    _, stats = _run(rows, fail_names={"가나보안"})
    assert "reason_keywords" not in rows[0]
    assert rows[1]["reason_keywords"]
    assert stats["failed"] == 1


def test_us_index_failure_does_not_stop():
    def boom(d):
        raise RuntimeError("ch down")

    rows = [_row("A", "가나보안", 12, 10, surge=True)]
    _run(rows, us=boom)
    assert rows[0]["reason_keywords"]


def test_gemini_gets_us_context_and_dart_titles():
    seen = {}

    class Client:
        def generate_json(self, prompt, schema, *, system=None):
            import json
            seen["p"] = json.loads(prompt)
            return schema.model_validate({"items": [{"ticker": "A", "keywords": ["양자내성암호", "NSA"],
                                                     "summary": "요약", "us_linked": True, "us_note": "보안주",
                                                     "source_article_idx": 0}]})

    rows = [_row("A", "가나보안", 12, 10, surge=True, dart=["단일판매ㆍ공급계약체결"])]
    _, stats = _run(rows, client=Client())
    us = seen["p"]["us_market"]
    assert us["indices"] == [{"name": "S&P500", "change_rate": 1.2}]
    assert us["headlines"] == ["뉴욕증시 보안주 급등 마감"]
    assert seen["p"]["stocks"][0]["dart_titles"] == ["단일판매ㆍ공급계약체결"]
    r = rows[0]
    assert r["reason_keywords"] == ["양자내성암호", "NSA"] and r["reason_us_linked"] is True
    assert r["reason_meta"]["mode"] == "hybrid" and r["reason_meta"]["us_note"] == "보안주"
    assert stats["mode"] == "hybrid"


def test_no_targets_makes_no_requests():
    rows = [_row("D", "라", 2, 1000, top=True)]
    get, stats = _run(rows)
    assert get.urls == [] and stats == {"targets": 0}


def test_google_skipped_when_domestic_pool_has_enough_articles():
    titles = ["[특징주] 가나보안, 보안 협약에 강세", "가나보안 급등…양자암호 수혜", "가나보안 신제품 공개", "옛 기사"]
    times = ["Fri, 04 Dec 2026 01:00:00 +0900", "Fri, 04 Dec 2026 02:00:00 +0900",
             "Fri, 04 Dec 2026 03:00:00 +0900", "Thu, 03 Dec 2026 09:00:00 +0900"]  # 마지막 = 창 시작 전(덮음 표시)
    pool = "".join(f'<item><title>{t}</title><link>https://d/{i}</link><pubDate>{d}</pubDate></item>'
                   for i, (t, d) in enumerate(zip(titles, times)))

    class Rich(FakeGet):
        def __call__(self, url):
            if not url.startswith(R.GOOGLE_NEWS):
                self.urls.append(url)
                return f"<rss><channel>{pool}</channel></rss>"
            return super().__call__(url)

    rows = [_row("A", "가나보안", 12, 10, surge=True), _row("B", "다라시큐", 13, 9, surge=True)]
    get = Rich()
    fn = RS.build_keywords(fetcher_factory=lambda: R.RssFetcher(get=get, sleep=lambda s: None),
                           client=None, us_indices=lambda d: [], today=lambda: T)
    stats = fn(P, T, rows)
    names = [parse_qs(urlparse(u).query)["q"][0] for u in get.urls if u.startswith(R.GOOGLE_NEWS)]
    assert not any('"가나보안"' in q for q in names)  # 국내 피드에 3건 → Google 안 부름
    assert any('"다라시큐"' in q for q in names)
    assert stats["google_skipped"] == 1 and stats["pool"] == 4 * len(R.DOMESTIC_FEEDS)


def _arts(*titles, hour=1):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    return [R.Article(press="x", published=datetime(2026, 12, 4, hour, 0, tzinfo=ZoneInfo("Asia/Seoul")),
                      title=t, url="") for t in titles]


def test_pool_is_enough_needs_direction_articles_and_window_coverage():
    general = _arts("삼성전자 신제품 공개", "삼성전자 노조 협상", "삼성전자 배당 발표")
    assert not RS.pool_is_enough(general, "down", True)  # 일반 기사만 3건 → Google 을 부른다
    mixed = _arts("[특징주] 삼성전자 급락", "삼성전자 약세…외국인 매도", "삼성전자 신제품 공개")
    assert RS.pool_is_enough(mixed, "down", True)
    assert not RS.pool_is_enough(mixed, "up", True)  # 방향이 다르면 '급락' 기사는 근거가 아니다(특징주 1건뿐)
    assert not RS.pool_is_enough(mixed, "down", False)  # 피드가 창 앞부분을 덮지 못하면 Google
    assert not RS.pool_is_enough(mixed[:2], "down", True)  # 3건 미만

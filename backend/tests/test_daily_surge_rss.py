"""급등락 원인 키워드 — 공개 RSS·Google News 파싱·URL·호출 격리(네트워크 없음).

고정 자료는 2026-12-04 실측 형식을 본뜬 가상 기사다(제목은 지어낸 것).
"""
from __future__ import annotations

from datetime import date, datetime
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from apps.collector.daily_surge import rss_fetcher as R

KST = ZoneInfo("Asia/Seoul")

GOOGLE = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>x</title>
<item><title>[특징주] 가나테크, 미 보안 권고에 상한가 - 뉴스핌</title>
<link>https://news.google.com/rss/articles/AAA?oc=5</link><guid>1</guid>
<pubDate>Fri, 04 Dec 2026 00:14:00 GMT</pubDate><description>&lt;a&gt;x&lt;/a&gt;</description>
<source url="https://www.newspim.com">뉴스핌</source></item>
<item><title>날짜 없는 기사 - 한국경제</title><link>https://news.google.com/x</link>
<source url="https://www.hankyung.com">한국경제</source></item>
</channel></rss>"""

FN = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>fn</title>
<item><title>가나테크 강세 이어가</title><link>https://www.fnnews.com/news/1</link>
<description>본문 요약</description><author>기자</author>
<pubDate>Fri,4 Dec 2026 06:00:00 +0900</pubDate></item>
</channel></rss>"""

YNA = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>yna</title>
<item><title>수출 지표 발표(종합)</title><link>https://www.yna.co.kr/view/1</link>
<dc:creator>기자</dc:creator><description>설명</description>
<pubDate>Fri, 4 Dec 2026 14:42:42 +0900</pubDate></item>
</channel></rss>"""


def test_google_item_strips_press_suffix_and_converts_to_kst():
    arts = R.parse_rss(GOOGLE, "Google")
    assert len(arts) == 1  # pubDate 없는 항목은 버림
    a = arts[0]
    assert a.title == "[특징주] 가나테크, 미 보안 권고에 상한가"
    assert a.press == "뉴스핌"
    assert a.published == datetime(2026, 12, 4, 9, 14, tzinfo=KST)
    assert a.published.tzinfo == KST
    assert a.url == "https://news.google.com/rss/articles/AAA?oc=5"


def test_fnnews_comma_without_space_date():
    (a,) = R.parse_rss(FN, "파이낸셜뉴스")
    assert a.published == datetime(2026, 12, 4, 6, 0, tzinfo=KST)
    assert a.press == "파이낸셜뉴스"


def test_yna_uses_feed_press_and_ignores_extra_tags():
    (a,) = R.parse_rss(YNA, "연합뉴스")
    assert a.press == "연합뉴스" and a.title == "수출 지표 발표(종합)"


def test_broken_xml_is_empty():
    assert R.parse_rss("<rss><channel><item>", "x") == []
    assert R.parse_rss(b"", "x") == []


def _query(url: str) -> tuple[str, dict]:
    u = urlparse(url)
    qs = parse_qs(u.query)
    return qs["q"][0], qs


def test_google_news_url_up_and_down_with_wide_date_range():
    q, qs = _query(R.google_news_url("가나테크", "up", date(2026, 12, 3), date(2026, 12, 4)))
    assert q.startswith('"가나테크" (특징주 OR 급등 OR 상한가 OR 강세)')
    assert "after:2026-12-02" in q and "before:2026-12-05" in q
    assert qs["hl"] == ["ko"] and qs["gl"] == ["KR"] and qs["ceid"] == ["KR:ko"]
    q, _ = _query(R.google_news_url("가나테크", "down", date(2026, 12, 3), date(2026, 12, 4)))
    assert "(특징주 OR 급락 OR 하한가 OR 약세)" in q


def test_us_close_url():
    q, _ = _query(R.us_close_url(date(2026, 12, 3), date(2026, 12, 4)))
    assert q.startswith('"미국 증시 마감"') and "after:2026-12-02" in q


def test_domestic_feeds_edaily_uses_http():
    urls = {press: url for press, url, _days in R.DOMESTIC_FEEDS}
    assert set(urls) == {"연합뉴스", "이데일리", "한국경제", "파이낸셜뉴스", "아시아경제", "매일경제", "조선비즈"}
    assert urls["이데일리"].startswith("http://")  # https 인증서 만료(2026-12-04 실측)


def test_feeds_for_respects_coverage_days():
    today = date(2026, 12, 7)
    names = lambda d: {p for p, _u in R.feeds_for(d, today)}  # noqa: E731
    assert names(today) == {p for p, _u, _d in R.DOMESTIC_FEEDS}
    assert names(date(2026, 12, 6)) == {"아시아경제", "매일경제", "조선비즈"}  # 하루치 4곳은 오늘만
    assert names(date(2026, 12, 5)) == {"아시아경제", "매일경제"}
    assert names(date(2026, 12, 4)) == set()
    assert names(date(2026, 12, 8)) == set()  # 미래 날짜


class _Clock:
    def __init__(self):
        self.now = 0.0
        self.slept: list[float] = []

    def monotonic(self):
        return self.now

    def sleep(self, s):
        self.slept.append(s)
        self.now += s


def test_fetcher_stops_after_consecutive_failures():
    calls = []

    def get(url):
        calls.append(url)
        raise OSError("down")

    clock = _Clock()
    f = R.RssFetcher(get=get, sleep=clock.sleep, monotonic=clock.monotonic, max_fail=5)
    results = [f.fetch(f"u{i}", "p") for i in range(8)]
    assert results == [None] * 8
    assert len(calls) == 5 and f.stopped and f.failed == 8


def test_fetcher_logs_http_status_code(caplog):
    import httpx

    def get(url):
        req = httpx.Request("GET", url)
        raise httpx.HTTPStatusError("x", request=req, response=httpx.Response(429, request=req))

    clock = _Clock()
    f = R.RssFetcher(get=get, sleep=clock.sleep, monotonic=clock.monotonic)
    with caplog.at_level("WARNING"):
        assert f.fetch("https://news.google.com/rss?q=x", "Google") is None
    assert "RSS 실패(Google): HTTPStatusError 429" in caplog.text
    assert "news.google.com" not in caplog.text  # 주소(검색어)는 로그에 남기지 않는다


def test_fetcher_resets_streak_on_success_and_spaces_calls():
    seq = iter([OSError("x"), GOOGLE, OSError("y"), GOOGLE])
    clock = _Clock()

    def get(url):
        v = next(seq)
        clock.now += 0.1
        if isinstance(v, Exception):
            raise v
        return v

    f = R.RssFetcher(get=get, sleep=clock.sleep, monotonic=clock.monotonic, max_fail=2, interval=0.35)
    out = [f.fetch("u", "Google") for _ in range(4)]
    assert out[0] is None and out[2] is None
    assert len(out[1]) == 1 and len(out[3]) == 1
    assert not f.stopped
    assert len(clock.slept) == 3 and all(abs(s - 0.25) < 1e-9 for s in clock.slept)  # 0.1초 걸렸으니 0.25초 더 쉼


def test_non_http_link_is_dropped():
    xml = ('<rss><channel><item><title>t</title><link>javascript:alert(1)</link>'
           '<pubDate>Fri, 04 Dec 2026 00:14:00 GMT</pubDate></item></channel></rss>')
    (a,) = R.parse_rss(xml, "x")
    assert a.url == ""

"""급등락 원인 키워드 — 공개 RSS·Google News 검색 RSS 의 기사 '제목·언론사·시각·링크'만 읽는다.

- 본문은 받지 않는다(크롤링 금지). Google 링크는 원문으로 넘겨 주는 중간 주소지만 그대로 쓴다(원문 페이지를 열지 않음).
- 네이버 검색 API 는 쓰지 않는다(약관 — docs/naver-search-api-terms-issue.md). 이 모듈은 naver 모듈을 import 하지 않는다.
- 국내 피드는 '지금부터 하루 남짓'만 주므로 집계일이 오늘일 때만 쓴다(reasons.py). 과거 날짜는 Google 날짜 구간 검색만.
설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md (1장 실측)
"""
from __future__ import annotations

import logging
import time
import xml.etree.ElementTree as ET
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from apps.collector.daily_surge.compute import parse_pub_date

log = logging.getLogger(__name__)

KST = ZoneInfo("Asia/Seoul")

# (언론사, 주소) — 이데일리는 https 인증서가 만료돼(2026-12-04 실측) http 로 받는다
# (언론사, 주소, 덮는 날 수) — 피드가 '지금부터 며칠 전까지' 기사를 주는지(실측). 기준일이 그보다 오래면 쓰지 않는다.
# 1일짜리 4곳은 2026-12-04, 2~3일짜리 3곳은 2026-12-07 실측(아시아경제 100건 약 3.5일·매일경제 50건 약 3일·조선비즈 47건 약 2일).
# 인베스팅닷컴(10건 ≈ 30분치)·야후(영어, 코스닥 거의 없음)·머니투데이(주소 변경)·뉴스핌(404)은 실측 뒤 뺐다.
DOMESTIC_FEEDS: tuple[tuple[str, str, int], ...] = (
    ("연합뉴스", "https://www.yna.co.kr/rss/economy.xml", 1),
    ("이데일리", "http://rss.edaily.co.kr/stock_news.xml", 1),
    ("한국경제", "https://www.hankyung.com/feed/finance", 1),
    ("파이낸셜뉴스", "https://www.fnnews.com/rss/r20/fn_realnews_stock.xml", 1),
    ("아시아경제", "https://www.asiae.co.kr/rss/stock.htm", 3),
    ("매일경제", "https://www.mk.co.kr/rss/50200011/", 3),
    ("조선비즈", "https://biz.chosun.com/arc/outboundfeeds/rss/category/stock/?outputType=xml", 2),
)


def feeds_for(trade_date: date, today: date) -> list[tuple[str, str]]:
    """기준일에 쓸 국내 피드 — (오늘 − 기준일) 일수가 피드가 덮는 날 수보다 작을 때만(1일짜리는 오늘만)."""
    age = (today - trade_date).days
    return [(press, url) for press, url, days in DOMESTIC_FEEDS if 0 <= age < days]
GOOGLE_NEWS = "https://news.google.com/rss/search"
_UP_WORDS = "특징주 OR 급등 OR 상한가 OR 강세"
_DOWN_WORDS = "특징주 OR 급락 OR 하한가 OR 약세"
TIMEOUT = 5.0
MAX_BYTES = 2_000_000  # 피드 하나가 이보다 크면 읽지 않는다
USER_AGENT = "Mozilla/5.0 (compatible; rss-reader)"
# 요청 시작 사이 최소 간격 — 0.35초에서 15시 88건 중 17건이 Google 429(12-08), 1.5초로(88건 ≈ 2분)
INTERVAL = 1.5


@dataclass(frozen=True)
class Article:
    press: str
    published: datetime  # KST aware
    title: str
    url: str


def _range(prev_date: date, trade_date: date) -> str:
    """Google 날짜 연산자는 경계가 모호하다 → 하루씩 넓게 잡고 코드에서 시각 창으로 거른다."""
    return f"after:{(prev_date - timedelta(days=1)).isoformat()} before:{(trade_date + timedelta(days=1)).isoformat()}"


def _google(q: str) -> str:
    return f"{GOOGLE_NEWS}?{urlencode({'q': q, 'hl': 'ko', 'gl': 'KR', 'ceid': 'KR:ko'})}"


def google_news_url(name: str, direction: str, prev_date: date, trade_date: date) -> str:
    words = _DOWN_WORDS if direction == "down" else _UP_WORDS
    return _google(f'"{name}" ({words}) {_range(prev_date, trade_date)}')


def us_close_url(prev_date: date, trade_date: date) -> str:
    return _google(f'"미국 증시 마감" {_range(prev_date, trade_date)}')


def _strip_bom(raw: bytes | str) -> bytes:
    data = raw.encode("utf-8") if isinstance(raw, str) else raw
    return data[3:] if data.startswith(b"\xef\xbb\xbf") else data


def parse_rss(raw: bytes | str, default_press: str) -> list[Article]:
    """RSS 2.0 → 기사 목록. 깨진 XML·DTD 포함·시각 없는 항목은 버린다(예외를 올리지 않음)."""
    return _parse(raw, default_press) or []


def _parse(raw: bytes | str, default_press: str) -> list[Article] | None:
    """RSS 가 아니면(깨진 XML·동의/차단 HTML·DTD) None — '기사 없음'([])과 구분해 이전 키워드를 지우지 않게."""
    data = _strip_bom(raw).lstrip()
    if not data or b"<!DOCTYPE" in data[:2000] or b"<!ENTITY" in data:
        return None
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return None
    if root.tag != "rss":
        return None
    out: list[Article] = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        published = parse_pub_date((item.findtext("pubDate") or "").strip())
        if not title or published is None:
            continue
        source = (item.findtext("source") or "").strip()
        if source and title.endswith(f" - {source}"):
            title = title[: -len(source) - 3].rstrip()
        link = (item.findtext("link") or "").strip()
        if not link.lower().startswith(("http://", "https://")):  # javascript:·data: 등은 저장하지 않는다
            link = ""
        out.append(Article(press=source or default_press, published=published.astimezone(KST), title=title,
                           url=link))
    return out


def _http_get(url: str) -> bytes:
    import httpx

    with httpx.Client(timeout=TIMEOUT, follow_redirects=True, headers={"User-Agent": USER_AGENT}) as c:
        r = c.get(url)
        r.raise_for_status()
        if len(r.content) > MAX_BYTES:
            raise ValueError("피드가 너무 큼")
        return r.content


class RssFetcher:
    """요청 간격(기본 INTERVAL=1.5초)·연속 실패 중단(기본 5회). 실패·중단은 None — '기사 없음'([])과 구분한다."""

    def __init__(self, get: Callable[[str], bytes | str] | None = None, *, sleep: Callable[[float], None] = time.sleep,
                 monotonic: Callable[[], float] = time.monotonic, interval: float = INTERVAL, max_fail: int = 5):
        self._get = get or _http_get
        self._sleep = sleep
        self._monotonic = monotonic
        self.interval = interval
        self.max_fail = max_fail
        self._last: float | None = None
        self._streak = 0
        self.failed = 0
        self.requests = 0

    @property
    def stopped(self) -> bool:
        return self._streak >= self.max_fail

    def fetch(self, url: str, press: str) -> list[Article] | None:
        if self.stopped:
            self.failed += 1
            return None
        if self._last is not None:
            wait = self.interval - (self._monotonic() - self._last)
            if wait > 0:
                self._sleep(wait)
        self.requests += 1
        self._last = self._monotonic()  # 간격은 요청 시작 사이로 잰다
        try:
            raw = self._get(url)
        except Exception as e:  # noqa: BLE001 — 한 피드 실패가 집계를 막지 않게
            self._streak += 1
            self.failed += 1
            code = getattr(getattr(e, "response", None), "status_code", None)  # 429·503 구분용(주소는 남기지 않는다)
            log.warning("RSS 실패(%s): %s%s", press, type(e).__name__, f" {code}" if code else "")
            return None
        arts = _parse(raw, press)
        if arts is None:  # 200 이지만 RSS 가 아님(동의·차단 페이지) — 실패로 센다
            self._streak += 1
            self.failed += 1
            log.warning("RSS 형식 아님(%s)", press)
            return None
        self._streak = 0
        return arts

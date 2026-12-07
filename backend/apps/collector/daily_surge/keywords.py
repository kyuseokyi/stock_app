"""급등락 원인 키워드 — 1차 규칙 추출(순수 함수, 비용 0원). 노트 19번 루틴 ③·⑤단계.

- 기사 선별: 직전 거래일 15:30 ~ 기준일 20:00 KST 기사만. `[특징주]` +3, 07~10시 +2, 주요 특징주 언론사 +1,
  같은 점수면 이른 보도 먼저(첫 보도 출처 정확도). 종목당 최대 5건.
- 토큰: 형태소 분석기 없이(JVM 의존 금지) 정규식 + 조사 떼기 + 시세 상투어·종목명 제거.
- 공통어: 같은 묶음(대표 테마, 없으면 업종)·같은 방향의 다른 종목 기사에도 나온 말은 ×2.5(⑤단계).
- 공시: 단독 종목이면 DART 키워드를 맨 앞에, 묶음 종목이면 후보 하나로 더한다.
네이버 검색 결과는 입력으로 쓰지 않는다(약관). 설계: docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from apps.collector.daily_surge.rss_fetcher import Article

KST = ZoneInfo("Asia/Seoul")

ARTICLES_PER_STOCK = 5
KEYWORDS_PER_STOCK = 3
COMMON_WEIGHT = 2.5
KEYWORD_MAX_LEN = 15  # 자동 키워드 길이 상한(수동 수정은 20 — API 쪽)
TOKEN_MIN, TOKEN_MAX = 2, 10

# 노트 19번 주요 특징주 언론사 (+1)
MAJOR_PRESS = frozenset({"한국경제", "뉴스핌", "파이낸셜뉴스", "인포스탁데일리", "이데일리", "연합뉴스", "아이뉴스24",
                         "핀포인트뉴스", "디지털투데이", "아시아경제", "매일경제", "조선비즈"})

# 시세 상투어·기사 상투어 — 원인이 아니라 '움직였다'는 말이라 뺀다
STOPWORDS = frozenset("""
급등 급락 상한가 하한가 강세 약세 상승 하락 주가 주식 종목 관련주 수혜주 테마주 장초반 장중 오전 오후 마감 전일 대비 돌파 신고가
연일 등 전망 기대 우려 특징주 종목NOW 속보 종합 단독 오늘 이번 올해 내년 기록 거래 시장 코스피 코스닥 증시 투자 투자자 외국인
기관 개인 매수 매도 순매수 순매도 억원 만원 조원 소식 관련 영향 발표 이후 가능성 따른 위해 지속 확대 상승세 하락세 반등 급반등 약보합
강보합 보합 시간외 장후반 장전 첫날 이틀째 사흘째 나흘째 연속 수혜 주목 부각 기대감 우려감 소폭 대폭 껑충 뚝 출렁 질주 폭등 폭락
상한 하한 거래량 거래대금 시가총액 시총 최고 최저 강세장 약세장 장세 랠리 반락 조정 회복 하루 이틀 지난 최근 현재 대해 통해 위한
있는 없는 되는 하는 이어 이어가 이어져 계속 다시 또 또다시 크게 일제히 동반 나란히 동시 모두 전환 기세 흐름 분위기 국내 해외
만에 과도 업종 주도 주도주 대장주 수급 프리마켓 목표가 목표주가 신고 앞두고 앞둔 속에 따라 마감시황 시황 외국인들 기관들
""".split())

# 확실한 조사(남은 말이 2자 이상이면 뗀다)
_PARTICLES = ("에서", "으로", "에게", "까지", "부터", "보다", "처럼", "에", "와", "과", "은", "는", "을", "를")
# 낱말 끝과 헷갈리는 조사·접미어(원자로·목표가·회의·자사주) — 남은 말이 3자 이상일 때만 뗀다
_WEAK_SUFFIXES = ("가", "이", "로", "의", "도", "만", "들", "주")
# 조사처럼 보이지만 외래어·낱말 끝인 것(떼면 말이 깨짐)
_PROTECT_SUFFIXES = ("레이", "데이", "웨이", "파이", "페이", "케이", "아이", "바이", "와이", "카이", "크로", "트로", "프로", "리오", "비오", "하이", "마이", "회의", "합의",
                     "협의", "논의", "동의", "결의", "주의", "정의", "의의")
# 시세 낱말로 시작하는 짧은 변형(급등세·급등한·하락하며)은 원인이 아니다
_MOVE_ROOTS = ("급등", "급락", "상승", "하락", "강세", "약세", "상한", "하한", "반등", "폭등", "폭락", "신고가")
# 서술어 끝
_VERB_ENDINGS = ("었다", "였다", "했다", "한다", "된다", "는다", "졌다", "왔다", "갔다", "간다", "온다", "친다", "린다",
                 "킨다", "가며", "오며", "하며", "하고", "하자", "하는", "되며", "되고", "되는", "면서", "이며", "했고", "됐다", "했던")

_BRACKETS = re.compile(r"\[[^\]]*\]|\([^)]*\)|<[^>]*>|【[^】]*】|〈[^〉]*〉")
_TOKEN = re.compile(r"[A-Za-z]+-[가-힣]+|[A-Za-z][A-Za-z0-9]+|[가-힣]+")
_FEATURE = re.compile(r"특징주|종목\s*NOW", re.IGNORECASE)


# ---------------------------------------------------------------- 기사
CLOSE_UNTIL = time(20, 0)  # 장 마감 집계: 기준일 20:00 까지의 기사(장전 분석은 08:30 — apps.collector.premarket)


def in_window(a: Article, prev_date: date, trade_date: date, until: time = CLOSE_UNTIL) -> bool:
    start = datetime.combine(prev_date, time(15, 30), KST)
    end = datetime.combine(trade_date, until, KST)
    return start <= a.published <= end


def article_score(a: Article) -> int:
    score = 3 if _FEATURE.search(a.title) else 0
    t = a.published.astimezone(KST).time()
    if time(7, 0) <= t < time(10, 0):
        score += 2
    if a.press in MAJOR_PRESS:
        score += 1
    return score


def pick_articles(arts: list[Article], prev_date: date, trade_date: date,
                  limit: int = ARTICLES_PER_STOCK, until: time = CLOSE_UNTIL) -> list[Article]:
    seen: set[str] = set()
    ok: list[Article] = []
    for a in arts:
        if a.title in seen or not in_window(a, prev_date, trade_date, until):
            continue
        seen.add(a.title)
        ok.append(a)
    ok.sort(key=lambda a: (-article_score(a), a.published))
    return ok[:limit]


# ---------------------------------------------------------------- 토큰
def _strip_particle(tok: str) -> str:
    if tok.endswith(_PROTECT_SUFFIXES):
        return tok
    for p in _PARTICLES:
        if tok.endswith(p) and len(tok) - len(p) >= TOKEN_MIN:
            return tok[: -len(p)]
    for p in _WEAK_SUFFIXES:
        if tok.endswith(p) and len(tok) - len(p) >= 3:
            return tok[: -len(p)]
    return tok


def _is_noise(tok: str) -> bool:
    if tok in STOPWORDS:
        return True
    if tok.endswith(_VERB_ENDINGS) and len(tok) >= 3:
        return True
    return any(tok.startswith(r) and len(tok) <= len(r) + 2 for r in _MOVE_ROOTS)


_WORD = "가-힣A-Za-z0-9"
_NAME_TAIL = "(?:이|가|은|는|을|를|의|도|와|과|로|에)?"


def name_pattern(name: str) -> re.Pattern:
    """종목명이 낱말로 나온 곳만(뒤에 조사는 허용) — 'SK' 가 'SK하이닉스', '대상' 이 '대상포진' 에 걸리지 않게."""
    return re.compile(f"(?<![{_WORD}]){re.escape(name)}{_NAME_TAIL}(?![{_WORD}])")


def mentions(title: str, name: str) -> bool:
    return len(name) >= 2 and bool(name_pattern(name).search(title))


def tokens(title: str, names: set[str]) -> list[str]:
    """제목 → 후보 말(등장 순서, 중복 허용). 말머리·괄호·종목명(낱말로 나온 것, 긴 것부터)·상투어를 뺀다."""
    text = _BRACKETS.sub(" ", title)
    for n in sorted((n for n in names if n), key=len, reverse=True):
        text = name_pattern(n).sub(" ", text)
    out: list[str] = []
    for raw in _TOKEN.findall(text):
        if raw in STOPWORDS:
            continue
        tok = _strip_particle(raw) if re.fullmatch(r"[가-힣]+", raw) else raw
        if not (TOKEN_MIN <= len(tok) <= TOKEN_MAX) or _is_noise(tok):
            continue
        if re.fullmatch(r"[a-z]+", tok):  # 소문자 영어 낱말(주소 조각 등)은 버린다
            continue
        out.append(tok)
    return out


def clean_keyword(raw: str, *, max_len: int = KEYWORD_MAX_LEN) -> str | None:
    """'#' ·공백 정리 → 1~max_len 자, 상투어가 아니면 그 말. 아니면 None."""
    k = (raw or "").strip().lstrip("#").strip()
    if not k or len(k) > max_len or k in STOPWORDS:
        return None
    return k


# ---------------------------------------------------------------- 규칙 추출
def rule_keywords(stocks: list[dict], articles: dict[str, list[Article]], names: set[str],
                  limit: int = KEYWORDS_PER_STOCK) -> dict[str, list[str]]:
    """stocks: [{ticker, name, direction(up|down), group_key(묶음 키 또는 None), dart_keywords}]
    articles: {ticker: 선별된 기사}. names: 지울 종목명 전체(자기 것만이 아니라 대상 종목 전부)."""
    per: dict[str, tuple[Counter, list[str]]] = {}
    for s in stocks:
        cnt: Counter = Counter()
        order: list[str] = []
        for art in articles.get(s["ticker"], []):
            for tok in dict.fromkeys(tokens(art.title, names)):  # 한 기사 안 반복은 한 번
                cnt[tok] += 1
                if tok not in order:
                    order.append(tok)
        per[s["ticker"]] = (cnt, order)

    groups: dict[tuple, list[str]] = defaultdict(list)
    for s in stocks:
        if s.get("group_key") is not None:
            groups[(s["group_key"], s["direction"])].append(s["ticker"])

    out: dict[str, list[str]] = {}
    for s in stocks:
        tk = s["ticker"]
        cnt, order = per[tk]
        peers = ([t for t in groups[(s["group_key"], s["direction"])] if t != tk]
                 if s.get("group_key") is not None else [])
        scores = {tok: c * (COMMON_WEIGHT if any(tok in per[p][0] for p in peers) else 1.0)
                  for tok, c in cnt.items()}
        dart = list(dict.fromkeys(k for k in (clean_keyword(x) for x in s.get("dart_keywords") or [])
                                  if k))
        if not peers:
            rest = sorted((t for t in order if t not in dart), key=lambda t: (-scores[t], order.index(t)))
            ranked = dart + rest
        else:
            cands = order + [d for d in dart if d not in scores]
            for d in dart:
                scores.setdefault(d, 1.0)
            ranked = sorted(cands, key=lambda t: (-scores[t], cands.index(t)))
        out[tk] = ranked[:limit]
    return out

"""급등락 원인 키워드 — 1차 규칙 추출(순수 함수)·네이버 모듈 분리."""
from __future__ import annotations

import ast
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from apps.collector.daily_surge import keywords as K
from apps.collector.daily_surge.rss_fetcher import Article

KST = ZoneInfo("Asia/Seoul")
P, T = date(2026, 12, 3), date(2026, 12, 4)


def _a(title: str, hh: int, mm: int = 0, *, day: date = T, press: str = "기타일보", url: str = "u") -> Article:
    return Article(press=press, published=datetime(day.year, day.month, day.day, hh, mm, tzinfo=KST), title=title,
                   url=url)


# ---------------------------------------------------------------- 시간 창
@pytest.mark.parametrize("art,ok", [
    (_a("x", 15, 29, day=P), False),
    (_a("x", 15, 30, day=P), True),
    (_a("x", 8, 0), True),
    (_a("x", 20, 0), True),
    (_a("x", 20, 1), False),
])
def test_in_window(art, ok):
    assert K.in_window(art, P, T) is ok


# ---------------------------------------------------------------- 기사 선별
def test_pick_articles_scores_and_limits():
    arts = [
        _a("일반 기사", 12, 0),                               # 0점
        _a("[특징주] 가나 급등", 11, 0),                       # +3
        _a("가나 장초반 강세", 8, 30),                         # +2
        _a("가나 소식", 13, 0, press="한국경제"),               # +1
        _a("[특징주] 가나 이른 보도", 9, 0, press="뉴스핌"),     # +3 +2 +1 = 6
        _a("[특징주] 가나 같은 점수 늦은", 9, 30, press="뉴스핌"),  # 6, 늦음
        _a("창 밖 기사", 21, 0),
        _a("[특징주] 가나 급등", 11, 0),                       # 제목 중복
    ]
    picked = K.pick_articles(arts, P, T)
    assert [a.title for a in picked] == [
        "[특징주] 가나 이른 보도", "[특징주] 가나 같은 점수 늦은", "[특징주] 가나 급등", "가나 장초반 강세", "가나 소식",
    ]


# ---------------------------------------------------------------- 토큰
def test_tokens_strip_tag_name_particles_and_stopwords():
    toks = K.tokens("[특징주] 한컴위드, 미 NSA 양자내성암호 전환 권고에 급등", {"한컴위드"})
    assert "양자내성암호" in toks and "NSA" in toks and "권고" in toks
    for bad in ("특징주", "한컴위드", "급등", "권고에", "미"):
        assert bad not in toks


def test_tokens_keep_english_acronyms_and_k_prefix():
    toks = K.tokens("HBM4 공급 기대에 K-방산 수혜(종합)", set())
    assert "HBM4" in toks and "K-방산" in toks and "공급" in toks
    assert "기대" not in toks and "종합" not in toks and "수혜" not in toks


def test_tokens_remove_other_stock_names():
    toks = K.tokens("삼성전자·SK하이닉스 하락 전환, 반도체 약세", {"삼성전자", "SK하이닉스"})
    assert "삼성전자" not in toks and "SK하이닉스" not in toks and "SK" not in toks
    assert "반도체" in toks


# ---------------------------------------------------------------- 규칙 추출
def _stock(ticker, name, group=None, direction="up", dart=()):
    return {"ticker": ticker, "name": name, "direction": direction, "group_key": group, "dart_keywords": list(dart)}


def test_common_word_across_group_ranks_first():
    stocks = [_stock("A", "가나보안", 1), _stock("B", "다라시큐", 1), _stock("C", "마바전자", None)]
    arts = {
        "A": [_a("가나보안, 정부 지원 발표", 9), _a("가나보안 양자내성암호 수혜", 9, 10)],
        "B": [_a("다라시큐 양자내성암호 전환 권고", 9)],
        "C": [_a("마바전자 양자내성암호 언급", 9)],
    }
    out = K.rule_keywords(stocks, arts, {"가나보안", "다라시큐", "마바전자"})
    assert out["A"][0] == "양자내성암호"
    assert out["B"][0] == "양자내성암호"
    assert len(out["A"]) <= 3


def test_group_weight_needs_same_direction():
    stocks = [_stock("A", "가나", 1, "up"), _stock("B", "다라", 1, "down")]
    arts = {"A": [_a("가나 정부 지원 정부 발표", 9), _a("가나 로봇", 9)], "B": [_a("다라 로봇", 9)]}
    out = K.rule_keywords(stocks, arts, {"가나", "다라"})
    assert out["A"][0] == "정부"  # 방향이 다르면 공통어 가중 없음


def test_single_stock_dart_first_and_empty_when_nothing():
    stocks = [_stock("A", "가나", None, dart=["#공급계약"]), _stock("B", "다라", None)]
    arts = {"A": [_a("가나 대형 수주 소식", 9)]}
    out = K.rule_keywords(stocks, arts, {"가나", "다라"})
    assert out["A"][0] == "공급계약"
    assert "수주" in out["A"]
    assert out["B"] == []


def test_grouped_stock_keeps_dart_as_candidate():
    stocks = [_stock("A", "가나", 1, dart=["#유상증자"]), _stock("B", "다라", 1)]
    arts = {"A": [_a("가나 로봇 협약", 9)], "B": [_a("다라 로봇 협약", 9)]}
    out = K.rule_keywords(stocks, arts, {"가나", "다라"})
    assert out["A"][:2] == ["로봇", "협약"] and "유상증자" in out["A"]


def test_clean_keyword():
    assert K.clean_keyword(" #양자내성암호 ") == "양자내성암호"
    assert K.clean_keyword("급등") is None
    assert K.clean_keyword("가" * 16) is None
    assert K.clean_keyword("가" * 16, max_len=20) == "가" * 16
    assert K.clean_keyword("#") is None


# ---------------------------------------------------------------- 네이버 분리(약관 N1~N8)
NEW_MODULES = ("rss_fetcher.py", "keywords.py", "gemini_refiner.py", "reasons.py")


def test_new_modules_never_import_naver():
    base = Path(K.__file__).parent
    for name in NEW_MODULES:
        path = base / name
        if not path.exists():  # 아직 만들지 않은 모듈(단계별 구현)
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        mods: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                mods += [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                mods.append(node.module or "")
                mods += [a.name for a in node.names]
        bad = [m for m in mods if "naver" in m.lower() or "daily_surge_news" in m]
        assert not bad, f"{name} 이 네이버 모듈을 import 함: {bad}"


# ---------------------------------------------------------------- 리뷰 반영(2026-12-04)
@pytest.mark.parametrize("title,bad,good", [
    ("52주 신고가 경신", ["신고", "신고가"], []),
    ("목표가 상향에 원자로 수주", ["목표", "원자"], ["원자로", "수주"]),
    ("한미 정상회의 앞두고", ["정상회"], ["정상회의"]),
    ("급등한 반도체주, 하락하며 마감", ["급등한", "하락하며", "반도체주"], ["반도체"]),
    ("외국인들 순매수 이어가며 강세", ["외국인들", "외국인", "이어가며"], []),
])
def test_tokens_review_cases(title, bad, good):
    toks = K.tokens(title, set())
    for b in bad:
        assert b not in toks, (title, toks)
    for g in good:
        assert g in toks, (title, toks)


def test_names_removed_only_as_whole_words():
    assert "카카오페이" in K.tokens("카카오페이 결제 확대", {"카카오"})
    assert "포진" not in K.tokens("대상포진 백신 승인", {"대상"})
    assert "SK하이닉스" not in K.tokens("SK하이닉스가 HBM 공급", {"SK하이닉스"})
    assert K.mentions("SK하이닉스가 강세", "SK하이닉스") and not K.mentions("SK하이닉스 강세", "SK")
    assert not K.mentions("대상포진 백신", "대상")

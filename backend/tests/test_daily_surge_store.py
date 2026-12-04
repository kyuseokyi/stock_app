"""급등락 집계 실행·저장 — 일봉 미확정 건너뜀, 공시·테마 실패 격리, 날짜 단위 교체(멱등), 메모 보존 (sqlite)."""
from __future__ import annotations

from datetime import date

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import sessionmaker

import shared.daily_surge_models  # noqa: F401 — 표 등록
from shared.daily_surge_models import DailySurgeNote, DailySurgeStock, DailySurgeThemeGroup
from shared.models import Base
from apps.collector.daily_surge import repository as repo
from apps.collector.daily_surge.run import Deps, run_day

T = date(2026, 11, 26)
P = date(2026, 11, 25)


@pytest.fixture
def session_factory():
    engine = sa.create_engine("sqlite://")
    Base.metadata.create_all(engine)
    yield sessionmaker(engine, expire_on_commit=False)
    engine.dispose()


def _universe(n_filler: int = 0):
    """A·B 화장품 급등, C 급락, D 보합 대금 큼 + 채움 종목 n개."""
    today = {"A": (120.0, 100), "B": (115.0, 100), "C": (80.0, 100), "D": (101.0, 100_000)}
    prev = {"A": (100.0, 10), "B": (100.0, 10), "C": (100.0, 10), "D": (100.0, 10)}
    for i in range(n_filler):
        t = f"F{i:04d}"
        today[t] = (100.0, 1)
        prev[t] = (100.0, 1)
    return today, prev


def _deps(store_calls, *, today, prev, themes=None, theme_error=None, dart=None, dart_error=(), last=None):
    def _themes():
        if theme_error:
            raise theme_error
        return themes if themes is not None else {1: ("화장품", ["A", "B"])}, "kiwoom"

    def _dart(ticker, bgn, end):
        if ticker in dart_error:
            raise RuntimeError("dart down")
        return (dart or {}).get(ticker, [])

    return Deps(
        latest_date=lambda: T,
        prev_date=lambda d: P,
        load_day=lambda d: today if d == T else prev,
        load_prev=lambda d: last if last is not None else {t: (c, v, P) for t, (c, v) in prev.items()},
        profiles=lambda: {t: ("KOSDAQ", True) for t in today},
        sectors=lambda: {"A": "화학", "C": "제약"},
        names=lambda tickers: {t: f"이름{t}" for t in tickers},
        themes=_themes,
        dart=_dart,
        store=lambda d, stocks, groups, source: store_calls.append((d, stocks, groups, source)) or len(stocks),
    )


def test_skips_when_partial_load_vs_prev_day():
    """기준일 1,200종목이 들어왔지만 직전 거래일(2,000종목)의 90% 미만 → 부분 적재로 보고 건너뜀."""
    today, prev = _universe(n_filler=1196)
    prev.update({f"P{i:04d}": (100.0, 1) for i in range(800)})
    calls: list = []
    out = run_day(T, _deps(calls, today=today, prev=prev), min_rows=1000)
    assert out["skipped"].startswith("일봉 미확정") and calls == []


def test_skips_when_prev_day_thin():
    today, prev = _universe(n_filler=20)
    last = {t: (c, v, date(2026, 11, 20)) for t, (c, v) in prev.items()}  # 직전 거래일(P) 행이 없음
    calls: list = []
    out = run_day(T, _deps(calls, today=today, prev=prev, last=last), min_rows=10)
    assert out["skipped"].startswith("직전 거래일 일봉 부족") and calls == []


def test_uses_each_ticker_last_close_for_resumed_stock():
    """P 에 일봉이 없는(거래정지 후 재개) 종목도 자기 마지막 종가 대비로 들어간다."""
    today, prev = _universe(n_filler=20)
    today["R"] = (130.0, 50)
    last = {t: (c, v, P) for t, (c, v) in prev.items()}
    last["R"] = (100.0, 0, date(2026, 11, 18))
    calls: list = []
    run_day(T, _deps(calls, today=today, prev=prev, last=last), min_rows=10)
    by = {s["ticker"]: s for s in calls[0][1]}
    assert by["R"]["change_rate"] == 30.0 and by["R"]["is_surge"] is True


def test_skips_when_day_not_settled():
    today, prev = _universe()
    calls: list = []
    out = run_day(None, _deps(calls, today=today, prev=prev), min_rows=10)
    assert out["skipped"].startswith("직전 거래일 일봉 부족")  # 4종목뿐 — 직전 거래일부터 부족
    assert calls == []


def test_run_day_builds_rows_groups_and_dart():
    today, prev = _universe(n_filler=20)
    calls: list = []
    dart = {"C": [("20261125", "R1", "주주배정 유상증자 결정")]}
    out = run_day("2026-11-26", _deps(calls, today=today, prev=prev, dart=dart), min_rows=10, top_n=1)
    assert out["date"] == "2026-11-26" and out["theme_source"] == "kiwoom"
    assert (out["surge"], out["plunge"], out["groups"], out["dart_failed"]) == (2, 1, 1, 0)
    (d, stocks, groups, source) = calls[0]
    assert d == T and source == "kiwoom"
    by = {s["ticker"]: s for s in stocks}
    assert set(by) == {"A", "B", "C", "D"}  # 채움 종목은 대상 아님
    assert by["A"]["primary_theme_name"] == "화장품" and by["A"]["name"] == "이름A"
    assert by["C"]["dart_keywords"] == ["#유상증자"] and by["C"]["dart_items"][0]["when"] == "prev"
    assert groups[0]["leader_ticker"] == "A"


def test_dart_and_theme_failures_are_isolated():
    today, prev = _universe(n_filler=20)
    calls: list = []
    out = run_day(T, _deps(calls, today=today, prev=prev, theme_error=RuntimeError("pg"), dart_error=("A",)),
                  min_rows=10)
    assert out["dart_failed"] == 1 and out["theme_error"]
    (_d, stocks, groups, source) = calls[0]
    assert groups == [] and source == "none"
    assert {s["ticker"]: s["dart_items"] for s in stocks}["A"] is None  # 실패 = 이전 공시 유지 표시


def test_dart_none_means_no_key():
    today, prev = _universe(n_filler=20)
    calls: list = []
    deps = _deps(calls, today=today, prev=prev)
    deps.dart = None
    out = run_day(T, deps, min_rows=10)
    assert out["dart"] == "키 없음"


def test_replace_day_is_idempotent_and_keeps_notes(session_factory):
    today, prev = _universe(n_filler=20)
    calls: list = []
    run_day(T, _deps(calls, today=today, prev=prev), min_rows=10)
    _d, stocks, groups, source = calls[0]
    with session_factory() as s:
        s.add(DailySurgeNote(trade_date=T, scope="theme", target="1", note="한한령 해제 기대"))
        s.add(DailySurgeStock(trade_date=P, ticker="OLD", name="옛", market="KOSPI", close=1, prev_close=1,
                              change_price=0, change_rate=0, volume=1, trading_value=1))
        s.commit()
    for _ in range(2):
        with session_factory() as s:
            repo.replace_day(s, T, stocks, groups, source)
    with session_factory() as s:
        assert s.scalar(sa.select(sa.func.count()).select_from(DailySurgeStock).where(
            DailySurgeStock.trade_date == T)) == len(stocks)
        assert s.scalar(sa.select(sa.func.count()).select_from(DailySurgeThemeGroup)) == len(groups) == 1
        assert s.scalar(sa.select(sa.func.count()).select_from(DailySurgeNote)) == 1
        assert s.get(DailySurgeStock, (P, "OLD")) is not None
        g = s.scalars(sa.select(DailySurgeThemeGroup)).one()
        assert (g.theme_source, g.members) == ("kiwoom", ["A", "B"])


def test_dart_failure_keeps_previous_disclosures(session_factory):
    today, prev = _universe(n_filler=20)
    calls: list = []
    good = {"C": [("20261125", "R1", "주주배정 유상증자 결정")]}
    run_day(T, _deps(calls, today=today, prev=prev, dart=good), min_rows=10, top_n=1)
    run_day(T, _deps(calls, today=today, prev=prev, dart_error=("C",)), min_rows=10, top_n=1)
    with session_factory() as s:
        for _d, stocks, groups, source in calls:
            repo.replace_day(s, T, stocks, groups, source)
        c = s.get(DailySurgeStock, (T, "C"))
        assert c.dart_keywords == ["#유상증자"] and c.dart_items[0]["rcept_no"] == "R1"


def test_dart_stops_after_consecutive_failures():
    today, prev = _universe(n_filler=20)
    calls: list = []
    tried: list = []

    def boom(ticker, bgn, end):
        tried.append(ticker)
        raise RuntimeError("down")

    deps = _deps(calls, today=today, prev=prev)
    deps.dart = boom
    out = run_day(T, deps, min_rows=10)
    assert len(tried) == 5 and out["dart_failed"] == out["saved"]


def test_skips_when_profiles_empty():
    """DB 재생성 직후처럼 종목 프로필이 비면 '0개 저장' 대신 이유를 남기고 건너뜀(2026-11-26 개발 서버)."""
    today, prev = _universe(n_filler=20)
    calls: list = []
    deps = _deps(calls, today=today, prev=prev)
    deps.profiles = lambda: {}
    out = run_day(T, deps, min_rows=10)
    assert out["skipped"].startswith("종목 프로필 없음") and calls == []


def test_sector_and_theme_list_saved(session_factory):
    today, prev = _universe(n_filler=20)
    calls: list = []
    run_day(T, _deps(calls, today=today, prev=prev, themes={1: ("화장품", ["A", "B"]), 2: ("제약", ["C", "X"])}),
            min_rows=10)
    _d, stocks, groups, source = calls[0]
    with session_factory() as s:
        repo.replace_day(s, T, stocks, groups, source)
        a, c = s.get(DailySurgeStock, (T, "A")), s.get(DailySurgeStock, (T, "C"))
        assert a.sector_name == "화학" and a.themes[0]["name"] == "화장품" and a.themes[0]["moved"] == 2
        assert c.primary_theme_id is None and [t["name"] for t in c.themes] == ["제약"]  # 묶음 없어도 소속 테마
        assert s.scalars(sa.select(DailySurgeThemeGroup)).one().theme_size == 2



def test_kis_fallback_fills_stocks_without_kiwoom_theme():
    today, prev = _universe(n_filler=20)
    calls: list = []
    deps = _deps(calls, today=today, prev=prev, themes={1: ("화장품", ["A", "B"])})
    deps.fallback_themes = lambda: {9: ("제약(KIS)", ["C", "D"])}
    out = run_day(T, deps, min_rows=10)
    assert out["theme_fallback"] >= 1
    by = {s["ticker"]: s for s in calls[0][1]}
    assert by["A"]["themes"][0]["source"] == "kiwoom"
    assert [(t["name"], t["source"]) for t in by["C"]["themes"]] == [("제약(KIS)", "kis")]


# ---------------------------------------------------------------- 원인 키워드(2026-12-04)
def _kw(rows_by_ticker):
    """deps.keywords 가짜 — {ticker: reason dict 또는 None(채우지 않음)}."""
    def fill(p, t, picked):
        for r in picked:
            x = rows_by_ticker.get(r["ticker"])
            if x is not None:
                r.update(x)
        return {"targets": len(picked)}
    return fill


def test_reason_saved_kept_on_failure_and_empty_when_new(session_factory):
    today, prev = _universe(n_filler=20)
    calls: list = []
    first = {"A": {"reason_keywords": ["양자내성암호"], "reason_summary": "요약", "reason_us_linked": True,
                   "reason_meta": {"mode": "hybrid", "first_source": None, "us_note": "PANW"}}}
    d1 = _deps(calls, today=today, prev=prev)
    d1.keywords = _kw(first)
    out1 = run_day(T, d1, min_rows=10, top_n=1)
    assert out1["keywords"] == {"targets": len(calls[0][1])}
    d2 = _deps(calls, today=today, prev=prev)
    d2.keywords = _kw({})  # 이번엔 아무 종목도 못 채움(실패·대상 아님)
    run_day(T, d2, min_rows=10, top_n=1)
    with session_factory() as s:
        repo.replace_day(s, T, *calls[0][1:])
        a = s.get(DailySurgeStock, (T, "A"))
        assert a.reason_keywords == ["양자내성암호"] and a.reason_us_linked is True
        repo.replace_day(s, T, *calls[1][1:])
        s.expire_all()
        a = s.get(DailySurgeStock, (T, "A"))
        assert a.reason_keywords == ["양자내성암호"] and a.reason_summary == "요약"
        assert a.reason_meta["us_note"] == "PANW"
        b = s.get(DailySurgeStock, (T, "B"))
        assert b.reason_keywords == [] and b.reason_summary is None and b.reason_us_linked is False
        assert b.reason_meta is None


def test_reason_overwritten_with_new_value(session_factory):
    today, prev = _universe(n_filler=20)
    calls: list = []
    for kws in (["가"], ["나다"]):
        d = _deps(calls, today=today, prev=prev)
        d.keywords = _kw({"A": {"reason_keywords": kws, "reason_summary": None, "reason_us_linked": False,
                                "reason_meta": {"mode": "rule", "first_source": None, "us_note": None}}})
        run_day(T, d, min_rows=10, top_n=1)
    with session_factory() as s:
        for _d, stocks, groups, source in calls:
            repo.replace_day(s, T, stocks, groups, source)
        s.expire_all()
        assert s.get(DailySurgeStock, (T, "A")).reason_keywords == ["나다"]


def test_keyword_failure_is_isolated():
    today, prev = _universe(n_filler=20)
    calls: list = []
    d = _deps(calls, today=today, prev=prev)

    def boom(p, t, picked):
        raise RuntimeError("rss down")

    d.keywords = boom
    out = run_day(T, d, min_rows=10, top_n=1)
    assert "rss down" in out["keywords_error"] and out["saved"] == len(calls[0][1])

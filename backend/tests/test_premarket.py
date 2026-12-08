"""장전(NXT 프리마켓) 변동 종목 — 시세 파싱·출처 고르기·문턱 거르기·실행 흐름·저장(이전 키워드 유지)·기사 창.

KIS·RSS·Gemini 는 부르지 않는다(가짜 클라이언트·가짜 출처). 저장은 sqlite.
"""
from __future__ import annotations

from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import sessionmaker

import shared.daily_surge_models  # noqa: F401 — 표 등록
from apps.collector.daily_surge import keywords as K
from apps.collector.daily_surge.rss_fetcher import Article
from apps.collector.premarket import repository as repo
from apps.collector.premarket import sources as S
from apps.collector.premarket.run import Deps, qualified, run_premarket, select_rows
from shared.daily_surge_models import PremarketMover
from shared.models import Base

KST = ZoneInfo("Asia/Seoul")
T = date(2026, 12, 7)
P = date(2026, 12, 4)


def Q(t, rate, value, price=1000.0, vol=100):  # noqa: N802 — 짧은 생성 도우미
    return S.Quote(ticker=t, name=f"종목{t}", price=price, prev_close=price / (1 + rate / 100),
                   change_rate=rate, volume=vol, trading_value=value)


# ---------------------------------------------------------------- 파싱
def test_parse_rank_rows_value_and_prev_close():
    rows = [
        {"mksc_shrn_iscd": "000001", "hts_kor_isnm": "가", "stck_prpr": "1,100", "prdy_vrss": "100",
         "prdy_ctrt": "10.00", "acml_vol": "50", "acml_tr_pbmn": "55000"},
        # 등락률 순위 응답: 종목코드 필드 이름이 다르고 거래대금이 없다 → 현재가 × 거래량. 대비 부호는 등락률을 따른다
        {"stck_shrn_iscd": "000002", "hts_kor_isnm": "나", "stck_prpr": "900", "prdy_vrss": "100",
         "prdy_ctrt": "-10.00", "acml_vol": "10"},
        {"stck_shrn_iscd": "000003", "stck_prpr": "1000", "prdy_ctrt": "1", "acml_vol": "0"},  # 거래 없음
        {"stck_shrn_iscd": "", "stck_prpr": "1000", "prdy_ctrt": "1", "acml_vol": "5"},  # 코드 없음
        {"stck_shrn_iscd": "000004", "stck_prpr": "x", "prdy_ctrt": "1", "acml_vol": "5"},  # 숫자 아님
    ]
    got = S.parse_rank_rows(rows)
    assert [q.ticker for q in got] == ["000001", "000002"]
    assert got[0].trading_value == 55000 and got[0].prev_close == 1000
    assert got[1].trading_value == 9000 and got[1].prev_close == 1000


def test_parse_multi_rows_drops_no_trade_and_uses_prev_close_field():
    rows = [
        {"inter_shrn_iscd": "000001", "inter_kor_isnm": "가", "inter2_prpr": "1050", "inter2_prdy_clpr": "1000",
         "prdy_ctrt": "5.00", "acml_vol": "20", "acml_tr_pbmn": "21000"},
        {"inter_shrn_iscd": "293490", "inter2_prpr": "0", "prdy_ctrt": "0", "acml_vol": "0"},  # NXT 미상장
    ]
    got = S.parse_multi_rows(rows)
    assert len(got) == 1 and got[0].prev_close == 1000 and got[0].trading_value == 21000


def test_merge_keeps_larger_trading_value():
    a = Q("A", 5, 100)
    b = Q("A", 5, 900)
    assert S._merge([a], [b]) == [b]


# ---------------------------------------------------------------- 출처
class FakeClient:
    def __init__(self, *, rank_rows=None, fluct_rows=None, multi=None, fail_multi=0):
        self.cfg = type("Cfg", (), {"base_url": "https://kis.test"})()
        self.rank_rows, self.fluct_rows = rank_rows or [], fluct_rows or []
        self.multi, self.fail_multi = multi or {}, fail_multi
        self.calls: list[tuple] = []

    def _request_with_retry(self, method, url, tr_id, params):
        self.calls.append((tr_id, params))
        if tr_id == S.TR_VOLUME_RANK:
            assert params["FID_COND_MRKT_DIV_CODE"] == "NX" and params["FID_BLNG_CLS_CODE"] == "3"
            return {"output": self.rank_rows}
        assert tr_id == S.TR_MULTI_PRICE
        if self.fail_multi:
            self.fail_multi -= 1
            raise RuntimeError("boom")
        codes = [v for k, v in params.items() if k.startswith("FID_INPUT_ISCD_")]
        assert len(codes) <= S.MULTI_BATCH
        assert all(v == "NX" for k, v in params.items() if k.startswith("FID_COND_MRKT_DIV_CODE_"))
        return {"output": [self.multi[c] for c in codes if c in self.multi]}

    def get_fluctuation_ranking(self, *, descending, market_code):
        assert market_code == "NX"
        self.calls.append(("fluct", descending))
        return self.fluct_rows


def _multi_row(code, rate=5.0, vol=10):
    return {"inter_shrn_iscd": code, "inter2_prpr": "1000", "inter2_prdy_clpr": "950", "prdy_ctrt": str(rate),
            "acml_vol": str(vol), "acml_tr_pbmn": str(1000 * vol)}


def test_rank_source_survives_one_failure():
    c = FakeClient(rank_rows=[{"mksc_shrn_iscd": "000001", "stck_prpr": "1000", "prdy_ctrt": "5", "acml_vol": "10"}])

    def broken(**_kw):
        raise RuntimeError("fluct down")

    c.get_fluctuation_ranking = broken
    assert [q.ticker for q in S.rank_source(c)()] == ["000001"]


def test_multi_source_batches_by_30():
    codes = [f"{i:06d}" for i in range(65)]
    c = FakeClient(multi={code: _multi_row(code) for code in codes[:3]})
    got = S.multi_source(c, lambda: codes)()
    assert [q.ticker for q in got] == codes[:3]
    assert len([x for x in c.calls if x[0] == S.TR_MULTI_PRICE]) == 3  # 30 + 30 + 5


def test_multi_source_stops_after_consecutive_failures_and_raises():
    codes = [f"{i:06d}" for i in range(30 * 10)]
    c = FakeClient(fail_multi=100)
    with pytest.raises(S.IncompleteQuotes, match="10/10"):
        S.multi_source(c, lambda: codes, pause=lambda _s: None)()
    assert len(c.calls) == S.MULTI_MAX_FAIL * S.MULTI_TRIES


def test_multi_source_retries_a_batch_once():
    codes = [f"{i:06d}" for i in range(3)]
    c = FakeClient(multi={code: _multi_row(code) for code in codes}, fail_multi=1)
    got = S.multi_source(c, lambda: codes, pause=lambda _s: None)()  # NX 장전 — 대체 시장코드 없음
    assert len(got) == 3 and len(c.calls) == 2


def test_multi_source_partial_failure_raises():
    codes = [f"{i:06d}" for i in range(60)]
    c = FakeClient(multi={code: _multi_row(code) for code in codes})
    real = c._request_with_retry

    def flaky(method, url, tr_id, params):
        if params.get("FID_INPUT_ISCD_1") == codes[30]:  # 두 번째 묶음만 계속 실패
            c.calls.append((tr_id, params))
            raise RuntimeError("rt_cd=1")
        return real(method, url, tr_id, params)

    c._request_with_retry = flaky
    with pytest.raises(S.IncompleteQuotes, match="1/2"):
        S.multi_source(c, lambda: codes, pause=lambda _s: None)()


@pytest.mark.parametrize("mode,multi,expect,calls", [
    ("auto", [Q("A", 5, 1)], "multi", ["multi"]),  # 기본: 직접 정렬
    ("auto", [], "rank", ["multi", "rank"]),  # 멀티종목이 비면 순위 API 로
    ("multi", [], "multi", ["multi"]),
    ("rank", [Q("A", 5, 1)], "rank", ["rank"]),
])
def test_choose(mode, multi, expect, calls):
    seen = []

    def r():
        seen.append("rank")
        return [Q("B", 5, 1)]

    def m():
        seen.append("multi")
        return multi

    _quotes, used = S.choose(mode, r, m)
    assert used == expect and seen == calls


# ---------------------------------------------------------------- 거르기
PROFILES = {"A": ("KOSPI", True), "B": ("KOSDAQ", True), "C": ("KOSPI", True), "E": ("KOSPI", False),
            "S": ("KOSPI", True)}


def test_select_rows_thresholds_common_and_order():
    quotes = [Q("A", 5, 9e8), Q("B", -4, 2e9), Q("C", 2.9, 9e9),  # C: 등락 부족
              Q("E", 10, 9e9),  # ETF 등 보통주 아님
              Q("S", 10, 4e8),  # 거래대금 부족
              Q("X", 10, 9e9)]  # 프로필 없음
    rows = select_rows(quotes, PROFILES, min_value=5e8, min_move=3, limit=50, top_n=1)
    assert [r["ticker"] for r in rows] == ["B", "A"]
    assert rows[0]["is_down"] and rows[0]["is_plunge"] and not rows[0]["is_up"]
    assert rows[0]["is_top_value"] and not rows[1]["is_top_value"]
    assert rows[0]["market"] == "KOSDAQ"


def test_select_rows_limit():
    profiles = {f"T{i}": ("KOSPI", True) for i in range(10)}
    quotes = [Q(f"T{i}", 5, 1e9 + i) for i in range(10)]
    rows = select_rows(quotes, profiles, min_value=0, min_move=0, limit=3)
    assert [r["ticker"] for r in rows] == ["T9", "T8", "T7"]
    # 상한 전 통과 수 — 실행 통계 qualified(상한에 걸렸는지 판단)
    assert len(qualified(quotes, profiles, min_value=0, min_move=0)) == 10


# ---------------------------------------------------------------- 실행 흐름
def _deps(stored, *, quotes=None, source="rank", keywords=None, dart=None, prev=P):
    return Deps(
        today=lambda: T, prev_date=lambda _t: prev,
        quotes=lambda: (quotes if quotes is not None else [Q("A", 5, 9e8), Q("B", -4, 2e9)], source),
        profiles=lambda: PROFILES, sectors=lambda: {"A": "화학"}, dart=dart,
        store=lambda d, rows, src, at: stored.append((d, rows, src, at)) or len(rows),
        now=lambda: datetime(2026, 12, 7, 8, 32, tzinfo=KST), keywords=keywords,
    )


def test_run_premarket_happy_path():
    stored, seen = [], {}

    def kw(p, t, rows):
        seen.update(p=p, t=t, n=len(rows))
        rows[0]["reason_keywords"] = ["실적"]
        return {"targets": len(rows)}

    def dart(ticker, bgn, end):
        assert (bgn, end) == (P, T)
        return [("20261207", "1", "단일판매ㆍ공급계약체결")] if ticker == "A" else []

    out = run_premarket(_deps(stored, keywords=kw, dart=dart), min_value=5e8, min_move=3, limit=50)
    assert out["saved"] == 2 and out["up"] == 1 and out["down"] == 1 and out["source"] == "rank"
    assert seen == {"p": P, "t": T, "n": 2}
    (_d, rows, src, _at), = stored
    a = next(r for r in rows if r["ticker"] == "A")
    assert a["sector_name"] == "화학" and a["dart_items"] and src == "rank"


def test_run_premarket_skips_without_quotes_or_prev():
    stored = []
    assert "skipped" in run_premarket(_deps(stored, quotes=[]), min_value=0, min_move=0, limit=5)
    assert "skipped" in run_premarket(_deps(stored, prev=None), min_value=0, min_move=0, limit=5)
    out = run_premarket(_deps(stored), min_value=1e12, min_move=0, limit=5)
    assert out["skipped"] == "문턱을 넘은 종목 없음" and out["picked"] == 0
    assert stored == []


def test_run_premarket_keyword_failure_still_saves():
    stored = []

    def kw(*_a):
        raise RuntimeError("rss down")

    out = run_premarket(_deps(stored, keywords=kw), min_value=0, min_move=0, limit=5)
    assert out["saved"] == 2 and "keywords_error" in out and out["dart"] == "키 없음"


def test_run_premarket_dart_failure_isolated():
    stored = []

    def dart(ticker, *_a):
        raise RuntimeError("dart down")

    out = run_premarket(_deps(stored, dart=dart), min_value=0, min_move=0, limit=5)
    assert out["saved"] == 2 and out["dart_failed"] == 2
    (_d, rows, _src, _at), = stored
    assert all(r["dart_items"] is None for r in rows)  # 저장 때 이전 공시 유지 표시


def test_run_premarket_incomplete_quotes_skips_store():
    stored = []

    def quotes():
        raise S.IncompleteQuotes("멀티종목 조회 3/85 묶음 실패")

    deps = _deps(stored)
    deps.quotes = quotes
    out = run_premarket(deps, min_value=0, min_move=0, limit=5)
    assert "일부 실패" in out["skipped"] and stored == []


# ---------------------------------------------------------------- 저장
@pytest.fixture
def session_factory():
    engine = sa.create_engine("sqlite://")
    Base.metadata.create_all(engine)
    yield sessionmaker(engine, expire_on_commit=False)
    engine.dispose()


def _row(t, **kw):
    base = {"ticker": t, "name": t, "market": "KOSPI", "price": 1000.0, "prev_close": 950.0, "change_rate": 5.26,
            "volume": 10, "trading_value": 1e9, "is_up": True, "is_down": False, "is_top_value": True,
            "sector_name": None, "dart_items": [], "dart_keywords": []}
    base.update(kw)
    return base


def test_replace_day_replaces_and_keeps_previous_keywords(session_factory):
    at = datetime(2026, 12, 7, 8, 32, tzinfo=KST)
    with session_factory() as s:
        repo.replace_day(s, T, [_row("A", reason_keywords=["실적"], reason_summary="요약"), _row("B")], "rank", at)
    with session_factory() as s:
        n = repo.replace_day(s, T, [_row("A"), _row("C", reason_keywords=["수주"])], "multi", at)
    assert n == 2
    with session_factory() as s:
        got = {m.ticker: m for m in s.scalars(sa.select(PremarketMover))}
    assert set(got) == {"A", "C"}  # B 는 사라진다(날짜 단위 교체)
    assert got["A"].reason_keywords == ["실적"] and got["A"].reason_summary == "요약"  # 이전 키워드 유지
    assert got["C"].reason_keywords == ["수주"] and got["C"].source == "multi"


def test_replace_day_keeps_previous_dart_when_lookup_failed(session_factory):
    at = datetime(2026, 12, 7, 8, 32, tzinfo=KST)
    item = {"rcept_no": "R1", "rcept_dt": "20261207", "title": "공급계약", "when": "same", "url": "https://dart.fss.or.kr/x"}
    with session_factory() as s:
        repo.replace_day(s, T, [_row("A", dart_items=[item], dart_keywords=["#공급계약"])], "multi", at)
    with session_factory() as s:
        repo.replace_day(s, T, [_row("A", dart_items=None, dart_keywords=None), _row("N", dart_items=None)], "multi", at)
    with session_factory() as s:
        got = {m.ticker: m for m in s.scalars(sa.select(PremarketMover))}
    assert got["A"].dart_items == [item] and got["A"].dart_keywords == ["#공급계약"]
    assert got["N"].dart_items == [] and got["N"].dart_keywords == []


# ---------------------------------------------------------------- 기사 창
def _art(h, m, d=T):
    return Article(press="x", published=datetime(d.year, d.month, d.day, h, m, tzinfo=KST), title="t", url="")


def test_in_window_until_default_unchanged_and_premarket():
    assert K.in_window(_art(19, 59), P, T)  # 장 마감 기본(20:00) 그대로
    assert not K.in_window(_art(8, 31), P, T, until=time(8, 30))
    assert K.in_window(_art(8, 29), P, T, until=time(8, 30))
    assert K.in_window(_art(15, 31, P), P, T, until=time(8, 30))
    assert not K.in_window(_art(15, 29, P), P, T, until=time(8, 30))


# ---------------------------------------------------------------- 작업
def test_task_skips_when_switch_off_holiday_or_outside_window(monkeypatch):
    from apps.collector.tasks import premarket as task

    def at(d, h, m):
        monkeypatch.setattr(task, "_now_kst", lambda: datetime(d.year, d.month, d.day, h, m, tzinfo=KST))

    at(T, 8, 32)
    monkeypatch.setenv("PREMARKET_ENABLED", "false")
    assert "스위치" in task.analyze_premarket.run(scheduled=True)["skipped"]
    monkeypatch.setenv("PREMARKET_ENABLED", "true")
    at(date(2026, 12, 6), 8, 32)  # 일요일
    assert "휴장일" in task.analyze_premarket.run(scheduled=True)["skipped"]
    at(T, 10, 0)  # 정규장 — NX 누적값이 프리마켓 값이 아니다(수동 실행도 막는다)
    assert "장전 시간 아님" in task.analyze_premarket.run(scheduled=False)["skipped"]
    at(T, 7, 59)
    assert "장전 시간 아님" in task.analyze_premarket.run(scheduled=True)["skipped"]


def test_premarket_modules_do_not_import_naver():
    import ast
    import pathlib

    root = pathlib.Path(__file__).resolve().parents[1] / "apps" / "collector"
    for path in [root / "premarket" / "sources.py", root / "premarket" / "run.py",
                 root / "premarket" / "repository.py", root / "tasks" / "premarket.py"]:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        names = [a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names]
        names += [n.module or "" for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)]
        assert not any("naver" in x for x in names), path



# ---------------------------------------------------------------- 15시 종가매매(close_bet)
def test_multi_source_falls_back_to_j_for_tickers_without_un_trades():
    codes = ["000001", "293490"]

    class UnJ(FakeClient):
        def _request_with_retry(self, method, url, tr_id, params):
            self.calls.append((tr_id, params))
            mkt = params["FID_COND_MRKT_DIV_CODE_1"]
            got = [v for k, v in params.items() if k.startswith("FID_INPUT_ISCD_")]
            rows = []
            for c in got:
                if mkt == "UN" and c == "000001" or mkt == "J" and c == "293490":
                    rows.append(_multi_row(c))
                else:
                    rows.append({"inter_shrn_iscd": c, "inter2_prpr": "0", "prdy_ctrt": "0", "acml_vol": "0"})
            return {"output": rows}

    c = UnJ()
    got = S.multi_source(c, lambda: codes, pause=lambda _s: None, market="UN", fallback="J")()
    assert sorted(q.ticker for q in got) == codes
    second = c.calls[1][1]
    assert second["FID_COND_MRKT_DIV_CODE_1"] == "J" and second["FID_INPUT_ISCD_1"] == "293490"
    assert "FID_INPUT_ISCD_2" not in second  # UN 에서 거래가 있던 종목은 다시 묻지 않는다


def test_select_rows_up_only():
    quotes = [Q("A", 5, 9e9), Q("B", -6, 9e9), Q("C", 3.9, 9e9)]
    rows = select_rows(quotes, {"A": ("KOSPI", True), "B": ("KOSPI", True), "C": ("KOSPI", True)},
                       min_value=0, min_move=4, limit=50, up_only=True)
    assert [r["ticker"] for r in rows] == ["A"]


def test_run_attaches_themes_groups_and_leader():
    stored = []
    deps = _deps(stored, quotes=[Q("A", 12, 5e10), Q("B", 8, 9e10), Q("C", 6, 3e10)])
    deps.profiles = lambda: {t: ("KOSDAQ", True) for t in "ABC"}
    deps.themes = lambda: ({7: ("로봇", ["A", "B", "Z"]), 9: ("전력", ["C"])}, "kiwoom")
    deps.fallback_themes = lambda: {}
    out = run_premarket(deps, min_value=0, min_move=4, limit=50, up_only=True)
    (_d, rows, _src, _at), = stored
    by = {r["ticker"]: r for r in rows}
    assert out["groups"] == 1 and out["theme_source"] == "kiwoom"
    assert by["B"]["primary_theme_name"] == "로봇" and by["B"]["is_theme_leader"]  # 대금 큰 B 가 대장
    assert by["A"]["primary_theme_name"] == "로봇" and not by["A"]["is_theme_leader"]
    assert by["C"]["primary_theme_id"] is None and by["C"]["themes"][0]["name"] == "전력"


def test_run_theme_failure_still_saves():
    stored = []
    deps = _deps(stored)

    def boom():
        raise RuntimeError("pg down")

    deps.themes = boom
    out = run_premarket(deps, min_value=0, min_move=0, limit=5)
    assert out["saved"] == 2 and "theme_error" in out
    assert all(r["themes"] == [] for r in stored[0][1])


def test_replace_day_sessions_do_not_touch_each_other(session_factory):
    at = datetime(2026, 12, 7, 15, 0, tzinfo=KST)
    with session_factory() as s:
        repo.replace_day(s, T, [_row("A")], "multi", at)  # 기본 pre
        repo.replace_day(s, T, [_row("B", themes=[{"id": 7, "name": "로봇"}], primary_theme_name="로봇",
                                      is_theme_leader=True)], "multi", at, "close_bet")
        repo.replace_day(s, T, [_row("C")], "multi", at, "close_bet")  # 15시 다시 → 15시만 교체
    with session_factory() as s:
        got = {(m.session, m.ticker): m for m in s.scalars(sa.select(PremarketMover))}
    assert set(got) == {("pre", "A"), ("close_bet", "C")}


def test_close_bet_task_window(monkeypatch):
    from apps.collector.tasks import premarket as task

    def at(h, m):
        monkeypatch.setattr(task, "_now_kst", lambda: datetime(2026, 12, 7, h, m, tzinfo=KST))

    monkeypatch.setenv("CLOSE_BET_ENABLED", "true")
    at(8, 32)
    assert "시간 아님" in task.analyze_close_bet.run(scheduled=True)["skipped"]
    at(15, 25)  # 종가 단일가 중 — 막는다
    assert "시간 아님" in task.analyze_close_bet.run(scheduled=True)["skipped"]
    monkeypatch.setenv("CLOSE_BET_ENABLED", "false")
    at(15, 0)
    assert "스위치" in task.analyze_close_bet.run(scheduled=True)["skipped"]
    assert task.CLOSE_BET.market == "UN" and task.CLOSE_BET.fallback == "J" and task.CLOSE_BET.up_only
    assert task.lock_key("2026-12-07") == "lock:premarket:2026-12-07"  # 장전 잠금 키는 예전 그대로
    assert task.lock_key("2026-12-07", "close_bet") == "lock:premarket:close_bet:2026-12-07"



def test_multi_source_un_batch_rejected_falls_back_to_j_for_the_batch():
    codes = ["000001", "293490"]

    class Reject(FakeClient):
        def _request_with_retry(self, method, url, tr_id, params):
            self.calls.append((tr_id, params))
            if params["FID_COND_MRKT_DIV_CODE_1"] == "UN":
                raise RuntimeError("rt_cd=1 NXT 미상장 포함")
            return {"output": [_multi_row(v) for k, v in params.items() if k.startswith("FID_INPUT_ISCD_")]}

    c = Reject()
    got = S.multi_source(c, lambda: codes, pause=lambda _s: None, market="UN", fallback="J")()
    assert sorted(q.ticker for q in got) == codes
    assert [p["FID_COND_MRKT_DIV_CODE_1"] for _t, p in c.calls] == ["UN", "UN", "J"]


def test_close_bet_retry_skips_when_already_stored(monkeypatch):
    from apps.collector.tasks import premarket as task

    monkeypatch.setenv("CLOSE_BET_ENABLED", "true")
    monkeypatch.setattr(task, "_now_kst", lambda: datetime(2026, 12, 7, 15, 8, tzinfo=KST))
    monkeypatch.setattr(task, "_stored_today", lambda kind, d: 40)
    assert "이미 집계됨" in task.analyze_close_bet.run(scheduled=True, only_if_missing=True)["skipped"]


def test_run_messages_use_session_label():
    stored = []
    deps = _deps(stored, quotes=[])
    assert run_premarket(deps, min_value=0, min_move=0, limit=5, label="15시 종가매매")["skipped"].startswith("15시")


def test_close_bet_saves_all_but_keywords_top_only(monkeypatch):
    """15시: 저장 상한 200(문턱 통과 거의 전부 — 동반 묶음 누락 없게), 원인 키워드는 거래대금 상위 80만."""
    from apps.collector.premarket.run import keyword_targets
    from apps.collector.tasks import premarket as task

    for k in ("CLOSE_BET_MAX", "CLOSE_BET_KEYWORD_MAX", "PREMARKET_MAX"):
        monkeypatch.delenv(k, raising=False)
    assert task.CLOSE_BET.max_rows() == 200 and task.CLOSE_BET.keyword_max() == 80
    assert task.PRE.keyword_max() == task.PRE.max_rows() == 50  # 장전은 전부 대상(예전 그대로)
    monkeypatch.setenv("CLOSE_BET_KEYWORD_MAX", "2")
    assert task.CLOSE_BET.keyword_max() == 2
    rows = [{"ticker": t} for t in ("A", "B", "C")]  # 이미 거래대금 큰 순
    assert [r["ticker"] for r in keyword_targets(rows, 2)] == ["A", "B"]
    assert [r["ticker"] for r in keyword_targets(rows)] == ["A", "B", "C"]

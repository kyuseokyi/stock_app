"""관리자 데이터 현황 — 데이터별 상태 판정(기준 거래일 비교·주기별 기준), 종목 수 감소 경고, 조회 실패 격리, 설정 값 비노출."""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import fakeredis
import pytest

from apps.stock_api.services import data_status as ds
from shared import pipeline_record
from shared.clickhouse_schema import CLICKHOUSE_DB as DB

D = date(2026, 10, 16)  # 금요일 = 기준 거래일
SECRET = "fred-secret-value"
ECOS_SECRET = "ecos-secret-value"
KOFIA_SECRET = "kofia-secret-value"
# 일별(원/달러·기준금리·국고채)은 기준일 그대로, 월별은 그달 1일 저장 + 발표 시차(경상수지는 두 달 늦게)
ECOS_ROWS = [["ECOS:USDKRW", D], ["ECOS:BASE_RATE", D], ["ECOS:KTB3Y", D], ["ECOS:KTB10Y", D],
             ["ECOS:CPI", date(2026, 9, 1)], ["ECOS:UNEMP", date(2026, 9, 1)],
             ["ECOS:CURRENT_ACCOUNT", date(2026, 8, 1)]]
KOFIA_ROWS = [["KOFIA:CREDIT_TOTAL", D], ["KOFIA:CREDIT_KOSPI", D], ["KOFIA:CREDIT_KOSDAQ", D],
              ["KOFIA:DEPOSIT", D], ["KOFIA:UNSETTLED", D]]


class _CH:
    """SQL 에 들어 있는 문자열로 결과를 고른다(먼저 맞는 것). 값이 예외면 던진다."""

    def __init__(self, routes):
        self.routes = routes

    def query(self, sql, parameters=None):
        for key, rows in self.routes:
            if key in sql:
                if isinstance(rows, Exception):
                    raise rows
                return SimpleNamespace(result_rows=rows)
        return SimpleNamespace(result_rows=[])


def _routes(**over):
    base = {
        "credit_lag": (f"uniqExact(date) FROM {DB}.daily_prices", [[2]]),
        "credit": (f"FROM {DB}.stock_credit_daily", [[D - timedelta(days=4), 2350]]),
        "ref": (f"max(date) FROM {DB}.daily_prices", [[D]]),
        "daily": (f"uniqExact(ticker) FROM {DB}.daily_prices", [[D, 2400], [D - timedelta(days=1), 2500]]),
        "index": (f"FROM {DB}.market_index_daily", [["KR:0001", D], ["KR:1001", D], ["US:SPX", D - timedelta(days=1)]]),
        "investor": (f"FROM {DB}.investor_daily", [[D, 2300]]),
        "fund": (f"FROM {DB}.fundamentals_periodic", [[datetime(2026, 10, 10, 10, 30), 2500]]),
        # FRED·ECOS 가 같은 macro_series 에 있다 — 각 묶음은 자기 시리즈만 골라 본다
        "macro": (f"FROM {DB}.macro_series", [["CPIAUCSL", date(2026, 8, 15)], ["DGS10", D - timedelta(days=1)],
                                               *ECOS_ROWS, *KOFIA_ROWS]),
        "canslim": (f"FROM {DB}.canslim_daily", [[D, 2100]]),
        "groups": (f"FROM {DB}.market_group_daily", [[D, "sector", 40], [D, "theme", 150]]),
    }
    base.update(over)
    return list(base.values())


@pytest.fixture
def env(monkeypatch):
    holder = {"ch": _CH(_routes())}
    fake = fakeredis.FakeRedis(decode_responses=True)
    monkeypatch.setattr(ds, "_ch", lambda: holder["ch"])
    monkeypatch.setattr(ds, "_today", lambda: D)
    monkeypatch.setattr(ds, "index_specs", lambda region: {
        "KR": [SimpleNamespace(code="KR:0001", name="코스피"), SimpleNamespace(code="KR:1001", name="코스닥")],
        "US": [SimpleNamespace(code="US:SPX", name="S&P500")]}[region])
    monkeypatch.setattr(ds.fred, "series_ids", lambda: ["CPIAUCSL", "DGS10"])
    monkeypatch.setattr(ds, "_ipo_stats", lambda today: (datetime(2026, 10, 15, 12, 30, tzinfo=timezone.utc), 4))
    monkeypatch.setattr(ds, "get_sync_redis", lambda: fake)
    monkeypatch.setenv("FRED_API_KEY", SECRET)
    monkeypatch.setenv("ECOS_API_KEY", ECOS_SECRET)
    monkeypatch.setenv("DATA_GO_KR_API_KEY", KOFIA_SECRET)
    monkeypatch.setenv("FUNDAMENTALS_Q_CUMULATIVE", "true")

    def use(**over):
        holder["ch"] = _CH(_routes(**over))

    return SimpleNamespace(use=use, redis=fake)


def _by_key(out):
    return {d["key"]: d for d in out["datasets"]}


def test_all_ok(env):
    pipeline_record.save(env.redis, datetime(2026, 10, 16, 11, 30, tzinfo=timezone.utc),
                         datetime(2026, 10, 16, 12, 0, tzinfo=timezone.utc), [{"name": "daily", "ok": True, "seconds": 1.0, "summary": "{}"}])
    out = ds.build_status()
    got = _by_key(out)
    assert out["ref_date"] == "2026-10-16"
    assert list(got) == ["daily", "indices_kr", "indices_us", "investor", "credit", "fundamentals", "macro",
                         "macro_kr", "kofia_funds", "ipo", "canslim", "market_groups"]
    assert {k: v["status"] for k, v in got.items()} == {
        "daily": "ok", "indices_kr": "ok", "indices_us": "ok", "investor": "ok", "credit": "ok", "fundamentals": "ok",
        "macro": "stale", "macro_kr": "ok", "kofia_funds": "ok", "ipo": "ok", "canslim": "ok",
        "market_groups": "ok"}  # CPIAUCSL 45일 초과
    assert got["daily"]["count"] == 2400 and got["daily"]["unit"] == "종목"
    assert got["market_groups"]["count"] == 190 and "테마 150" in got["market_groups"]["note"]
    assert [i["status"] for i in got["macro"]["items"]] == ["stale", "ok"]
    assert got["macro"]["latest"] == "2026-10-15"  # 같은 테이블의 ECOS 행(10-16)이 섞이지 않는다
    kr = got["macro_kr"]
    assert kr["count"] == 7 and kr["latest"] == "2026-10-16"
    assert [i["code"] for i in kr["items"]][:2] == ["ECOS:USDKRW", "ECOS:BASE_RATE"]
    assert kr["items"][0]["name"] == "원/달러"
    assert got["ipo"]["count"] == 4
    assert got["credit"]["count"] == 2350 and "2거래일" in got["credit"]["note"]
    assert got["kofia_funds"]["count"] == 5 and got["kofia_funds"]["items"][0]["name"] == "신용융자 전체"
    assert out["settings"] == {"fred_key": True, "ecos_key": True, "data_go_kr_key": True, "q_cumulative": "true"}
    assert out["pipeline"]["steps"][0]["name"] == "daily"
    dumped = json.dumps(out, ensure_ascii=False)
    assert SECRET not in dumped and ECOS_SECRET not in dumped and KOFIA_SECRET not in dumped


def test_stale_warn_and_off(env, monkeypatch):
    env.use(daily=(f"uniqExact(ticker) FROM {DB}.daily_prices", [[D, 2000], [D - timedelta(days=1), 2500]]),
            index=(f"FROM {DB}.market_index_daily", [["KR:0001", D], ["KR:1001", D - timedelta(days=1)],
                                                     ["US:SPX", D - timedelta(days=6)]]),
            investor=(f"FROM {DB}.investor_daily", [[D - timedelta(days=1), 2300]]),
            fund=(f"FROM {DB}.fundamentals_periodic", [[datetime(2026, 10, 3, 10, 30), 2500]]))
    monkeypatch.delenv("FRED_API_KEY")
    monkeypatch.delenv("ECOS_API_KEY")
    monkeypatch.delenv("DATA_GO_KR_API_KEY")
    monkeypatch.delenv("FUNDAMENTALS_Q_CUMULATIVE")
    monkeypatch.setattr(ds, "_ipo_stats", lambda today: (None, 0))
    out = ds.build_status()
    got = _by_key(out)
    assert got["macro_kr"]["status"] == "off" and "ECOS_API_KEY" in got["macro_kr"]["note"]
    assert got["kofia_funds"]["status"] == "off" and "DATA_GO_KR_API_KEY" in got["kofia_funds"]["note"]
    assert got["daily"]["status"] == "warn" and "20%" in got["daily"]["note"]
    assert got["indices_kr"]["status"] == "stale"
    assert [i["status"] for i in got["indices_kr"]["items"]] == ["ok", "stale"]
    assert got["indices_us"]["status"] == "stale"  # 기준일보다 4일 넘게 이전
    assert got["investor"]["status"] == "stale"
    assert got["fundamentals"]["status"] == "stale"
    assert got["macro"]["status"] == "off"
    assert got["ipo"]["status"] == "empty"
    assert out["settings"] == {"fred_key": False, "ecos_key": False, "data_go_kr_key": False, "q_cumulative": "unset"}
    assert out["pipeline"] is None


def test_ecos_macro_stale_by_cycle(env):
    """일별은 10일, 월별은 100일(그달 1일 저장 + 발표 시차) 넘으면 늦음. 한 번도 안 받은 지표도 늦음."""
    env.use(macro=(f"FROM {DB}.macro_series", [
        ["ECOS:USDKRW", D], ["ECOS:BASE_RATE", D - timedelta(days=11)], ["ECOS:KTB3Y", D - timedelta(days=10)],
        ["ECOS:KTB10Y", D], ["ECOS:CPI", date(2026, 7, 1)], ["ECOS:CURRENT_ACCOUNT", date(2026, 7, 8)]]))
    kr = _by_key(ds.build_status())["macro_kr"]
    status = {i["code"]: i["status"] for i in kr["items"]}
    assert status == {"ECOS:USDKRW": "ok", "ECOS:BASE_RATE": "stale", "ECOS:KTB3Y": "ok", "ECOS:KTB10Y": "ok",
                      "ECOS:CPI": "stale", "ECOS:UNEMP": "stale", "ECOS:CURRENT_ACCOUNT": "ok"}
    assert kr["status"] == "stale" and "3개" in kr["note"]


def test_ecos_macro_empty(env):
    env.use(macro=(f"FROM {DB}.macro_series", [["CPIAUCSL", D]]))
    kr = _by_key(ds.build_status())["macro_kr"]
    assert kr["status"] == "empty" and kr["latest"] is None


def test_missing_table_is_empty_not_error(env):
    """아직 한 번도 계산되지 않아 CH 테이블이 없으면 '오류'가 아니라 '없음'(계산 전)."""
    missing = RuntimeError("Code: 60. DB::Exception: Unknown table expression identifier "
                           "'stock.canslim_daily' in scope SELECT ... (UNKNOWN_TABLE)")
    env.use(canslim=(f"FROM {DB}.canslim_daily", missing),
            groups=(f"FROM {DB}.market_group_daily", missing))
    got = _by_key(ds.build_status())
    for key in ("canslim", "market_groups"):
        assert got[key]["status"] == "empty" and "계산" in got[key]["note"]
    assert got["daily"]["status"] == "ok"


def test_ipo_note_does_not_repeat_count(env):
    note = _by_key(ds.build_status())["ipo"]["note"]
    assert "4건" not in note and "60일" in note


def test_query_failure_is_isolated(env):
    env.use(index=(f"FROM {DB}.market_index_daily", RuntimeError("table missing")))
    got = _by_key(ds.build_status())
    assert got["indices_kr"]["status"] == "error" and got["indices_us"]["status"] == "error"
    assert got["daily"]["status"] == "ok" and got["canslim"]["status"] == "ok"


def test_empty_tables(env):
    epoch = date(1970, 1, 1)
    env.use(ref=(f"max(date) FROM {DB}.daily_prices", [[epoch]]),
            daily=(f"uniqExact(ticker) FROM {DB}.daily_prices", []),
            canslim=(f"FROM {DB}.canslim_daily", []),
            groups=(f"FROM {DB}.market_group_daily", []))
    out = ds.build_status()
    got = _by_key(out)
    assert out["ref_date"] is None
    assert got["daily"]["status"] == "empty"
    assert got["canslim"]["status"] == "empty" and got["market_groups"]["status"] == "empty"


def test_ref_query_failure_marks_daily_error(env):
    env.use(ref=(f"max(date) FROM {DB}.daily_prices", RuntimeError("ch down")))
    got = _by_key(ds.build_status())
    assert got["daily"]["status"] == "error"


def test_pipeline_client_failure_is_ignored(env, monkeypatch):
    def boom():
        raise ValueError("bad url")

    monkeypatch.setattr(ds, "get_sync_redis", boom)
    out = ds.build_status()
    assert out["pipeline"] is None
    assert len(out["datasets"]) == 12


def test_market_groups_latest_date_ignores_tombstones(env, monkeypatch):
    seen = []
    orig = ds._query

    def spy(sql, params=None):
        seen.append(sql)
        return orig(sql, params)

    monkeypatch.setattr(ds, "_query", spy)
    ds.build_status()
    sql = next(q for q in seen if "market_group_daily" in q)
    assert "max(date) FROM" in sql and "market_group_daily WHERE members > 0)" in sql


def test_credit_lag_over_three_trading_days_is_stale(env):
    env.use(credit_lag=(f"uniqExact(date) FROM {DB}.daily_prices", [[4]]))
    cr = _by_key(ds.build_status())["credit"]
    assert cr["status"] == "stale" and "4거래일" in cr["note"]


def test_credit_missing_table_is_empty(env):
    env.use(credit=(f"FROM {DB}.stock_credit_daily",
                    RuntimeError("Code: 60. Unknown table stock.stock_credit_daily (UNKNOWN_TABLE)")))
    assert _by_key(ds.build_status())["credit"]["status"] == "empty"


def test_kofia_stale_after_ten_days(env):
    env.use(macro=(f"FROM {DB}.macro_series", [*ECOS_ROWS, ["KOFIA:CREDIT_TOTAL", D - timedelta(days=11)],
                                               ["KOFIA:DEPOSIT", D]]))
    k = _by_key(ds.build_status())["kofia_funds"]
    status = {i["code"]: i["status"] for i in k["items"]}
    assert status["KOFIA:CREDIT_TOTAL"] == "stale" and status["KOFIA:DEPOSIT"] == "ok"
    assert status["KOFIA:UNSETTLED"] == "stale" and k["status"] == "stale" and "10일" in k["note"]

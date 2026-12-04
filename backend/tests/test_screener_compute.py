"""스크리너 하루치 조립 — 종목 한 줄 값, 짧은 이력, 건너뛰기·프로필 반영, 종목별 실패 격리."""
import math
from datetime import date, timedelta

import pytest

from apps.collector.screener import compute
from shared.sector_group import NO_SECTOR

START = date(2025, 6, 1)


def _bars(n, last_volume=1_000_000.0, volume=400_000.0):
    """종가 1000 + 10·i(계속 오름), 고가 +5, 저가 -5. 마지막 날만 거래량이 다르다."""
    out = []
    for i in range(n):
        c = 1000.0 + 10 * i
        out.append((START + timedelta(days=i), c + 5, c - 5, c, last_volume if i == n - 1 else volume))
    return out


def test_stock_row_full_history():
    bars = _bars(260)
    as_of = bars[-1][0]
    fin = {"yymm": "202512", "eps": 359.0, "bps": 1795.0, "roe": 12.0, "sales_growth": 5.0, "op_growth": -3.0,
           "debt_ratio": 80.0}
    r = compute.stock_row(as_of, "AAA", "KOSPI", "0013", bars, 1000, fin)
    assert r["date"] == as_of and r["ticker"] == "AAA" and r["market"] == "KOSPI" and r["sector_m"] == "0013"
    assert r["close"] == 3590.0 and r["volume"] == 1_000_000.0
    assert r["chg_1d"] == pytest.approx(3590 / 3580 * 100 - 100)
    assert r["value"] == 3590.0 * 1_000_000           # 거래대금 근사 = 종가 × 거래량
    assert r["mcap"] == 3590.0 * 1000 * 1000           # 종가 × 상장주식수(천 주) × 1000
    assert r["vol_ratio20"] == 2.5
    assert r["rsi14"] == 100.0                          # 내린 날 없음
    assert (r["ma5"], r["ma20"], r["ma50"], r["ma60"], r["ma120"]) == (3570.0, 3495.0, 3345.0, 3295.0, 2995.0)
    assert r["std20"] == pytest.approx(10 * math.sqrt(33.25))
    assert r["ma_order"] == 1
    assert r["high_52w_prev"] == 3585.0 and r["is_new_high"] == 1
    assert r["gc_days"] is None                         # 계속 20일선 > 60일선 — 최근 교차 없음
    assert r["vp_above_pct"] == 0.0                     # 최고가 근처 — 위쪽 매물 없음
    assert (r["roe"], r["eps"], r["sales_growth"], r["op_growth"], r["debt_ratio"]) == (12.0, 359.0, 5.0, -3.0, 80.0)
    assert r["per"] == 10.0 and r["pbr"] == 2.0
    assert r["liquid"] == 1                             # 20일 평균 거래대금 10억 이상·종가 1,000원 이상
    assert set(r) == set(compute.ROW_KEYS)


def test_stock_row_short_history():
    bars = _bars(30, last_volume=400_000.0)
    r = compute.stock_row(bars[-1][0], "BBB", "KOSDAQ", "", bars, None, None)
    assert r["rsi14"] == 100.0 and r["std20"] is not None and r["vol_ratio20"] == 1.0
    assert r["ma60"] is None and r["ma120"] is None and r["ma_order"] == 0
    assert r["gc_days"] is None and r["vp_above_pct"] is None
    assert r["high_52w_prev"] is None and r["is_new_high"] == 0
    assert r["mcap"] is None and r["per"] is None and r["pbr"] is None and r["roe"] is None
    assert r["liquid"] == 0                             # 평균 거래대금 10억 미만


def test_compute_day_skips_and_maps_profile():
    bars = _bars(30)
    as_of = bars[-1][0]
    universe = [("AAA", "에이", "KOSPI"), ("BBB", "비", "KOSDAQ"), ("CCC", "씨", "KOSPI"), ("DDD", "디", "KOSPI")]
    profiles = {"AAA": ("KOSDAQ", "0013", 1000, False), "DDD": ("", NO_SECTOR, None, False)}
    all_bars = {"AAA": bars, "BBB": bars[:-1], "DDD": bars}   # BBB 는 기준일 봉 없음(거래정지 등), CCC 는 일봉 없음
    rows, failed, skipped = compute.compute_day(as_of, universe, profiles, all_bars, {"AAA": {"eps": 100.0}})
    assert (failed, skipped) == (0, 2)                          # BBB(기준일 봉 없음)·CCC(일봉 없음)
    assert [r["ticker"] for r in rows] == ["AAA", "DDD"]
    a, d = rows
    assert a["market"] == "KOSDAQ" and a["sector_m"] == "0013" and a["eps"] == 100.0  # 프로필 시장이 우선
    assert d["market"] == "KOSPI" and d["sector_m"] == ""      # 프로필 시장이 비면 마스터 시장, "0000" 은 업종 없음


def test_compute_day_isolates_bad_ticker(monkeypatch):
    bars = _bars(30)
    as_of = bars[-1][0]
    real = compute.stock_row

    def flaky(as_of_, ticker, *args):
        if ticker == "AAA":
            raise ValueError("bad data")
        return real(as_of_, ticker, *args)

    monkeypatch.setattr(compute, "stock_row", flaky)
    rows, failed, skipped = compute.compute_day(as_of, [("AAA", "에이", "KOSPI"), ("BBB", "비", "KOSPI")], {},
                                                {"AAA": bars, "BBB": bars}, {})
    assert [r["ticker"] for r in rows] == ["BBB"] and (failed, skipped) == (1, 0)


def test_stock_row_flow_streaks():
    bars = _bars(10)
    dates = [b[0] for b in bars]
    flow = {"frgn": {d: 1 for d in dates[-6:]}, "orgn": {dates[-1]: -1}}
    r = compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None, flow)
    assert r["frgn_buy_days"] == 6 and r["orgn_buy_days"] == 0
    none = compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None)
    assert none["frgn_buy_days"] is None and none["orgn_buy_days"] is None


def test_stock_row_pension_streak_boundaries():
    bars = _bars(15)
    dates = [b[0] for b in bars]
    row = lambda pension: compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None,  # noqa: E731
                                            {"frgn": {}, "orgn": {}, "pension": pension})
    assert row({d: 1 for d in dates[-10:]})["pension_buy_days"] == 10              # 정확히 10일
    assert row({d: 1 for d in dates})["pension_buy_days"] == 15
    cut0 = {d: 1 for d in dates[-12:]} | {dates[-11]: 0}                           # 중간 0 → 끊김
    assert row(cut0)["pension_buy_days"] == 10
    cut_neg = {d: 5 for d in dates[-12:]} | {dates[-4]: -1}                        # 중간 순매도 → 끊김
    assert row(cut_neg)["pension_buy_days"] == 3
    gap = {d: 1 for d in dates[-12:] if d != dates[-6]}                            # 중간 데이터 공백 → 멈춤
    assert row(gap)["pension_buy_days"] == 5
    assert row({d: 1 for d in dates[:-1]})["pension_buy_days"] == 0                # 기준일 행 없음 → 0
    assert row({})["pension_buy_days"] == 0
    assert compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None)["pension_buy_days"] == 0


def test_compute_day_passes_ticker_flow():
    bars = _bars(10)
    as_of = bars[-1][0]
    flows = {"AAA": {"frgn": {as_of: 5}, "orgn": {}}}
    rows, _failed, _skipped = compute.compute_day(as_of, [("AAA", "에이", "KOSPI"), ("BBB", "비", "KOSPI")], {},
                                                  {"AAA": bars, "BBB": bars}, {}, flows)
    by = {r["ticker"]: r for r in rows}
    assert by["AAA"]["frgn_buy_days"] == 1 and by["BBB"]["frgn_buy_days"] is None


def test_stock_row_lending_chg5_boundaries():
    bars = _bars(10)
    dates = [b[0] for b in bars]
    row = lambda lending: compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None,  # noqa: E731
                                            {"frgn": {}, "orgn": {}, "lending": lending})
    assert row({dates[-6]: 1000, dates[-1]: 800})["lending_chg5"] == pytest.approx(-20.0)   # 정확히 -20%
    assert row({dates[-6]: 1000, dates[-1]: 1500})["lending_chg5"] == pytest.approx(50.0)
    assert row({dates[-6]: 0, dates[-1]: 800})["lending_chg5"] is None                      # 5일 전 잔고 0
    assert row({dates[-1]: 800})["lending_chg5"] is None                                    # 5일 전 행 없음
    assert row({})["lending_chg5"] is None
    assert compute.stock_row(dates[-1], "AAA", "KOSPI", "", bars, None, None)["lending_chg5"] is None
    # 기준일 행이 없으면(20:30 에 당일 대차 미공시) 최대 2거래일 전 행을 기준점으로, 비교점도 같이 당긴다
    assert row({dates[-7]: 1000, dates[-2]: 700})["lending_chg5"] == pytest.approx(-30.0)
    assert row({dates[-8]: 1000, dates[-3]: 700})["lending_chg5"] == pytest.approx(-30.0)
    assert row({dates[-9]: 1000, dates[-4]: 700})["lending_chg5"] is None                   # 3거래일 지연은 버림


def test_lending_chg_pct_short_history():
    from apps.collector.screener import indicators as ind
    d = [1, 2, 3, 4, 5]
    assert ind.lending_chg_pct(d, {5: 10, 1: 20}) is None  # 5거래일 전 봉이 없음
    assert ind.lending_chg_pct([], {}) is None
    assert ind.lending_chg_pct([1, 2, 3, 4, 5, 6], {1: 20, 6: 10}) == pytest.approx(-50.0)


def test_stock_row_credit_rate_and_chg5_with_settlement_lag():
    bars = _bars(12)
    dates = [b[0] for b in bars]
    last = dates[-1]
    row = lambda credit: compute.stock_row(last, "AAA", "KOSPI", "", bars, None, None,  # noqa: E731
                                           {"frgn": {}, "orgn": {}, "credit": credit})
    # 결제일 기준이라 2거래일 늦은 행이 최신 — 그 행 기준으로 비율·5거래일 증감
    r = row({dates[-8]: (1000, 0.4, dates[-6]), dates[-3]: (850, 0.35, last)})
    assert r["credit_rate"] == pytest.approx(0.35) and r["credit_chg5"] == pytest.approx(-15.0)
    r = row({dates[-9]: (1000, 0.4, dates[-7]), dates[-4]: (1200, 0.5, dates[-2])})   # 3거래일 지연까지 허용
    assert r["credit_rate"] == pytest.approx(0.5) and r["credit_chg5"] == pytest.approx(20.0)
    r = row({dates[-10]: (1000, 0.4, dates[-8]), dates[-5]: (1200, 0.5, dates[-3])})  # 4거래일 지연은 버림
    assert r["credit_rate"] is None and r["credit_chg5"] is None
    assert row({})["credit_rate"] is None and row({})["credit_chg5"] is None
    assert row({dates[-3]: (850, 0.35, last)})["credit_chg5"] is None        # 5거래일 전 행 없음
    assert compute.stock_row(last, "AAA", "KOSPI", "", bars, None, None)["credit_rate"] is None


def test_stock_row_credit_ignores_rows_settled_after_as_of():
    """백필: 과거 기준일에는 결제일이 그 뒤인 행(그날 20:30 엔 없던 행)을 쓰지 않는다 — 미래 참조 방지."""
    bars = _bars(12)
    dates = [b[0] for b in bars]
    as_of = dates[-3]
    later = dates[-1]
    credit = {dates[-8]: (1000, 0.4, dates[-6]), dates[-5]: (900, 0.38, as_of),
              dates[-3]: (500, 0.2, later)}  # 매매일 = as_of 지만 결제일이 나중 → 안 보여야 함
    r = compute.stock_row(as_of, "AAA", "KOSPI", "", bars[:-2], None, None,
                          {"frgn": {}, "orgn": {}, "credit": credit})
    assert r["credit_rate"] == pytest.approx(0.38)


def test_latest_within():
    from apps.collector.screener import indicators as ind
    assert ind.latest_within([1, 2, 3, 4], {2: "b"}, 2) == "b"
    assert ind.latest_within([1, 2, 3, 4], {1: "a"}, 2) is None
    assert ind.latest_within([], {1: "a"}, 3) is None

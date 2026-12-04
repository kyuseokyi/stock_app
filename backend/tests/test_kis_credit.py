"""KIS 신용잔고(FHPST04760000) — 정규화(만원→원·빈 값 버림)·결제일 기준 쪽 넘김·J 고정 호출. KIS 는 가짜."""
from __future__ import annotations

from datetime import date, timedelta

from apps.collector import credit
from apps.collector.kis.client import KISClient


def _raw(deal: date, stlm: date, bal="16525734", amt="334295546"):
    return {"deal_date": deal.strftime("%Y%m%d"), "stlm_date": stlm.strftime("%Y%m%d"),
            "whol_loan_new_stcn": "1883579", "whol_loan_rdmp_stcn": "2102227", "whol_loan_rmnd_stcn": bal,
            "whol_loan_rmnd_amt": amt, "whol_loan_rmnd_rate": "0.27", "whol_loan_gvrt": "10.51",
            "whol_stln_rmnd_stcn": "7152", "whol_stln_rmnd_amt": "129391"}


def test_parse_converts_units_and_keeps_both_dates():
    [row] = credit.parse_credit([_raw(date(2026, 12, 1), date(2026, 12, 3))])
    assert row == {"date": date(2026, 12, 1), "settle_date": date(2026, 12, 3), "loan_new_qty": 1883579,
                   "loan_repay_qty": 2102227, "loan_bal_qty": 16525734, "loan_bal_amt": 3_342_955_460_000,
                   "loan_bal_rate": 0.27, "loan_supply_rate": 10.51, "short_bal_qty": 7152,
                   "short_bal_amt": 1_293_910_000}


def test_parse_drops_rows_without_date_or_balance():
    rows = [_raw(date(2026, 12, 1), date(2026, 12, 3), bal=""), {"deal_date": "", "stlm_date": "20261203"},
            _raw(date(2026, 11, 30), date(2026, 12, 2))]
    assert [r["date"] for r in credit.parse_credit(rows)] == [date(2026, 11, 30)]


class _Pages:
    """결제일 입력 이하 30행씩(주말 무시한 단순 달력) — 매매일 = 결제일 - 2일."""

    def __init__(self, oldest: date):
        self.oldest, self.calls = oldest, []

    def get_daily_credit_balance(self, ticker, settle_ymd):
        self.calls.append(settle_ymd)
        top = date(int(settle_ymd[:4]), int(settle_ymd[4:6]), int(settle_ymd[6:]))
        out = []
        for i in range(30):
            stlm = top - timedelta(days=i)
            if stlm - timedelta(days=2) < self.oldest:
                break
            out.append(_raw(stlm - timedelta(days=2), stlm))
        return out


def test_fetch_pages_by_settle_date_without_gaps():
    c = _Pages(oldest=date(2026, 1, 1))
    rows = credit.fetch_credit(c, "005930", date(2026, 12, 3), days=60)
    assert c.calls == ["20261203", "20261103"]  # 첫 쪽 가장 오래된 결제일 11-04 의 하루 전
    ds = [r["date"] for r in rows]
    assert len(ds) == 60 and ds == sorted(ds)
    assert all((b - a).days == 1 for a, b in zip(ds, ds[1:]))  # 쪽 경계에서 빠진 날 없음


def test_fetch_one_page_by_default_and_stops_when_short():
    c = _Pages(oldest=date(2026, 11, 25))
    rows = credit.fetch_credit(c, "005930", date(2026, 12, 3))
    assert c.calls == ["20261203"] and rows[0]["date"] == date(2026, 11, 25)


def test_client_calls_j_market_with_settle_date():
    seen = {}
    cl = KISClient.__new__(KISClient)
    cl.cfg = type("Cfg", (), {"base_url": "https://kis"})()
    cl._request_with_retry = lambda method, url, tr_id, params: seen.update(url=url, tr=tr_id, p=params) or {
        "output": [{"deal_date": "20261201"}]}
    assert cl.get_daily_credit_balance("005930", "20261203") == [{"deal_date": "20261201"}]
    assert seen["url"].endswith("/uapi/domestic-stock/v1/quotations/daily-credit-balance")
    assert seen["tr"] == "FHPST04760000"
    assert seen["p"] == {"FID_COND_MRKT_DIV_CODE": "J", "FID_COND_SCR_DIV_CODE": "20476",
                         "FID_INPUT_ISCD": "005930", "FID_INPUT_DATE_1": "20261203"}


def test_parse_drops_rows_with_blank_amount_or_rate():
    blank_amt = _raw(date(2026, 12, 1), date(2026, 12, 3), amt="")
    blank_rate = {**_raw(date(2026, 11, 30), date(2026, 12, 2)), "whol_loan_rmnd_rate": ""}
    assert credit.parse_credit([blank_amt, blank_rate]) == []


def test_parse_keeps_fractional_manwon():
    [row] = credit.parse_credit([_raw(date(2026, 12, 1), date(2026, 12, 3), amt="12.5")])
    assert row["loan_bal_amt"] == 125_000


class _PagesWithBadRow(_Pages):
    def get_daily_credit_balance(self, ticker, settle_ymd):
        rows = super().get_daily_credit_balance(ticker, settle_ymd)
        if rows:
            rows[0] = {**rows[0], "whol_loan_rmnd_stcn": ""}  # 원본 30행 중 1행이 비어도 다음 쪽으로 간다
        return rows


def test_fetch_pages_by_raw_row_count_not_parsed_count():
    c = _PagesWithBadRow(oldest=date(2026, 1, 1))
    rows = credit.fetch_credit(c, "005930", date(2026, 12, 3), days=50)
    assert c.calls == ["20261203", "20261103"] and len(rows) == 50

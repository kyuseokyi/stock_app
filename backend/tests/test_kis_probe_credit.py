"""apps.collector.kis.probe_credit — 신용잔고 실측 도구. KIS 는 모두 가짜(실제 호출 없음)."""

from __future__ import annotations

import pytest

from apps.collector.kis import probe_credit
from shared.kis_config import KISConfig

FAKE_KEY = "FAKEAPPKEY-should-not-print"
FAKE_SECRET = "FAKESECRET-should-not-print"


def _row(deal, stlm, amt="421000", qty="7200000", px="58500"):
    return {"deal_date": deal, "stlm_date": stlm, "stck_prpr": px, "whol_loan_rmnd_stcn": qty,
            "whol_loan_rmnd_amt": amt, "whol_loan_rmnd_rate": "0.12"}


def test_amt_unit_ratio_detects_won_and_million():
    assert probe_credit.amt_unit_ratio(_row("20261202", "20261204", amt=str(7200000 * 58500))) == pytest.approx(1.0)
    assert probe_credit.amt_unit_ratio(_row("20261202", "20261204", amt="421200")) == pytest.approx(1e-6, rel=0.01)
    assert probe_credit.amt_unit_ratio(_row("20261202", "20261204", qty="0")) is None


def test_summarize_reports_both_date_ranges():
    rows = [_row("20261202", "20261204"), _row("20261201", "20261203")]
    assert probe_credit.summarize(rows) == "2행 · deal_date 20261201~20261202 · stlm_date 20261203~20261204"
    assert probe_credit.summarize([]) == "0행"


class _FakeClient:
    def __init__(self, cfg, fail_un=False):
        self.cfg, self.fail_un, self.calls = cfg, fail_un, []

    def _request_with_retry(self, method, url, tr_id, params):
        self.calls.append((params["FID_COND_MRKT_DIV_CODE"], params["FID_INPUT_ISCD"], params["FID_INPUT_DATE_1"]))
        if self.fail_un and params["FID_COND_MRKT_DIV_CODE"] == "UN":
            raise RuntimeError("KIS rt_cd=1 msg=지원하지 않는 시장")
        return {"rt_cd": "0", "output": [_row("20261202", "20261204"), _row("20261201", "20261203")]}

    def close(self):
        pass


def _cfg():
    return KISConfig(app_key=FAKE_KEY, app_secret=FAKE_SECRET, account_no="", mode="prod")


def test_main_probes_un_j_and_pages_without_printing_secrets(monkeypatch, capsys):
    fake = _FakeClient(_cfg(), fail_un=True)
    monkeypatch.setattr(probe_credit, "get_kis_config", _cfg)
    monkeypatch.setattr(probe_credit, "KISClient", lambda cfg: fake)
    assert probe_credit.main(["--tickers", "005930", "--non-nxt", "", "--date", "20261203"]) == 0
    out = capsys.readouterr().out
    assert ("UN", "005930", "20261203") in fake.calls and ("J", "005930", "20261203") in fake.calls
    assert ("J", "005930", "20261130") in fake.calls  # 가장 오래된 deal_date(1201) 하루 전으로 페이징
    assert "오류: RuntimeError" in out and "2행" in out
    assert FAKE_KEY not in out and FAKE_SECRET not in out


def test_main_without_keys_makes_no_call(monkeypatch, capsys):
    monkeypatch.setattr(probe_credit, "get_kis_config",
                        lambda: KISConfig(app_key="", app_secret="", account_no="", mode="prod"))
    monkeypatch.setattr(probe_credit, "KISClient", lambda cfg: pytest.fail("호출하면 안 됨"))
    assert probe_credit.main(["--date", "20261203"]) == 0
    assert "호출하지 않고 종료" in capsys.readouterr().out

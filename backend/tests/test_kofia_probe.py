"""apps.collector.kofia.probe — 금투협 실측 도구. HTTP 는 모두 가짜(실제 호출 없음)."""

from __future__ import annotations

import pytest
import requests

from apps.collector.kofia import probe

FAKE_KEY = "abc+def/ghi==should-not-print"


def test_redact_hides_raw_and_url_encoded_key():
    enc = requests.utils.quote(FAKE_KEY, safe="")
    text = f"https://x?serviceKey={enc}&a=1 raw={FAKE_KEY}"
    out = probe.redact(text, FAKE_KEY)
    assert FAKE_KEY not in out and enc not in out and out.count("***") == 2


def test_extract_items_handles_single_dict_and_empty():
    one = {"response": {"header": {"resultCode": "00"},
                        "body": {"totalCount": 1, "items": {"item": {"basDt": "20261202"}}}}}
    rows, meta = probe.extract_items(one)
    assert rows == [{"basDt": "20261202"}] and meta["totalCount"] == 1 and meta["resultCode"] == "00"
    empty = {"response": {"header": {"resultCode": "00"}, "body": {"totalCount": 0, "items": ""}}}
    assert probe.extract_items(empty)[0] == []


class _Resp:
    def __init__(self):
        self.status_code, self.headers, self.text = 200, {"Content-Type": "application/json"}, ""

    def json(self):
        return {"response": {"header": {"resultCode": "00", "resultMsg": "OK"},
                             "body": {"totalCount": 2, "items": {"item": [
                                 {"basDt": "20261201", "crdTrFingWhl": "1"},
                                 {"basDt": "20261202", "crdTrFingWhl": "2"}]}}}}


def test_main_calls_both_operations_without_printing_key(monkeypatch, capsys):
    calls = []

    def fake_get(self, url, params=None, timeout=None):
        calls.append(url.rsplit("/", 1)[-1])
        assert params["serviceKey"] == FAKE_KEY and params["resultType"] == "json"
        return _Resp()

    monkeypatch.setenv("DATA_GO_KR_API_KEY", FAKE_KEY)
    monkeypatch.setattr(requests.Session, "get", fake_get)
    assert probe.main([]) == 0
    out = capsys.readouterr().out
    assert calls == ["getGrantingOfCreditBalanceInfo", "getSecuritiesMarketTotalCapitalInfo"]
    assert "최신 basDt: 20261202" in out and FAKE_KEY not in out


def test_main_without_key_makes_no_call(monkeypatch, capsys):
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)
    monkeypatch.setattr(requests.Session, "get", lambda *a, **k: pytest.fail("호출하면 안 됨"))
    assert probe.main([]) == 0
    assert "호출하지 않고 종료" in capsys.readouterr().out

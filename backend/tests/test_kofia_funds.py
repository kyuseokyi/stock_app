"""금투협(공공데이터포털) 클라이언트 — 정상 응답·쪽 넘김·오류(키 비노출)·억원 변환. HTTP 는 가짜."""
from __future__ import annotations

from datetime import date

import pytest
import requests

from apps.collector.kofia import client as kofia

KEY = "abc+def/ghi==kofia-secret"


class _Resp:
    def __init__(self, body=None, status=200, text=""):
        self.status_code, self._body, self.text = status, body, text

    def json(self):
        if self._body is None:
            raise ValueError("not json")
        return self._body


def _ok(items, total):
    return {"response": {"header": {"resultCode": "00", "resultMsg": "NORMAL SERVICE."},
                         "body": {"totalCount": total, "items": {"item": items}}}}


class _Session:
    def __init__(self, pages):
        self.pages, self.params = list(pages), []

    def get(self, url, params=None, timeout=None):
        self.params.append(params)
        p = self.pages.pop(0)
        if isinstance(p, Exception):
            raise p
        return p

    def close(self):
        pass


def test_items_pages_until_total():
    s = _Session([_Resp(_ok([{"basDt": "20261201"}], 2)), _Resp(_ok({"basDt": "20261202"}, 2))])
    c = kofia.KofiaClient(KEY, session=s)
    rows = c.items(kofia.OP_CREDIT, date(2026, 11, 1), date(2026, 12, 5))
    assert [r["basDt"] for r in rows] == ["20261201", "20261202"]
    assert [p["pageNo"] for p in s.params] == [1, 2]
    assert s.params[0]["beginBasDt"] == "20261101" and s.params[0]["endBasDt"] == "20261205"
    assert s.params[0]["resultType"] == "json" and s.params[0]["serviceKey"] == KEY


@pytest.mark.parametrize("resp", [
    _Resp(None, text="<OpenAPI_ServiceResponse>SERVICE_KEY_IS_NOT_REGISTERED</OpenAPI_ServiceResponse>"),
    _Resp({"response": {"header": {"resultCode": "30", "resultMsg": "SERVICE KEY IS NOT REGISTERED"}}}),
    _Resp(None, status=500),
    requests.ConnectionError(f"https://apis.data.go.kr/x?serviceKey={KEY}"),
])
def test_errors_never_contain_key(resp):
    c = kofia.KofiaClient(KEY, session=_Session([resp]))
    with pytest.raises(kofia.KofiaError) as e:
        c.items(kofia.OP_CAPITAL, date(2026, 11, 1), date(2026, 12, 5))
    assert KEY not in str(e.value) and e.value.__cause__ is None


def test_to_observations_maps_fields_to_eok():
    items = [{"basDt": "20261202", "crdTrFingWhl": "24510704722057", "crdTrFingScrs": "18783031692713",
              "crdTrFingKosdaq": ""}, {"basDt": "bad"}]
    obs = kofia.to_observations(kofia.OP_CREDIT, items)
    assert obs["KOFIA:CREDIT_TOTAL"] == [(date(2026, 12, 2), pytest.approx(245107.04722057))]
    assert obs["KOFIA:CREDIT_KOSPI"][0][1] == pytest.approx(187830.31692713)
    assert obs["KOFIA:CREDIT_KOSDAQ"] == [(date(2026, 12, 2), None)]
    assert set(kofia.series_ids()) == {"KOFIA:CREDIT_TOTAL", "KOFIA:CREDIT_KOSPI", "KOFIA:CREDIT_KOSDAQ",
                                       "KOFIA:DEPOSIT", "KOFIA:UNSETTLED"}
    cap = kofia.to_observations(kofia.OP_CAPITAL, [{"basDt": "20261202", "invrDpsgAmt": "91715279661977",
                                                     "brkTrdUcolMny": "838940553712"}])
    assert cap["KOFIA:DEPOSIT"][0][1] == pytest.approx(917152.79661977)
    assert cap["KOFIA:UNSETTLED"][0][1] == pytest.approx(8389.40553712)


def test_api_key_trims(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "  ")
    assert kofia.api_key() is None
    monkeypatch.setenv("DATA_GO_KR_API_KEY", " k ")
    assert kofia.api_key() == "k"

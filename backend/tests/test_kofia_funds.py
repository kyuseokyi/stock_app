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


from apps.collector import celery_app as ca  # noqa: E402
from apps.collector.tasks import market_data as md  # noqa: E402


@pytest.fixture
def task_env(monkeypatch):
    monkeypatch.delenv("MARKET_DATA_SOURCE", raising=False)
    monkeypatch.delenv("CLICKHOUSE_LOCAL_HOST", raising=False)
    monkeypatch.setenv("DATA_GO_KR_API_KEY", KEY)
    seen = []

    class C:
        fail: set = set()

        def __init__(self, key):
            pass

        def items(self, op, begin, end):
            seen.append(("fetch", op, begin, end))
            if op in C.fail:
                raise kofia.KofiaError(f"금투협 {op} 오류 30 x")
            return [{"basDt": "20261202", "crdTrFingWhl": "100000000", "crdTrFingScrs": "1",
                     "crdTrFingKosdaq": "1", "invrDpsgAmt": "1", "brkTrdUcolMny": "1"}]

        def close(self):
            seen.append(("close",))

    monkeypatch.setattr(md.kofia, "KofiaClient", C)
    monkeypatch.setattr(md.chm, "ensure_market_tables", lambda **kw: None)
    monkeypatch.setattr(md.chm, "latest_macro_date",
                        lambda s, **kw: date(2026, 11, 20) if s.startswith("KOFIA:CREDIT") else None)
    monkeypatch.setattr(md.chm, "upsert_macro", lambda s, obs, **kw: seen.append(("upsert", s, obs)) or len(obs))
    return seen, C


def test_task_skips_without_key(monkeypatch):
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)
    assert md.collect_kofia_market_funds() == {"skipped": "DATA_GO_KR_API_KEY 없음"}


def test_task_overlap_backfill_and_eok(task_env):
    seen, _ = task_env
    out = md.collect_kofia_market_funds(today=date(2026, 12, 4))
    fetch = {x[1]: (x[2], x[3]) for x in seen if x[0] == "fetch"}
    assert fetch[kofia.OP_CREDIT] == (date(2026, 10, 21), date(2026, 12, 5))   # 최신 11-20 − 30일
    assert fetch[kofia.OP_CAPITAL] == (date(2024, 12, 4), date(2026, 12, 5))   # 비어 있음 → 730일
    ups = {x[1]: x[2] for x in seen if x[0] == "upsert"}
    assert ups["KOFIA:CREDIT_TOTAL"] == [(date(2026, 12, 2), 1.0)]
    assert out == {"ok": [kofia.OP_CREDIT, kofia.OP_CAPITAL], "failed": [], "inserted": 5}
    assert seen[-1] == ("close",)


def test_task_one_operation_failure_isolated(task_env):
    seen, C = task_env
    C.fail = {kofia.OP_CREDIT}
    out = md.collect_kofia_market_funds(today=date(2026, 12, 4))
    assert out["ok"] == [kofia.OP_CAPITAL] and out["inserted"] == 2
    assert out["failed"] == [{"operation": kofia.OP_CREDIT, "error": f"금투협 {kofia.OP_CREDIT} 오류 30 x"}]
    assert KEY not in str(out)


def test_task_readonly_without_local_skips(task_env, monkeypatch):
    seen, _ = task_env
    monkeypatch.setenv("MARKET_DATA_SOURCE", "prod_readonly")
    assert md.collect_kofia_market_funds(today=date(2026, 12, 4)) == {"skipped": "prod_readonly"}
    assert seen == []


def test_beats_registered_and_not_readonly_disabled():
    assert "collector.collect_kofia_market_funds" in ca.celery_app.tasks
    beats = {n: e for n, e in ca.celery_app.conf.beat_schedule.items()
             if e["task"] == "collector.collect_kofia_market_funds"}
    assert sorted(beats) == ["collect-kofia-market-funds", "collect-kofia-market-funds-retry"]
    assert {(next(iter(e["schedule"].hour)), next(iter(e["schedule"].minute))) for e in beats.values()} == {
        (14, 0), (18, 30)}
    assert not set(beats) & ca.READONLY_DISABLED_BEATS

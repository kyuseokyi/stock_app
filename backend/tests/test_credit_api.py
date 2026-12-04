"""신용잔고·시장 자금 관리자 조회 — 서비스(가짜 CH·종목 메타)와 REST(권한·입력 검증). 실제 DB 접속 없음."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from apps.stock_api.services import credit_query as cq

D = date(2026, 12, 2)
MISSING = RuntimeError("Code: 60. Unknown table stock_credit_daily (UNKNOWN_TABLE)")


class _Q:
    """SQL 에 든 문자열로 결과를 고른다(먼저 맞는 것). 값이 예외면 던진다."""

    def __init__(self, routes):
        self.routes, self.calls = routes, []

    def __call__(self, sql, params=None):
        self.calls.append((sql, params))
        for key, rows in self.routes:
            if key in sql:
                if isinstance(rows, Exception):
                    raise rows
                return rows
        return []


@pytest.fixture
def q(monkeypatch):
    def use(routes):
        fake = _Q(routes)
        monkeypatch.setattr(cq, "_query", fake)
        return fake
    monkeypatch.setattr(cq, "_meta", lambda: {"AAA": ("에이", "KOSPI", "반도체"), "BBB": ("비", "KOSDAQ", "제약"),
                                              "CCC": ("씨", "KOSPI", None), "DDD": ("디", "KOSDAQ", "화학")})
    return use


# ---------------------------------------------------------------- overview
def test_overview_merges_series_and_summary(q, monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "k")
    p = D - timedelta(days=1)
    q([(".macro_series", [
        ("KOFIA:CREDIT_TOTAL", p, 240000.0), ("KOFIA:CREDIT_KOSPI", p, 180000.0),
        ("KOFIA:CREDIT_KOSDAQ", p, 60000.0), ("KOFIA:DEPOSIT", p, 900000.0),
        ("KOFIA:CREDIT_TOTAL", D, 245000.5), ("KOFIA:CREDIT_KOSPI", D, 185000.0),
        ("KOFIA:CREDIT_KOSDAQ", D, 60000.5), ("KOFIA:DEPOSIT", D, 917000.0), ("KOFIA:UNSETTLED", D, 8000.0)])])
    out = cq.overview(days=180, today=D)
    assert out["configured"] is True and out["latest_date"] == "2026-12-02"
    assert out["series"] == [
        {"date": "2026-12-01", "credit_total": 240000.0, "credit_kospi": 180000.0, "credit_kosdaq": 60000.0,
         "deposit": 900000.0},
        {"date": "2026-12-02", "credit_total": 245000.5, "credit_kospi": 185000.0, "credit_kosdaq": 60000.5,
         "deposit": 917000.0}]
    s = out["summary"]
    assert s["credit_total"] == 245000.5 and s["credit_total_diff"] == pytest.approx(5000.5)
    assert s["credit_kospi_diff"] == pytest.approx(5000.0) and s["deposit_diff"] == pytest.approx(17000.0)
    assert s["credit_to_deposit_pct"] == pytest.approx(26.72)


def test_overview_empty_or_missing_table(q, monkeypatch):
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)
    q([(".macro_series", [])])
    assert cq.overview(days=90, today=D) == {"configured": False, "latest_date": None, "summary": None, "series": []}
    q([(".macro_series", MISSING)])
    assert cq.overview(days=90, today=D)["series"] == []


# ---------------------------------------------------------------- ranking
def _ranking_routes():
    d5 = D - timedelta(days=7)
    dates = [(D - timedelta(days=i), 2000) for i in (0, 1, 2, 3, 6, 7)]  # 최신 → 과거, 여섯 번째 = 5거래일 전
    rows = [("AAA", D, 1000, 50_000_000_000, 1.2), ("AAA", d5, 800, 0, 1.0),
            ("BBB", D, 500, 90_000_000_000, 6.5), ("BBB", d5, 1000, 0, 7.0),
            ("CCC", D, 300, 10_000_000_000, 0.4),                      # 5거래일 전 행 없음 → chg5 None
            ("DDD", D, 100, 20_000_000_000, 2.0), ("DDD", d5, 0, 0, 0.0),  # 5거래일 전 0 → None
            ("ZZZ", D, 999, 1, 9.9)]                                    # 분석 대상 밖 → 빠짐
    return [("uniqExact(ticker)", dates), (".stock_credit_daily FINAL", rows)]


def test_ranking_rate_high_default_and_chg5(q):
    q(_ranking_routes())
    out = cq.ranking()
    assert out["date"] == "2026-12-02" and out["total"] == 4 and out["pages"] == 1
    assert [i["ticker"] for i in out["items"]] == ["BBB", "DDD", "AAA", "CCC"]
    a = next(i for i in out["items"] if i["ticker"] == "AAA")
    assert a == {"rank": 3, "ticker": "AAA", "name": "에이", "market": "KOSPI", "sector_name": "반도체",
                 "loan_bal_rate": 1.2, "loan_bal_amt": 50_000_000_000, "loan_bal_qty": 1000,
                 "chg5_pct": pytest.approx(25.0)}


def test_ranking_surge_drop_require_chg5_and_market_filter(q):
    q(_ranking_routes())
    assert [i["ticker"] for i in cq.ranking(mode="surge_5d")["items"]] == ["AAA", "BBB"]
    assert [i["ticker"] for i in cq.ranking(mode="drop_5d")["items"]] == ["BBB", "AAA"]
    assert [i["ticker"] for i in cq.ranking(market="KOSDAQ")["items"]] == ["BBB", "DDD"]


def test_ranking_sort_override_none_last_and_paging(q):
    q(_ranking_routes())
    asc = [i["ticker"] for i in cq.ranking(sort="chg5_pct", order="asc")["items"]]
    assert asc[:2] == ["BBB", "AAA"] and set(asc[2:]) == {"CCC", "DDD"}  # None 은 방향과 무관하게 맨 뒤
    desc = [i["ticker"] for i in cq.ranking(sort="chg5_pct", order="desc")["items"]]
    assert desc[:2] == ["AAA", "BBB"] and set(desc[2:]) == {"CCC", "DDD"}
    p2 = cq.ranking(mode="amt_high", page=2, page_size=3)
    assert p2["total"] == 4 and p2["pages"] == 2 and p2["page"] == 2
    assert [(i["rank"], i["ticker"]) for i in p2["items"]] == [(4, "CCC")]
    assert [i["ticker"] for i in cq.ranking(sort="name", order="asc")["items"]] == ["DDD", "BBB", "CCC", "AAA"]


def test_ranking_missing_table_is_empty(q):
    q([("uniqExact(ticker)", MISSING)])
    assert cq.ranking() == {"date": None, "total": 0, "page": 1, "page_size": 30, "pages": 0, "items": []}


def test_ranking_skips_partially_filled_days(q):
    """수집 중이거나 limit 실행으로 종목이 덜 찬 날은 최신일·비교일에서 빠진다."""
    routes = _ranking_routes()
    partial = [(D + timedelta(days=1), 30)] + routes[0][1]  # 최신처럼 보이지만 30종목뿐
    fake = q([("uniqExact(ticker)", partial), routes[1]])
    out = cq.ranking()
    assert out["date"] == "2026-12-02" and out["total"] == 4
    ds = next(p for s_, p in fake.calls if ".stock_credit_daily FINAL" in s_)["ds"]
    assert ds == (D, D - timedelta(days=7))


# ---------------------------------------------------------------- stock
def test_stock_oldest_first_and_summary(q):
    rows = [(D - timedelta(days=i), 10, 5, 1000 - i * 10, 50_000 - i, 1.0 + i / 100, 7, 70_000) for i in range(7)]
    fake = q([(".stock_credit_daily FINAL", rows)])
    out = cq.stock("005930", days=120)
    assert out["ticker"] == "005930" and out["latest_date"] == "2026-12-02"
    assert out["items"][0]["date"] == (D - timedelta(days=6)).isoformat()
    assert out["latest_rate"] == 1.0 and out["latest_amt"] == 50_000
    assert out["chg5_pct"] == pytest.approx((1000 - 950) / 950 * 100)
    assert out["items"][-1] == {"date": "2026-12-02", "loan_new_qty": 10, "loan_repay_qty": 5, "loan_bal_qty": 1000,
                                "loan_bal_amt": 50_000, "loan_bal_rate": 1.0, "short_bal_qty": 7,
                                "short_bal_amt": 70_000}
    assert fake.calls[0][1] == {"t": "005930", "n": 120}


def test_stock_empty_and_missing(q):
    q([(".stock_credit_daily FINAL", MISSING)])
    assert cq.stock("005930") == {"ticker": "005930", "latest_date": None, "latest_rate": None, "latest_amt": None,
                                  "chg5_pct": None, "items": []}


# ---------------------------------------------------------------- REST
import asyncio  # noqa: E402

import httpx  # noqa: E402

from apps.stock_api.main import app  # noqa: E402
from apps.stock_api.routers import credit_admin  # noqa: E402
from shared.auth import get_current_user  # noqa: E402
from shared.database import get_db  # noqa: E402
from shared.models import User, UserRole  # noqa: E402


def _get(path: str) -> httpx.Response:
    async def go():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
            return await c.get(path)
    return asyncio.run(go())


@pytest.fixture
def admin(monkeypatch):
    app.dependency_overrides[credit_admin._view] = lambda: User(nickname="관리자", role=UserRole.ADMIN, is_active=True)
    seen: dict = {}
    monkeypatch.setattr(cq, "overview", lambda days: seen.setdefault("overview", days) and {"series": []})
    monkeypatch.setattr(cq, "ranking", lambda **kw: seen.setdefault("ranking", kw) and {"items": []})
    monkeypatch.setattr(cq, "stock", lambda t, days: seen.setdefault("stock", (t, days)) and {"items": []})
    yield seen
    app.dependency_overrides.clear()


def test_routes_pass_params(admin):
    assert _get("/api/v1/admin/market/credit/overview?days=365").status_code == 200
    assert admin["overview"] == 365
    assert _get("/api/v1/admin/market/credit/ranking?mode=drop_5d&market=KOSDAQ&sort=name&order=asc&page=2"
                "&page_size=50").status_code == 200
    assert admin["ranking"] == {"mode": "drop_5d", "market": "KOSDAQ", "sort": "name", "order": "asc", "page": 2,
                                "page_size": 50}
    assert _get("/api/v1/admin/market/credit/stocks/005930?days=60").status_code == 200
    assert admin["stock"] == ("005930", 60)


def test_route_defaults(admin):
    _get("/api/v1/admin/market/credit/overview")
    _get("/api/v1/admin/market/credit/ranking")
    _get("/api/v1/admin/market/credit/stocks/005930")
    assert admin["overview"] == 180 and admin["stock"] == ("005930", 120)
    assert admin["ranking"] == {"mode": "rate_high", "market": "ALL", "sort": None, "order": None, "page": 1,
                                "page_size": 30}


@pytest.mark.parametrize("path", [
    "/api/v1/admin/market/credit/overview?days=10",
    "/api/v1/admin/market/credit/overview?days=731",
    "/api/v1/admin/market/credit/ranking?mode=hot",
    "/api/v1/admin/market/credit/ranking?page_size=101",
    "/api/v1/admin/market/credit/ranking?market=NASDAQ",
    "/api/v1/admin/market/credit/stocks/005930?days=501",
    "/api/v1/admin/market/credit/stocks/00593%3B",
])
def test_invalid_input_422(admin, path):
    assert _get(path).status_code == 422


def test_non_admin_forbidden():
    async def no_db():
        yield None

    app.dependency_overrides[get_current_user] = lambda: User(id=9, nickname="일반", role=UserRole.FREE,
                                                              is_active=True)
    app.dependency_overrides[get_db] = no_db
    try:
        assert _get("/api/v1/admin/market/credit/overview").status_code == 403
    finally:
        app.dependency_overrides.clear()

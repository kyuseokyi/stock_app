"""급등락·테마 분석 관리자 API — 목록·거르기·정렬·묶음·상세·메모·재집계·권한·네이버 뉴스 바로 보기 (sqlite)."""
from __future__ import annotations

from datetime import date

import httpx
import pytest
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from shared.auth import get_current_user
from shared.daily_surge_models import (DailySurgeKeywordOverride, DailySurgeNote, DailySurgeStock,
                                       DailySurgeThemeGroup)
from shared.database import get_db
from shared.models import Base, MarketType, StockMeta, User, UserRole
from apps.stock_api.main import app
from apps.stock_api.routers import daily_surge_admin as router_mod
from apps.stock_api.services import daily_surge_news as news
from apps.stock_api.services import daily_surge_query as q

T = date(2026, 11, 26)
P = date(2026, 11, 25)


class _Redis:
    def __init__(self):
        self.d: dict = {}

    def get(self, k):
        return self.d.get(k)

    def set(self, k, v, ex=None, nx=False):
        if nx and k in self.d:
            return False
        self.d[k] = v
        return True

    def exists(self, k):
        return int(k in self.d)


@pytest.fixture
def redis(monkeypatch):
    r = _Redis()
    monkeypatch.setattr(news, "get_sync_redis", lambda: r)
    monkeypatch.setattr(router_mod, "get_sync_redis", lambda: r)
    return r


@pytest.fixture
def sent(monkeypatch):
    calls: list = []
    monkeypatch.setattr(router_mod.celery_app, "send_task",
                        lambda name, **kw: calls.append((name, kw)) or type("R", (), {"id": "task-1"})())
    return calls


@pytest.fixture
def board(monkeypatch):
    """성적표 입출력(PG 테마 구성·CH 일봉) 가로채기 — 화장품 테마 = A·B·E(E 는 +3% 미급등)."""
    def _load(trade_date, theme_id, extra=()):
        members = list(dict.fromkeys([*{1: ["A", "B", "E"], 2: ["C", "D"]}.get(theme_id, []), *extra]))
        prices = {"A": (120.0, 100.0, 100), "B": (115.0, 100.0, 100), "E": (103.0, 100.0, 50),
                  "C": (80.0, 100.0, 10), "D": (88.0, 100.0, 5)}
        return members, {t: prices[t] for t in members if t in prices}, {t: f"이름{t}" for t in members}
    monkeypatch.setattr(q, "_load_board", _load)


@pytest.fixture
async def maker():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")

    @event.listens_for(engine.sync_engine, "connect")
    def _fk(dbapi_conn, _):
        dbapi_conn.execute("PRAGMA foreign_keys=ON")

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
async def api(maker):
    state: dict = {}

    async def _db():
        async with maker() as s:
            yield s

    async def _user():
        return state["user"]

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_current_user] = _user
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        yield client, state
    app.dependency_overrides.clear()


def _stock(ticker, rate, value, *, surge=False, plunge=False, top=False, theme=None, theme_name=None,
           leader=False, dart=None, d=T):
    return DailySurgeStock(
        trade_date=d, ticker=ticker, name=f"이름{ticker}", market="KOSDAQ", close=100 + rate, prev_close=100.0,
        change_price=rate, change_rate=rate, volume=1000, volume_ratio=300.0, trading_value=value,
        is_surge=surge, is_plunge=plunge, is_top_value=top, primary_theme_id=theme, primary_theme_name=theme_name,
        is_theme_leader=leader, dart_items=dart or [], dart_keywords=["#유상증자"] if dart else [],
    )


async def _seed(maker, *, tier=None):
    async with maker() as s:
        admin = User(nickname="관리자", role=UserRole.ADMIN, is_active=True, admin_tier=tier)
        s.add(admin)
        s.add_all([
            _stock("A", 20.0, 1200.0, surge=True, top=True, theme=1, theme_name="화장품", leader=True),
            _stock("B", 15.0, 1150.0, surge=True, theme=1, theme_name="화장품"),
            _stock("F", 29.9, 300.0, surge=True),
            _stock("C", -20.0, 800.0, plunge=True, top=True, theme=2, theme_name="바이오", leader=True,
                   dart=[{"rcept_no": "R1", "rcept_dt": "20261125", "title": "유상증자 결정", "when": "prev",
                          "url": "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=R1"}]),
            _stock("D", -12.0, 700.0, plunge=True, theme=2, theme_name="바이오"),
            _stock("V", 1.0, 90000.0, top=True),
            _stock("A", 11.0, 10.0, surge=True, d=P),
        ])
        s.add_all([
            DailySurgeThemeGroup(trade_date=T, theme_id=1, direction="up", theme_name="화장품", stock_count=2,
                                 avg_change_rate=17.5, value_sum=2350.0, leader_ticker="A", leader_name="이름A",
                                 members=["A", "B"], theme_source="kiwoom"),
            DailySurgeThemeGroup(trade_date=T, theme_id=2, direction="down", theme_name="바이오", stock_count=2,
                                 avg_change_rate=-16.0, value_sum=1500.0, leader_ticker="C", leader_name="이름C",
                                 members=["C", "D"], theme_source="kiwoom"),
            DailySurgeNote(trade_date=T, scope="theme", target="1", note="한한령 해제 기대"),
            DailySurgeNote(trade_date=T, scope="stock", target="B", note="B 단독 공급계약"),
        ])
        await s.commit()
        return admin


BASE = "/api/v1/admin/market/daily-surge"


async def test_dates(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    r = await client.get(f"{BASE}/dates")
    assert r.status_code == 200
    body = r.json()
    assert body[0] == {"date": "2026-11-26", "surge_count": 3, "plunge_count": 2, "value_count": 3, "group_count": 2}
    assert body[1]["date"] == "2026-11-25"


async def test_list_modes_defaults_and_notes(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    body = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge"})).json()
    assert body["theme_source"] == "kiwoom"
    assert [i["ticker"] for i in body["items"]] == ["F", "A", "B"]  # 등락률 내림차순
    by = {i["ticker"]: i for i in body["items"]}
    assert by["A"]["note"] == {"text": "한한령 해제 기대", "scope": "theme", "theme_name": "화장품"}
    assert by["B"]["note"] == {"text": "B 단독 공급계약", "scope": "stock", "theme_name": None}
    assert by["F"]["note"] is None
    plunge = (await client.get(BASE, params={"date": "2026-11-26", "mode": "plunge"})).json()["items"]
    assert [i["ticker"] for i in plunge] == ["C", "D"]  # 하락폭 큰 순
    value = (await client.get(BASE, params={"date": "2026-11-26", "mode": "value"})).json()["items"]
    assert [i["ticker"] for i in value] == ["V", "A", "C"]
    both = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge_value"})).json()["items"]
    assert [i["ticker"] for i in both] == ["A"]


async def test_list_band_dart_market_sort(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    band = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "band": "25_30"})).json()["items"]
    assert [i["ticker"] for i in band] == ["F"]
    band2 = (await client.get(BASE, params={"date": "2026-11-26", "mode": "plunge", "band": "10_15"})).json()["items"]
    assert [i["ticker"] for i in band2] == ["D"]
    dart = (await client.get(BASE, params={"date": "2026-11-26", "mode": "plunge", "dart_only": "true"})).json()
    assert [i["ticker"] for i in dart["items"]] == ["C"]
    assert dart["items"][0]["dart_items"][0]["when"] == "prev"
    srt = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "sort": "trading_value",
                                          "order": "asc"})).json()["items"]
    assert [i["ticker"] for i in srt] == ["F", "B", "A"]
    kospi = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "market": "KOSPI"})).json()
    assert kospi["items"] == []
    empty = (await client.get(BASE, params={"date": "2026-01-02", "mode": "surge"})).json()
    assert empty == {"date": "2026-01-02", "theme_source": None, "items": [],
                     "total": 0, "page": 1, "page_size": 30, "pages": 1}
    assert (await client.get(BASE, params={"date": "2026-11-26", "mode": "nope"})).status_code == 422


async def test_groups(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    up = (await client.get(f"{BASE}/groups", params={"date": "2026-11-26", "direction": "up"})).json()
    assert [g["theme_id"] for g in up] == [1]
    assert up[0]["note"] == "한한령 해제 기대" and up[0]["members"] == ["A", "B"]
    allg = (await client.get(f"{BASE}/groups", params={"date": "2026-11-26"})).json()
    assert [g["direction"] for g in allg] == ["up", "down"]


async def test_stock_detail_with_board(api, maker, board):
    client, state = api
    state["user"] = await _seed(maker)
    r = await client.get(f"{BASE}/2026-11-26/stocks/B")
    assert r.status_code == 200
    body = r.json()
    assert body["stock"]["ticker"] == "B"
    assert body["notes"] == {"stock": "B 단독 공급계약", "theme": "한한령 해제 기대"}
    rows = body["board"]
    assert [x["ticker"] for x in rows] == ["A", "B", "E"]  # 거래대금 내림차순
    assert rows[0]["is_leader"] is True and rows[0]["in_group"] is True
    assert rows[2]["in_group"] is False and rows[2]["change_rate"] == 3.0
    assert (await client.get(f"{BASE}/2026-11-26/stocks/ZZZ")).status_code == 404


async def test_theme_detail(api, maker, board):
    client, state = api
    state["user"] = await _seed(maker)
    body = (await client.get(f"{BASE}/2026-11-26/themes/2", params={"direction": "down"})).json()
    assert body["group"]["leader_ticker"] == "C" and body["note"] is None
    assert [x["ticker"] for x in body["board"]] == ["C", "D"]
    assert (await client.get(f"{BASE}/2026-11-26/themes/9", params={"direction": "up"})).status_code == 404


async def test_notes_put_delete(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    payload = {"date": "2026-11-26", "scope": "theme", "target": "2", "note": "  임상 실패 우려  "}
    assert (await client.put(f"{BASE}/notes", json=payload)).status_code == 200
    payload["note"] = "임상 결과 지연"
    assert (await client.put(f"{BASE}/notes", json=payload)).json()["note"] == "임상 결과 지연"
    async with maker() as s:
        n = await s.scalar(select(func.count()).select_from(DailySurgeNote).where(DailySurgeNote.target == "2"))
        assert n == 1
    assert (await client.put(f"{BASE}/notes", json={**payload, "note": "   "})).status_code == 422
    assert (await client.put(f"{BASE}/notes", json={**payload, "scope": "x"})).status_code == 422
    r = await client.delete(f"{BASE}/notes", params={"date": "2026-11-26", "scope": "theme", "target": "2"})
    assert r.status_code == 204
    up = (await client.get(f"{BASE}/groups", params={"date": "2026-11-26", "direction": "down"})).json()
    assert up[0]["note"] is None


async def test_rebuild(api, maker, redis, sent):
    client, state = api
    state["user"] = await _seed(maker)
    r = await client.post(f"{BASE}/rebuild", params={"date": "2026-11-26"})
    assert r.status_code == 202 and r.json() == {"task_id": "task-1", "date": "2026-11-26"}
    assert sent == [("collector.analyze_daily_surge", {"kwargs": {"date": "2026-11-26"}})]
    redis.d["lock:daily_surge:2026-11-26"] = "x"
    r = await client.post(f"{BASE}/rebuild", params={"date": "2026-11-26"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "ALREADY_RUNNING"


@pytest.mark.parametrize("tier,view,rebuild", [("EDITOR", 403, 403), ("ANALYST", 200, 403), ("OPERATOR", 200, 202)])
async def test_permissions(api, maker, redis, sent, tier, view, rebuild):
    client, state = api
    state["user"] = await _seed(maker, tier=tier)
    assert (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge"})).status_code == view
    note = {"date": "2026-11-26", "scope": "stock", "target": "A", "note": "메모"}
    assert (await client.put(f"{BASE}/notes", json=note)).status_code == view
    assert (await client.post(f"{BASE}/rebuild", params={"date": "2026-11-26"})).status_code == rebuild


async def test_non_admin_forbidden(api, maker):
    client, state = api
    await _seed(maker)
    state["user"] = User(id=999, nickname="일반", role=UserRole.FREE, is_active=True)
    assert (await client.get(f"{BASE}/dates")).status_code == 403


# ------------------------------------------------------------------ 네이버 뉴스 바로 보기
class _News:
    def __init__(self, items):
        self.items = items
        self.calls: list = []

    def search(self, query, *, display=5, sort="date"):
        self.calls.append((query, display, sort))
        return self.items


def _item(title, pub, link="https://n.news.naver.com/x", orig="https://press.example/a"):
    return news.NewsItem(title=title, description="", originallink=orig, link=link, pub_date=pub)


async def test_news_keeps_order_adds_slot_and_caches(api, maker, redis, monkeypatch):
    client, state = api
    state["user"] = await _seed(maker)
    fake = _News([
        _item("장후 기사", "Thu, 26 Nov 2026 16:05:00 +0900"),
        _item("장전 기사", "Thu, 26 Nov 2026 08:12:00 +0900", orig=""),
        _item("다른 날", "Mon, 23 Nov 2026 10:00:00 +0900"),
    ])
    monkeypatch.setattr(news, "get_naver_news_client", lambda: fake)
    params = {"kind": "stock", "date": "2026-11-26", "target": "A", "q": "아무 검색어"}
    body = (await client.get(f"{BASE}/news", params=params)).json()
    assert body["source"] == "naver_news_search" and body["query"] == "이름A 특징주"
    assert body["unavailable"] is False
    assert [(i["title"], i["time_slot"]) for i in body["items"]] == [
        ("장후 기사", "post"), ("장전 기사", "pre"), ("다른 날", "other")]
    assert body["items"][1]["url"] == "https://n.news.naver.com/x"  # 원문 링크 없으면 네이버 링크
    assert fake.calls == [("이름A 특징주", 10, "date")]
    await client.get(f"{BASE}/news", params=params)
    assert len(fake.calls) == 1  # 5분 캐시
    theme = (await client.get(f"{BASE}/news", params={"kind": "theme", "date": "2026-11-26", "target": "1"})).json()
    assert theme["query"] == "화장품 관련주"
    async with maker() as s:  # 뉴스는 어디에도 저장하지 않는다
        assert await s.scalar(select(func.count()).select_from(DailySurgeNote)) == 2


async def test_news_exclusive_variant_is_separate_query(api, maker, redis, monkeypatch):
    client, state = api
    state["user"] = await _seed(maker)
    fake = _News([_item("[단독] 이름A, 대형 수주", "Thu, 26 Nov 2026 07:00:00 +0900")])
    monkeypatch.setattr(news, "get_naver_news_client", lambda: fake)
    base = {"kind": "stock", "date": "2026-11-26", "target": "A"}
    body = (await client.get(f"{BASE}/news", params={**base, "variant": "exclusive"})).json()
    assert body["query"] == "[단독] 이름A" and body["items"][0]["title"].startswith("[단독]")
    feature = (await client.get(f"{BASE}/news", params=base)).json()  # 기본은 예전 그대로 특징주
    assert feature["query"] == "이름A 특징주"
    assert [c[0] for c in fake.calls] == ["[단독] 이름A", "이름A 특징주"]  # 검색어마다 따로(합치지 않음)
    theme = (await client.get(f"{BASE}/news", params={"kind": "theme", "date": "2026-11-26", "target": "1",
                                                        "variant": "exclusive"})).json()
    assert theme["query"] == "화장품 관련주"  # 테마에는 [단독] 변형이 없다
    bad = await client.get(f"{BASE}/news", params={**base, "variant": "x"})
    assert bad.status_code == 422


async def test_news_unavailable(api, maker, redis, monkeypatch):
    client, state = api
    state["user"] = await _seed(maker)
    monkeypatch.setattr(news, "get_naver_news_client", lambda: None)
    body = (await client.get(f"{BASE}/news", params={"kind": "stock", "date": "2026-11-26", "target": "A"})).json()
    assert body["items"] == [] and body["unavailable"] is True
    monkeypatch.setattr(news, "get_naver_news_client", lambda: _News([]))
    body = (await client.get(f"{BASE}/news", params={"kind": "stock", "date": "2026-11-26", "target": "B"})).json()
    assert body["items"] == [] and body["unavailable"] is False  # 기사 0건 ≠ 키 없음
    assert (await client.get(f"{BASE}/news", params={"kind": "stock", "date": "2026-11-26",
                                                       "target": "ZZZ"})).status_code == 404


async def test_news_falls_back_to_stock_master_name(api, maker, redis, monkeypatch):
    """그날 급등락 목록에 없는 종목(AI Lab)도 종목 마스터 이름으로 검색 — 저장은 여전히 안 함."""
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:
        s.add(StockMeta(ticker="005930", name="삼성전자", market=MarketType.KOSPI, is_active=True))
        await s.commit()
    fake = _News([_item("기사", "Thu, 26 Nov 2026 10:00:00 +0900")])
    monkeypatch.setattr(news, "get_naver_news_client", lambda: fake)
    body = (await client.get(f"{BASE}/news", params={"kind": "stock", "date": "2026-11-26",
                                                       "target": "005930"})).json()
    assert body["query"] == "삼성전자 특징주" and fake.calls == [("삼성전자 특징주", 10, "date")]
    # 급등락 행이 있으면 그 이름이 먼저(기존 동작 그대로)
    assert (await client.get(f"{BASE}/news", params={"kind": "stock", "date": "2026-11-26",
                                                       "target": "A"})).json()["query"] == "이름A 특징주"


async def test_rebuild_rejects_non_trading_or_future_day(api, maker, redis, sent):
    client, state = api
    state["user"] = await _seed(maker)
    for d in ("2026-11-28", "2099-01-05"):  # 토요일, 미래
        r = await client.post(f"{BASE}/rebuild", params={"date": d})
        assert r.status_code == 422 and r.json()["detail"]["code"] == "NOT_TRADING_DAY"
    assert sent == []


async def test_theme_note_target_must_be_number(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    bad = {"date": "2026-11-26", "scope": "theme", "target": "화장품", "note": "메모"}
    assert (await client.put(f"{BASE}/notes", json=bad)).status_code == 422
    ok = {**bad, "scope": "stock", "target": "A"}
    assert (await client.put(f"{BASE}/notes", json=ok)).status_code == 200



async def test_list_paging(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    first = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "page_size": 5})).json()
    assert (first["total"], first["page"], first["pages"], first["page_size"]) == (3, 1, 1, 5)
    async with maker() as s:  # 급등 12개 더 → 15개
        s.add_all([_stock(f"S{i:02d}", 11.0 + i * 0.1, 100.0 + i, surge=True) for i in range(12)])
        await s.commit()
    p2 = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "page_size": 5, "page": 2})).json()
    assert (p2["total"], p2["page"], p2["pages"]) == (15, 2, 3) and len(p2["items"]) == 5
    assert [i["rank"] for i in p2["items"]] == [6, 7, 8, 9, 10]  # 순위는 쪽이 바뀌어도 이어짐
    over = (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "page_size": 5, "page": 9})).json()
    assert over["page"] == 3 and len(over["items"]) == 5  # 범위를 넘으면 마지막 쪽
    assert (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "page_size": 500})).status_code == 422


async def test_groups_paging_and_legacy_array(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    legacy = (await client.get(f"{BASE}/groups", params={"date": "2026-11-26"})).json()
    assert isinstance(legacy, list) and len(legacy) == 2  # page 없이 부르면 예전 배열 그대로
    paged = (await client.get(f"{BASE}/groups", params={"date": "2026-11-26", "page": 1, "page_size": 5})).json()
    assert paged["total"] == 2 and [g["direction"] for g in paged["items"]] == ["up", "down"]
    assert paged["theme_source"] == "kiwoom"


async def _list(client, **params):
    base = {"date": "2026-11-26"}
    return (await client.get(BASE, params={**base, **params})).json()["items"]


async def test_sort_name_default_asc_and_desc(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:  # 이름 순서가 티커 순서와 다르게
        b = await s.get(DailySurgeStock, (T, "B"))
        b.name = "가나다"
        await s.commit()
    asc = await _list(client, mode="surge", sort="name")  # order 생략 → 가나다순
    assert [i["ticker"] for i in asc] == ["B", "A", "F"]
    assert [i["rank"] for i in asc] == [1, 2, 3]
    desc = await _list(client, mode="surge", sort="name", order="desc")
    assert [i["ticker"] for i in desc] == ["F", "A", "B"]


async def test_sort_close_both_orders(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    assert [i["ticker"] for i in await _list(client, mode="surge", sort="close")] == ["F", "A", "B"]
    assert [i["ticker"] for i in await _list(client, mode="surge", sort="close", order="asc")] == ["B", "A", "F"]


async def test_sort_dart_count_ties_by_trading_value(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    # value 모드 = V(대금 90000, 공시 0), A(1200, 0), C(800, 1)
    desc = await _list(client, mode="value", sort="dart_count")
    assert [i["ticker"] for i in desc] == ["C", "V", "A"]  # 공시 많은 순, 동률은 대금 큰 순
    asc = await _list(client, mode="value", sort="dart_count", order="asc")
    assert [i["ticker"] for i in asc] == ["V", "A", "C"]  # 동률은 방향과 무관하게 대금 큰 순


async def test_sort_numeric_nulls_always_last(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:
        a = await s.get(DailySurgeStock, (T, "A"))
        a.volume_ratio = None
        f = await s.get(DailySurgeStock, (T, "F"))
        f.volume_ratio = 500.0
        await s.commit()
    desc = await _list(client, mode="surge", sort="volume_ratio", order="desc")
    assert [i["ticker"] for i in desc] == ["F", "B", "A"]
    asc = await _list(client, mode="surge", sort="volume_ratio", order="asc")
    assert [i["ticker"] for i in asc] == ["B", "F", "A"]  # None 은 오름차순에서도 맨 뒤


async def test_sort_rejects_unknown_key(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    r = await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "sort": "nope"})
    assert r.status_code == 422


# ---------------------------------------------------------------- 원인 키워드(2026-12-04)
async def _seed_reasons(maker):
    async with maker() as s:
        a = await s.get(DailySurgeStock, (T, "A"))
        a.reason_keywords, a.reason_summary, a.reason_us_linked = ["양자내성암호", "NSA권고"], "미 NSA 권고", True
        a.reason_meta = {"mode": "hybrid", "us_note": "PANW +14%",
                         "first_source": {"press": "뉴스핌", "date": "2026-11-26", "time": "09:18", "title": "t",
                                          "url": "https://news.google.com/rss/articles/x"}}
        b = await s.get(DailySurgeStock, (T, "B"))
        b.reason_keywords, b.reason_meta = ["화장품"], {"mode": "rule", "first_source": None, "us_note": None}
        await s.commit()


async def test_reason_fields_and_legacy_fields_kept(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    await _seed_reasons(maker)
    items = {i["ticker"]: i for i in (await client.get(BASE, params={"date": "2026-11-26", "mode": "surge"})).json()["items"]}
    a, f = items["A"], items["F"]
    assert a["reason_keywords"] == ["양자내성암호", "NSA권고"] and a["reason_summary"] == "미 NSA 권고"
    assert a["reason_us_linked"] is True and a["reason_source"] == "hybrid"
    assert a["reason_meta"]["first_source"]["press"] == "뉴스핌"
    assert items["B"]["reason_source"] == "rule"
    assert f["reason_keywords"] == [] and f["reason_source"] is None and f["reason_meta"] is None
    for k in ("dart_keywords", "themes", "sector_name", "note", "rank", "primary_theme_name"):  # 기존 필드 유지
        assert k in a


async def test_keyword_override_put_detail_and_restore(api, maker, board):
    client, state = api
    state["user"] = await _seed(maker)
    await _seed_reasons(maker)
    body = {"date": "2026-11-26", "ticker": "A", "keywords": [" #보안 ", "보안", "양자", ""],
            "summary": "  수동 요약 ", "us_linked": False}
    r = await client.put(f"{BASE}/keywords", json=body)
    assert r.status_code == 200
    assert r.json() == {"date": "2026-11-26", "ticker": "A", "keywords": ["보안", "양자"], "summary": "수동 요약",
                        "us_linked": False}
    assert (await client.put(f"{BASE}/keywords", json={**body, "keywords": ["다시"]})).status_code == 200
    async with maker() as s:
        assert await s.scalar(select(func.count()).select_from(DailySurgeKeywordOverride)) == 1
        assert (await s.scalar(select(DailySurgeKeywordOverride))).author_id == state["user"].id
    d = (await client.get(f"{BASE}/2026-11-26/stocks/A")).json()["stock"]
    assert d["reason_keywords"] == ["다시"] and d["reason_source"] == "manual" and d["reason_us_linked"] is False
    assert d["reason_meta"]["us_note"] == "PANW +14%"  # 자동 메타(첫 보도 등)는 그대로 보인다
    r = await client.delete(f"{BASE}/keywords", params={"date": "2026-11-26", "ticker": "A"})
    assert r.status_code == 204
    d = (await client.get(f"{BASE}/2026-11-26/stocks/A")).json()["stock"]
    assert d["reason_keywords"] == ["양자내성암호", "NSA권고"] and d["reason_source"] == "hybrid"


async def test_keyword_override_validation_and_404(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    base = {"date": "2026-11-26", "ticker": "A", "summary": None}
    assert (await client.put(f"{BASE}/keywords", json={**base, "keywords": list("가나다라마바")})).status_code == 422
    assert (await client.put(f"{BASE}/keywords", json={**base, "keywords": ["가" * 21]})).status_code == 422
    # 정리(빈 값·중복 제거) 뒤 5개 이하면 통과
    ok = await client.put(f"{BASE}/keywords", json={**base, "keywords": ["가", "가", "", "나", "다", "라", "마"]})
    assert ok.status_code == 200 and ok.json()["keywords"] == ["가", "나", "다", "라", "마"]
    assert (await client.put(f"{BASE}/keywords", json={**base, "keywords": ["x"], "summary": "가" * 301})).status_code == 422
    assert (await client.put(f"{BASE}/keywords", json={**base, "ticker": "ZZZ", "keywords": ["x"]})).status_code == 404


async def test_keyword_filter_before_paging(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    await _seed_reasons(maker)
    params = {"date": "2026-11-26", "mode": "surge", "page_size": 5}
    body = (await client.get(BASE, params={**params, "keyword": "#양자내성암호"})).json()
    assert [i["ticker"] for i in body["items"]] == ["A"] and body["total"] == 1 and body["items"][0]["rank"] == 1
    assert (await client.get(BASE, params={**params, "keyword": "nsa권고"})).json()["total"] == 1  # 대소문자 무시
    # 공시 키워드로도 걸린다(C 는 #유상증자)
    plunge = (await client.get(BASE, params={**params, "mode": "plunge", "keyword": "유상증자"})).json()
    assert [i["ticker"] for i in plunge["items"]] == ["C"]
    # 수동 수정이 있으면 수정한 키워드로 거른다
    await client.put(f"{BASE}/keywords", json={"date": "2026-11-26", "ticker": "F", "keywords": ["양자내성암호"]})
    assert (await client.get(BASE, params={**params, "keyword": "양자내성암호"})).json()["total"] == 2
    assert (await client.get(BASE, params={**params, "keyword": "   "})).json()["total"] == 3  # 빈 키워드 = 거르지 않음


@pytest.mark.parametrize("tier,code", [("EDITOR", 403), ("ANALYST", 200)])
async def test_keyword_override_permissions(api, maker, tier, code):
    client, state = api
    state["user"] = await _seed(maker, tier=tier)
    r = await client.put(f"{BASE}/keywords", json={"date": "2026-11-26", "ticker": "A", "keywords": ["x"]})
    assert r.status_code == code
    r = await client.delete(f"{BASE}/keywords", params={"date": "2026-11-26", "ticker": "A"})
    assert r.status_code == (204 if code == 200 else 403)


# ---------------------------------------------------------------- 장전(NXT 프리마켓)
def _pm(ticker, rate, value, *, d=T, keywords=None, meta=None, session="pre", themes=None):
    from datetime import datetime, timezone

    from shared.daily_surge_models import PremarketMover

    return PremarketMover(
        trade_date=d, ticker=ticker, name=f"이름{ticker}", market="KOSPI", price=1000.0, prev_close=950.0,
        change_rate=rate, volume=10, trading_value=value, is_up=rate > 0, is_down=rate < 0, is_top_value=True,
        dart_items=[], dart_keywords=[], reason_keywords=keywords or [], reason_meta=meta, source="multi",
        session=session, themes=themes or [],
        captured_at=datetime(2026, 11, 25, 23, 32, tzinfo=timezone.utc),
    )


async def test_premarket_list_and_dates(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:
        s.add_all([_pm("A", 5.0, 9e8, keywords=["실적"], meta={"mode": "hybrid"}), _pm("B", -4.0, 2e9),
                   _pm("A", 3.0, 1e9, d=P)])
        await s.commit()
    dates = (await client.get(f"{BASE}/premarket/dates")).json()
    assert dates == [{"date": T.isoformat(), "count": 2}, {"date": P.isoformat(), "count": 1}]
    body = (await client.get(f"{BASE}/premarket", params={"date": T.isoformat()})).json()
    assert [i["ticker"] for i in body["items"]] == ["B", "A"]  # 거래대금 큰 순
    a = body["items"][1]
    assert a["reason_keywords"] == ["실적"] and a["reason_source"] == "hybrid" and a["is_up"]
    assert body["source"] == "multi" and body["captured_at"].startswith("2026-11-25T23:32")
    empty = (await client.get(f"{BASE}/premarket", params={"date": "2026-01-02"})).json()
    assert empty == {"date": "2026-01-02", "session": "pre", "items": [], "groups": [], "captured_at": None,
                     "source": None}


@pytest.mark.parametrize("tier,code", [("EDITOR", 403), ("ANALYST", 200)])
async def test_premarket_permissions(api, maker, tier, code):
    client, state = api
    state["user"] = await _seed(maker, tier=tier)
    assert (await client.get(f"{BASE}/premarket/dates")).status_code == code
    assert (await client.get(f"{BASE}/premarket", params={"date": T.isoformat()})).status_code == code


async def test_close_bet_session_is_separate_and_groups_by_theme(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    robot = {"id": 7, "name": "로봇", "size": 30, "moved": 2, "source": "kiwoom"}
    power = {"id": 9, "name": "전력", "size": 20, "moved": 1, "source": "kiwoom"}
    async with maker() as s:
        s.add_all([_pm("A", 5.0, 9e8),  # 장전 — 15시 목록에 섞이지 않는다
                   _pm("R1", 12.0, 5e10, session="close_bet", themes=[robot]),
                   _pm("R2", 8.0, 9e10, session="close_bet", themes=[robot, power]),
                   _pm("P1", 6.0, 3e10, session="close_bet", themes=[power])])
        await s.commit()
    params = {"date": T.isoformat(), "session": "close_bet"}
    body = (await client.get(f"{BASE}/premarket", params=params)).json()
    assert body["session"] == "close_bet" and [i["ticker"] for i in body["items"]] == ["R2", "R1", "P1"]
    assert body["items"][0]["themes"][0]["name"] == "로봇"
    groups = body["groups"]
    assert [(g["theme_name"], g["stock_count"]) for g in groups] == [("로봇", 2), ("전력", 2)]  # 대금 합 큰 순(로봇 14e10 > 전력 12e10)
    robot_g = next(g for g in groups if g["theme_id"] == 7)
    assert robot_g["leader_ticker"] == "R2" and robot_g["avg_change_rate"] == 10.0 and robot_g["direction"] == "up"
    assert (await client.get(f"{BASE}/premarket/dates", params={"session": "close_bet"})).json() == [
        {"date": T.isoformat(), "count": 3}]
    pre = (await client.get(f"{BASE}/premarket", params={"date": T.isoformat()})).json()
    assert [i["ticker"] for i in pre["items"]] == ["A"]  # 기본 session=pre
    assert (await client.get(f"{BASE}/premarket", params={**params, "session": "x"})).status_code == 422

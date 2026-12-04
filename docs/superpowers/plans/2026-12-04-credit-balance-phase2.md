# 신용잔고·시장 자금 Phase 2 (테이블·수집기·데이터 현황) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** KIS 종목별 신용잔고를 `stock_credit_daily` 에, 금투협 시장 신용융자·예탁금을 `macro_series`(`KOFIA:*`)에 매일 쌓고, 관리자 데이터 현황·수동 실행·파이프라인 카드에서 보이게 한다.

**Architecture:** 대차잔고(`stock_lending_daily`)·ECOS 수집과 같은 모양. KIS 는 `apps/collector/credit.py`(정규화·결제일 기준 쪽 넘김) + `KISClient.get_daily_credit_balance` + `_run_universe` 병렬 수집, 20:30 파이프라인 `credit` 단계. 금투협은 `apps/collector/kofia/client.py` + ECOS 와 같은 쓰기 위치 규칙(로컬 CH 우선)의 Celery 태스크, 평일 14:00·18:30.

**Tech Stack:** Python 3.12, Celery, ClickHouse(clickhouse-connect), requests, pytest, React(market_web).

설계: `docs/superpowers/specs/2026-12-04-credit-balance-design.md` · 기준 명세: `docs/credit_balance_and_market_funds_spec_and_plan.md` 4·5절.

테스트 실행(모든 Task 공통, worktree `../wt-credit`):
`cd backend && REDIS_URL=redis://localhost:6379/5 uv run pytest -q -p no:warnings <파일>`

---

## 파일 구조

| 파일 | 역할 |
|---|---|
| `backend/apps/collector/repositories/clickhouse_market.py` (수정) | `CREDIT_DDL`·`CREDIT_COLUMNS`·`upsert_credit_daily` |
| `backend/apps/collector/kis/client.py` (수정) | `TR_DAILY_CREDIT`, `get_daily_credit_balance`(J 고정) |
| `backend/apps/collector/credit.py` (신규) | KIS 행 정규화 `parse_credit`, 결제일 기준 쪽 넘김 `fetch_credit` |
| `backend/apps/collector/kofia/client.py` (신규) | 금투협 호출·오류·시리즈 매핑·억원 변환 |
| `backend/apps/collector/tasks/market_data.py` (수정) | `collect_credit_daily`·`backfill_credit`·`collect_kofia_market_funds`, 파이프라인 `credit` 단계 |
| `backend/apps/collector/celery_app.py` (수정) | 금투협 beat 2개 |
| `backend/apps/stock_api/services/data_status.py` (수정) | `credit`·`kofia_funds` 항목, `data_go_kr_key` 설정 |
| `backend/apps/stock_api/services/admin_jobs.py` (수정) | 수동 실행 3개 |
| `market_web/src/components/market/PipelineCard.tsx`, `pages/MarketStatus.tsx`, `types/marketAdmin.ts` (수정) | 단계 이름·키 설정 줄 |
| `backend/.env.example`, `README.md`, `docs/data-collection.md` (수정) | 키 이름·스케줄 기록 |

---

### Task 1: `stock_credit_daily` 테이블과 적재

**Files:** Modify `backend/apps/collector/repositories/clickhouse_market.py` · Test `backend/tests/test_clickhouse_market.py`

- [ ] **Step 1: 실패하는 테스트** — `test_ensure_creates_six_replacing_tables` 를 7개로 바꾸고 적재 테스트를 더한다.

```python
def test_ensure_creates_seven_replacing_tables():
    ch = _FakeCH()
    chm.ensure_market_tables(ch)
    joined = "\n".join(ch.commands)
    for t in ("market_index_daily", "investor_daily", "fundamentals_periodic", "macro_series", "investor_detail_daily",
              "stock_lending_daily", "stock_credit_daily"):
        assert f".{t}" in joined
    assert joined.count("ReplacingMergeTree(ingested_at)") == 7
    assert joined.count("CREATE TABLE IF NOT EXISTS") == 7
    assert "settle_date       Date" in joined and "loan_supply_rate  Nullable(Float64)" in joined


def test_upsert_credit_rows():
    ch = _FakeCH()
    rec = {"date": date(2026, 12, 1), "settle_date": date(2026, 12, 3), "loan_new_qty": 1, "loan_repay_qty": 2,
           "loan_bal_qty": 3, "loan_bal_amt": 40000, "loan_bal_rate": 0.27, "loan_supply_rate": None,
           "short_bal_qty": 5, "short_bal_amt": 60000}
    assert chm.upsert_credit_daily("005930", [rec], client=ch) == 1
    table, rows, cols = ch.inserts[0]
    assert table.endswith(".stock_credit_daily")
    assert cols == ["ticker", "date", "settle_date", "loan_new_qty", "loan_repay_qty", "loan_bal_qty", "loan_bal_amt",
                    "loan_bal_rate", "loan_supply_rate", "short_bal_qty", "short_bal_amt"]
    assert rows[0] == ["005930", date(2026, 12, 1), date(2026, 12, 3), 1, 2, 3, 40000, 0.27, None, 5, 60000]
```

- [ ] **Step 2: 실패 확인** — `tests/test_clickhouse_market.py` → `AttributeError: upsert_credit_daily`.
- [ ] **Step 3: 구현** — `LENDING_DDL` 아래에 추가하고 `ALL_DDL` 끝에 `CREDIT_DDL`, `upsert_lending_daily` 아래에 적재 함수.

```python
# 종목별 신용잔고 일별추이(KIS FHPST04760000) — date=매매일, settle_date=결제일(+2영업일, 최신 행은 2거래일 늦다).
# 금액=원(KIS 만원 × 1e4), 비율·공여율=%. 설계 docs/superpowers/specs/2026-12-04-credit-balance-design.md
CREDIT_COLUMNS = ("settle_date", "loan_new_qty", "loan_repay_qty", "loan_bal_qty", "loan_bal_amt", "loan_bal_rate",
                  "loan_supply_rate", "short_bal_qty", "short_bal_amt")
CREDIT_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.stock_credit_daily
(
    ticker            String,
    date              Date,
    settle_date       Date,
    loan_new_qty      Int64,
    loan_repay_qty    Int64,
    loan_bal_qty      Int64,
    loan_bal_amt      Int64,
    loan_bal_rate     Float64,
    loan_supply_rate  Nullable(Float64),
    short_bal_qty     Int64,
    short_bal_amt     Int64,
    ingested_at       DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(date)
ORDER BY (ticker, date)
"""


def upsert_credit_daily(ticker: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "date", *CREDIT_COLUMNS]
    rows = [[ticker, r["date"], *(r[c] for c in CREDIT_COLUMNS)] for r in records]
    return _insert("stock_credit_daily", rows, cols, client)
```

모듈 docstring 첫 줄에 `·종목별 신용잔고` 를 더한다.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS.
- [ ] **Step 5: 커밋** — `feat(collector): 종목별 신용잔고 CH 테이블 stock_credit_daily`

---

### Task 2: KIS 신용잔고 호출·정규화·쪽 넘김

**Files:** Modify `backend/apps/collector/kis/client.py` · Create `backend/apps/collector/credit.py` · Test `backend/tests/test_kis_credit.py`

- [ ] **Step 1: 실패하는 테스트** (`backend/tests/test_kis_credit.py`)

```python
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
```

- [ ] **Step 2: 실패 확인** — `ModuleNotFoundError: apps.collector.credit`.
- [ ] **Step 3: 구현** — `kis/client.py` 상수 묶음(`TR_FLUCTUATION` 아래)에:

```python
# 국내주식 신용잔고 일별추이 — 신용 필드는 UN·J 가 같아(2026-12-04 실측) J 만 부른다(UN→J 규칙의 예외,
# docs/data-collection.md). FID_INPUT_DATE_1 은 결제일 기준 이하, 1회 30행.
TR_DAILY_CREDIT = "FHPST04760000"
```

`get_investor_trade_daily` 아래에 메서드:

```python
    def get_daily_credit_balance(self, ticker: str, settle_yyyymmdd: str) -> list[dict]:
        """신용잔고 일별추이(output) — 결제일 settle_yyyymmdd 이하 최근 30행. 쪽 넘김은 apps.collector.credit."""
        url = f"{self.cfg.base_url}/uapi/domestic-stock/v1/quotations/daily-credit-balance"
        params = {"FID_COND_MRKT_DIV_CODE": KRX_MARKET_CODE, "FID_COND_SCR_DIV_CODE": "20476",
                  "FID_INPUT_ISCD": ticker, "FID_INPUT_DATE_1": settle_yyyymmdd}
        return _as_list(self._request_with_retry("get", url, TR_DAILY_CREDIT, params).get("output"))
```

`backend/apps/collector/credit.py`:

```python
"""종목별 신용잔고(KIS FHPST04760000) — 응답 정규화·결제일 기준 쪽 넘김.

실측(2026-12-04, docs/superpowers/specs/2026-12-04-credit-balance-design.md):
- 행마다 deal_date(매매일)·stlm_date(결제일 = +2영업일). 저장 날짜는 매매일 — 최신 행은 항상 2거래일 늦다.
- 금액(whol_loan_rmnd_amt·whol_stln_rmnd_amt)은 만원 → 원(× 10,000). 비율·공여율은 %.
- FID_INPUT_DATE_1 은 결제일 이하로 거른다 → 다음 쪽은 (가장 오래된 결제일 − 1일).
  매매일로 옮기면 쪽 경계마다 2거래일이 빠진다.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

AMT_TO_WON = 10_000
PAGE_ROWS = 30
MAX_PAGES = 10


def _day(raw) -> date | None:
    s = str(raw or "").strip()
    if len(s) != 8:
        return None
    try:
        return datetime.strptime(s, "%Y%m%d").date()
    except ValueError:
        return None


def _num(raw) -> float | None:
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if s in ("", "-"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _int(raw) -> int:
    v = _num(raw)
    return int(v) if v is not None else 0


def parse_credit(rows) -> list[dict]:
    """KIS output 행 → stock_credit_daily 행. 날짜나 융자 잔고 주수가 비면 버린다
    (빈 값을 0 으로 저장하면 그래프가 0 으로 꺼지고 5일 증감이 -100% 가 된다 — 키움 대차 때 겪은 함정)."""
    out = []
    for r in rows or []:
        d, s = _day(r.get("deal_date")), _day(r.get("stlm_date"))
        bal = _num(r.get("whol_loan_rmnd_stcn"))
        if d is None or s is None or bal is None:
            continue
        out.append({
            "date": d, "settle_date": s,
            "loan_new_qty": _int(r.get("whol_loan_new_stcn")),
            "loan_repay_qty": _int(r.get("whol_loan_rdmp_stcn")),
            "loan_bal_qty": int(bal),
            "loan_bal_amt": _int(r.get("whol_loan_rmnd_amt")) * AMT_TO_WON,
            "loan_bal_rate": _num(r.get("whol_loan_rmnd_rate")) or 0.0,
            "loan_supply_rate": _num(r.get("whol_loan_gvrt")),
            "short_bal_qty": _int(r.get("whol_stln_rmnd_stcn")),
            "short_bal_amt": _int(r.get("whol_stln_rmnd_amt")) * AMT_TO_WON,
        })
    return out


def fetch_credit(client, ticker: str, end: date, days: int = PAGE_ROWS) -> list[dict]:
    """결제일 end 이하 최근 days 거래일(매매일 오름차순). 30행씩 받아 결제일 기준으로 쪽을 넘긴다."""
    by_date: dict[date, dict] = {}
    settle = end
    for _ in range(MAX_PAGES):
        rows = parse_credit(client.get_daily_credit_balance(ticker, settle.strftime("%Y%m%d")))
        for r in rows:
            by_date.setdefault(r["date"], r)
        if len(rows) < PAGE_ROWS or len(by_date) >= days:
            break
        settle = min(r["settle_date"] for r in rows) - timedelta(days=1)
    return sorted(by_date.values(), key=lambda r: r["date"])[-days:]
```

- [ ] **Step 4: 통과 확인** — `tests/test_kis_credit.py` PASS.
- [ ] **Step 5: 커밋** — `feat(collector): KIS 신용잔고 호출·정규화·결제일 기준 쪽 넘김`

---

### Task 3: 신용잔고 Celery 태스크·파이프라인 단계

**Files:** Modify `backend/apps/collector/tasks/market_data.py` · Test `backend/tests/test_market_tasks.py`, `backend/tests/test_screener_task.py`

- [ ] **Step 1: 실패하는 테스트** — `test_market_tasks.py` 끝에:

```python
def test_credit_task_uses_analysis_universe_and_days(monkeypatch):
    from apps.collector import credit as kis_credit

    monkeypatch.setattr(md, "_analysis_tickers", lambda: [MasterStock("005930", "삼성전자", "KOSPI")])
    monkeypatch.setattr(md.chm, "ensure_market_tables", lambda: None)
    seen = {}

    def fake_run(collect_one, limit, source, rate, workers, tickers=None):
        seen["tickers"] = [t.ticker for t in tickers]
        monkeypatch.setattr(kis_credit, "fetch_credit",
                            lambda c, t, end, days: seen.update(end=end, days=days) or [])
        monkeypatch.setattr(md.chm, "upsert_credit_daily", lambda t, rows: len(rows))
        collect_one("005930", object())
        return {"ok": 1}

    monkeypatch.setattr(md, "_run_universe", fake_run)
    out = md.collect_credit_daily(end="20261204")
    assert seen == {"tickers": ["005930"], "end": md.date(2026, 12, 4), "days": md.CREDIT_DAILY_DAYS}
    assert out == {"ok": 1, "days": 30, "end": "2026-12-04"}
    md.backfill_credit(end="20261204")
    assert seen["days"] == md.CREDIT_BACKFILL_DAYS == 60


def test_credit_task_skips_on_readonly(monkeypatch):
    monkeypatch.setenv("MARKET_DATA_SOURCE", "prod_readonly")
    monkeypatch.setattr(md, "_run_universe", lambda *a, **k: pytest.fail("KIS 를 부르면 안 됨"))
    assert md.collect_credit_daily() == {"skipped": "prod_readonly"}
```

`test_screener_task.py` 두 파이프라인 테스트의 `collect_lending_daily` 교체 줄 바로 아래에 각각:

```python
    monkeypatch.setattr(md, "collect_credit_daily", lambda: order.append("credit") or {})   # 첫 테스트
    monkeypatch.setattr(md, "collect_credit_daily", lambda: {})                              # 둘째 테스트
```

첫 테스트의 기대 순서를 `["daily", "idx", "investor", "investor_detail", "lending", "credit", "canslim", "themes", "groups", "screener", "patterns", "featured"]` 로 바꾼다.

- [ ] **Step 2: 실패 확인** — `AttributeError: collect_credit_daily`.
- [ ] **Step 3: 구현** — import 묶음에 `from apps.collector import credit as kis_credit`, 상수(대차 상수 아래):

```python
# 신용잔고(KIS FHPST04760000) — 매일 1회 호출(30행)로 겹쳐 받아 늦게 올라온 날도 채운다. 수동 백필 60거래일(2~3쪽).
CREDIT_DAILY_DAYS = 30
CREDIT_BACKFILL_DAYS = 60
```

`backfill_lending` 아래에:

```python
# ---------------------------------------------------------------- 신용잔고(KIS FHPST04760000)
def _credit_one(ticker: str, client, end: date, days: int) -> int:
    return chm.upsert_credit_daily(ticker, kis_credit.fetch_credit(client, ticker, end, days))


@celery_app.task(name="collector.collect_credit_daily")
def collect_credit_daily(end: str | None = None, limit: int | None = None, rate_per_sec: float | None = None,
                         workers: int | None = None, days: int | None = None) -> dict:
    """분석 대상 종목(보통주 — investor 단계와 같은 대상)의 신용잔고 일별추이 → stock_credit_daily.

    end: 결제일 기준일(기본 오늘 KST) — 최신 행은 매매일로 2거래일 늦다. days 기본 CREDIT_DAILY_DAYS(1쪽).
    공유 RateLimiter·실패 격리·2차 재시도는 _run_universe.
    """
    if (skip := readonly_skip("collector.collect_credit_daily")) is not None:
        return skip
    chm.ensure_market_tables()
    n_days = max(1, int(days if days is not None else CREDIT_DAILY_DAYS))
    d_end = idt.to_date(end, trading_day.now_kst().date())
    out = _run_universe(lambda t, c: _credit_one(t, c, d_end, n_days), limit, None, rate_per_sec, workers,
                        tickers=_analysis_tickers())
    return {**out, "days": n_days, "end": d_end.isoformat()} if isinstance(out, dict) else out


@celery_app.task(name="collector.backfill_credit")
def backfill_credit(days: int = CREDIT_BACKFILL_DAYS, end: str | None = None, limit: int | None = None,
                    rate_per_sec: float | None = None, workers: int | None = None) -> dict:
    """수동 백필 — 최근 days 거래일(기본 60, 결제일 기준 쪽 넘김). 끝나면 backfill_screener 로 credit_chg5 를 채운다."""
    return collect_credit_daily(end=end, limit=limit, rate_per_sec=rate_per_sec, workers=workers, days=days)
```

파이프라인 `steps` 에서 `("lending", ...)` 바로 뒤에 `("credit", lambda: collect_credit_daily()),`, docstring 의 `대차잔고(키움, 키 없으면 skipped) →` 뒤에 `신용잔고(KIS) →` 를 넣는다.

- [ ] **Step 4: 통과 확인** — `tests/test_market_tasks.py tests/test_screener_task.py` PASS.
- [ ] **Step 5: 커밋** — `feat(collector): 신용잔고 수집 태스크·20:30 파이프라인 credit 단계`

---

### Task 4: 금투협 클라이언트

**Files:** Create `backend/apps/collector/kofia/client.py` · Test `backend/tests/test_kofia_funds.py`

- [ ] **Step 1: 실패하는 테스트**

```python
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
```

- [ ] **Step 2: 실패 확인** — `ImportError: cannot import name 'client'`.
- [ ] **Step 3: 구현** — `backend/apps/collector/kofia/client.py`:

```python
"""금투협 종합통계(공공데이터포털 GetKofiaStatisticsInfoService) — 시장 신용융자·투자자예탁금. 키: DATA_GO_KR_API_KEY.

실측(2026-12-04, docs/superpowers/specs/2026-12-04-credit-balance-design.md 1-2):
- 응답 response.header.resultCode='00', response.body.items.item(배열, 1건이면 dict)·totalCount. 값은 문자열, 단위 원.
- basDt 는 익영업일 13시 이후 반영. 저장은 macro_series 에 억원(원 ÷ 1e8).
⚠️ 키가 쿼리스트링에 들어간다 → 예외 메시지·로그에 URL·requests 예외 원문을 남기지 않는다(KofiaError 는 키 없는 문장만,
   원인 예외도 끊는다 — from None).
"""
from __future__ import annotations

import os
from datetime import date, datetime

import requests

BASE_URL = "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService"
OP_CREDIT = "getGrantingOfCreditBalanceInfo"      # 신용공여 잔고 추이
OP_CAPITAL = "getSecuritiesMarketTotalCapitalInfo"  # 증시자금 추이
OPERATIONS = (OP_CREDIT, OP_CAPITAL)
PAGE_ROWS = 1000  # 2년(약 490영업일)이 한 쪽에 들어간다
MAX_PAGES = 5
WON_PER_EOK = 100_000_000
_TIMEOUT = 20
# (오퍼레이션, 응답 필드, macro_series id)
SERIES = (
    (OP_CREDIT, "crdTrFingWhl", "KOFIA:CREDIT_TOTAL"),
    (OP_CREDIT, "crdTrFingScrs", "KOFIA:CREDIT_KOSPI"),
    (OP_CREDIT, "crdTrFingKosdaq", "KOFIA:CREDIT_KOSDAQ"),
    (OP_CAPITAL, "invrDpsgAmt", "KOFIA:DEPOSIT"),
    (OP_CAPITAL, "brkTrdUcolMny", "KOFIA:UNSETTLED"),
)


class KofiaError(Exception):
    """금투협 호출 실패 — 메시지에 키·URL 을 넣지 않는다(로그·Celery 결과에 그대로 남으므로)."""


def api_key() -> str | None:
    k = (os.getenv("DATA_GO_KR_API_KEY") or "").strip()
    return k or None


def series_ids() -> list[str]:
    return [sid for _, _, sid in SERIES]


def series_for(op: str) -> list[tuple[str, str]]:
    """오퍼레이션의 (응답 필드, series_id) 목록."""
    return [(f, sid) for o, f, sid in SERIES if o == op]


def _day(raw) -> date | None:
    s = str(raw or "").strip()
    if len(s) != 8:
        return None
    try:
        return datetime.strptime(s, "%Y%m%d").date()
    except ValueError:
        return None


def _eok(raw) -> float | None:
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if s in ("", "-"):
        return None
    try:
        return float(s) / WON_PER_EOK
    except ValueError:
        return None


def to_observations(op: str, items: list[dict]) -> dict[str, list[tuple[date, float | None]]]:
    """응답 행 → series_id 별 (날짜, 억원). 날짜가 이상한 행은 버린다."""
    fields = series_for(op)
    out: dict[str, list[tuple[date, float | None]]] = {sid: [] for _, sid in fields}
    for it in items:
        d = _day(it.get("basDt"))
        if d is None:
            continue
        for field, sid in fields:
            out[sid].append((d, _eok(it.get(field))))
    return out


class KofiaClient:
    def __init__(self, key: str, session=None):
        self._key = key
        self._s = session or requests.Session()

    def close(self) -> None:
        self._s.close()

    def items(self, op: str, begin: date, end_exclusive: date) -> list[dict]:
        """basDt begin 이상 end_exclusive 미만의 모든 행(쪽을 넘겨 totalCount 까지)."""
        rows: list[dict] = []
        for page in range(1, MAX_PAGES + 1):
            params = {"serviceKey": self._key, "resultType": "json", "numOfRows": PAGE_ROWS, "pageNo": page,
                      "beginBasDt": f"{begin:%Y%m%d}", "endBasDt": f"{end_exclusive:%Y%m%d}"}
            try:
                resp = self._s.get(f"{BASE_URL}/{op}", params=params, timeout=_TIMEOUT)
            except requests.RequestException as e:
                raise KofiaError(f"금투협 {op} 요청 실패: {type(e).__name__}") from None
            if resp.status_code != 200:
                raise KofiaError(f"금투협 {op} HTTP {resp.status_code}")
            try:
                body = resp.json()
            except ValueError:
                raise KofiaError(f"금투협 {op} 응답이 JSON 이 아니에요(인증키·활용 신청 확인)") from None
            res = body.get("response") or {}
            head = res.get("header") or {}
            if str(head.get("resultCode")) != "00":
                raise KofiaError(f"금투협 {op} 오류 {head.get('resultCode')} {str(head.get('resultMsg'))[:80]}")
            b = res.get("body") or {}
            items = b.get("items")
            item = items.get("item") if isinstance(items, dict) else None
            got = item if isinstance(item, list) else ([item] if isinstance(item, dict) else [])
            rows += got
            if not got or len(rows) >= int(b.get("totalCount") or 0):
                break
        return rows
```

- [ ] **Step 4: 통과 확인** — `tests/test_kofia_funds.py` PASS.
- [ ] **Step 5: 커밋** — `feat(collector): 금투협 신용공여·증시자금 클라이언트`

---

### Task 5: 금투협 수집 태스크·beat

**Files:** Modify `backend/apps/collector/tasks/market_data.py`, `backend/apps/collector/celery_app.py` · Test `backend/tests/test_kofia_funds.py`

- [ ] **Step 1: 실패하는 테스트** — `test_kofia_funds.py` 끝에:

```python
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
```

- [ ] **Step 2: 실패 확인** — `AttributeError: module ... has no attribute 'kofia'`.
- [ ] **Step 3: 구현** — `market_data.py` import 에 `from apps.collector.kofia import client as kofia`, ECOS 국내 거시 블록 아래에:

```python
# ---------------------------------------------------------------- 금투협(공공데이터포털) 시장 신용융자·예탁금
KOFIA_BACKFILL_DAYS = 730  # 첫 수집 약 2년(차트 2년 칩)
KOFIA_OVERLAP_DAYS = 30


@celery_app.task(name="collector.collect_kofia_market_funds")
def collect_kofia_market_funds(today: date | None = None) -> dict:
    """신용융자(전체·코스피·코스닥)·투자자예탁금·위탁매매 미수금 → macro_series(KOFIA:*, 억원).

    쓰기 위치·prod_readonly 건너뛰기는 collect_ecos_macro 와 같다. 오퍼레이션 하나 실패가 다른 쪽을 막지 않는다.
    한 오퍼레이션의 시리즈 중 하나라도 비어 있으면 730일, 아니면 가장 늦은 최신일 − 30일부터 겹쳐 받는다.
    """
    key = kofia.api_key()
    if key is None:
        log.info("DATA_GO_KR_API_KEY 없음 — 금투협 시장 자금 수집 건너뜀")
        return {"skipped": "DATA_GO_KR_API_KEY 없음"}
    if market_data_readonly() and not local_client_configured():
        return readonly_skip("collector.collect_kofia_market_funds")
    today = today or date.today()
    ch = {"client": get_local_client()} if local_client_configured() else {}
    ok, failed, inserted = [], [], 0
    try:
        chm.ensure_market_tables(**ch)
    except Exception as e:  # noqa: BLE001
        log.warning("금투협 수집 실패(테이블): %s", type(e).__name__)
        return {"ok": [], "failed": [{"operation": "*", "error": type(e).__name__}], "inserted": 0}
    client = kofia.KofiaClient(key)
    try:
        for op in kofia.OPERATIONS:
            try:
                latests = [chm.latest_macro_date(sid, **ch) for _, sid in kofia.series_for(op)]
                start = (today - timedelta(days=KOFIA_BACKFILL_DAYS) if any(d is None for d in latests)
                         else min(latests) - timedelta(days=KOFIA_OVERLAP_DAYS))
                obs = kofia.to_observations(op, client.items(op, start, today + timedelta(days=1)))
                for sid, rows in obs.items():
                    inserted += chm.upsert_macro(sid, rows, **ch)
                ok.append(op)
            except kofia.KofiaError as e:
                log.warning("금투협 수집 실패 %s: %s", op, e)
                failed.append({"operation": op, "error": str(e)})
            except Exception as e:  # noqa: BLE001 — CH 오류 등. 원문에 키가 섞일 수 있어 종류만 남긴다
                log.warning("금투협 수집 실패 %s: %s", op, type(e).__name__)
                failed.append({"operation": op, "error": type(e).__name__})
    finally:
        client.close()
    log.info("금투협 수집: ok=%d failed=%d inserted=%d", len(ok), len(failed), inserted)
    return {"ok": ok, "failed": failed, "inserted": inserted}
```

`celery_app.py` 의 `collect-ecos-macro-evening` 아래에:

```python
    # 시장 신용융자·투자자예탁금(금투협, 공공데이터포털) — DATA_GO_KR_API_KEY 없으면 건너뜀.
    # 기준일 다음 영업일 13시 이후 반영 → 14:00 수집, 늦게 오르는 날은 18:30 안전망. 30일 겹쳐 받아 멱등.
    # READONLY_DISABLED_BEATS 에 넣지 않는다(ECOS 와 같이 개발 서버도 로컬 CH 에 수집).
    "collect-kofia-market-funds": {
        "task": "collector.collect_kofia_market_funds",
        "schedule": crontab(hour=14, minute=0, day_of_week="mon-fri"),
    },
    "collect-kofia-market-funds-retry": {
        "task": "collector.collect_kofia_market_funds",
        "schedule": crontab(hour=18, minute=30, day_of_week="mon-fri"),
    },
```

- [ ] **Step 4: 통과 확인** — `tests/test_kofia_funds.py tests/test_ecos.py` PASS.
- [ ] **Step 5: 커밋** — `feat(collector): 금투협 시장 자금 수집 태스크·평일 14:00·18:30 beat`

---

### Task 6: 데이터 현황 `credit`·`kofia_funds`

**Files:** Modify `backend/apps/stock_api/services/data_status.py` · Test `backend/tests/test_data_status.py`

- [ ] **Step 1: 실패하는 테스트** — 상수·라우트·env·기대값 수정과 새 테스트.

```python
# 상단 상수에
KOFIA_SECRET = "kofia-secret-value"
KOFIA_ROWS = [["KOFIA:CREDIT_TOTAL", D], ["KOFIA:CREDIT_KOSPI", D], ["KOFIA:CREDIT_KOSDAQ", D],
              ["KOFIA:DEPOSIT", D], ["KOFIA:UNSETTLED", D]]
```

`_routes` 의 `"macro"` 행 목록 끝에 `*KOFIA_ROWS` 를 더하고, 맨 앞(`"ref"` 앞)에 두 라우트:

```python
        "credit_lag": (f"uniqExact(date) FROM {DB}.daily_prices", [[2]]),
        "credit": (f"FROM {DB}.stock_credit_daily", [[D - timedelta(days=4), 2350]]),
```

`env` 픽스처에 `monkeypatch.setenv("DATA_GO_KR_API_KEY", KOFIA_SECRET)`.

`test_all_ok` 기대값:

```python
    assert list(got) == ["daily", "indices_kr", "indices_us", "investor", "credit", "fundamentals", "macro",
                         "macro_kr", "kofia_funds", "ipo", "canslim", "market_groups"]
    # 상태 dict 에 "credit": "ok", "kofia_funds": "ok" 추가
    assert got["credit"]["count"] == 2350 and "2거래일" in got["credit"]["note"]
    assert got["kofia_funds"]["count"] == 5 and got["kofia_funds"]["items"][0]["name"] == "신용융자 전체"
    assert out["settings"] == {"fred_key": True, "ecos_key": True, "data_go_kr_key": True, "q_cumulative": "true"}
    # 비노출 단언에 KOFIA_SECRET 추가
    assert SECRET not in dumped and ECOS_SECRET not in dumped and KOFIA_SECRET not in dumped
```

`test_stale_warn_and_off`: `monkeypatch.delenv("DATA_GO_KR_API_KEY")`, 단언 `assert got["kofia_funds"]["status"] == "off" and "DATA_GO_KR_API_KEY" in got["kofia_funds"]["note"]`, settings 기대값에 `"data_go_kr_key": False`.
`test_pipeline_client_failure_is_ignored`: `== 12`.

새 테스트:

```python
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
```

- [ ] **Step 2: 실패 확인** — `KeyError: 'credit'`.
- [ ] **Step 3: 구현** — `data_status.py`:

```python
from apps.collector.kofia import client as kofia   # import 묶음

KOFIA_STALE_DAYS = 10  # 익영업일 반영 + 연휴
KOFIA_LABELS = {"KOFIA:CREDIT_TOTAL": "신용융자 전체", "KOFIA:CREDIT_KOSPI": "신용융자 코스피",
                "KOFIA:CREDIT_KOSDAQ": "신용융자 코스닥", "KOFIA:DEPOSIT": "투자자예탁금",
                "KOFIA:UNSETTLED": "위탁매매 미수금"}
CREDIT_MAX_LAG = 3  # 신용잔고는 결제일 기준이라 매매일이 2거래일 늦은 게 정상 — 3거래일까지 허용


def _credit(ref: date | None) -> dict:
    label = "종목별 신용잔고(KIS)"
    rows = _query(f"SELECT date, uniqExact(ticker) FROM {DB}.stock_credit_daily "
                  f"WHERE date = (SELECT max(date) FROM {DB}.stock_credit_daily) GROUP BY date")
    d = _day(rows[0][0]) if rows else None
    if d is None:
        return _item("credit", label, unit="종목", status="empty", note="데이터가 없어요")
    lag = 0
    if ref is not None and d < ref:
        lag_rows = _query(f"SELECT uniqExact(date) FROM {DB}.daily_prices WHERE date > %(d)s AND date <= %(ref)s",
                          {"d": d, "ref": ref})
        lag = int(lag_rows[0][0]) if lag_rows else 0
    late = lag > CREDIT_MAX_LAG
    note = (f"기준 매매일 — 일봉보다 {lag}거래일 늦어요"
            + (f"({CREDIT_MAX_LAG}거래일 초과)" if late else "(결제일 기준이라 2거래일 늦는 게 정상)"))
    return _item("credit", label, d, int(rows[0][1]), "종목", "stale" if late else "ok", note)


def _kofia(today: date) -> dict:
    label = "시장 신용·예탁금(금투협)"
    specs = [(sid, KOFIA_LABELS[sid], KOFIA_STALE_DAYS) for sid in kofia.series_ids()]
    if kofia.api_key() is None:
        return _item("kofia_funds", label, None, len(specs), "시리즈", "off",
                     "DATA_GO_KR_API_KEY 가 없어 수집하지 않아요")
    out = _series_item("kofia_funds", label, today, specs)
    if out["status"] == "stale":
        out["note"] += f"({KOFIA_STALE_DAYS}일 기준)"
    return out
```

`_settings` 두 dict 에 `"data_go_kr_key": kofia.api_key() is not None` / `False` (ecos_key 뒤). `datasets` 에 investor 뒤 `_safe("credit", "종목별 신용잔고(KIS)", lambda: _credit(ref)),`, macro_kr 뒤 `_safe("kofia_funds", "시장 신용·예탁금(금투협)", lambda: _kofia(today)),`.

- [ ] **Step 4: 통과 확인** — `tests/test_data_status.py tests/test_market_status.py` PASS(후자가 settings 키를 단언하면 같이 고친다).
- [ ] **Step 5: 커밋** — `feat(stock_api): 데이터 현황에 종목별 신용잔고·금투협 시장 자금`

---

### Task 7: 수동 실행 작업 3개

**Files:** Modify `backend/apps/stock_api/services/admin_jobs.py` · Test `backend/tests/test_admin_jobs.py`

- [ ] **Step 1: 실패하는 테스트**

```python
def test_credit_and_kofia_jobs_registered():
    from apps.stock_api.services import admin_jobs as aj

    k = aj.JOBS["kofia_funds"]
    assert k.task == "collector.collect_kofia_market_funds" and k.writes_market_data is False and not k.uses_kis
    c = aj.JOBS["credit"]
    assert c.task == "collector.collect_credit_daily" and c.uses_kis and c.window_block == ("20:20", "21:30")
    b = aj.JOBS["backfill_credit"]
    assert b.task == "collector.backfill_credit" and b.kwargs == {"days": 60} and b.uses_kis
    assert "조건검색 60일 백필" in b.description
```

- [ ] **Step 2: 실패 확인** — `KeyError: 'kofia_funds'`.
- [ ] **Step 3: 구현** — `JOBS` 의 `bootstrap` 앞에:

```python
    # 금투협은 ECOS 처럼 개발 서버도 자기 CH 에 쓴다 → prod_readonly 에서도 실행 가능
    Job("kofia_funds", "시장 신용·예탁금(금투협) 수집",
        "금융투자협회 신용융자(전체·코스피·코스닥)·투자자예탁금·미수금을 받아요(처음이면 2년치)",
        "collector.collect_kofia_market_funds", "수 초", 600, writes_market_data=False),
    # 20:30 파이프라인과 KIS 초당 상한을 나눠 쓰지 않게 20:20~21:30 에는 막는다
    Job("credit", "종목별 신용잔고 수집", "분석 대상 종목의 최근 30거래일 신용잔고를 KIS 에서 받아요",
        "collector.collect_credit_daily", "2~3분", 1800, window_block=("20:20", "21:30"), uses_kis=True),
    Job("backfill_credit", "종목별 신용잔고 60일 백필",
        "최근 60거래일 신용잔고를 받아요. 끝나면 '조건검색 60일 백필'로 신용 지표를 채우세요",
        "collector.backfill_credit", "5~8분", 3600, {"days": 60}, window_block=("20:20", "21:30"), uses_kis=True),
```

- [ ] **Step 4: 통과 확인** — `tests/test_admin_jobs.py` PASS(작업 수를 단언하는 테스트가 있으면 3 늘린다).
- [ ] **Step 5: 커밋** — `feat(stock_api): 신용잔고·금투협 수동 실행 작업`

---

### Task 8: market_web 파이프라인 이름·키 설정 줄

**Files:** Modify `market_web/src/components/market/PipelineCard.tsx`, `market_web/src/pages/MarketStatus.tsx`, `market_web/src/types/marketAdmin.ts`

- [ ] **Step 1:** `STEP_LABEL` 에 `lending` 다음 줄 `credit: '신용잔고(KIS)',`.
- [ ] **Step 2:** `marketAdmin.ts` settings 타입을 `{ fred_key: boolean; ecos_key?: boolean; data_go_kr_key?: boolean; q_cumulative: ... }` 로(주석: 옛 서버 응답엔 없을 수 있음).
- [ ] **Step 3:** `MarketStatus.tsx` 의 ECOS API 키 `<div>` 바로 뒤에:

```tsx
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">공공데이터포털 API 키</dt>
                  <dd className={data.settings.data_go_kr_key ? 'text-emerald-600' : 'text-red-600'}>
                    {data.settings.data_go_kr_key ? '설정됨' : '없음'}
                  </dd>
                </div>
```

- [ ] **Step 4:** `cd market_web && npx tsc -b && npx vitest run` 통과.
- [ ] **Step 5: 커밋** — `feat(market_web): 파이프라인 신용잔고 단계 이름·공공데이터포털 키 표시`

---

### Task 9: 문서

**Files:** `backend/.env.example`, `README.md`, `docs/data-collection.md`

- [ ] `.env.example` 의 ECOS 줄 근처에 `# DATA_GO_KR_API_KEY=   # 공공데이터포털 금융위원회_금융투자협회종합통계정보 Decoding 키(없으면 금투협 수집 건너뜀)`.
- [ ] `README.md` 환경변수 표 `ECOS_API_KEY` 행 아래에 `DATA_GO_KR_API_KEY` 행(collector, 없음, 평일 14:00·18:30 `macro_series` `KOFIA:*` 억원, 없으면 건너뜀, 키가 쿼리스트링에 들어가 로그에 URL 을 남기지 않음, prod_readonly 는 `CLICKHOUSE_LOCAL_*` 있을 때만).
- [ ] `docs/data-collection.md` 의 하루 일정(3절)에 14:00·18:30 금투협, 파이프라인(4절) 단계 목록에 `credit`, 신용잔고 절에 태스크·수동 실행·`backfill_screener` 안내.
- [ ] 전체 백엔드 테스트 `uv run pytest -q -p no:warnings` 와 `uv run --with ruff ruff check apps tests` 통과 후 커밋 `docs: 신용잔고·금투협 수집 키·일정 기록`.

# 신용잔고·시장 자금 Phase 3 (스크리너 연계·조회 API) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `screener_daily` 에 `credit_rate`·`credit_chg5` 를 더해 조건검색 프리셋 2개·필터 2개로 쓰고, market_web `/credit` 화면이 쓸 관리자 조회 API 3개를 만든다.

**Architecture:** 대차잔고(`lending_chg5`)와 같은 경로 — `clickhouse_screener.load_credit` → `tasks/screener._load_flows` 의 `credit` 묶음 → `compute.stock_row` 가 `indicators.lending_chg_pct`(허용 지연 3거래일)와 새 `latest_within` 으로 계산. 조회 API 는 `services/credit_query.py`(CH 읽기·가공) + `routers/credit_admin.py`(SCREENER_VIEW, 스레드풀).

**Tech Stack:** Python 3.12, FastAPI, ClickHouse, Strawberry GraphQL, pytest.

설계: `docs/superpowers/specs/2026-12-04-credit-balance-design.md` 2절 6·8 · 기준 명세 4-3·6절.
테스트: `cd backend && REDIS_URL=redis://localhost:6379/5 uv run pytest -q -p no:warnings <파일>`

---

### Task 1: 스크리너 컬럼 `credit_rate`·`credit_chg5`

**Files:** `apps/collector/repositories/clickhouse_screener.py`, `apps/collector/screener/indicators.py`, `apps/collector/screener/compute.py`, `apps/collector/tasks/screener.py` · Test `tests/test_screener_compute.py`(또는 기존 compute 테스트 파일), `tests/test_screener_task.py`

- [ ] 실패 테스트:
  - `indicators.latest_within(dates, values, max_lag)` — 기준일부터 거꾸로 max_lag 거래일 안의 가장 최근 값, 없으면 None.
  - `stock_row(..., flow={"credit": {d: (qty, rate)}})` — 신용 행이 기준일보다 2거래일 늦어도 `credit_rate` = 그 행 비율, `credit_chg5` = (그 행 qty − 5거래일 전 qty) ÷ 5거래일 전 qty × 100. 4거래일 늦으면 둘 다 None. 신용 데이터가 없으면 None.
  - `ROW_COLUMNS[-2:] == ["credit_rate", "credit_chg5"]`, DDL·`_ADDED_COLUMNS` 에 두 컬럼(`Nullable(Float64)`).
  - `_load_flows` 가 `cs.load_credit` 결과를 `flows[t]["credit"]` 에 넣는다.
- [ ] 구현:

```python
# indicators.py
CREDIT_MAX_LAG = 3  # 신용잔고는 결제일 기준이라 매매일이 2거래일 늦다 — 1일 더 허용(설계 2-6)

def latest_within(dates: Sequence, values: Mapping, max_lag: int) -> object | None:
    """기준일(dates 마지막)부터 거꾸로 max_lag 거래일 안에서 values 에 있는 가장 최근 날짜의 값."""
    last = len(dates) - 1
    for i in range(last, max(-1, last - max_lag - 1), -1):
        if dates[i] in values:
            return values[dates[i]]
    return None
```

```python
# compute.stock_row — flow["credit"] = {date: (loan_bal_qty, loan_bal_rate)}
credit = flow.get("credit", {})
"credit_rate": (latest_within(dates, credit, CREDIT_MAX_LAG) or (None, None))[1],
"credit_chg5": ind.lending_chg_pct(dates, {d: q for d, (q, _r) in credit.items()}, max_lag=CREDIT_MAX_LAG),
```

```python
# clickhouse_screener.py — ROW_COLUMNS 끝, DDL 끝(ingested_at 앞), _ADDED_COLUMNS 끝
"credit_rate", "credit_chg5"
credit_rate Nullable(Float64), credit_chg5 Nullable(Float64)

def load_credit(as_of: date, days: int = 90, client=None, tickers=None) -> dict[str, dict]:
    """{ticker: {date: (융자 잔고 주수, 잔고 비율 %)}} — stock_credit_daily(KIS), as_of 이하 최근 days(달력일).
    테이블이 아직 없으면(첫 수집 전) {} → credit_* 는 모두 NULL."""
```

`tasks/screener._load_flows` 에 대차와 같은 모양으로 `cs.load_credit` → `["credit"]`.
- [ ] 통과 확인 후 커밋 `feat(collector): 스크리너 credit_rate·credit_chg5(신용잔고, 허용 지연 3거래일)`

### Task 2: 조건검색 프리셋·필터

**Files:** `apps/stock_api/services/screener_query.py`, `apps/stock_api/graphql/schema.py` · Test `tests/test_screener_query.py`

- [ ] 실패 테스트: `build_where("credit_high", {})` 에 `credit_rate >= 5.0`, `"credit_drop"` 에 `credit_chg5 <= -15.0`, `build_where(None, {"credit_rate_min": 3, "credit_rate_max": 8})` 이 두 조건을 만들고 min>max 면 뒤바꾸는(기존 `_PAIRS` 규칙) 동작. GraphQL `ScreenerFilterInput` 에 `creditRateMin`·`creditRateMax`.
- [ ] 구현: `CREDIT_HIGH_RATE = 5.0`, `CREDIT_DROP_PCT = -15.0`, `PRESETS` 2개, `_RANGES` 에 `("credit_rate_min", "credit_rate", ">=", 1, False)`·`max`, `_PAIRS` 에 쌍, GraphQL 입력 2필드와 설명 문자열에 프리셋 이름. 컬럼이 아직 없을 때 0건은 기존 `_is_missing_column` 방어가 맡는다.
- [ ] 커밋 `feat(stock_api): 조건검색 신용 프리셋 credit_high·credit_drop·신용비율 필터`

### Task 3: 조회 서비스 `credit_query`

**Files:** Create `apps/stock_api/services/credit_query.py` · Test `tests/test_credit_api.py`

- [ ] 실패 테스트(가짜 CH·가짜 종목 메타):
  - `overview(days)` — `macro_series` 의 `KOFIA:*` 를 날짜별로 합쳐 `series`(오래된 순), `summary` = 최신일 값과 직전일 대비 차이, `credit_to_deposit_pct` = 전체 ÷ 예탁금 × 100(소수 둘째 자리). 키 없으면 `configured=false`. 행이 없거나 테이블이 없으면 `latest_date=None, summary=None, series=[]`.
  - `ranking(mode, market, sort, order, page, page_size)` — 최신 매매일과 그 5번째 앞 매매일(신용 테이블 날짜 기준) 두 날짜 행으로 `chg5_pct` 계산, 분석 대상 종목만(이름·시장·업종), mode 별 기본 정렬·`surge_5d`/`drop_5d` 는 `chg5_pct` 있는 행만, `None` 은 정렬 방향과 무관하게 맨 뒤, `rank` 는 전체 정렬 순번, 페이징 `total·page·page_size·pages·date·items`. 테이블이 없으면 0건.
  - `stock(ticker, days)` — 오래된 순 `items`, `latest_date·latest_rate·latest_amt·chg5_pct`(마지막 행 vs 6번째 뒤 행), 없으면 `items=[]`·나머지 None.
- [ ] 구현: CH 는 `shared.clickhouse_schema.get_client`(상용 읽기 — ECOS·FRED 화면과 같은 경로), 종목 메타는 `market_repo.analysis_universe` + `group_profile_map` + `screener_query._sector_names`.
- [ ] 커밋 `feat(stock_api): 신용잔고·시장 자금 조회 서비스`

### Task 4: 관리자 라우터 `/api/v1/admin/market/credit`

**Files:** Create `apps/stock_api/routers/credit_admin.py`, Modify `apps/stock_api/main.py` · Test `tests/test_credit_api.py`

- [ ] 실패 테스트: 세 경로가 SCREENER_VIEW 관리자에게 200(서비스는 monkeypatch), 일반 사용자 403, `days`·`page_size`·`mode` 범위 밖 422, 잘못된 종목 코드 422.
- [ ] 구현: `GET /overview?days=180(30~730)`, `GET /ranking?mode&market&sort&order&page&page_size(5~100)`, `GET /stocks/{ticker}?days=120(1~500)`, 모두 `run_in_threadpool`.
- [ ] 백엔드 전체 테스트·ruff(E9,F) 후 커밋 `feat(stock_api): 신용잔고 관리자 조회 API 3개`

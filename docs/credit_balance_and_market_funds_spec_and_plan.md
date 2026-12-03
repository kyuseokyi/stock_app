# 시장 신용융자·투자자예탁금(금투협) & 종목별 신용잔고(KIS) 수집 및 `market_web` 표시 설계·구현 플랜

> 작성일: 2026-12-03  
> 대상: `backend` (`collector` · `stock_api` · ClickHouse) + `market_web` (`/credit` 신규 메뉴 및 종목 상세/검증 통합)  
> ⚠️ **범위 & 회귀 방지 원칙**:
> - 일반 사용자 화면(`web_client`, `mobile`) 및 동결된 `admin_web` 옛 시장 화면(`CLAUDE.md` 8번)은 수정하지 않는다.
> - KIS 시세 기반 종목별 신용잔고는 시세 비노출(A안) 정책에 따라 **관리자 전용 `market_web` + `SCREENER_VIEW` RBAC** 내부에만 노출한다.
> - 금투협(공공데이터포털) 시장 전체 통계는 기존 `macro_series`에 `KOFIA:*`로 저장하므로, 향후 원할 때 일반 `web_client` 시장 탭으로 확장하기 쉬운 구조로 설계한다.

---

## 1. 목표 및 확정 요구사항 (2026-12-03)

| 항목 | 확정 내용 | 비고 |
|---|---|---|
| **수집 범위** | **2트랙 모두 수집**<br>① 금투협(FreeSIS) 시장 전체 신용융자·투자자예탁금<br>② KIS Open API 종목별 신용잔고 일별추이 | 시장 전체 레버리지·유동성 흐름 + 개별 종목 신용잔고 과열/청산 추적을 동시에 지원 |
| **표시 화면** | **`market_web` 전용 메뉴 신설 (`/credit`, `신용·자금 현황`)** + **기존 종목 상세/검증에 종목별 신용잔고 차트 통합** | `데이터 검증`, `정배열 스크리너`, `급등락·거래대금 분석`, `조건검색` 상세에 `StockCreditCard` 통합 |
| **종목 수집 방식** | **분석 대상 전종목 일별 수집(ClickHouse 저장)** + **신용잔고 상위 랭킹 & 조건검색(`screener_daily`) 연계** | 기존 키움 대차잔고(`stock_lending_daily`)·수급(`investor_daily`)과 동일한 멱등 파이프라인 |

---

## 2. 데이터 출처 및 API 명세

### 2-1. 시장 전체 신용융자·투자자예탁금 (금융투자협회 FreeSIS → 공공데이터포털 Open API)
- **서비스명**: 공공데이터포털(`data.go.kr`) **`금융위원회_금융투자협회종합통계정보`** (`GetKofiaStatisticsInfoService`)
- **비용·약관**: 무료 공공데이터 Open API (웹 스크래핑 금지, 공식 REST JSON 사용)
- **인증키**: 환경변수 **`DATA_GO_KR_API_KEY`** (미설정 시 `{"skipped": "DATA_GO_KR_API_KEY 없음"}`으로 안전하게 건너뜀 — 기존 `ECOS_API_KEY`·`FRED_API_KEY` 패턴 동일)
- **오퍼레이션 2종**:
  1. `getGrantingOfCreditBalanceInfo` — **신용공여 잔고 추이** (전체 신용거래융자 잔고, 유가증권/KOSPI 신용융자, 코스닥/KOSDAQ 신용융자, 신용대주 등)
  2. `getSecuritiesMarketTotalCapitalInfo` — **증시자금 추이** (**투자자예탁금**, 위탁매매 미수금 등)
- **갱신 특성**: 일 1회, 기준일자 기준 **영업일 익일 13:00 이후** 반영 → 평일 **14:00 KST** 1차 수집 + **18:30 KST** 재시도 안전망.

### 2-2. 종목별 신용잔고 일별추이 (한국투자증권 KIS Open API)
- **API**: 국내주식 일별 신용잔고 (`GET /uapi/domestic-stock/v1/quotations/daily-credit-balance`)
- **TR ID**: **`FHPST04760000`**
- **인증키**: 기존 `KIS_APP_KEY` / `KIS_APP_SECRET` (실전 도메인) 그대로 사용 — 추가 발급 불필요.
- **요청 파라미터**:
  - `FID_COND_MRKT_DIV_CODE`: **`UN` 우선 → 빈 응답/미지원 시 `J` 폴백** 여부를 **Step 1 실측 Probe**에서 확정 (`CLAUDE.md` KIS 규칙 준수; 신용잔고는 KRX 집계 성격이라 `J`만 지원할 가능성 높음 → 실측 후 확정)
  - `FID_COND_SCR_DIV_CODE`: `"20476"`
  - `FID_INPUT_ISCD`: 종목코드 6자리 (예: `"005930"`)
  - `FID_INPUT_DATE_1`: 기준일자 `YYYYMMDD` (해당 일자 이전 최근 약 30거래일 일괄 반환)
- **소요 시간 & 한도**:
  - 1회 호출당 최근 약 30거래일을 한 번에 주므로, 매일 정기 수집 시 종목당 **1회 호출**만으로 겹침 수집 완료.
  - 분석 대상 보통주 약 2,000종목 기준, 기존 `KIS_WORKERS=4`·공유 RateLimiter(`prod 15/s`)로 **약 2~3분 소요** (`investor_daily`와 동일 수준).
- **참고(보조 TR)**: KIS `FHKST17010000` (`/uapi/domestic-stock/v1/ranking/credit-balance`, 신용잔고 상위)은 전종목 CH 적재 시 ClickHouse에서 시장·비율·금액·5일 증감별로 자유롭게 랭킹 조회가 가능하므로 필수 의존하지 않으며, 실측 대조 검증 용도로만 참고한다.

---

## 3. 실측 Probe 우선 원칙 (Phase 1 필수 선행)

> 기존 키움 대차잔고([`docs/superpowers/specs/2026-11-16-kiwoom-client-probe-design.md`](superpowers/specs/2026-11-16-kiwoom-client-probe-design.md))와 동일하게, **파서·테이블 적재를 확정하기 전에 실제 API 응답의 영문 키·단위·시차를 프로브 스크립트로 1회 실측**한다.

1. **금투협 프로브 (`backend/apps/collector/kofia/probe.py`)**:
   - 실행: `uv run python -m apps.collector.kofia.probe`
   - 최근 5영업일의 `getGrantingOfCreditBalanceInfo` 및 `getSecuritiesMarketTotalCapitalInfo` 원본 키 목록·샘플 값·단위(원/백만원/억원)·`basDt` 최신일 확인. (API 키·토큰 절대 미출력)
2. **KIS 일별신용잔고 프로브 (`backend/apps/collector/kis/probe_credit.py`)**:
   - 실행: `uv run python -m apps.collector.kis.probe_credit --tickers 005930,000660`
   - 확인 항목:
     - `FID_COND_MRKT_DIV_CODE`: `"UN"` vs `"J"` 응답 여부 및 값 일치 여부
     - 응답 배열 키 (`output` vs `output1`), 영문 필드명(`stck_bsop_date`, 융자 신규/상환/잔고주수/잔고금액/잔고비율/공여율, 대주 잔고 등)
     - 금액 단위(원 vs 백만원), 수량 단위(주 vs 천주), 1회 호출 반환 거래일 수, 과거 페이징 동작 여부
     - 장 마감 직후(20:30) 당일 신용잔고 반영 여부(D+0 확정 vs D+1 지연)

---

## 4. 데이터 저장소 설계 (ClickHouse)

### 4-1. 시장 전체 신용·증시자금 — 기존 `macro_series` 재사용 (신규 테이블 없음)
기존 [`backend/apps/collector/repositories/clickhouse_market.py`](../backend/apps/collector/repositories/clickhouse_market.py#L88-L98)의 `macro_series(series_id, date, value, ingested_at)`에 `KOFIA:` 접두어로 저장한다.

| `series_id` | 지표명 | 저장 단위 | 출처 오퍼레이션 |
|---|---|---|---|
| `KOFIA:CREDIT_TOTAL` | 신용거래융자 전체 잔고 | 억원 (`Float64`) | `getGrantingOfCreditBalanceInfo` |
| `KOFIA:CREDIT_KOSPI` | 유가증권(KOSPI) 신용융자 잔고 | 억원 (`Float64`) | `getGrantingOfCreditBalanceInfo` |
| `KOFIA:CREDIT_KOSDAQ` | 코스닥(KOSDAQ) 신용융자 잔고 | 억원 (`Float64`) | `getGrantingOfCreditBalanceInfo` |
| `KOFIA:DEPOSIT` | 투자자예탁금 | 억원 (`Float64`) | `getSecuritiesMarketTotalCapitalInfo` |
| `KOFIA:UNSETTLED` | 위탁매매 미수금 *(응답 존재 시)* | 억원 (`Float64`) | `getSecuritiesMarketTotalCapitalInfo` |

- **쓰기 위치**: 기존 FRED·ECOS와 동일하게 `CLICKHOUSE_LOCAL_*` 설정 시 개발 로컬 CH에 쓰기(`MARKET_DATA_SOURCE=prod_readonly` 환경에서도 정상 수집).
- **단위 정규화**: Probe로 원본 단위(원/백만원/억원)를 확인한 뒤 저장 시 **억원**으로 통일 정규화(조 단위 표시는 프론트엔드 포맷터 처리).

### 4-2. 종목별 신용잔고 — 신규 테이블 `stock_credit_daily`
기존 `stock_lending_daily`(키움 대차잔고)와 동일한 패턴으로 [`backend/apps/collector/repositories/clickhouse_market.py`](../backend/apps/collector/repositories/clickhouse_market.py)의 `ALL_DDL`에 추가한다(`ensure_market_tables()`로 멱등 자동 생성).

```sql
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.stock_credit_daily
(
    ticker            String,
    date              Date,
    loan_new_qty      Int64,             -- 융자 신규 주수 (주)
    loan_repay_qty    Int64,             -- 융자 상환 주수 (주)
    loan_bal_qty      Int64,             -- 융자 잔고 주수 (주)
    loan_bal_amt      Int64,             -- 융자 잔고 금액 (원)
    loan_bal_rate     Float64,           -- 신용잔고 비율 (%, 상장주식수 대비)
    loan_supply_rate  Nullable(Float64), -- 공여율 (%, 당일 거래량 대비 융자 신규)
    short_bal_qty     Int64,             -- 대주 잔고 주수 (주, 없으면 0)
    short_bal_amt     Int64,             -- 대주 잔고 금액 (원, 없으면 0)
    ingested_at       DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(date)
ORDER BY (ticker, date)
```

- 조회 시 항상 **`FINAL`** 사용 (`CLAUDE.md` 규칙 4 준수).
- 금액은 원 단위로 통일(`stock_lending_daily.balance_amt`와 일관성 유지 — Probe에서 백만원 단위면 `× 1_000_000` 변환).

### 4-3. 스크리너 연계 (`screener_daily` 컬럼 추가)
기존 [`backend/apps/collector/repositories/clickhouse_screener.py`](../backend/apps/collector/repositories/clickhouse_screener.py)의 `ROW_COLUMNS` **맨 끝**에 2개 컬럼을 추가해 기존 컬럼 순서를 100% 보존한다(`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 멱등 적용):
- `credit_rate Nullable(Float64)` — 기준일 최신 신용잔고 비율(%)
- `credit_chg5 Nullable(Float64)` — 5거래일 신용잔고 증감률(%) = `(기준일 loan_bal_qty − 5거래일 전 loan_bal_qty) ÷ 5거래일 전 loan_bal_qty × 100`
  - 기존 `lending_chg5`와 동일 규칙: 기준일로부터 **최대 2거래일 이전** 행까지 허용(20:30 계산 시점 신용잔고 확정 시차 대비), 5거래일 전 잔고가 0이거나 행이 없으면 `NULL`.
- **조건검색 프리셋·필터 추가 (`screener_query.py` & GraphQL `ScreenerFilterInput`)**:
  - 프리셋 `credit_high`: `credit_rate >= 5.0` (신용잔고비율 5% 이상 과열 주의 종목)
  - 프리셋 `credit_drop`: `credit_chg5 <= -15.0` (5거래일 신용잔고 15% 이상 급감 — 매물 소화/청산)
  - 커스텀 필터(선택): `creditRateMin`, `creditRateMax`
  - 배포 직후 `compute_screener`가 컬럼을 추가하기 전에 호출되어도 기존 `lending_chg5` 방어 로직처럼 오류 대신 빈 결과(0건)를 반환하도록 처리.

---

## 5. Celery 수집 태스크 & 스케줄 설계

### 5-1. 신규 태스크 (`backend/apps/collector/tasks/market_data.py`)
1. **`collector.collect_kofia_market_funds(today: date | None = None)`**:
   - `DATA_GO_KR_API_KEY` 없으면 `{"skipped": "DATA_GO_KR_API_KEY 없음"}`.
   - 각 `KOFIA:*` 시리즈의 최신일을 확인해 최초 실행 시 최근 **730일(약 2년)** 백필, 이후 최근 **30일** 겹침 수집(`ReplacingMergeTree` 멱등).
   - 실패 시 로그에 API 키가 절대 노출되지 않도록 마스킹(`redact`) 처리.
2. **`collector.collect_credit_daily(end: str | None = None, limit: int | None = None, rate_per_sec: float | None = None, workers: int | None = None)`**:
   - `readonly_skip("collector.collect_credit_daily")` 가드 적용(`prod_readonly` 개발 서버 중복 KIS 호출 방지).
   - 분석 대상 보통주(`_analysis_tickers()`) 대상으로 KIS `FHPST04760000` 병렬 수집(`_run_universe` 재사용) → `chm.upsert_credit_daily`.
   - 첫 종목에서 인증/권한/TR 오류가 나면 즉시 중단해 헛호출 방지(기존 `kiwoom_lending` 안전장치 계승).
3. **`collector.backfill_credit(days: int = 60, end: str | None = None, limit: int | None = None)`**:
   - 수동 백필용(기본 60거래일). 1회 호출 반환 일수(약 30거래일)를 넘기면 `FID_INPUT_DATE_1`을 직전 최소 날짜 - 1일로 밀어 2~3회 페이징 수집.
   - 완료 후 `collector.backfill_screener` 실행 안내(또는 `bootstrap_data` 단계 편입).

### 5-2. 스케줄 및 파이프라인 연결 (`backend/apps/collector/celery_app.py`)
- **일일 파이프라인 (`collector.daily_market_pipeline`, 매일 20:30)**:
  - `... → investor_detail → lending → credit → canslim → themes_kiwoom → market_groups → screener → patterns`
  - `credit` 단계가 `screener` 앞에 위치해 당일(또는 직전 확정일) 신용잔고 지표가 조건검색에 바로 반영된다.
- **금투협 공공데이터 Beat 스케줄 (신규 2개)**:
  - `"collect-kofia-market-funds"`: 평일 **14:00 KST** (`crontab(hour=14, minute=0, day_of_week="mon-fri")`)
  - `"collect-kofia-market-funds-retry"`: 평일 **18:30 KST** (`crontab(hour=18, minute=30, day_of_week="mon-fri")`)
  - `READONLY_DISABLED_BEATS`에는 **넣지 않음** (ECOS/FRED와 동일하게 개발 서버 로컬 CH에도 수집 유지).
- **데이터 현황 & 수동 실행 연동**:
  - `backend/apps/stock_api/services/data_status.py`: `시장 신용·예탁금(금투협)` (`kofia_funds`, 일별 연휴 고려 `stale_days=10`) 및 `종목별 신용잔고(KIS)` (`credit`, 기준 거래일과 비교) 항목 추가.
  - `backend/apps/stock_api/services/admin_jobs.py`: 수동 실행 작업 `collect_kofia_market_funds`, `collect_credit_daily`, `backfill_credit` 등록(`DATA_PIPELINE` 권한).
  - `market_web/src/components/market/PipelineCard.tsx`: `STEP_LABEL`에 `credit: '종목별 신용잔고(KIS)'` 추가.

---

## 6. 백엔드 조회 API 설계 (`stock_api`)

신규 라우터 `backend/apps/stock_api/routers/credit_admin.py` (prefix `/api/v1/admin/market/credit`) + 서비스 `backend/apps/stock_api/services/credit_query.py`.  
모든 조회 API는 **`require_permission(P.SCREENER_VIEW)`**로 보호한다.

### 6-1. `GET /api/v1/admin/market/credit/overview`
- **Query**: `days: int = Query(180, ge=30, le=730)`
- **응답**:
  ```json
  {
    "configured": true,
    "latest_date": "2026-12-02",
    "summary": {
      "credit_total": 184200.0,
      "credit_total_diff": 1250.5,
      "credit_kospi": 102100.0,
      "credit_kospi_diff": 620.0,
      "credit_kosdaq": 82100.0,
      "credit_kosdaq_diff": 630.5,
      "deposit": 542300.0,
      "deposit_diff": -3100.0,
      "credit_to_deposit_pct": 33.97
    },
    "series": [
      {
        "date": "2026-06-05",
        "credit_total": 175000.0,
        "credit_kospi": 96000.0,
        "credit_kosdaq": 79000.0,
        "deposit": 530000.0
      }
    ]
  }
  ```
- 데이터가 없거나 키 미설정이면 500 대신 `latest_date: null, summary: null, series: []` 반환.

### 6-2. `GET /api/v1/admin/market/credit/ranking`
- **Query**:
  - `mode: Literal["rate_high", "amt_high", "surge_5d", "drop_5d"] = "rate_high"`
  - `market: Literal["ALL", "KOSPI", "KOSDAQ"] = "ALL"`
  - `sort: Literal["loan_bal_rate", "loan_bal_amt", "loan_bal_qty", "chg5_pct", "name"] | None = None`
  - `order: Literal["asc", "desc"] | None = None`
  - `page: int = Query(1, ge=1)`, `page_size: int = Query(30, ge=5, le=100)`
- **동작**:
  - `stock_credit_daily FINAL`의 최신 기준일(`max(date)`) 전체 종목과 5거래일 전 잔고를 조회해 `chg5_pct` 계산 + PG `stock_meta`(종목명·시장·업종) 결합.
  - `mode`별 기본 정렬:
    - `rate_high`: `loan_bal_rate desc`
    - `amt_high`: `loan_bal_amt desc`
    - `surge_5d`: `chg5_pct desc` (`chg5_pct IS NOT NULL`)
    - `drop_5d`: `chg5_pct asc` (`chg5_pct IS NOT NULL`)
  - 전체 정렬 후 서버 사이드 페이징(`total`, `page`, `page_size`, `pages`, `date`, `items`) + `rank` 부여. (`None` 값은 `asc`/`desc` 상관없이 항상 맨 뒤 배치)

### 6-3. `GET /api/v1/admin/market/credit/stocks/{ticker}`
- **Query**: `days: int = Query(120, ge=1, le=500)`
- **응답**:
  ```json
  {
    "ticker": "005930",
    "latest_date": "2026-12-02",
    "latest_rate": 1.12,
    "latest_amt": 421000000000,
    "chg5_pct": 4.8,
    "items": [
      {
        "date": "2026-06-10",
        "loan_new_qty": 120000,
        "loan_repay_qty": 95000,
        "loan_bal_qty": 7200000,
        "loan_bal_amt": 410000000000,
        "loan_bal_rate": 1.08,
        "short_bal_qty": 0,
        "short_bal_amt": 0
      }
    ]
  }
  ```
- 오래된 순(`ASC`) 반환. 테이블 미생성/데이터 없음 시 `items: []` 안전 반환.

---

## 7. `market_web` 프론트엔드 설계

### 7-1. 사이드바 메뉴 및 라우트 추가
- [`market_web/src/lib/navPermissions.ts`](../market_web/src/lib/navPermissions.ts) `종목 분석` 그룹에 추가:
  ```ts
  { to: '/credit', label: '신용·자금 현황', icon: '💳', perms: ['SCREENER_VIEW'] }
  ```
- [`market_web/src/App.tsx`](../market_web/src/App.tsx)에 `<Route path="credit" element={<RequirePermission perms={NAV_PERMS['/credit']}><MarketCredit /></RequirePermission>} />` 추가.

### 7-2. 신규 페이지 `MarketCredit.tsx` (`/credit`)
1. **상단 — 시장 전체 신용융자 & 투자자예탁금 (금융투자협회)**:
   - **KPI 카드 4종** (숫자 `tabular-nums`, 1조 이상 `XX.XX조`, 미만 `X,XXX억`, 전일 대비 `+/-` 색상):
     - 전체 신용융자 잔고 (+ 전일 증감)
     - 코스피 신용융자 (+ 전일 증감)
     - 코스닥 신용융자 (+ 전일 증감)
     - 투자자예탁금 (+ 예탁금 대비 신용융자 비율 `%` 배지)
   - **시계열 차트** (`echarts-for-react` 이중 Y축):
     - 좌축: 신용융자 잔고 (전체 / 코스피 / 코스닥 토글)
     - 우축: 투자자예탁금
     - 기간 칩: `3개월(90일)` · `6개월(180일, 기본)` · `1년(365일)` · `2년(730일)`
   - 데이터 미수집/키 미설정 시 빈 상태 안내 카드 표시 (하단 KIS 종목 랭킹은 독립적으로 정상 표시!).
2. **하단 — 종목별 신용잔고 랭킹 (KIS)**:
   - **4개 분류 탭**: `신용비율 상위` (`rate_high`) · `신용금액 상위` (`amt_high`) · `5일 신용 급증` (`surge_5d`) · `5일 신용 급감` (`drop_5d`)
   - **시장 필터 칩**: `전체` · `KOSPI` · `KOSDAQ`
   - **목록 테이블 (컬럼 헤더 클릭 정렬 + 페이징, 30건/쪽)**:
     - 열: `순위` · `종목(업종·시장)` · `신용비율(%)` · `신용잔고(억원)` · `5일 증감(%)` · `잔고주수`
     - 모바일(`md` 미만)은 카드 목록 + 필터 바 내 정렬 `<select>`·오름/내림 토글
   - **우측 상세 패널** (모바일은 `FullScreenSheet`):
     - 선택한 종목의 **`StockCreditCard`** (120거래일 신용잔고 금액 막대 + 신용비율 % 선)
     - `StockDailyChart` (일봉 차트)
     - 바로가기 링크: `🧠 AI 심층 분석 열기 →` (`/ai-lab?ticker=...`), `데이터 검증 열기 →` (`/verify?ticker=...`)

### 7-3. 공용 컴포넌트 `StockCreditCard.tsx` (기존 종목 상세/검증 통합)
- 위치: `market_web/src/components/market/StockCreditCard.tsx`
- TanStack Query (`screenerQueries.credit.stock(ticker)`)로 `GET /api/v1/admin/market/credit/stocks/{ticker}` 호출.
- **표시 내용**:
  - 헤더: `신용잔고 추이 (KIS)` + 최신 기준일 + 요약 1줄(`잔고비율 X.XX% · 잔고 XXX억 · 5일 +X.X%`)
  - 차트: 최근 120거래일 **융자 잔고 금액(막대)** + **신용잔고비율 %(선)** 이중축 미니 차트 (`echarts-for-react`)
  - 설명 한 줄: `"신용잔고 비율이 과도하게 높으면 하락 시 반대매매 물량 부담이 커질 수 있어요(참고용)."`
- **무소음 숨김 정책**: `items.length === 0`이거나 API 실패 시 기존 상세 화면을 깨뜨리지 않고 조용히 숨김(단, `데이터 검증`에서는 "수집된 신용잔고 없음" 상태 표기).
- **통합 대상 화면 (4곳)**:
  1. [`MarketVerify.tsx`](../market_web/src/pages/MarketVerify.tsx) (`데이터 검증`)
  2. [`MaScreenerDetail.tsx`](../market_web/src/components/maScreener/MaScreenerDetail.tsx) (`5·20 정배열 스크리너`)
  3. [`DetailPanel.tsx`](../market_web/src/components/dailySurge/DetailPanel.tsx) (`급등락·거래대금 분석`)
  4. [`FinderDetail.tsx`](../market_web/src/components/finder/FinderDetail.tsx) (`조건검색`)
- **조건검색 필터 확장 (`FinderFilters.tsx` & `lib/finder.ts`)**:
  - 프리셋 칩 2종 추가: `신용비율 과열(5%↑)` (`credit_high`), `신용잔고 급감(-15%↓)` (`credit_drop`)
  - 상세 필터에 `신용잔고비율(%)` 최소/최대 입력 추가.

---

## 8. 단계별 구현 플랜 (Claude Code 실행 순서)

### Phase 1 — 실측 Probe & 파서 스펙 확정
1. `backend/apps/collector/kofia/client.py`, `probe.py` 작성 → 실환경 `DATA_GO_KR_API_KEY`로 `getGrantingOfCreditBalanceInfo`·`getSecuritiesMarketTotalCapitalInfo` 5영업일 실측(키·단위 확정).
2. `backend/apps/collector/kis/probe_credit.py` 작성 → 실환경 KIS 키로 `FHPST04760000` (`005930`, `000660`) `UN`/`J` 비교 및 필드·단위·반환 일수 확정.
3. 실측 결과를 `docs/data-collection.md`에 기록.

### Phase 2 — ClickHouse 테이블 · Celery 수집기 · 데이터 현황 연동
1. `backend/apps/collector/repositories/clickhouse_market.py`: `CREDIT_DDL`(`stock_credit_daily`), `upsert_credit_daily()` 추가.
2. `backend/apps/collector/kofia/`: 파서·수집 로직 구현 (`KOFIA:CREDIT_TOTAL|KOSPI|KOSDAQ|DEPOSIT|UNSETTLED`).
3. `backend/apps/collector/kis/fetcher.py` & `client.py`: `get_daily_credit_balance(ticker, date)` 추가 (Phase 1 실측 기반 `UN→J` 또는 `J` 확정 적용).
4. `backend/apps/collector/tasks/market_data.py`: `collect_kofia_market_funds`, `collect_credit_daily`, `backfill_credit` 구현 및 `daily_market_pipeline`에 `credit` 단계 추가.
5. `backend/apps/collector/celery_app.py`: 평일 14:00·18:30 금투협 스케줄 추가 (`READONLY_DISABLED_BEATS` 제외).
6. `backend/apps/stock_api/services/data_status.py` & `admin_jobs.py`: 상태 카드·수동 실행 작업 등록.
7. 백엔드 단위 테스트(`test_kofia_funds.py`, `test_kis_credit.py`, `test_clickhouse_market.py`) + `pytest` + `ruff` 통과.

### Phase 3 — 스크리너 연계 & 조회 REST API
1. `backend/apps/collector/repositories/clickhouse_screener.py`, `screener/compute.py`, `tasks/screener.py`: `credit_rate`, `credit_chg5` 추가(기존 `ROW_COLUMNS` 맨 끝, 최대 2거래일 지연 허용).
2. `backend/apps/stock_api/services/screener_query.py`, `graphql/schema.py`: `credit_high`, `credit_drop` 프리셋 및 `creditRateMin`/`creditRateMax` 필터 추가.
3. `backend/apps/stock_api/services/credit_query.py` & `routers/credit_admin.py` (`main.py` 라우터 등록): `/overview`, `/ranking`, `/stocks/{ticker}` 구현 (`SCREENER_VIEW` 가드).
4. 백엔드 단위 테스트(`test_credit_api.py`, `test_screener_compute.py`, `test_screener_query.py`) + `pytest` + `ruff` 통과.

### Phase 4 — `market_web` 화면 구현 및 검증
1. `market_web/src/api/credit.ts`, `queries/screenerQueries.ts` (`credit` 팩토리 추가).
2. `market_web/src/components/market/StockCreditCard.tsx` 공용 컴포넌트 구현.
3. `market_web/src/pages/MarketCredit.tsx` (`/credit` — 상단 금투협 시장 자금 대시보드 + 하단 KIS 종목 랭킹·컬럼 정렬·우측 상세) 구현 및 `navPermissions.ts`·`App.tsx`·`PipelineCard.tsx` 등록.
4. `MarketVerify.tsx`, `MaScreenerDetail.tsx`, `DetailPanel.tsx`, `FinderDetail.tsx`, `FinderFilters.tsx` 연동.
5. Vitest 단위 테스트(`MarketCredit.test.tsx`, `StockCreditCard.test.tsx`) + `cd market_web && npm test && npm run build` 통과.
6. `admin_web/`·`web_client/`·`mobile/` 미수정 회귀 확인.

---

## 9. 운영자 준비 체크리스트 (1회 수동 작업)
- [ ] [공공데이터포털(data.go.kr)](https://www.data.go.kr)에서 **`금융위원회_금융투자협회종합통계정보`** 활용 신청 및 인증키(Decoding 키) 발급
- [ ] 개발 서버 & 상용 서버 `/opt/stock_app/env/.env.production`에 `DATA_GO_KR_API_KEY=<발급키>` 추가 (`backend/.env.example`에도 키 이름만 문서화)
- [ ] Phase 1 실측 Probe 실행 결과 확인 후 Phase 2~4 배포
- [ ] 배포 후 `market_web` → `데이터 현황`에서 `시장 신용·예탁금(금투협)` 및 `종목별 신용잔고 60일 백필` 1회 실행해 초기 데이터 적재 확인

"""ClickHouse 시장 테이블 — 지수·투자자별 순매수(3분류·세부 분류)·재무비율·거시 지표·종목별 대차잔고·종목별 신용잔고.

모두 ReplacingMergeTree(ingested_at): 같은 키를 다시 넣으면 최신 행이 남는다(겹침 재수집 멱등). 조회는 FINAL.
"""
from __future__ import annotations

from datetime import date

from shared.clickhouse_schema import CLICKHOUSE_DB, get_client

_EPOCH = date(1970, 1, 1)  # 빈 테이블의 max(Date) 기본값

INDEX_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.market_index_daily
(
    code         LowCardinality(String),
    date         Date,
    open         Float64,
    high         Float64,
    low          Float64,
    close        Float64,
    volume       Nullable(Float64),
    ingested_at  DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYear(date)
ORDER BY (code, date)
"""

INVESTOR_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.investor_daily
(
    ticker       String,
    date         Date,
    prsn_qty     Int64,
    frgn_qty     Int64,
    orgn_qty     Int64,
    prsn_amt     Int64,
    frgn_amt     Int64,
    orgn_amt     Int64,
    ingested_at  DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(date)
ORDER BY (ticker, date)
"""

# 세부 투자자 순매수(KIS FHPTJ04160001) — 기존 investor_daily(개인·외국인·기관)는 그대로 두고 따로 쌓는다.
# 수량=주, 금액=KIS 원값(단위는 apps.collector.investor_detail.DETAIL_AMT_TO_WON 주석 — 명세 확인 필요).
INVESTOR_DETAIL_COLUMNS = (
    "pension_qty", "pension_amt", "private_eq_qty", "private_eq_amt", "invtrust_qty", "invtrust_amt",
    "bank_qty", "bank_amt", "insurance_qty", "insurance_amt", "other_fin_qty", "other_fin_amt",
)
_DETAIL_COLS_DDL = ",\n".join(f"    {c:<15}Int64" for c in INVESTOR_DETAIL_COLUMNS)
INVESTOR_DETAIL_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.investor_detail_daily
(
    ticker         String,
    date           Date,
{_DETAIL_COLS_DDL},
    ingested_at    DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(date)
ORDER BY (ticker, date)
"""

FUNDAMENTALS_PERIODIC_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.fundamentals_periodic
(
    ticker        String,
    period        LowCardinality(String),
    stac_yymm     String,
    eps           Nullable(Float64),
    bps           Nullable(Float64),
    sps           Nullable(Float64),
    roe           Nullable(Float64),
    sales_growth  Nullable(Float64),
    op_growth     Nullable(Float64),
    ni_growth     Nullable(Float64),
    debt_ratio    Nullable(Float64),
    ingested_at   DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (ticker, period, stac_yymm)
"""

MACRO_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.macro_series
(
    series_id    LowCardinality(String),
    date         Date,
    value        Nullable(Float64),
    ingested_at  DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
ORDER BY (series_id, date)
"""

# 종목별 대차잔고 추이(키움 ka20068) — 수량=주, 금액=원(키움 백만원 × 1e6). 상용(키움 IP)에서만 행이 생긴다.
LENDING_COLUMNS = ("new_qty", "repay_qty", "net_qty", "balance_qty", "balance_amt")
LENDING_DDL = f"""
CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DB}.stock_lending_daily
(
    ticker       String,
    date         Date,
    new_qty      Int64,
    repay_qty    Int64,
    net_qty      Int64,
    balance_qty  Int64,
    balance_amt  Int64,
    ingested_at  DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(date)
ORDER BY (ticker, date)
"""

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

ALL_DDL = (INDEX_DDL, INVESTOR_DDL, FUNDAMENTALS_PERIODIC_DDL, MACRO_DDL, INVESTOR_DETAIL_DDL, LENDING_DDL, CREDIT_DDL)


def ensure_market_tables(client=None) -> None:
    """수집 태스크 시작 때 멱등 생성(배포에서 init_clickhouse 를 따로 돌리지 않아도 되게)."""
    c = client or get_client()
    for ddl in ALL_DDL:
        c.command(ddl)


def _insert(table: str, rows: list[list], cols: list[str], client) -> int:
    if not rows:
        return 0
    (client or get_client()).insert(f"{CLICKHOUSE_DB}.{table}", rows, column_names=cols)
    return len(rows)


def upsert_index_daily(code: str, records: list[dict], client=None) -> int:
    rows = [[code, r["date"], r["open"], r["high"], r["low"], r["close"], r.get("volume")] for r in records]
    return _insert("market_index_daily", rows, ["code", "date", "open", "high", "low", "close", "volume"], client)


def upsert_investor_daily(ticker: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "date", "prsn_qty", "frgn_qty", "orgn_qty", "prsn_amt", "frgn_amt", "orgn_amt"]
    rows = [[ticker, r["date"], r["prsn_qty"], r["frgn_qty"], r["orgn_qty"], r["prsn_amt"], r["frgn_amt"],
             r["orgn_amt"]] for r in records]
    return _insert("investor_daily", rows, cols, client)


def upsert_investor_detail_daily(ticker: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "date", *INVESTOR_DETAIL_COLUMNS]
    rows = [[ticker, r["date"], *(r[c] for c in INVESTOR_DETAIL_COLUMNS)] for r in records]
    return _insert("investor_detail_daily", rows, cols, client)


def upsert_lending_daily(ticker: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "date", *LENDING_COLUMNS]
    rows = [[ticker, r["date"], *(r[c] for c in LENDING_COLUMNS)] for r in records]
    return _insert("stock_lending_daily", rows, cols, client)


def upsert_credit_daily(ticker: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "date", *CREDIT_COLUMNS]
    rows = [[ticker, r["date"], *(r[c] for c in CREDIT_COLUMNS)] for r in records]
    return _insert("stock_credit_daily", rows, cols, client)


def upsert_fundamentals(ticker: str, period: str, records: list[dict], client=None) -> int:
    cols = ["ticker", "period", "stac_yymm", "eps", "bps", "sps", "roe", "sales_growth", "op_growth",
            "ni_growth", "debt_ratio"]
    rows = [[ticker, period, r["stac_yymm"], r["eps"], r["bps"], r["sps"], r["roe"], r["sales_growth"],
             r["op_growth"], r["ni_growth"], r["debt_ratio"]] for r in records]
    return _insert("fundamentals_periodic", rows, cols, client)


def upsert_macro(series_id: str, observations: list[tuple[date, float | None]], client=None) -> int:
    rows = [[series_id, d, v] for d, v in observations]
    return _insert("macro_series", rows, ["series_id", "date", "value"], client)


def _latest(sql: str, params: dict, client) -> date | None:
    rows = (client or get_client()).query(sql, parameters=params).result_rows
    d = rows[0][0] if rows else None
    return None if d is None or d == _EPOCH else d


def latest_index_date(code: str, client=None) -> date | None:
    return _latest(f"SELECT max(date) FROM {CLICKHOUSE_DB}.market_index_daily FINAL WHERE code = %(c)s",
                   {"c": code}, client)


def latest_macro_date(series_id: str, client=None) -> date | None:
    return _latest(f"SELECT max(date) FROM {CLICKHOUSE_DB}.macro_series FINAL WHERE series_id = %(s)s",
                   {"s": series_id}, client)


def latest_investor_detail_date(client=None) -> date | None:
    """세부 투자자 테이블의 최신 날짜 — 비어 있으면 None(첫 실행 → 30거래일 백필)."""
    return _latest(f"SELECT max(date) FROM {CLICKHOUSE_DB}.investor_detail_daily FINAL", {}, client)

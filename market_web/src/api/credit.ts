import { stockAdminClient as http } from './client'

// 신용잔고·시장 자금 관리자 REST(관리자 JWT, SCREENER_VIEW) — backend/apps/stock_api/routers/credit_admin.py
// 설계: docs/superpowers/specs/2026-12-04-credit-balance-design.md · 응답 모양 docs/credit_balance_and_market_funds_spec_and_plan.md 6절
const BASE = '/api/v1/admin/market/credit'

export type CreditMode = 'rate_high' | 'amt_high' | 'surge_5d' | 'drop_5d'
export type CreditMarket = 'ALL' | 'KOSPI' | 'KOSDAQ'
export type CreditSort = 'loan_bal_rate' | 'loan_bal_amt' | 'loan_bal_qty' | 'chg5_pct' | 'name'
export type SortOrder = 'asc' | 'desc'

/** 금투협 시장 값 — 모두 억원 */
export interface CreditSeriesPoint {
  date: string
  credit_total: number | null
  credit_kospi: number | null
  credit_kosdaq: number | null
  deposit: number | null
}

export interface CreditSummary {
  credit_total: number | null
  credit_total_diff: number | null
  credit_kospi: number | null
  credit_kospi_diff: number | null
  credit_kosdaq: number | null
  credit_kosdaq_diff: number | null
  deposit: number | null
  deposit_diff: number | null
  credit_to_deposit_pct: number | null
}

export interface CreditOverview {
  /** 서버에 공공데이터포털 키가 있는지 */
  configured: boolean
  latest_date: string | null
  summary: CreditSummary | null
  series: CreditSeriesPoint[]
}

export interface CreditRankItem {
  rank: number
  ticker: string
  name: string
  market: string
  sector_name: string | null
  /** 상장주식 대비 신용잔고 비율(%) */
  loan_bal_rate: number
  /** 원 */
  loan_bal_amt: number
  loan_bal_qty: number
  /** 5거래일 신용잔고(주수) 증감률(%) */
  chg5_pct: number | null
}

export interface CreditRanking {
  /** 기준 매매일 — 결제일 기준이라 일봉보다 2거래일 늦다 */
  date: string | null
  total: number
  page: number
  page_size: number
  pages: number
  items: CreditRankItem[]
}

export interface CreditRankingParams {
  mode: CreditMode
  market: CreditMarket
  sort: CreditSort
  order: SortOrder
  page: number
  page_size: number
}

export interface CreditStockPoint {
  date: string
  loan_new_qty: number
  loan_repay_qty: number
  loan_bal_qty: number
  /** 원 */
  loan_bal_amt: number
  loan_bal_rate: number
  short_bal_qty: number
  short_bal_amt: number
}

export interface CreditStock {
  ticker: string
  latest_date: string | null
  latest_rate: number | null
  latest_amt: number | null
  chg5_pct: number | null
  items: CreditStockPoint[]
}

export async function getCreditOverview(days: number): Promise<CreditOverview> {
  const { data } = await http.get<CreditOverview>(`${BASE}/overview`, { params: { days } })
  return data
}

export async function getCreditRanking(p: CreditRankingParams): Promise<CreditRanking> {
  const { data } = await http.get<CreditRanking>(`${BASE}/ranking`, { params: p })
  return data
}

export async function getCreditStock(ticker: string, days = 120): Promise<CreditStock> {
  const { data } = await http.get<CreditStock>(`${BASE}/stocks/${encodeURIComponent(ticker)}`, { params: { days } })
  return data
}

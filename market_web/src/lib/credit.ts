import type { CreditMode, CreditSort, SortOrder } from '../api/credit'

// 신용·자금 현황 표시 형식·정렬 — 금투협 값은 억원, KIS 종목 금액은 원으로 온다.
const DASH = '–'
const EOK_PER_JO = 10_000

/** 억원 → 1조 이상 'XX.XX조', 미만 'X,XXX억' */
export function fmtEok(eok: number | null | undefined): string {
  if (eok === null || eok === undefined) return DASH
  const abs = Math.abs(eok)
  const sign = eok < 0 ? '-' : ''
  if (abs >= EOK_PER_JO) return `${sign}${(abs / EOK_PER_JO).toFixed(2)}조`
  return `${sign}${Math.round(abs).toLocaleString('ko-KR')}억`
}

/** 원 → fmtEok */
export const fmtWonEok = (won: number | null | undefined): string =>
  won === null || won === undefined ? DASH : fmtEok(won / 1e8)

/** 부호 붙은 억원 증감 — 0 은 부호 없이 */
export function fmtSignedEok(eok: number | null | undefined): string {
  if (eok === null || eok === undefined) return DASH
  return `${eok > 0 ? '+' : ''}${fmtEok(eok)}`
}

export const fmtPct = (p: number | null | undefined, digits = 2): string =>
  p === null || p === undefined ? DASH : `${p.toFixed(digits)}%`

export const fmtSignedPct = (p: number | null | undefined): string =>
  p === null || p === undefined ? DASH : `${p > 0 ? '+' : ''}${p.toFixed(1)}%`

/** 증감 색 — 신용 증가는 위험 쪽이라 올림 색(빨강), 감소는 내림 색 */
export const diffClass = (v: number | null | undefined): string =>
  v === null || v === undefined || v === 0 ? 'text-ink-muted' : v > 0 ? 'text-up' : 'text-down'

export const CREDIT_MODES: { id: CreditMode; label: string; hint: string }[] = [
  { id: 'rate_high', label: '신용잔고 비율 상위', hint: '상장주식 대비 신용잔고 비율이 높은 순' },
  { id: 'amt_high', label: '신용금액 상위', hint: '신용 융자 잔고 금액이 큰 순' },
  { id: 'surge_5d', label: '5일 신용 급증', hint: '5거래일 사이 신용잔고(주수)가 가장 많이 늘어난 순' },
  { id: 'drop_5d', label: '5일 신용 급감', hint: '5거래일 사이 신용잔고(주수)가 가장 많이 줄어든 순' },
]

export const CREDIT_SORT_LABEL: Record<CreditSort, string> = {
  name: '종목명', loan_bal_rate: '신용잔고 비율', loan_bal_amt: '신용잔고', chg5_pct: '5일 증감', loan_bal_qty: '잔고주수',
}

export interface CreditSortState { sort: CreditSort; order: SortOrder }

/** 탭 기본 정렬 — 서버 mode 기본과 같다 */
export const DEFAULT_CREDIT_SORT: Record<CreditMode, CreditSortState> = {
  rate_high: { sort: 'loan_bal_rate', order: 'desc' },
  amt_high: { sort: 'loan_bal_amt', order: 'desc' },
  surge_5d: { sort: 'chg5_pct', order: 'desc' },
  drop_5d: { sort: 'chg5_pct', order: 'asc' },
}

export const defaultCreditOrder = (k: CreditSort): SortOrder => (k === 'name' ? 'asc' : 'desc')

/** 같은 머리글 → 방향만 뒤집기, 다른 머리글 → 그 기준의 기본 방향 */
export function nextCreditSort(cur: CreditSortState, key: CreditSort): CreditSortState {
  if (cur.sort === key) return { sort: key, order: cur.order === 'desc' ? 'asc' : 'desc' }
  return { sort: key, order: defaultCreditOrder(key) }
}

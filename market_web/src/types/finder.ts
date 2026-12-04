// web_client/src/types/finder.ts 복사본 — 원본과 같이 고칠 것 (변경: MarketFilter import 경로, 관리자 전용 신용 프리셋·신용비율 키 — 원본에는 없음)
// 조건검색(stock_api GraphQL screenerScreen) 타입 — 모바일 mobile/src/features/finder/types.ts 와 같다.
import type { MarketFilter } from '../leaders/types/screener'

export type FinderPreset = 'volume_surge' | 'golden_cross' | 'oversold' | 'new_high' | 'foreign_buy_5d' | 'double_buy_new_high'
  | 'pension_buy_10d'
  | 'lending_drop'
  | 'credit_high' // 관리자 전용(market_web) — 신용잔고 비율 5% 이상
  | 'credit_drop' // 관리자 전용(market_web) — 신용잔고 5거래일 -15% 이하
export type FinderSort = 'value' | 'chg' | 'vol_ratio' | 'rsi' | 'mcap' | 'vp_above'
export type MaOrderFilter = 'PERFECT' | 'REVERSE'
export type BbPosition = 'ABOVE' | 'BELOW' | 'INSIDE'

/** 숫자 입력 필터 — 금액은 억 원, 비율은 %(거래량 비율은 배). 빈칸(null)이면 조건 없음 */
export type NumKey =
  | 'priceMin' | 'priceMax' | 'mcapMin' | 'mcapMax' | 'valueMin' | 'volRatioMin' | 'rsiMin' | 'rsiMax'
  | 'bbWidthMax' | 'vpAboveMax' | 'roeMin' | 'perMin' | 'perMax' | 'pbrMin' | 'pbrMax' | 'debtRatioMax'
  | 'salesGrowthMin'
  | 'creditRateMin' | 'creditRateMax' // 관리자 전용(market_web) — 신용잔고 비율(%)

export interface FinderChoices {
  market: MarketFilter
  liquidOnly: boolean
  maOrder: MaOrderFilter | null
  bbSigma: number // 1 · 1.5 · 2 · 2.5 · 3
  bbPosition: BbPosition | null
}

export type FinderFilters = FinderChoices & Record<NumKey, number | null>
/** 입력 중인 초안 — 숫자 칸은 글자 그대로 들고 [적용] 때 숫자로 바꾼다 */
export type FinderDraft = FinderChoices & Record<NumKey, string>

export interface FinderQuery {
  preset: FinderPreset | null
  sort: FinderSort
  filters: FinderFilters
}

export interface FinderItem {
  ticker: string
  name: string
  market: string
  sectorName: string | null
  close: number
  chg1d: number | null
  value: number // 거래대금(원)
  mcap: number | null // 시가총액(원)
  volRatio20: number | null
  rsi14: number | null
  maOrder: number // 1 정배열 · -1 역배열 · 0 혼합
  isNewHigh: boolean
  gcDays: number | null
  vpAbovePct: number | null
  per: number | null
  pbr: number | null
  roe: number | null
  bbPosition: BbPosition | null
  bbWidthPct: number | null
}

export interface FinderScreen {
  date: string | null // null 이면 아직 계산 전(준비 중)
  total: number
  bbSigma: number
  items: FinderItem[]
}

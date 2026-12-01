// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
// web_client/src/types/patterns.ts 복사본 — 원본과 같이 고칠 것 (주도주 '오늘 볼 10개'·상세 차트 패턴 + 관리자 차트 패턴 화면 PatternReport·PatternSort·PatternQuery)
// 차트 패턴(stock_api GraphQL patternScreen) 타입 — 모바일과 같은 필드.
import type { MarketFilter } from './screener'

export type PatternReport = 'forming' | 'near_pivot' | 'breakout_today' | 'recent_breakouts'
export type PatternKind = 'cup' | 'cup_with_handle' | 'double_bottom' | 'flat_base' | 'consolidation' | 'htf'
export type PatternSort = 'pivot_dist' | 'breakout_vol' | 'depth' | 'length'

export interface PatternQuery {
  report: PatternReport
  patternType: PatternKind | null // null = 전체
  market: MarketFilter
  sort: PatternSort
}

export interface PatternItem {
  ticker: string
  name: string
  market: string
  sectorName: string | null
  close: number
  patternType: string
  label: string
  stage: number
  pivot: number
  pivotDistPct: number | null
  depth: number
  length: number
  isActive: boolean
  breakoutDate: string | null
  breakoutPricePct: number | null
  breakoutVolPct: number | null
  daysSinceBreakout: number | null
}

export interface PatternScreen {
  date: string | null
  total: number
  items: PatternItem[]
}

export interface PatternPoint {
  role: string
  date: string | null
  price: number | null
}

export interface PatternBase {
  patternType: string
  label: string
  stage: number
  subcount: number
  totalcount: number
  rimDate: string | null
  lowDate: string | null
  lowPrice: number | null
  pivot: number
  depth: number
  length: number
  isActive: boolean
  isCurrent: boolean
  breakoutDate: string | null
  breakoutPricePct: number | null
  breakoutVolPct: number | null
  daysSinceBreakout: number | null
  priorUptrendPct: number | null
  confidence: number
  points: PatternPoint[]
}

export interface PatternZones {
  buyLow: number
  buyHigh: number
  stopLow: number
  stopHigh: number
}

export interface PatternBases {
  date: string | null
  ticker: string
  name: string
  close: number | null
  bases: PatternBase[]
  zones: PatternZones | null
}

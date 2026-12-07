import { stockAdminClient as http } from './client'

// 급등락·테마 분석 관리자 REST(관리자 JWT) — backend/apps/stock_api/routers/daily_surge_admin.py
// 설계: docs/superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md
const BASE = '/api/v1/admin/market/daily-surge'

export type SurgeMode = 'surge' | 'plunge' | 'value' | 'surge_value' | 'plunge_value'
export type SurgeBand = 'all' | '10_15' | '15_25' | '25_30'
export type SurgeSort =
  | 'name' | 'close' | 'change_price' | 'change_rate'
  | 'volume' | 'volume_ratio' | 'trading_value' | 'dart_count'
export type SortOrder = 'asc' | 'desc'
export type Direction = 'up' | 'down'
export type TimeSlot = 'pre' | 'intra' | 'post' | 'other'

export interface SurgeDate {
  date: string
  surge_count: number
  plunge_count: number
  value_count: number
  group_count: number
}

export interface DartItem {
  rcept_no: string
  rcept_dt: string
  title: string
  when: 'prev' | 'same'
  url: string
}

export interface StockTheme {
  id: number
  name: string
  /** 테마 구성 종목 수 */
  size: number
  /** 그날 같은 방향으로 함께 움직인 종목 수(묶음 없으면 0) */
  moved: number
  /** 테마 출처 — 'kiwoom' 이 기본, 키움 테마가 없는 종목만 'kis' 로 보충(옛 집계는 없음) */
  source?: string | null
}

export interface SurgeNote {
  text: string
  scope: 'stock' | 'theme'
  theme_name: string | null
}

/** 원인 키워드 출처 — manual(관리자 수정) · hybrid(AI 정제) · rule(자동 추출) */
export type ReasonSource = 'manual' | 'hybrid' | 'rule'

/** 첫 핵심 보도(출처 확인용 — 제목·언론사·시각·링크만) */
export interface ReasonArticle {
  press: string
  /** 보도 날짜 YYYY-MM-DD(KST) */
  date?: string
  /** HH:MM(KST) */
  time: string
  title: string
  url: string
}

export interface ReasonMeta {
  mode?: 'hybrid' | 'rule'
  first_source?: ReasonArticle | null
  us_note?: string | null
}

export interface SurgeStock {
  date: string
  ticker: string
  name: string
  market: string
  close: number
  prev_close: number
  change_price: number
  change_rate: number
  volume: number
  volume_ratio: number | null
  trading_value: number
  is_surge: boolean
  is_plunge: boolean
  is_top_value: boolean
  surge_rank: number | null
  plunge_rank: number | null
  value_rank: number | null
  primary_theme_id: number | null
  primary_theme_name: string | null
  is_theme_leader: boolean
  dart_items: DartItem[]
  dart_keywords: string[]
  /** 소속 테마 최대 5개(함께 움직인 수 → 작은 테마 순). 2026-11-27 이전 집계는 빈 목록 */
  themes: StockTheme[]
  /** KIS 마스터 업종 이름 */
  sector_name: string | null
  note?: SurgeNote | null
  /** 거르기·정렬 뒤 전체 순위(쪽이 바뀌어도 이어짐) */
  rank?: number
  /** 상승·하락 원인 키워드('#' 없음, 자동 최대 3 · 수정 최대 5). 2026-12-04 이전 서버 응답에는 없다 */
  reason_keywords?: string[]
  reason_summary?: string | null
  /** 전날 미국장 연동 */
  reason_us_linked?: boolean
  reason_source?: ReasonSource | null
  reason_meta?: ReasonMeta | null
}

export interface ThemeGroup {
  date: string
  theme_id: number
  theme_name: string
  direction: Direction
  stock_count: number
  avg_change_rate: number
  value_sum: number
  leader_ticker: string
  leader_name: string
  members: string[]
  theme_source: string
  note: string | null
  /** 테마 구성 종목 수(옛 집계는 null) */
  theme_size: number | null
}

export interface BoardRow {
  ticker: string
  name: string
  close: number
  change_rate: number
  trading_value: number
  in_group: boolean
  is_leader: boolean
}

export interface StockDetail {
  stock: SurgeStock
  notes: { stock: string | null; theme: string | null }
  group: ThemeGroup | null
  board: BoardRow[]
}

export interface ThemeDetail {
  group: ThemeGroup
  note: string | null
  board: BoardRow[]
}

export interface NewsItem {
  title: string
  url: string
  press_domain: string
  published_at: string | null
  time_slot: TimeSlot
}

export interface NewsResult {
  source: string
  query: string
  unavailable: boolean
  items: NewsItem[]
}

export interface ListParams {
  date: string
  mode: SurgeMode
  band?: SurgeBand
  market?: 'ALL' | 'KOSPI' | 'KOSDAQ'
  dart_only?: boolean
  sort?: SurgeSort
  order?: SortOrder
  page?: number
  page_size?: number
  /** 원인 키워드·공시 키워드로 거르기('#' 있어도 됨, 대소문자 무시) */
  keyword?: string
}

/** 서버 쪽 나누기 정보(1부터) */
export interface PageMeta {
  total: number
  page: number
  page_size: number
  pages: number
}

export interface ListResult extends PageMeta {
  date: string
  theme_source: string | null
  items: SurgeStock[]
}

export interface GroupPage extends PageMeta {
  date: string
  theme_source: string | null
  items: ThemeGroup[]
}

export const listDates = async (): Promise<SurgeDate[]> => (await http.get<SurgeDate[]>(`${BASE}/dates`)).data

export const listStocks = async (params: ListParams): Promise<ListResult> =>
  (await http.get<ListResult>(BASE, { params })).data

export const listGroups = async (date: string, page = 1, pageSize = 20): Promise<GroupPage> =>
  (await http.get<GroupPage>(`${BASE}/groups`, { params: { date, page, page_size: pageSize } })).data

export const getStockDetail = async (date: string, ticker: string): Promise<StockDetail> =>
  (await http.get<StockDetail>(`${BASE}/${date}/stocks/${encodeURIComponent(ticker)}`)).data

export const getThemeDetail = async (date: string, themeId: number, direction: Direction): Promise<ThemeDetail> =>
  (await http.get<ThemeDetail>(`${BASE}/${date}/themes/${themeId}`, { params: { direction } })).data

/** 종목 뉴스 검색어 — feature = '{이름} 특징주'(기본), exclusive = '[단독] {이름}'(목록 따로) */
export type NewsVariant = 'feature' | 'exclusive'
export const getNews = async (kind: 'stock' | 'theme', date: string, target: string, variant: NewsVariant = 'feature'): Promise<NewsResult> =>
  (await http.get<NewsResult>(`${BASE}/news`, { params: { kind, date, target, ...(variant === 'exclusive' ? { variant } : {}) } })).data

export const putNote = async (date: string, scope: 'stock' | 'theme', target: string, note: string): Promise<void> => {
  await http.put(`${BASE}/notes`, { date, scope, target, note })
}

export const deleteNote = async (date: string, scope: 'stock' | 'theme', target: string): Promise<void> => {
  await http.delete(`${BASE}/notes`, { params: { date, scope, target } })
}

export const rebuild = async (date: string): Promise<{ task_id: string; date: string }> =>
  (await http.post<{ task_id: string; date: string }>(`${BASE}/rebuild`, null, { params: { date } })).data

export interface KeywordOverride {
  date: string
  ticker: string
  keywords: string[]
  summary: string | null
  us_linked: boolean
}

/** 원인 키워드 수동 수정(최대 5개·각 20자). 다음 자동 집계가 덮어쓰지 않는다 */
export const putKeywords = async (body: KeywordOverride): Promise<KeywordOverride> =>
  (await http.put<KeywordOverride>(`${BASE}/keywords`, body)).data

/** 수동 수정 삭제 → 자동 수집 값으로 되돌림 */
export const deleteKeywords = async (date: string, ticker: string): Promise<void> => {
  await http.delete(`${BASE}/keywords`, { params: { date, ticker } })
}

// ---- 장전(NXT 프리마켓 08:32 집계) — 설계 docs/superpowers/specs/2026-12-07-premarket-movers-design.md
export interface PremarketDate {
  date: string
  count: number
}

export interface PremarketStock {
  ticker: string
  name: string
  market: string
  /** 08:30 무렵 NXT 프리마켓 현재가 */
  price: number
  prev_close: number
  change_rate: number
  volume: number
  /** 프리마켓 누적 거래대금(원) */
  trading_value: number
  is_up: boolean
  is_down: boolean
  is_top_value: boolean
  sector_name: string | null
  /** 소속 테마(최대 5, moved = 같은 방향으로 함께 움직인 수) — 옛 응답에는 없다 */
  themes?: StockTheme[]
  primary_theme_id?: number | null
  primary_theme_name?: string | null
  is_theme_leader?: boolean
  dart_items: DartItem[]
  dart_keywords: string[]
  reason_keywords: string[]
  reason_summary: string | null
  reason_us_linked: boolean
  reason_source: ReasonSource | null
  reason_meta: ReasonMeta | null
}

/** 장중 세션 — pre(장전 NXT 프리마켓 08:32) · close_bet(15시 종가매매) */
export type MoverSession = 'pre' | 'close_bet'

/** 같은 테마·같은 방향으로 2종목 이상 움직인 묶음 */
export interface SessionGroup {
  theme_id: number
  theme_name: string
  direction: Direction
  stock_count: number
  avg_change_rate: number
  value_sum: number
  leader_ticker: string
  leader_name: string
  members: string[]
}

export interface PremarketResult {
  date: string
  session?: MoverSession
  items: PremarketStock[]
  /** 동반 묶음 — 옛 응답에는 없다 */
  groups?: SessionGroup[]
  /** 수집 시각(ISO) — 없으면 그날 집계 없음 */
  captured_at: string | null
  /** multi(멀티종목 시세 직접 정렬) · rank(순위 API) */
  source: string | null
}

export const listPremarketDates = async (session: MoverSession = 'pre'): Promise<PremarketDate[]> =>
  (await http.get<PremarketDate[]>(`${BASE}/premarket/dates`, { params: { session } })).data
export const getPremarket = async (date: string, session: MoverSession = 'pre'): Promise<PremarketResult> =>
  (await http.get<PremarketResult>(`${BASE}/premarket`, { params: { date, session } })).data

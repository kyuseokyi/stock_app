// @vitest-environment jsdom
// 장전(NXT 프리마켓) 변동 종목 — 최신 날짜, 상승·하락 거르기, 키워드 배지 거르기·해제, 공시 링크(http(s)만), 빈·오류, 쪽 나누기.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderWithClient } from '../../test/query'
import type * as Api from '../../api/dailySurge'

const api = {
  listPremarketDates: vi.fn<typeof Api.listPremarketDates>(),
  getPremarket: vi.fn<typeof Api.getPremarket>(),
  getNews: vi.fn<typeof Api.getNews>(),
}
vi.mock('../../api/dailySurge', () => ({
  listPremarketDates: (s?: Api.MoverSession) => api.listPremarketDates(s),
  getPremarket: (d: string, s?: Api.MoverSession) => api.getPremarket(d, s),
  getNews: (k: 'stock' | 'theme', d: string, t: string, v?: Api.NewsVariant) => api.getNews(k, d, t, v),
}))

import PremarketView from './PremarketView'

const row = (ticker: string, name: string, rate: number, extra: Partial<Api.PremarketStock> = {}): Api.PremarketStock => ({
  ticker, name, market: 'KOSDAQ', price: 1000, prev_close: 1000 / (1 + rate / 100), change_rate: rate, volume: 10,
  trading_value: 1e9, is_up: rate > 0, is_down: rate < 0, is_top_value: true, sector_name: null, dart_items: [],
  dart_keywords: [], reason_keywords: [], reason_summary: null, reason_us_linked: false, reason_source: null,
  reason_meta: null, ...extra,
})
const result = (items: Api.PremarketStock[], date = '2026-12-07'): Api.PremarketResult =>
  ({ date, items, captured_at: '2026-12-06T23:32:00Z', source: 'multi' })
const list = () => screen.findByRole('list', { name: '장전 변동 종목' })

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
})

describe('PremarketView', () => {
  it('최신 날짜를 열고 거래대금 순 목록·수집 시각(KST)을 보여 준다', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 2 }, { date: '2026-12-04', count: 1 }])
    api.getPremarket.mockResolvedValue(result([row('A', '에이', 5), row('B', '비', -4)]))
    renderWithClient(<PremarketView />)
    const ul = await list()
    expect(within(ul).getByText('에이')).toBeTruthy()
    expect(api.getPremarket).toHaveBeenCalledWith('2026-12-07', 'pre')
    expect(screen.getByText(/수집 08:32/)).toBeTruthy()
  })

  it('상승·하락 거르기', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 2 }])
    api.getPremarket.mockResolvedValue(result([row('A', '에이', 5), row('B', '비', -4)]))
    renderWithClient(<PremarketView />)
    await list()
    fireEvent.click(screen.getByRole('button', { name: '하락' }))
    const ul = await list()
    expect(within(ul).queryByText('에이')).toBeNull()
    expect(within(ul).getByText('비')).toBeTruthy()
  })

  it('키워드 배지를 누르면 그 키워드 종목만, 해제하면 전체', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 2 }])
    api.getPremarket.mockResolvedValue(result([
      row('A', '에이', 5, { reason_keywords: ['수주'], reason_summary: '대형 공급계약' }),
      row('B', '비', 4, { reason_keywords: ['실적'] }),
    ]))
    renderWithClient(<PremarketView />)
    await list()
    fireEvent.click(screen.getByRole('button', { name: '키워드 수주 종목만 보기 (에이)' }))
    let ul = await list()
    expect(within(ul).queryByText('비')).toBeNull()
    expect(within(ul).getByText('대형 공급계약')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '키워드 #수주 거르기 해제' }))
    ul = await list()
    expect(within(ul).getByText('비')).toBeTruthy()
  })

  it('공시는 http(s) 주소만 링크로', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 1 }])
    api.getPremarket.mockResolvedValue(result([row('A', '에이', 5, {
      dart_items: [
        { rcept_no: 'R1', rcept_dt: '20261207', title: '공급계약', when: 'same', url: 'https://dart.fss.or.kr/x' },
        { rcept_no: 'R2', rcept_dt: '20261204', title: '수상한', when: 'prev', url: 'javascript:alert(1)' },
      ],
    })]))
    renderWithClient(<PremarketView />)
    await list()
    expect(screen.getByRole('link', { name: '당일 · 공급계약' }).getAttribute('href')).toBe('https://dart.fss.or.kr/x')
    expect(screen.queryByRole('link', { name: /수상한/ })).toBeNull()
    expect(screen.getByText('전일 · 수상한')).toBeTruthy()
  })

  it('집계가 없으면 안내, 불러오기 실패면 오류', async () => {
    api.listPremarketDates.mockResolvedValue([])
    const { unmount } = renderWithClient(<PremarketView />)
    expect(await screen.findByText(/아직 장전 집계가 없어요/)).toBeTruthy()
    unmount()
    api.listPremarketDates.mockRejectedValue(new Error('down'))
    renderWithClient(<PremarketView />)
    expect(await screen.findByText('장전 집계를 불러오지 못했어요.')).toBeTruthy()
  })

  it('20개씩 쪽을 나눈다', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 25 }])
    api.getPremarket.mockResolvedValue(result(Array.from({ length: 25 }, (_, i) => row(`T${i}`, `종목${i}`, 5))))
    renderWithClient(<PremarketView />)
    const ul = await list()
    expect(within(ul).getAllByRole('listitem').length).toBe(20)
  })

  it('15시(종가매매) — 동반 테마 카드로 거르고, 테마 배지·상한가 근접·대장 표시, 방향 거르기는 없다', async () => {
    const robot = { id: 7, name: '로봇', size: 30, moved: 2, source: 'kiwoom' }
    const power = { id: 9, name: '전력', size: 20, moved: 1, source: 'kiwoom' }
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 3 }])
    api.getPremarket.mockResolvedValue({
      ...result([
        row('R2', '로봇둘', 29.8, { themes: [robot], is_theme_leader: true, primary_theme_name: '로봇' }),
        row('R1', '로봇하나', 12, { themes: [robot] }),
        row('P1', '전력하나', 6, { themes: [power] }),
      ]),
      session: 'close_bet',
      groups: [{ theme_id: 7, theme_name: '로봇', direction: 'up', stock_count: 2, avg_change_rate: 20.9, value_sum: 2e9,
        leader_ticker: 'R2', leader_name: '로봇둘', members: ['R2', 'R1'] }],
    })
    renderWithClient(<PremarketView session="close_bet" />)
    const ul = await screen.findByRole('list', { name: '15시 상승 종목' })
    expect(api.listPremarketDates).toHaveBeenCalledWith('close_bet')
    expect(api.getPremarket).toHaveBeenCalledWith('2026-12-07', 'close_bet')
    expect(screen.queryByRole('button', { name: '하락' })).toBeNull()
    expect(within(ul).getByText('상한가 근접')).toBeTruthy()
    expect(within(ul).getByText('대장')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '테마 로봇 종목만 보기' }))
    let cur = await screen.findByRole('list', { name: '15시 상승 종목' })
    expect(within(cur).queryByText('전력하나')).toBeNull()
    expect(within(cur).getByText('로봇하나')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '테마 로봇 거르기 해제' }))
    fireEvent.click(screen.getByRole('button', { name: '테마 전력 종목만 보기 (전력하나)' }))  // 종목의 테마 배지
    cur = await screen.findByRole('list', { name: '15시 상승 종목' })
    expect(within(cur).getAllByRole('listitem').length).toBe(1)
  })

  it('장전 동반 묶음은 상승·하락 제목을 따로 단다', async () => {
    const t = (id: number, name: string) => ({ id, name, size: 5, moved: 2, source: 'kiwoom' })
    const g = (id: number, name: string, direction: Api.Direction): Api.SessionGroup => ({
      theme_id: id, theme_name: name, direction, stock_count: 2, avg_change_rate: direction === 'up' ? 5 : -5,
      value_sum: 1e9, leader_ticker: 'A', leader_name: '에이', members: ['A', 'B'] })
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 2 }])
    api.getPremarket.mockResolvedValue({ ...result([row('A', '에이', 5, { themes: [t(1, '로봇')] }), row('B', '비', -4, { themes: [t(2, '바이오')] })]),
      groups: [g(1, '로봇', 'up'), g(2, '바이오', 'down')] })
    renderWithClient(<PremarketView />)
    expect(await screen.findByRole('region', { name: '동반 상승 테마' })).toBeTruthy()
    const down = screen.getByRole('region', { name: '동반 하락 테마' })
    expect(within(down).getByText('바이오')).toBeTruthy()
  })

  it('종목의 뉴스 보기를 펼치면 그때 특징주·[단독] 네이버 목록을 받는다', async () => {
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 1 }])
    api.getPremarket.mockResolvedValue({ ...result([row('A', '에이', 6)]), session: 'close_bet', groups: [] })
    api.getNews.mockImplementation(async (_k, _d, _t, v) => ({
      source: 'naver', query: v === 'exclusive' ? '[단독] 에이' : '에이 특징주', unavailable: false,
      items: [{ title: v === 'exclusive' ? '[단독] 에이 수주' : '에이 급등', url: 'https://n.news/1', press_domain: 'n.news',
        published_at: '2026-12-07T05:00:00Z', time_slot: 'intra' as const }],
    }))
    renderWithClient(<PremarketView session="close_bet" />)
    await screen.findByRole('list', { name: '15시 상승 종목' })
    expect(api.getNews).not.toHaveBeenCalled()  // 펼치기 전엔 묻지 않는다
    const btn = screen.getByRole('button', { name: '뉴스 보기' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(await screen.findByText('에이 급등')).toBeTruthy()
    expect(await screen.findByText('[단독] 에이 수주')).toBeTruthy()
    expect(api.getNews).toHaveBeenCalledWith('stock', '2026-12-07', 'A', 'feature')
    expect(api.getNews).toHaveBeenCalledWith('stock', '2026-12-07', 'A', 'exclusive')
    fireEvent.click(screen.getByRole('button', { name: '뉴스 접기' }))
    expect(screen.queryByText('에이 급등')).toBeNull()
  })
})

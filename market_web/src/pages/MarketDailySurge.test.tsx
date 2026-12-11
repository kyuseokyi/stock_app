// @vitest-environment jsdom
// 관리자 급등락·거래대금 분석 — 날짜·목록 로딩·성공·빈·오류, 보기 전환, 쪽 넘김, 새로 고침, 상세(메모 저장·지우기 뒤 재조회), 수동 집계.
// 데이터 조회 방식을 바꿔도 이 테스트는 그대로 통과해야 한다(쪽 넘김 중 '불러오는 중…' 여부는 단언하지 않는다 — 설계상 의도한 변화).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { deferred, refetchActiveFailing, renderWithClient } from '../test/query'
import type * as Api from '../api/dailySurge'
import { useMeStore } from '../store/me'
import type { UserOut } from '../types/api'

const api = {
  listDates: vi.fn<typeof Api.listDates>(),
  listStocks: vi.fn<typeof Api.listStocks>(),
  listGroups: vi.fn<typeof Api.listGroups>(),
  getStockDetail: vi.fn<typeof Api.getStockDetail>(),
  getThemeDetail: vi.fn<typeof Api.getThemeDetail>(),
  getNews: vi.fn<typeof Api.getNews>(),
  putNote: vi.fn<typeof Api.putNote>(),
  deleteNote: vi.fn<typeof Api.deleteNote>(),
  rebuild: vi.fn<typeof Api.rebuild>(),
  putKeywords: vi.fn<typeof Api.putKeywords>(),
  deleteKeywords: vi.fn<typeof Api.deleteKeywords>(),
  listPremarketDates: vi.fn<typeof Api.listPremarketDates>(),
  getPremarket: vi.fn<typeof Api.getPremarket>(),
}
vi.mock('../api/dailySurge', () => ({
  listDates: () => api.listDates(),
  listStocks: (p: Api.ListParams) => api.listStocks(p),
  listGroups: (d: string, p?: number, s?: number) => api.listGroups(d, p, s),
  getStockDetail: (d: string, t: string) => api.getStockDetail(d, t),
  getThemeDetail: (d: string, id: number, dir: Api.Direction) => api.getThemeDetail(d, id, dir),
  getNews: (k: 'stock' | 'theme', d: string, t: string) => api.getNews(k, d, t),
  putNote: (d: string, s: 'stock' | 'theme', t: string, n: string) => api.putNote(d, s, t, n),
  deleteNote: (d: string, s: 'stock' | 'theme', t: string) => api.deleteNote(d, s, t),
  rebuild: (d: string) => api.rebuild(d),
  putKeywords: (b: Api.KeywordOverride) => api.putKeywords(b),
  deleteKeywords: (d: string, t: string) => api.deleteKeywords(d, t),
  listPremarketDates: (s?: Api.MoverSession) => api.listPremarketDates(s),
  getPremarket: (d: string, s?: Api.MoverSession) => api.getPremarket(d, s),
}))
const showToast = vi.fn()
vi.mock('../lib/toast', () => ({ showToast: (...a: unknown[]) => showToast(...a) }))
vi.mock('../leaders/components/screener/StockDailyChart', () => ({ default: () => null }))
vi.mock('../components/market/StockCreditCard', () => ({ default: () => null })) // 신용잔고 카드는 자기 테스트에서 본다

import MarketDailySurge from './MarketDailySurge'

const D1: Api.SurgeDate = { date: '2026-11-26', surge_count: 3, plunge_count: 1, value_count: 30, group_count: 2 }
const D0: Api.SurgeDate = { date: '2026-11-25', surge_count: 1, plunge_count: 0, value_count: 30, group_count: 1 }
const group = (id: number, name: string): Api.ThemeGroup => ({
  date: D1.date, theme_id: id, theme_name: name, direction: 'up', stock_count: 2, avg_change_rate: 12, value_sum: 1e10,
  leader_ticker: '000001', leader_name: `${name}대장`, members: [], theme_source: 'kiwoom', note: null, theme_size: 5,
})
const groupsPage = (names: string[], page = 1, pages = 1): Api.GroupPage => ({
  date: D1.date, theme_source: 'kiwoom', items: names.map((n, i) => group(i + 1, n)), total: names.length, page, page_size: 20, pages,
})
const stock = (ticker: string, name: string): Api.SurgeStock => ({
  date: D1.date, ticker, name, market: 'KOSPI', close: 1000, prev_close: 900, change_price: 100, change_rate: 11, volume: 1,
  volume_ratio: null, trading_value: 1e9, is_surge: true, is_plunge: false, is_top_value: false, surge_rank: 1, plunge_rank: null,
  value_rank: null, primary_theme_id: null, primary_theme_name: null, is_theme_leader: false, dart_items: [], dart_keywords: [],
  themes: [], sector_name: null,
})
const stocksPage = (rows: Api.SurgeStock[], page = 1, pages = 1): Api.ListResult => ({
  date: D1.date, theme_source: 'kiwoom', items: rows, total: rows.length, page, page_size: 30, pages,
})
const themeDetail = (note: string | null): Api.ThemeDetail => ({ group: group(1, '반도체'), note, board: [] })
const stockDetail = (note: string | null): Api.StockDetail => ({
  stock: stock('005930', '삼성전자'), notes: { stock: note, theme: null }, group: null, board: [],
})
// 종목 이름은 좁은 화면 카드 목록과 표에 함께 그려지므로 표 안에서 찾는다
const inTable = async (text: string | RegExp) => within(await screen.findByRole('table')).findByText(text)
const openStock = async (name: RegExp) =>
  fireEvent.click(within(await screen.findByRole('table')).getByRole('button', { name }))

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  showToast.mockReset()
  api.getNews.mockResolvedValue({ source: 'naver', query: '반도체', unavailable: true, items: [] })
  useMeStore.setState({ user: { is_super_admin: true } as UserOut })
})

describe('MarketDailySurge', () => {
  it('시간대 전환 — 기본은 장 마감, 장전을 누르면 NXT 프리마켓 목록', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    api.listPremarketDates.mockResolvedValue([{ date: '2026-12-07', count: 1 }])
    api.getPremarket.mockResolvedValue({
      date: '2026-12-07', captured_at: '2026-12-06T23:32:00Z', source: 'multi',
      items: [{
        ticker: '052400', name: '코나아이', market: 'KOSDAQ', price: 26900, prev_close: 24050, change_rate: 11.85,
        volume: 1287341, trading_value: 3.5e10, is_up: true, is_down: false, is_top_value: true, sector_name: null,
        dart_items: [], dart_keywords: [], reason_keywords: ['스테이블코인'], reason_summary: null, reason_us_linked: false,
        reason_source: 'hybrid', reason_meta: null,
      }],
    })
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    expect(screen.getByRole('button', { name: '장 마감' }).getAttribute('aria-pressed')).toBe('true')
    expect(api.listPremarketDates).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '장전(NXT 프리마켓)' }))
    expect(await screen.findByText('코나아이')).toBeTruthy()
    expect(api.getPremarket).toHaveBeenCalledWith('2026-12-07', 'pre')
    expect(screen.queryByRole('table')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '장중 15시(종가매매)' }))
    await waitFor(() => expect(api.listPremarketDates).toHaveBeenCalledWith('close_bet'))
  })

  it('날짜를 받고 첫 날짜의 거래대금 상위를 보여 준다', async () => {
    api.listDates.mockResolvedValue([D1, D0])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    expect(await inTable(/삼성전자/)).toBeTruthy()
    expect(api.listStocks).toHaveBeenLastCalledWith({
      date: '2026-11-26', mode: 'value', band: 'all', dart_only: false, sort: 'trading_value', order: 'desc', page: 1, page_size: 30,
    })
    expect(api.listGroups).not.toHaveBeenCalled()
    expect((screen.getByLabelText('거래일') as HTMLSelectElement).value).toBe('2026-11-26')
    expect(screen.getByText(/테마 출처:/).textContent).not.toContain('-')
  })

  it('탭은 3개뿐이고 기본은 거래대금 상위', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, '').trim()))
      .toEqual(['거래대금 상위', '급등주 +10~+30%', '급락주 -10~-30%'])
    expect(screen.getByRole('tab', { name: /거래대금 상위/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('목록을 불러오는 동안 안내', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockReturnValue(deferred<Api.ListResult>().promise)
    renderWithClient(<MarketDailySurge />)
    expect(await screen.findByText('불러오는 중…')).toBeTruthy()
  })

  it('집계된 날짜가 없으면 안내', async () => {
    api.listDates.mockResolvedValue([])
    renderWithClient(<MarketDailySurge />)
    expect(await screen.findByText(/아직 집계된 날짜가 없어요/)).toBeTruthy()
    expect(api.listStocks).not.toHaveBeenCalled()
  })

  it('날짜를 못 받으면 오류 안내', async () => {
    api.listDates.mockRejectedValue(new Error('x'))
    renderWithClient(<MarketDailySurge />)
    expect(await screen.findByText('급등락 목록을 불러오지 못했어요.')).toBeTruthy()
  })

  it('목록을 못 받으면 오류 안내', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockRejectedValue(new Error('x'))
    renderWithClient(<MarketDailySurge />)
    expect(await screen.findByText('급등락 목록을 불러오지 못했어요.')).toBeTruthy()
  })

  it('보기를 급등주로 바꾸면 종목 표', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('tab', { name: /급등주/ }))
    expect(await inTable(/삼성전자/)).toBeTruthy()
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith({
      date: '2026-11-26', mode: 'surge', band: 'all', dart_only: false, sort: 'change_rate', order: 'desc', page: 1, page_size: 30,
    }))
  })

  it('다음 쪽을 누르면 2쪽을 불러온다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockImplementation(async (p) => (p.page === 2
      ? stocksPage([stock('000660', '2쪽 종목')], 2, 2) : stocksPage([stock('005930', '1쪽 종목')], 1, 2)))
    renderWithClient(<MarketDailySurge />)
    await inTable(/1쪽 종목/)
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }))
    expect(await inTable(/2쪽 종목/)).toBeTruthy()
    expect(api.listStocks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: 30 }))
    expect(screen.getByText('2 / 2')).toBeTruthy()
  })

  it('머리글 정렬 — 다른 열은 기본 방향, 같은 열은 반전, 1쪽으로, 탭 전환 시 기본 정렬', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockImplementation(async (p) => ({ ...stocksPage([stock('005930', '삼성전자')]), page: p.page ?? 1, pages: 3 }))
    renderWithClient(<MarketDailySurge />)
    const table = await screen.findByRole('table')
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
    fireEvent.click(within(table).getByRole('button', { name: '종목명 정렬' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'value', sort: 'name', order: 'asc', page: 1 })))
    fireEvent.click(within(await screen.findByRole('table')).getByRole('button', { name: '종목명 정렬' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'name', order: 'desc', page: 1 })))
    fireEvent.click(screen.getByRole('tab', { name: /급락주/ }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'plunge', sort: 'change_rate', order: 'asc', page: 1 })))
  })

  it('2쪽에서 정렬을 바꾸면 새 정렬로 2쪽을 요청하지 않는다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockImplementation(async (p) => ({ ...stocksPage([stock('005930', '삼성전자')]), page: p.page ?? 1, pages: 3 }))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
    fireEvent.click(within(await screen.findByRole('table')).getByRole('button', { name: '종목명 정렬' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'name', page: 1 })))
    const nameCalls = api.listStocks.mock.calls.map((c) => c[0]).filter((p) => p.sort === 'name')
    expect(nameCalls.filter((p) => p.page === 2)).toEqual([])
  })

  it('모바일 정렬 — 기준 선택과 방향 버튼이 같은 정렬 상태를 바꾼다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    fireEvent.change(screen.getByLabelText('정렬 기준'), { target: { value: 'volume' } })
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'volume', order: 'desc' })))
    fireEvent.click(screen.getByRole('button', { name: /누르면 오름차순/ }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'volume', order: 'asc' })))
  })

  it('새로 고침은 날짜와 목록을 다시 받는다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValueOnce(stocksPage([stock('005930', '삼성전자')]))
      .mockResolvedValueOnce(stocksPage([stock('009540', '조선')]))
    renderWithClient(<MarketDailySurge />)
    await inTable(/삼성전자/)
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }))
    expect(await inTable(/조선/)).toBeTruthy()
    expect(api.listDates).toHaveBeenCalledTimes(2)
  })

  it('상세에서 메모를 저장하면 상세와 목록을 다시 받는다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    api.getStockDetail.mockResolvedValueOnce(stockDetail(null)).mockResolvedValue(stockDetail('수출 호조'))
    api.putNote.mockResolvedValue(undefined)
    renderWithClient(<MarketDailySurge />)
    await openStock(/삼성전자/)
    const sheet = await screen.findByRole('dialog', { name: '상세' })
    fireEvent.click(await within(sheet).findByRole('button', { name: '종목 메모 작성' }))
    fireEvent.change(within(sheet).getByRole('textbox', { name: '이유 메모' }), { target: { value: '수출 호조' } })
    const stocksBefore = api.listStocks.mock.calls.length
    fireEvent.click(within(sheet).getByRole('button', { name: '저장' }))
    await waitFor(() => expect(api.putNote).toHaveBeenCalledWith('2026-11-26', 'stock', '005930', '수출 호조'))
    expect(await within(sheet).findByText('수출 호조')).toBeTruthy()
    await waitFor(() => expect(api.listStocks.mock.calls.length).toBe(stocksBefore + 1))
    expect(api.getStockDetail).toHaveBeenCalledTimes(2)
  })

  it('메모 지우기 뒤에도 다시 받고, 저장 실패면 안내 토스트', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    api.getStockDetail.mockResolvedValueOnce(stockDetail('옛 메모')).mockResolvedValue(stockDetail(null))
    api.deleteNote.mockResolvedValue(undefined)
    api.putNote.mockRejectedValue(new Error('x'))
    renderWithClient(<MarketDailySurge />)
    await openStock(/삼성전자/)
    const sheet = await screen.findByRole('dialog', { name: '상세' })
    fireEvent.click(await within(sheet).findByRole('button', { name: '수정' }))
    const stocksBefore = api.listStocks.mock.calls.length
    fireEvent.click(within(sheet).getByRole('button', { name: '지우기' }))
    await waitFor(() => expect(api.deleteNote).toHaveBeenCalledWith('2026-11-26', 'stock', '005930'))
    await waitFor(() => expect(api.listStocks.mock.calls.length).toBe(stocksBefore + 1))
    fireEvent.click(await within(sheet).findByRole('button', { name: '종목 메모 작성' }))
    fireEvent.change(within(sheet).getByRole('textbox', { name: '이유 메모' }), { target: { value: '새 메모' } })
    fireEvent.click(within(sheet).getByRole('button', { name: '저장' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.any(String), { icon: '⚠️' }))
    expect(within(sheet).getByRole('textbox', { name: '이유 메모' })).toBeTruthy()
  })

  it('수동 집계 — 성공·이미 집계 중 안내', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    api.rebuild.mockResolvedValueOnce({ task_id: 't', date: D1.date })
    api.rebuild.mockRejectedValueOnce(Object.assign(new Error('409'), {
      isAxiosError: true, response: { status: 409, data: { detail: { code: 'ALREADY_RUNNING' } } },
    }))
    renderWithClient(<MarketDailySurge />)
    await inTable(/삼성전자/)
    const stocksBefore = api.listStocks.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '집계 실행' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(
      "2026-11-26 집계를 시작했어요. 3~5분 뒤 '새로고침'을 눌러 주세요.", { icon: '🔄' }))
    expect(api.rebuild).toHaveBeenCalledWith('2026-11-26')
    await waitFor(() => expect((screen.getByRole('button', { name: '집계 실행' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '집계 실행' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(2))
    expect(api.listStocks.mock.calls.length).toBe(stocksBefore)
  })

  it('캐시된 데이터가 있을 때 재조회가 실패해도 목록이 그대로', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    api.getStockDetail.mockResolvedValue(stockDetail('수출 호조'))
    const { client } = renderWithClient(<MarketDailySurge />)
    await openStock(/삼성전자/)
    const sheet = await screen.findByRole('dialog', { name: '상세' })
    await within(sheet).findByText('수출 호조')
    await refetchActiveFailing(client, () => {
      api.listDates.mockRejectedValue(new Error('x'))
      api.listStocks.mockRejectedValue(new Error('x'))
      api.getStockDetail.mockRejectedValue(new Error('x'))
      api.getNews.mockRejectedValue(new Error('x'))
    })
    expect(api.listStocks).toHaveBeenCalledTimes(2)
    expect(api.getStockDetail).toHaveBeenCalledTimes(2)
    expect(screen.getAllByText('삼성전자').length).toBeGreaterThan(0)
    expect(within(sheet).getByText('수출 호조')).toBeTruthy()
    expect(screen.queryByText('급등락 목록을 불러오지 못했어요.')).toBeNull()
    expect(within(sheet).queryByText('종목·테마 상세를 불러오지 못했어요.')).toBeNull()
  })

  it('원인 키워드 배지를 누르면 그 키워드로 첫 쪽부터 다시 받고, 칩으로 해제한다', async () => {
    api.listDates.mockResolvedValue([D1])
    const tagged = { ...stock('204840', '가나보안'), reason_keywords: ['양자내성암호'] }
    api.listStocks.mockResolvedValue(stocksPage([tagged, stock('005930', '삼성전자')]))
    api.getStockDetail.mockResolvedValue({ ...stockDetail(null), stock: tagged })
    renderWithClient(<MarketDailySurge />)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '키워드 양자내성암호 종목만 보기 (가나보안)' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: '양자내성암호', page: 1 })))
    const clear = await screen.findByRole('button', { name: '키워드 #양자내성암호 거르기 해제' })
    fireEvent.click(clear)
    await waitFor(() => expect(api.listStocks.mock.lastCall?.[0]).not.toHaveProperty('keyword'))
    expect(screen.queryByRole('button', { name: /거르기 해제/ })).toBeNull()
  })
})

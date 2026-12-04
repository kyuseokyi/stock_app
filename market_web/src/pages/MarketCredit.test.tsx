// @vitest-environment jsdom
// 관리자 신용·자금 현황 — 금투협 KPI·빈 상태(아래 순위는 따로), 탭·시장·머리글 정렬이 조건을 바꿔 1쪽부터 다시 요청,
// 쪽 넘김, 넓은 화면 첫 종목 상세, 좁은 화면 누를 때 전체 화면 상세.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithClient } from '../test/query'
import type * as Api from '../api/credit'

const api = {
  getCreditOverview: vi.fn<typeof Api.getCreditOverview>(),
  getCreditRanking: vi.fn<typeof Api.getCreditRanking>(),
  getCreditStock: vi.fn<typeof Api.getCreditStock>(),
}
vi.mock('../api/credit', () => ({
  getCreditOverview: (d: number) => api.getCreditOverview(d),
  getCreditRanking: (p: Api.CreditRankingParams) => api.getCreditRanking(p),
  getCreditStock: (t: string) => api.getCreditStock(t),
}))
vi.mock('../components/market/CreditCharts', () => ({
  MarketFundsChart: ({ creditLabel }: { creditLabel: string }) => <div data-testid="funds-chart">{creditLabel}</div>,
  StockCreditChart: () => null,
}))
vi.mock('../leaders/components/screener/StockDailyChart', () => ({ default: () => null }))
const media = { wide: true }
vi.mock('../leaders/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.wide }))

import MarketCredit from './MarketCredit'

const OVERVIEW: Api.CreditOverview = {
  configured: true, latest_date: '2026-12-02',
  summary: {
    credit_total: 245107.05, credit_total_diff: 1250.5, credit_kospi: 187830.3, credit_kospi_diff: -620,
    credit_kosdaq: 57276.7, credit_kosdaq_diff: 0, deposit: 917152.8, deposit_diff: -3100, credit_to_deposit_pct: 26.72,
  },
  series: [{ date: '2026-12-02', credit_total: 245107.05, credit_kospi: 187830.3, credit_kosdaq: 57276.7, deposit: 917152.8 }],
}
const item = (rank: number, ticker: string, name: string): Api.CreditRankItem => ({
  rank, ticker, name, market: 'KOSPI', sector_name: '반도체', loan_bal_rate: 6.5 - rank, loan_bal_amt: 90_000_000_000,
  loan_bal_qty: 500_000, chg5_pct: -4.8,
})
const RANKING: Api.CreditRanking = {
  date: '2026-12-01', total: 31, page: 1, page_size: 30, pages: 2, items: [item(1, 'AAA', '에이'), item(2, 'BBB', '비')],
}
const STOCK: Api.CreditStock = { ticker: 'AAA', latest_date: '2026-12-01', latest_rate: 5.5, latest_amt: 9e10, chg5_pct: -4.8, items: [] }

const lastRanking = () => api.getCreditRanking.mock.calls[api.getCreditRanking.mock.calls.length - 1]?.[0]

describe('MarketCredit', () => {
  beforeEach(() => {
    media.wide = true
    api.getCreditOverview.mockReset().mockResolvedValue(OVERVIEW)
    api.getCreditRanking.mockReset().mockResolvedValue(RANKING)
    api.getCreditStock.mockReset().mockResolvedValue(STOCK)
  })

  it('금투협 KPI 4장과 예탁금 대비 비율, 차트를 보인다', async () => {
    renderWithClient(<MarketCredit />)
    expect(await screen.findByText('24.51조')).toBeTruthy()
    expect(screen.getByText('18.78조')).toBeTruthy()
    expect(screen.getByText('5.73조')).toBeTruthy()
    expect(screen.getByText('91.72조')).toBeTruthy()
    expect(screen.getByText('예탁금 대비 신용 26.72%')).toBeTruthy()
    expect(screen.getByText('전일 대비 +1,251억')).toBeTruthy()
    expect(screen.getByTestId('funds-chart').textContent).toBe('전체 신용융자')
    expect(api.getCreditOverview).toHaveBeenLastCalledWith(180)
    fireEvent.click(screen.getByRole('button', { name: '1년' }))
    await waitFor(() => expect(api.getCreditOverview).toHaveBeenLastCalledWith(365))
    fireEvent.click(await screen.findByRole('button', { name: '코스닥 신용융자' }))
    expect(screen.getByTestId('funds-chart').textContent).toBe('코스닥 신용융자')
  })

  it('금투협 자료가 없어도 아래 종목 순위는 보인다', async () => {
    api.getCreditOverview.mockResolvedValue({ configured: false, latest_date: null, summary: null, series: [] })
    renderWithClient(<MarketCredit />)
    expect(await screen.findByText(/DATA_GO_KR_API_KEY/)).toBeTruthy()
    expect(await screen.findByText('기준 매매일 2026-12-01 · 31종목')).toBeTruthy()
  })

  it('탭·시장·머리글 정렬을 바꾸면 그 조건으로 1쪽부터 다시 받는다', async () => {
    renderWithClient(<MarketCredit />)
    await screen.findByText('기준 매매일 2026-12-01 · 31종목')
    expect(lastRanking()).toEqual({ mode: 'rate_high', market: 'ALL', sort: 'loan_bal_rate', order: 'desc', page: 1, page_size: 30 })

    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }))
    await waitFor(() => expect(lastRanking()?.page).toBe(2))

    fireEvent.click(screen.getByRole('button', { name: '5일 신용 급감' }))
    await waitFor(() => expect(lastRanking()).toMatchObject({ mode: 'drop_5d', sort: 'chg5_pct', order: 'asc', page: 1 }))

    fireEvent.click(screen.getByRole('button', { name: 'KOSDAQ' }))
    await waitFor(() => expect(lastRanking()).toMatchObject({ market: 'KOSDAQ', page: 1 }))

    fireEvent.click(screen.getByRole('button', { name: '신용잔고 정렬' }))
    await waitFor(() => expect(lastRanking()).toMatchObject({ sort: 'loan_bal_amt', order: 'desc' }))
    fireEvent.click(screen.getByRole('button', { name: '신용잔고 정렬' }))
    await waitFor(() => expect(lastRanking()).toMatchObject({ sort: 'loan_bal_amt', order: 'asc' }))
  })

  it('넓은 화면은 첫 종목 상세를 미리 열고, 다른 행을 누르면 바뀐다', async () => {
    renderWithClient(<MarketCredit />)
    const aside = await screen.findByRole('complementary', { name: '상세' })
    await waitFor(() => expect(within(aside).getByRole('heading', { level: 2 }).textContent).toContain('에이'))
    await waitFor(() => expect(api.getCreditStock).toHaveBeenCalledWith('AAA'))
    fireEvent.click(screen.getAllByText('비')[0])
    await waitFor(() => expect(within(aside).getByRole('heading', { level: 2 }).textContent).toContain('비'))
  })

  it('좁은 화면은 누를 때만 전체 화면 상세를 연다', async () => {
    media.wide = false
    renderWithClient(<MarketCredit />)
    await screen.findByText('기준 매매일 2026-12-01 · 31종목')
    expect(screen.queryByRole('complementary', { name: '상세' })).toBeNull()
    expect(api.getCreditStock).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByText('에이')[0])
    expect(await screen.findByRole('dialog')).toBeTruthy()
    await waitFor(() => expect(api.getCreditStock).toHaveBeenCalledWith('AAA'))
  })

  it('신용잔고가 아직 없으면 안내를 보인다', async () => {
    api.getCreditRanking.mockResolvedValue({ date: null, total: 0, page: 1, page_size: 30, pages: 0, items: [] })
    renderWithClient(<MarketCredit />)
    expect(await screen.findByText(/아직 수집된 신용잔고가 없어요/)).toBeTruthy()
  })
})

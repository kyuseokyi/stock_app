// @vitest-environment jsdom
// 종목 신용잔고 카드 — 요약·기준 매매일, 데이터 없음·실패는 조용히 숨김(showEmpty 면 안내).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import { renderWithClient } from '../../test/query'
import type * as Api from '../../api/credit'

const getCreditStock = vi.fn<typeof Api.getCreditStock>()
vi.mock('../../api/credit', () => ({ getCreditStock: (t: string) => getCreditStock(t) }))
vi.mock('./CreditCharts', () => ({ StockCreditChart: () => <div data-testid="credit-chart" /> }))

import StockCreditCard from './StockCreditCard'

const POINT: Api.CreditStockPoint = {
  date: '2026-12-01', loan_new_qty: 10, loan_repay_qty: 5, loan_bal_qty: 16525734, loan_bal_amt: 3_342_955_460_000,
  loan_bal_rate: 0.27, short_bal_qty: 0, short_bal_amt: 0,
}
const DATA: Api.CreditStock = {
  ticker: '005930', latest_date: '2026-12-01', latest_rate: 0.27, latest_amt: 3_342_955_460_000, chg5_pct: -4.8,
  items: [POINT],
}

describe('StockCreditCard', () => {
  beforeEach(() => { getCreditStock.mockReset() })

  it('요약 한 줄과 기준 매매일, 차트를 보인다', async () => {
    getCreditStock.mockResolvedValue(DATA)
    renderWithClient(<StockCreditCard ticker="005930" />)
    expect(await screen.findByText('신용잔고 추이 (KIS)')).toBeTruthy()
    expect(screen.getByText('기준 매매일 2026-12-01')).toBeTruthy()
    expect(screen.getByText('0.27%')).toBeTruthy()
    expect(screen.getByText('3.34조')).toBeTruthy()
    expect(screen.getByText('-4.8%')).toBeTruthy()
    expect(screen.getByTestId('credit-chart')).toBeTruthy()
    expect(getCreditStock).toHaveBeenCalledWith('005930')
  })

  it('데이터가 없으면 아무것도 그리지 않는다', async () => {
    getCreditStock.mockResolvedValue({ ...DATA, latest_date: null, items: [] })
    const { container } = renderWithClient(<StockCreditCard ticker="005930" />)
    await waitFor(() => expect(getCreditStock).toHaveBeenCalled())
    await waitFor(() => expect(container.textContent).toBe(''))
  })

  it('조회가 실패해도 상세 화면을 깨지 않고 숨긴다', async () => {
    getCreditStock.mockImplementation(() => Promise.reject(new Error('500')))
    const { container } = renderWithClient(<StockCreditCard ticker="005930" />)
    await waitFor(() => expect(getCreditStock).toHaveBeenCalled())
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })  // 실패 상태가 화면에 반영될 때까지
    expect(container.textContent).toBe('')
  })

  it('showEmpty 면 없음 안내를 보인다(데이터 검증 화면)', async () => {
    getCreditStock.mockResolvedValue({ ...DATA, items: [] })
    renderWithClient(<StockCreditCard ticker="005930" showEmpty />)
    expect(await screen.findByText(/수집된 신용잔고가 없어요/)).toBeTruthy()
  })
})

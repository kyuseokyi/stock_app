// @vitest-environment jsdom
// 종목 상세 — 같은 화면에서 올바른 종목 → 잘못된 주소로 바뀌어도 훅 순서가 깨지지 않아야 한다(조기 반환 뒤 훅 금지).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

vi.mock('../hooks/useScreenerFeatures', () => ({ useScreenerFeatures: () => ({ marketData: true }) }))
vi.mock('../api/screener', () => ({ getCanslimScore: () => Promise.resolve(null) }))
vi.mock('../api/patterns', () => ({ getPatternBases: () => Promise.reject(new Error('x')) }))
vi.mock('../api/stock', () => ({ getDailyCandles: () => Promise.resolve([]) }))
vi.mock('../api/stockSearch', () => ({ findStock: () => Promise.resolve(null) }))
vi.mock('../components/screener/StockDailyChart', () => ({ default: () => null }))
vi.mock('../components/stock/LendingSection', () => ({ default: () => null }))
vi.mock('../components/stock/StockSearch', () => ({ default: () => null }))

import StockDetailPage from './StockDetailPage'

afterEach(cleanup)

describe('StockDetailPage', () => {
  it('올바른 종목에서 잘못된 주소로 바뀌어도 안내를 보여 준다', async () => {
    const router = createMemoryRouter([{ path: '/stock/:ticker', element: <StockDetailPage /> }], {
      initialEntries: ['/stock/005930'],
    })
    render(<RouterProvider router={router} />)
    expect(await screen.findByRole('button', { name: '뒤로' })).toBeTruthy()

    await act(async () => {
      await router.navigate('/stock/bad')
    })
    expect(screen.getByText('종목 코드가 올바르지 않아요')).toBeTruthy()

    await act(async () => {
      await router.navigate('/stock/000660')
    })
    expect(await screen.findByRole('button', { name: '뒤로' })).toBeTruthy()
  })
})

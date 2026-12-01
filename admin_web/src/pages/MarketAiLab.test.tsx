// @vitest-environment jsdom
// AI 종목 분석 화면 간소화 — 자본·리스크·스킬 선택이 안 보이고, AI 리포트 → 네이버 뉴스 → 기본적 분석 순서,
// 미리 보기는 기본 자본·리스크로, AI 분석은 기본적 분석 스킬셋으로 부른다(docs/ai_lab_fundamental_simplification_spec.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type * as Api from '../api/aiLab'
import { Q, R } from '../test/aiLabFixtures'

const api = {
  getCatalog: vi.fn<typeof Api.getCatalog>(),
  getQuantPreview: vi.fn<typeof Api.getQuantPreview>(),
  getReport: vi.fn<typeof Api.getReport>(),
  analyze: vi.fn<typeof Api.analyze>(),
}
vi.mock('../api/aiLab', () => ({
  getCatalog: () => api.getCatalog(),
  getQuantPreview: (t: string, c: number, r: number) => api.getQuantPreview(t, c, r),
  getReport: (t: string, a?: string) => api.getReport(t, a),
  analyze: (t: string, o?: { force?: boolean; skills?: string[] }) => api.analyze(t, o),
  batchTop: vi.fn(),
}))
vi.mock('../components/aiLab/NewsCard', () => ({ default: () => <section aria-label="네이버 뉴스">뉴스</section> }))
vi.mock('../components/aiLab/ReportHistory', () => ({ default: () => null }))
vi.mock('../components/aiLab/BatchStatus', () => ({ default: () => null }))
vi.mock('../components/market/VerifyStockPicker', () => ({ default: () => null }))
vi.mock('../leaders/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }))
vi.mock('../lib/toast', () => ({ showToast: vi.fn() }))

import MarketAiLab from './MarketAiLab'

const ALL = ['ev_and_catalysts', 'exposure_sizing', 'financial_checks', 'k_dart', 'logic_chain', 'sepa_strategy', 'setup_backtest']

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset())
  api.getCatalog.mockResolvedValue(ALL.map((id) => ({ id }) as Api.SkillMeta))
  api.getQuantPreview.mockResolvedValue(Q)
})
afterEach(cleanup)

const renderPage = () =>
  render(<MemoryRouter initialEntries={['/market/ai-lab?ticker=053800']}><MarketAiLab /></MemoryRouter>)

describe('MarketAiLab (간소화)', () => {
  it('자본·리스크·스킬 선택 없이 AI 리포트 → 뉴스 → 기본적 분석 순서로 보인다', async () => {
    api.getReport.mockResolvedValue(R)
    renderPage()
    await screen.findByRole('region', { name: 'AI 리포트' })
    expect(api.getQuantPreview).toHaveBeenCalledWith('053800', 10_000_000, 1)
    expect(screen.queryByText('기준 자본(원)')).toBeNull()
    expect(screen.queryByText('리스크(%)')).toBeNull()
    expect(screen.queryByText(/사용할 스킬/)).toBeNull()
    expect(screen.getByRole('heading', { name: 'AI 종목 분석' })).toBeTruthy()
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
    const order = ['AI 리포트', '네이버 뉴스', '기본적 분석'].map((n) => regions.indexOf(n))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(regions).not.toContain('정량 분석') // full 모드(SEPA·백테스트)는 이 화면에서 쓰지 않는다
  })

  it('AI 분석은 기본적 분석 스킬셋만 보낸다', async () => {
    api.getReport.mockRejectedValue(new Error('404'))
    api.analyze.mockResolvedValue({ ...R, cached: false })
    renderPage()
    await screen.findByRole('region', { name: '기본적 분석' })
    await waitFor(() => expect(api.getCatalog).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'AI 분석' }))
    await waitFor(() => expect(api.analyze).toHaveBeenCalled())
    expect(api.analyze).toHaveBeenCalledWith('053800', {
      force: false, skills: ['financial_checks', 'k_dart', 'ev_and_catalysts', 'logic_chain'],
    })
  })
})

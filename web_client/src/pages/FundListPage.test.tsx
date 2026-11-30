// @vitest-environment jsdom
// 내 펀드 목록 — 펀드 행(오른쪽 누적수익율·평가금)·조건부 합계·행마다 삭제·아래 추가 폼(저장).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { FundEntry, FundReport } from '../lib/fundCore'

const report = (value: string): FundReport => ({
  title: '', investorNo: '', investorName: '', notice: null,
  sections: [{
    kind: 'accounts', title: '', evalDate: '2026년 11월 27일', group: '', notes: [],
    accounts: [{ name: '총 계', values: [['현재평가금', value], ['누적수익율', '-1.02%']], remarks: [], remarkText: null }],
  }],
})
const VALUES: Record<string, string> = { a: '5,210,000', b: '4,170,000' }
let stored: FundEntry[] = []
const saveFunds = vi.fn((next: FundEntry[]) => {
  stored = next
  return true
})

vi.mock('../store/auth', () => ({ useAuthStore: (sel: (s: { user: { id: number } }) => unknown) => sel({ user: { id: 1 } }) }))
vi.mock('../store/toast', () => ({ showToast: vi.fn() }))
vi.mock('../lib/fundAutoRefresh', () => ({ fundRefresher: { run: vi.fn() } }))
vi.mock('../lib/fundStore', () => ({
  loadFunds: () => stored,
  saveFunds: (next: FundEntry[]) => saveFunds(next),
  deleteCache: vi.fn(),
  discardLegacyFunds: vi.fn(),
  previewLegacyImport: () => null,
  localCache: {},
}))
vi.mock('../lib/fundCore', async (orig) => ({
  ...(await orig<typeof import('../lib/fundCore')>()),
  useAutoRefreshStatus: () => ({ running: false, version: 0 }),
  readValidCache: async (_c: unknown, id: string) =>
    VALUES[id] ? { v: 1, fetchedAt: Date.now(), hash: '', report: report(VALUES[id]), missing: [] } : null,
}))

import FundListPage from './FundListPage'

afterEach(() => {
  cleanup()
  stored = []
  saveFunds.mockClear()
})

const fund = (id: string, name: string): FundEntry => ({ id, name, url: `https://fund.ivyro.net/dataroom/om_data/${id}.htm` })

describe('FundListPage', () => {
  it('펀드 행·합계·행마다 삭제 버튼', async () => {
    stored = [fund('a', '글로벌 성장주'), fund('b', '국내 배당주')]
    render(<MemoryRouter><FundListPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '펀드 2개' })).toBeTruthy()
    expect(await screen.findByText('펀드 2개 평가금 합계 · 기준일 2026.11.27')).toBeTruthy()
    expect(screen.getByText('9,380,000')).toBeTruthy()
    expect(screen.getAllByText(/1\.02/)[0].className).toContain('text-down')
    expect(screen.getByRole('button', { name: '글로벌 성장주 삭제' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /국내 배당주/ }).getAttribute('href')).toBe('/me/funds/b')
  })

  it('펀드가 없으면 추가 폼만, 주소를 넣고 추가하면 저장', () => {
    render(<MemoryRouter><FundListPage /></MemoryRouter>)
    expect(screen.getByText(/등록한 펀드가 없어요/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /펀드 \d+개/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('펀드 현황 주소'), { target: { value: 'https://fund.ivyro.net/dataroom/om_data/x.htm' } })
    fireEvent.click(screen.getByRole('button', { name: '추가' }))
    expect(saveFunds).toHaveBeenCalledTimes(1)
    expect(stored).toHaveLength(1)
  })
})

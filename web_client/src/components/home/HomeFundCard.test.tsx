// @vitest-environment jsdom
// 홈 내 펀드 영역 — 펀드 행에 기준일 줄 + 오른쪽 누적수익율(색)·평가금, 캐시가 없으면 안내 문구.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { FundReport } from '../../lib/fundCore'

const cached = new Set(['a'])

const report: FundReport = {
  title: '', investorNo: '', investorName: '', notice: null,
  sections: [{
    kind: 'accounts', title: '', evalDate: '2026년 11월 27일', group: '', notes: [],
    accounts: [{ name: '총 계', values: [['현재평가금', '5,210,000'], ['누적수익율', '12.10%']], remarks: [], remarkText: null }],
  }],
}

vi.mock('../../store/auth', () => ({ useAuthStore: (sel: (s: { user: { id: number } }) => unknown) => sel({ user: { id: 1 } }) }))
vi.mock('../../store/loginPrompt', () => ({ openLogin: vi.fn() }))
vi.mock('../../lib/fundAutoRefresh', () => ({ fundRefresher: {} }))
vi.mock('../../lib/fundStore', () => ({
  loadFunds: () => [
    { id: 'a', name: '글로벌 성장주', url: 'https://example.com/a' },
    { id: 'b', name: '국내 배당주', url: 'https://example.com/b' },
  ],
  localCache: {},
}))
vi.mock('../../lib/fundCore', async (orig) => ({
  ...(await orig<typeof import('../../lib/fundCore')>()),
  useAutoRefreshStatus: () => ({ running: false, version: 0 }),
  // 기본: a 는 캐시 있음, b 는 아직 없음(cached 로 바꿀 수 있다)
  readValidCache: async (_c: unknown, id: string) => (cached.has(id) ? { v: 1, fetchedAt: Date.now(), hash: '', report, missing: [] } : null),
}))

import HomeFundCard from './HomeFundCard'

afterEach(() => {
  cleanup()
  cached.clear()
  cached.add('a')
})

describe('HomeFundCard', () => {
  it('펀드 행 — 머리글자·이름·기준일 줄, 오른쪽 누적수익율(상승 색)과 평가금', async () => {
    render(<MemoryRouter><HomeFundCard /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '내 펀드' })).toBeTruthy()
    const pct = await screen.findByText(/12\.10/)
    expect(pct.className).toContain('text-up')
    expect(screen.getByText(/5,210,000/)).toBeTruthy()
    expect(screen.getByText(/기준일/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /글로벌 성장주/ }).getAttribute('href')).toBe('/me/funds/a')
  })

  it('캐시가 없는 펀드는 지금처럼 안내 문구만', async () => {
    render(<MemoryRouter><HomeFundCard /></MemoryRouter>)
    await screen.findByText(/12\.10/)
    expect(screen.getByRole('link', { name: /국내 배당주/ }).textContent).toContain('리포트를 열어 최신 수익률을 확인해 보세요')
    // 한 펀드라도 값이 없으면 합계는 보이지 않는다
    expect(screen.queryByText(/평가금 합계/)).toBeNull()
  })

  it('모든 펀드가 현재평가금·같은 기준일이면 합계', async () => {
    cached.add('b')
    render(<MemoryRouter><HomeFundCard /></MemoryRouter>)
    expect(await screen.findByText('펀드 2개 평가금 합계 · 기준일 2026.11.27')).toBeTruthy()
    expect(screen.getByText('10,420,000')).toBeTruthy()
  })
})

import { render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminPermissionKey } from './types/api'

function Probe({ name }: { name: string }) {
  const { pathname, search } = useLocation()
  return <p>{`${name}|${pathname}${search}`}</p>
}
vi.mock('./components/Layout', async () => {
  const { Outlet } = await import('react-router-dom')
  const { Suspense } = await import('react')
  // 실제 Layout 처럼 화면 조각(lazy)을 Suspense 로 감싼다
  return { default: () => <Suspense fallback={null}><Outlet /></Suspense> }
})
vi.mock('./pages/MarketDailySurge', () => ({ default: () => <Probe name="급등락" /> }))
vi.mock('./pages/MarketAiLab', () => ({ default: () => <Probe name="AI" /> }))
vi.mock('./pages/MarketLeaders', () => ({ default: () => <Probe name="주도주" /> }))
vi.mock('./pages/MarketMaScreener', () => ({ default: () => <Probe name="정배열" /> }))
vi.mock('./pages/MarketFinder', () => ({ default: () => <Probe name="조건검색" /> }))
vi.mock('./pages/MarketPatterns', () => ({ default: () => <Probe name="패턴" /> }))
vi.mock('./pages/MarketThemes', () => ({ default: () => <Probe name="테마" /> }))
vi.mock('./pages/MarketStatus', () => ({ default: () => <Probe name="현황" /> }))
vi.mock('./pages/MarketVerify', () => ({ default: () => <Probe name="검증" /> }))

import App, { legacyMarketTarget } from './App'
import { useMeStore } from './store/me'

function signIn(permissions: AdminPermissionKey[]) {
  localStorage.setItem('token', 't')
  useMeStore.setState({ user: { id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions } })
}
const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

describe('App 라우트', () => {
  beforeEach(() => localStorage.clear())

  it('옛 주소 /market/ai-lab?ticker= 는 쿼리를 지닌 채 /ai-lab 으로', async () => {
    signIn(['SCREENER_VIEW'])
    at('/market/ai-lab?ticker=005930')
    expect(await screen.findByText('AI|/ai-lab?ticker=005930')).toBeInTheDocument()
  })

  it('옛 주소 /market//evil.com 은 프로토콜 상대 주소(//evil.com)가 되지 않는다', () => {
    expect(legacyMarketTarget('/market//evil.com', '', '')).toBe('/evil.com')
    expect(legacyMarketTarget('/market///evil.com', '?a=1', '#h')).toBe('/evil.com?a=1#h')
    expect(legacyMarketTarget('/market/ai-lab', '?ticker=005930', '')).toBe('/ai-lab?ticker=005930')
    expect(legacyMarketTarget('/market', '', '')).toBe('/')
  })

  it('첫 화면 — SCREENER_VIEW 면 급등락', async () => {
    signIn(['SCREENER_VIEW'])
    at('/')
    expect(await screen.findByText('급등락|/daily-surge')).toBeInTheDocument()
  })

  it('첫 화면 — DATA_PIPELINE 만 있으면 테마 보정', async () => {
    signIn(['DATA_PIPELINE'])
    at('/')
    expect(await screen.findByText('테마|/themes')).toBeInTheDocument()
  })

  it('시장 권한이 없으면 권한 안내에서 멈춘다', async () => {
    signIn(['CONTENT_MANAGE'])
    at('/')
    expect(await screen.findByText('시장 데이터를 볼 권한이 없어요')).toBeInTheDocument()
  })

  it('토큰이 없으면 로그인 화면', async () => {
    at('/leaders')
    expect(await screen.findByRole('button', { name: '로그인' })).toBeInTheDocument()
  })
})

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { AdminPermissionKey } from '../types/api'

vi.mock('../config', async (orig) => ({ ...(await orig<typeof import('../config')>()), MARKET_WEB_URL: 'https://market.example' }))

import Sidebar from './Sidebar'
import { useMeStore } from '../store/me'

function show(permissions: AdminPermissionKey[]) {
  useMeStore.setState({ user: { id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions } })
  render(<MemoryRouter><Sidebar /></MemoryRouter>)
}

describe('admin_web 사이드바', () => {
  it('market_web 으로 옮긴 메뉴는 보이지 않는다', () => {
    show(['SCREENER_VIEW', 'DATA_PIPELINE', 'SCREENER_SETTINGS'])
    for (const label of ['급등락·테마 분석', 'AI 종목 심층 분석', '주도주', '조건검색', '차트 패턴', '테마 보정', '데이터 현황', '데이터 검증', '5·20 정배열 스크리너']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
    expect(screen.getByText('스크리너 탭 설정')).toBeInTheDocument()
  })

  it('시장 권한이 있으면 시장 분석 웹 링크를 새 탭으로 단다', () => {
    show(['SCREENER_VIEW'])
    const link = screen.getByRole('link', { name: /시장 분석 웹/ })
    expect(link).toHaveAttribute('href', 'https://market.example')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('시장 권한이 없으면 링크도 없다', () => {
    show(['CONTENT_MANAGE'])
    expect(screen.queryByRole('link', { name: /시장 분석 웹/ })).not.toBeInTheDocument()
  })
})

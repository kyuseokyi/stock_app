// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import CanslimFilters from './CanslimFilters'
import { DEFAULT_FILTERS } from '../../lib/canslim'
import type { ScreenFilters } from '../../types/screener'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

function setup(value: ScreenFilters = DEFAULT_FILTERS) {
  const onChange = vi.fn()
  render(<CanslimFilters value={value} onChange={onChange} />)
  return onChange
}

describe('주도주 한 줄 필터', () => {
  it('필터마다 현재 값 버튼 하나 — 기본값이면 파랗지 않다', () => {
    setup()
    const market = screen.getByRole('button', { name: /전체 시장/ })
    expect(market.getAttribute('aria-haspopup')).toBe('dialog')
    expect(market.className).not.toContain('bg-brand-soft')
    expect(screen.getByRole('button', { name: /점수순/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /통과 수/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /필수 조건/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: '거래 적은 종목도 보기' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('바뀐 필터는 값이 이름이 되고 파랗다', () => {
    setup({ ...DEFAULT_FILTERS, market: 'KOSDAQ', minPass: 5, required: ['c', 'a'] })
    expect(screen.getByRole('button', { name: /KOSDAQ/ }).className).toContain('bg-brand-soft')
    expect(screen.getByRole('button', { name: /통과 5개↑/ }).className).toContain('bg-brand-soft')
    expect(screen.getByRole('button', { name: /필수 C·A/ }).className).toContain('bg-brand-soft')
  })

  it('하나만 고르는 필터는 시트에서 누르면 바로 바뀌고 닫힌다', () => {
    const onChange = setup()
    fireEvent.click(screen.getByRole('button', { name: /전체 시장/ }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: 'KOSDAQ' }))
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_FILTERS, market: 'KOSDAQ' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('필수 조건은 여러 개 고른 뒤 적용', () => {
    const onChange = setup()
    fireEvent.click(screen.getByRole('button', { name: /필수 조건/ }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /C/ }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /A/ }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '적용' }))
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_FILTERS, required: ['c', 'a'] })
  })

  it('거래 적은 종목도 보기 — 켜면 liquidOnly 가 꺼진다', () => {
    const onChange = setup()
    fireEvent.click(screen.getByRole('button', { name: '거래 적은 종목도 보기' }))
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_FILTERS, liquidOnly: false })
  })
})

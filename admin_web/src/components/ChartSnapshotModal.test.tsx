import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ChartSnapshotModal from './ChartSnapshotModal'

vi.mock('../api/stockClient', () => ({ getChartData: vi.fn(), searchStocks: vi.fn().mockResolvedValue([]) }))

describe('ChartSnapshotModal', () => {
  it('제목이 붙은 dialog 로 열리고 포커스가 안으로 들어간다', () => {
    render(<ChartSnapshotModal open onClose={() => {}} onInsert={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: /차트 삽입/ })
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.tagName).toBe('INPUT')  // 첫 포커스는 종목 검색칸
  })

  it('Esc 로 닫히고, 바깥을 눌러서는 닫히지 않는다(그린 도형 보호)', () => {
    const onClose = vi.fn()
    render(<ChartSnapshotModal open onClose={onClose} onInsert={() => {}} />)
    fireEvent.pointerDown(document.body)
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

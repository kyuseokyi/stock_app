import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { showToast } from '../lib/toast'
import AppToaster from './AppToaster'

describe('AppToaster', () => {
  afterEach(() => vi.useRealTimers())

  it('알림 영역은 처음부터 그려 두고(첫 토스트도 읽히게), showToast 문구를 보여 준다', () => {
    render(<AppToaster />)
    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toBeEmptyDOMElement()

    act(() => showToast('이름을 입력하세요', { icon: '⚠️' }))
    expect(region).toHaveTextContent('이름을 입력하세요')
  })

  it('닫기를 누르거나 5초가 지나면 사라진다', () => {
    vi.useFakeTimers()
    render(<AppToaster />)
    act(() => showToast('첫 번째'))
    act(() => showToast('두 번째'))
    fireEvent.click(screen.getAllByRole('button', { name: '알림 닫기' })[0])
    expect(screen.queryByText('첫 번째')).toBeNull()
    expect(screen.getByText('두 번째')).toBeInTheDocument()

    act(() => vi.advanceTimersByTime(5000))
    expect(screen.queryByText('두 번째')).toBeNull()
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FundNoticesPage from './FundNoticesPage'

const api = vi.hoisted(() => ({
  previewFundNotice: vi.fn(),
  createFundNotice: vi.fn(),
  listPushSends: vi.fn(),
  cancelPushSend: vi.fn(),
  sendTestPush: vi.fn(),
}))
const confirmAction = vi.hoisted(() => vi.fn())

vi.mock('../api/fundNotices', () => api)
vi.mock('../api/pushTemplates', () => ({
  listPushTemplates: vi.fn().mockResolvedValue([{ id: 1, title: '리포트 도착', body: '오늘 수익률 확인' }]),
  createPushTemplate: vi.fn(), updatePushTemplate: vi.fn(), deletePushTemplate: vi.fn(),
}))
vi.mock('@/lib/confirm', () => ({ confirmAction }))

describe('FundNoticesPage — 지금 발송', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.previewFundNotice.mockResolvedValue({ target_count: 1234, last_send: null })
    api.listPushSends.mockResolvedValue({ items: [], total: 0 })
    api.createFundNotice.mockResolvedValue({})
  })

  async function pressSendNow() {
    render(<FundNoticesPage />)
    await screen.findByText('1234')
    // 템플릿 선택칸과 제목칸 모두 '리포트 도착' — 제목이 첫 템플릿으로 채워질 때까지
    await waitFor(() => expect(screen.getAllByDisplayValue('리포트 도착').length).toBeGreaterThan(0))
    fireEvent.click(screen.getByRole('button', { name: '지금 발송' }))
  }

  it('대상 기기 수를 보여 주며 먼저 묻고, 취소하면 보내지 않는다', async () => {
    confirmAction.mockResolvedValue(false)
    await pressSendNow()
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1))
    expect(confirmAction.mock.calls[0][0]).toContain('1,234대')
    expect(confirmAction.mock.calls[0][1]).toMatchObject({ danger: true })
    expect(api.createFundNotice).not.toHaveBeenCalled()
  })

  it('확인하면 즉시 발송을 요청한다', async () => {
    confirmAction.mockResolvedValue(true)
    await pressSendNow()
    await waitFor(() => expect(api.createFundNotice).toHaveBeenCalledTimes(1))
    expect(api.createFundNotice.mock.calls[0][0]).toMatchObject({ mode: 'now', force: false })
  })

  it('확인 문구의 기기 수는 묻기 직전에 새로 받은 값이다', async () => {
    confirmAction.mockResolvedValue(false)
    api.previewFundNotice.mockResolvedValueOnce({ target_count: 1234, last_send: null })
      .mockResolvedValue({ target_count: 5678, last_send: null })
    await pressSendNow()
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1))
    expect(confirmAction.mock.calls[0][0]).toContain('5,678대')
    // 취소 뒤에는 다시 누를 수 있다
    await waitFor(() => expect(screen.getByRole('button', { name: '지금 발송' })).toBeEnabled())
  })
})

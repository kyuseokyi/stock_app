import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TierPolicyMatrix from './TierPolicyMatrix'

const api = vi.hoisted(() => ({ getRolePolicies: vi.fn(), updateRolePolicy: vi.fn() }))
const confirmAction = vi.hoisted(() => vi.fn())
vi.mock('../../api/adminAccounts', () => api)
vi.mock('@/lib/confirm', () => ({ confirmAction }))

const POLICIES = {
  permissions: [
    { key: 'blog', label: '블로그 관리', description: '', grantable: true },
    { key: 'members', label: '회원 관리', description: '', grantable: true },
  ],
  tiers: [{ tier: 'operator', label: '운영', permissions: ['blog'] }],
}

describe('TierPolicyMatrix 저장', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.getRolePolicies.mockResolvedValue(POLICIES)
    api.updateRolePolicy.mockResolvedValue(POLICIES)
  })

  async function changeAndSave() {
    render(<TierPolicyMatrix />)
    fireEvent.click(await screen.findByRole('checkbox', { name: '운영 — 블로그 관리' }))  // 회수
    fireEvent.click(screen.getByRole('checkbox', { name: '운영 — 회원 관리' }))         // 추가
    fireEvent.click(screen.getByRole('button', { name: '저장' }))
  }

  it('추가·회수할 권한을 보여 주며 묻고, 취소하면 저장하지 않는다', async () => {
    confirmAction.mockResolvedValue(false)
    await changeAndSave()
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1))
    const [msg, opts] = confirmAction.mock.calls[0]
    expect(msg).toContain('운영')
    expect(msg).toContain('추가: 회원 관리')
    expect(msg).toContain('회수: 블로그 관리')
    expect(opts).toMatchObject({ danger: true })  // 회수가 있으면 위험 표시
    expect(api.updateRolePolicy).not.toHaveBeenCalled()
  })

  it('확인하면 바뀐 권한으로 저장한다', async () => {
    confirmAction.mockResolvedValue(true)
    await changeAndSave()
    await waitFor(() => expect(api.updateRolePolicy).toHaveBeenCalledWith('operator', ['members']))
  })
})

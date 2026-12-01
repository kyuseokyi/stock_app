import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const login = vi.fn()
const logout = vi.fn()
vi.mock('../api/auth', () => ({ login: (...a: unknown[]) => login(...a), logout: () => logout(), getUser: () => null }))

import LoginPage from './LoginPage'
import { useMeStore } from '../store/me'

function renderLogin() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<p>홈</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function submit() {
  await userEvent.type(screen.getByPlaceholderText('아이디'), 'a@b.c')
  await userEvent.type(screen.getByPlaceholderText('비밀번호'), 'pw')
  await userEvent.click(screen.getByRole('button', { name: '로그인' }))
}

describe('LoginPage', () => {
  beforeEach(() => {
    login.mockReset()
    logout.mockReset()
    useMeStore.setState({ user: null })
  })

  it('관리자가 아니면 로그인을 취소하고 안내한다', async () => {
    login.mockResolvedValue({ access_token: 't', token_type: 'bearer', user: { id: 2, role: 'FREE' } })
    renderLogin()
    await submit()
    expect(await screen.findByText('관리자 권한이 필요합니다.')).toBeInTheDocument()
    expect(logout).toHaveBeenCalled()
    expect(useMeStore.getState().user).toBeNull()
  })

  it('관리자면 원래 가려던 곳(기본 /)으로 이동한다', async () => {
    login.mockResolvedValue({ access_token: 't', token_type: 'bearer', user: { id: 1, role: 'ADMIN' } })
    renderLogin()
    await submit()
    expect(await screen.findByText('홈')).toBeInTheDocument()
  })
})

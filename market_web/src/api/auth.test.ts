import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.fn()
vi.mock('./client', () => ({ authClient: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }))

import { login } from './auth'

describe('login', () => {
  beforeEach(() => {
    post.mockReset()
    localStorage.clear()
  })

  it('market 플랫폼으로 로그인한다(admin_web 세션을 끊지 않게)', async () => {
    post.mockResolvedValue({ data: { access_token: 't', token_type: 'bearer', user: { id: 1, role: 'ADMIN' } } })
    await login('a@b.c', 'pw')
    expect(post).toHaveBeenCalledWith('/auth/login', { email: 'a@b.c', password: 'pw', platform: 'market' })
    expect(localStorage.getItem('token')).toBe('t')
  })
})

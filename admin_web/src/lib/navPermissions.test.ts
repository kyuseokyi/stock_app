import { describe, expect, it } from 'vitest'
import type { AdminPermissionKey, UserOut } from '../types/api'
import { MOVED_TO_MARKET_WEB, NAV_PERMS, firstAllowedPath } from './navPermissions'

const user = (permissions: AdminPermissionKey[]): UserOut =>
  ({ id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions })

describe('admin_web firstAllowedPath', () => {
  it('market_web 으로 옮긴 9개 경로는 NAV_PERMS 에 남아 있다(Zero Deletion — 직접 주소로 열린다)', () => {
    expect(MOVED_TO_MARKET_WEB.size).toBe(9)
    for (const p of MOVED_TO_MARKET_WEB) expect(NAV_PERMS[p]).toBeDefined()
  })
  it('시장 권한만 있으면 옮긴 화면이 아니라 비밀번호 변경으로', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW', 'DATA_PIPELINE']))).toBe('/account/password')
  })
  it('스크리너 탭 설정 권한은 그대로 첫 화면이 된다', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW', 'SCREENER_SETTINGS']))).toBe('/market/screener')
  })
  it('콘텐츠 권한은 기존대로 게시판부터', () => {
    expect(firstAllowedPath(user(['CONTENT_MANAGE']))).toBe('/boards')
  })
})

import { describe, expect, it } from 'vitest'
import type { AdminPermissionKey, UserOut } from '../types/api'
import { MARKET_NAV, NAV_PERMS, firstAllowedPath } from './navPermissions'

const user = (permissions: AdminPermissionKey[]): UserOut =>
  ({ id: 1, email: 'a@b.c', nickname: 'a', role: 'ADMIN', is_super_admin: false, permissions })

describe('navPermissions', () => {
  it('메뉴 10개 — 종목 분석 7(신용·자금 현황 포함) · 데이터 운영 3', () => {
    expect(MARKET_NAV.map((g) => g.items.length)).toEqual([7, 3])
    expect(Object.keys(NAV_PERMS)).toHaveLength(10)
    expect(NAV_PERMS['/credit']).toEqual(['SCREENER_VIEW'])
  })
  it('SCREENER_VIEW 면 급등락·테마 분석부터', () => {
    expect(firstAllowedPath(user(['SCREENER_VIEW']))).toBe('/daily-surge')
  })
  it('DATA_PIPELINE 만 있으면 테마 보정부터', () => {
    expect(firstAllowedPath(user(['DATA_PIPELINE']))).toBe('/themes')
  })
  it('시장 권한이 없으면 /no-access', () => {
    expect(firstAllowedPath(user(['CONTENT_MANAGE']))).toBe('/no-access')
    expect(firstAllowedPath(null)).toBe('/no-access')
  })
})

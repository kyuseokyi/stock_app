import { hasPermission } from './permissions'
import type { AdminPermissionKey, UserOut } from '../types/api'

// market_web 메뉴(경로) → 필요한 권한(하나라도 있으면 열림). 서버 가드와 같은 대응 — 명세 2-1 표
export interface MarketNavItem {
  to: string
  label: string
  icon: string
  perms: AdminPermissionKey[]
}
export interface MarketNavGroup {
  title: string
  items: MarketNavItem[]
}

// 사이드바 순서 = 첫 화면 탐색 순서. 스크리너는 사용자 화면 노출 스위치와 무관하게 항상 보인다(CLAUDE.md 8번)
export const MARKET_NAV: MarketNavGroup[] = [
  {
    title: '종목 분석',
    items: [
      { to: '/daily-surge', label: '급등락·거래대금 분석', icon: '🔥', perms: ['SCREENER_VIEW'] },
      { to: '/ai-lab', label: 'AI 종목 심층 분석', icon: '🧠', perms: ['SCREENER_VIEW'] },
      { to: '/leaders', label: '주도주', icon: '🏆', perms: ['SCREENER_VIEW'] },
      { to: '/ma-screener', label: '5·20 정배열 스크리너', icon: '📈', perms: ['SCREENER_VIEW'] },
      { to: '/finder', label: '조건검색', icon: '🔎', perms: ['SCREENER_VIEW'] },
      { to: '/patterns', label: '차트 패턴', icon: '📐', perms: ['SCREENER_VIEW'] },
      { to: '/credit', label: '신용·자금 현황', icon: '💳', perms: ['SCREENER_VIEW'] },
    ],
  },
  {
    title: '데이터 운영',
    items: [
      { to: '/themes', label: '테마 보정', icon: '🏷️', perms: ['DATA_PIPELINE'] },
      { to: '/status', label: '데이터 현황', icon: '🩺', perms: ['SCREENER_VIEW', 'DATA_PIPELINE'] },
      { to: '/verify', label: '데이터 검증', icon: '🔍', perms: ['SCREENER_VIEW'] },
    ],
  },
]

export const NAV_PERMS: Record<string, AdminPermissionKey[]> = Object.fromEntries(
  MARKET_NAV.flatMap((g) => g.items.map((i) => [i.to, i.perms])),
)

/** 로그인 직후·없는 주소 → 이 관리자가 열 수 있는 첫 메뉴. 하나도 없으면 권한 안내(/no-access — 가드 밖이라 반복 이동 없음) */
export function firstAllowedPath(user: UserOut | null): string {
  const hit = MARKET_NAV.flatMap((g) => g.items).find((i) => hasPermission(user, ...i.perms))
  return hit ? hit.to : '/no-access'
}

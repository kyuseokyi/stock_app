import { Suspense, useEffect } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'
import { logout, refreshMe } from '../api/auth'
import { ADMIN_WEB_URL } from '../config'
import { tierLabel } from '../lib/permissions'
import { useMeStore } from '../store/me'
import { useUiStore } from '../store/ui'
import Sidebar from './Sidebar'

export default function Layout() {
  const navigate = useNavigate()
  const user = useMeStore((s) => s.user)
  const setUser = useMeStore((s) => s.setUser)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)

  // 저장된 로그인 정보의 권한이 바뀌었을 수 있어 화면을 열 때 한 번 최신으로 맞춘다
  useEffect(() => {
    let alive = true
    refreshMe().then((u) => {
      if (alive && u) setUser(u)
    })
    return () => {
      alive = false
    }
  }, [setUser])

  const onLogout = () => {
    logout()
    setUser(null)
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <button onClick={toggleSidebar} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="메뉴">
              ☰
            </button>
            <h1 className="text-lg font-bold text-slate-900">
              <img src="/favicon.svg" alt="" aria-hidden className="mr-1 inline-block h-6 w-6 align-[-5px]" />FunNote <span className="text-indigo-600">Market</span>
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {ADMIN_WEB_URL && (
              <a href={ADMIN_WEB_URL} target="_blank" rel="noopener noreferrer" className="hidden text-sm font-medium text-indigo-600 hover:underline sm:inline">
                관리자 콘솔 ↗
              </a>
            )}
            {user && (
              <span className="hidden truncate text-sm text-slate-500 md:inline">
                {user.nickname || user.email}
                <span className="ml-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-600">{tierLabel(user)}</span>
              </span>
            )}
            <button onClick={onLogout} className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              로그아웃
            </button>
          </div>
        </div>
      </header>
      <div className="flex flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
          <div className="mx-auto max-w-7xl">
            {/* 화면 조각을 받는 동안 — 머리말·사이드바는 그대로 두고 본문 자리만 */}
            <Suspense fallback={<p className="py-16 text-center text-sm text-ink-muted">불러오는 중…</p>}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  )
}

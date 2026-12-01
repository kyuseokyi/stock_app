import type { ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import RequireAuth from './components/RequireAuth'
import RequirePermission from './components/RequirePermission'
import { firstAllowedPath, NAV_PERMS } from './lib/navPermissions'
import { useMeStore } from './store/me'
import LoginPage from './pages/LoginPage'
import NoAccessPage from './pages/NoAccessPage'
import MarketDailySurge from './pages/MarketDailySurge'
import MarketAiLab from './pages/MarketAiLab'
import MarketLeaders from './pages/MarketLeaders'
import MarketMaScreener from './pages/MarketMaScreener'
import MarketFinder from './pages/MarketFinder'
import MarketPatterns from './pages/MarketPatterns'
import MarketThemes from './pages/MarketThemes'
import MarketStatus from './pages/MarketStatus'
import MarketVerify from './pages/MarketVerify'

// 첫 화면 — 권한 있는 첫 메뉴로(없으면 /no-access)
function HomeRedirect() {
  const user = useMeStore((s) => s.user)
  return <Navigate to={firstAllowedPath(user)} replace />
}

// admin_web 시절 주소(/market/…)·북마크 → 같은 화면으로(쿼리·해시 보존)
// 앞쪽 '/' 는 하나로 — '/market//evil.com' 이 '//evil.com'(프로토콜 상대 주소 = 바깥 사이트)이 되지 않게
export function legacyMarketTarget(pathname: string, search: string, hash: string): string {
  return `/${pathname.replace(/^\/market\/?/, '').replace(/^\/+/, '')}${search}${hash}`
}

function LegacyMarketRedirect() {
  const { pathname, search, hash } = useLocation()
  return <Navigate to={legacyMarketTarget(pathname, search, hash)} replace />
}

const guard = (path: string, page: ReactElement) => (
  <RequirePermission perms={NAV_PERMS[path] ?? []}>{page}</RequirePermission>
)

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/no-access" element={<RequireAuth><NoAccessPage /></RequireAuth>} />
      <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<HomeRedirect />} />
        <Route path="daily-surge" element={guard('/daily-surge', <MarketDailySurge />)} />
        <Route path="ai-lab" element={guard('/ai-lab', <MarketAiLab />)} />
        <Route path="leaders" element={guard('/leaders', <MarketLeaders />)} />
        <Route path="ma-screener" element={guard('/ma-screener', <MarketMaScreener />)} />
        <Route path="finder" element={guard('/finder', <MarketFinder />)} />
        <Route path="patterns" element={guard('/patterns', <MarketPatterns />)} />
        <Route path="themes" element={guard('/themes', <MarketThemes />)} />
        <Route path="status" element={guard('/status', <MarketStatus />)} />
        <Route path="verify" element={guard('/verify', <MarketVerify />)} />
        <Route path="market/*" element={<LegacyMarketRedirect />} />
        <Route path="*" element={<HomeRedirect />} />
      </Route>
    </Routes>
  )
}

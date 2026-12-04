import { lazy, type ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import RequireAuth from './components/RequireAuth'
import RequirePermission from './components/RequirePermission'
import { firstAllowedPath, NAV_PERMS } from './lib/navPermissions'
import { useMeStore } from './store/me'
import LoginPage from './pages/LoginPage'
import NoAccessPage from './pages/NoAccessPage'

// 화면은 들어갈 때 받는다(한 덩어리 781KB → 화면별 조각). 로그인·안내 화면은 첫 화면이라 그대로 묶는다.
// 배포 뒤 옛 조각 404 는 main.tsx 의 installChunkReload 가 한 번 새로고침으로 푼다. 로딩 표시는 Layout 의 Suspense.
const MarketDailySurge = lazy(() => import('./pages/MarketDailySurge'))
const MarketAiLab = lazy(() => import('./pages/MarketAiLab'))
const MarketLeaders = lazy(() => import('./pages/MarketLeaders'))
const MarketMaScreener = lazy(() => import('./pages/MarketMaScreener'))
const MarketFinder = lazy(() => import('./pages/MarketFinder'))
const MarketPatterns = lazy(() => import('./pages/MarketPatterns'))
const MarketCredit = lazy(() => import('./pages/MarketCredit'))
const MarketThemes = lazy(() => import('./pages/MarketThemes'))
const MarketStatus = lazy(() => import('./pages/MarketStatus'))
const MarketVerify = lazy(() => import('./pages/MarketVerify'))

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
        <Route path="credit" element={guard('/credit', <MarketCredit />)} />
        <Route path="themes" element={guard('/themes', <MarketThemes />)} />
        <Route path="status" element={guard('/status', <MarketStatus />)} />
        <Route path="verify" element={guard('/verify', <MarketVerify />)} />
        <Route path="market/*" element={<LegacyMarketRedirect />} />
        <Route path="*" element={<HomeRedirect />} />
      </Route>
    </Routes>
  )
}

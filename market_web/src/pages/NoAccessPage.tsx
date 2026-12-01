import { useNavigate } from 'react-router-dom'
import { logout } from '../api/auth'
import { ADMIN_WEB_URL } from '../config'
import { useMeStore } from '../store/me'

// 관리자지만 시장 권한(SCREENER_VIEW·DATA_PIPELINE)이 하나도 없을 때 — 가드 밖에 두어 반복 이동이 없다
export default function NoAccessPage() {
  const navigate = useNavigate()
  const setUser = useMeStore((s) => s.setUser)
  const onLogout = () => {
    logout()
    setUser(null)
    navigate('/login', { replace: true })
  }
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-3xl">🔒</p>
        <h1 className="mt-2 font-bold text-slate-800">시장 데이터를 볼 권한이 없어요</h1>
        <p className="mt-1 text-sm text-slate-500">필요하면 슈퍼 관리자에게 '스크리너 보기' 또는 '데이터 파이프라인' 권한을 요청하세요.</p>
        <div className="mt-6 flex justify-center gap-2">
          {ADMIN_WEB_URL && (
            <a href={ADMIN_WEB_URL} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
              관리자 콘솔로
            </a>
          )}
          <button onClick={onLogout} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
            로그아웃
          </button>
        </div>
      </div>
    </div>
  )
}

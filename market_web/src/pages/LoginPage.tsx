import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import type { AxiosError } from 'axios'
import { login, logout } from '../api/auth'
import { useMeStore } from '../store/me'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: Location } | null)?.from
  const target = from ? `${from.pathname}${from.search ?? ''}` : '/'

  const setMe = useMeStore((s) => s.setUser)
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await login(loginId.trim(), password)
      // 서버 /login 은 일반 회원도 토큰을 준다 — 시장 데이터 웹은 관리자 전용이라 여기서 되돌린다
      if (res.user.role !== 'ADMIN') {
        logout()
        setError('관리자 권한이 필요합니다.')
        return
      }
      setMe(res.user)
      navigate(target, { replace: true })
    } catch (caught) {
      const err = caught as AxiosError
      if (!err.response) setError('서버에 연결할 수 없습니다. 인증 서버(8001)가 실행 중인지 확인하세요.')
      else if (err.response.status === 401) setError('아이디 또는 비밀번호가 올바르지 않습니다.')
      else if (err.response.status === 403) setError('사용 중지된 계정입니다. 슈퍼 관리자에게 문의하세요.')
      else setError(`로그인 실패 (HTTP ${err.response.status})`)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <h1 className="mb-1 text-center text-xl font-bold text-slate-900">
          <img src="/favicon.svg" alt="" aria-hidden className="mr-1 inline-block h-6 w-6 align-[-5px]" />FunNote <span className="text-indigo-600">Market</span>
        </h1>
        <p className="mb-6 text-center text-sm text-slate-400">시장 데이터 관리자 로그인</p>

        {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-600">{error}</p>}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-id" className="mb-1 block text-sm font-medium text-slate-600">아이디</label>
            <input
              id="login-id" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="아이디"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="mb-1 block text-sm font-medium text-slate-600">비밀번호</label>
            <input
              id="login-password" type="password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} placeholder="비밀번호"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
            />
          </div>
          <button
            type="submit" disabled={loading}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? '로그인 중…' : '로그인'}
          </button>
        </form>
      </div>
    </div>
  )
}

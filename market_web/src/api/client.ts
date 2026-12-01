import axios, { type AxiosError, type AxiosInstance } from 'axios'
import { AUTH_BASE_URL, STOCK_API_URL } from '../config'

// 마이크로서비스별 base URL(빌드 타임 주입, 폴백/fail-fast 는 ../config 참조).
function makeClient(baseURL: string): AxiosInstance {
  const instance = axios.create({ baseURL, headers: { 'Content-Type': 'application/json' } })

  // 요청마다 저장된 JWT 를 Authorization 헤더에 첨부
  instance.interceptors.request.use((config) => {
    const token = localStorage.getItem('token')
    if (token) config.headers.Authorization = `Bearer ${token}`
    return config
  })

  // 401 응답 시 토큰 정리 후 로그인 화면으로
  instance.interceptors.response.use(
    (res) => res,
    (error: AxiosError) => {
      if (error.response?.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        if (!window.location.pathname.startsWith('/login')) window.location.href = '/login'
      }
      return Promise.reject(error)
    },
  )
  return instance
}

// 인증 서비스(로그인/JWT)
export const authClient = makeClient(AUTH_BASE_URL)
// stock_api REST(테마 보정·데이터 현황 등) — GraphQL 엔드포인트에서 /graphql 을 뗀 주소
export const stockAdminClient = makeClient(STOCK_API_URL.replace(/\/graphql\/?$/, ''))

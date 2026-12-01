// 프론트 공개 설정 — 빌드 타임에 VITE_* 로 주입된다(번들에 그대로 실림). 규칙은 admin_web/src/config.ts 와 같다.
//   local  : `npm run dev`(vite serve). VITE_* 없으면 DEV_FALLBACK(localhost) 사용.
//   develop/product: docker build args 로 주입. 배포 빌드에서 비면 즉시 throw(green-but-broken 차단).
type EnvKey = 'VITE_AUTH_BASE_URL' | 'VITE_STOCK_API_URL'

const DEV_FALLBACK: Record<EnvKey, string> = {
  VITE_AUTH_BASE_URL: 'http://localhost:8001/api/v1', // auth(8001)
  VITE_STOCK_API_URL: 'http://localhost:8002/graphql', // stock(8002)
}

function readEnv(name: EnvKey): string {
  const v = import.meta.env[name]
  if (v) return v
  if (import.meta.env.DEV) return DEV_FALLBACK[name]
  throw new Error(`[config] ${name} 이(가) 빌드에 주입되지 않았습니다. docker build args(VITE_*) 또는 .env 를 확인하세요.`)
}

// auth 서비스(로그인/JWT)
export const AUTH_BASE_URL = readEnv('VITE_AUTH_BASE_URL')
// stock 서비스(GraphQL — 차트/검색. REST 는 /graphql 을 뗀 주소)
export const STOCK_API_URL = readEnv('VITE_STOCK_API_URL')
// 관리자 콘솔(admin_web) 주소 — 선택. 비면 헤더·권한 안내의 링크를 숨긴다
export const ADMIN_WEB_URL: string | undefined =
  import.meta.env.VITE_ADMIN_WEB_URL || (import.meta.env.DEV ? 'http://localhost:5173' : undefined)

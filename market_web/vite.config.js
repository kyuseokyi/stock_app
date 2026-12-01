import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 배포 빌드 시 반드시 주입돼야 하는 공개 설정(누락 시 빌드 실패 → 'green-but-broken' 차단)
const REQUIRED = ['VITE_AUTH_BASE_URL', 'VITE_STOCK_API_URL']

export default defineConfig(({ command, mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '')
  if (command === 'build') {
    const missing = REQUIRED.filter((k) => !fileEnv[k] && !process.env[k])
    if (missing.length) {
      throw new Error(
        `[vite build] 필수 환경변수 누락: ${missing.join(', ')} (mode=${mode}). ` +
          `docker build args(VITE_*) 또는 .env.${mode} 를 확인하세요.`,
      )
    }
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], include: ['src/**/*.test.{ts,tsx}'], css: false },
    // admin_web(5173)과 동시에 띄우므로 5174
    server: { port: 5174, host: true },
  }
})

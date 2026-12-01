/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AUTH_BASE_URL?: string
  readonly VITE_STOCK_API_URL?: string
  readonly VITE_ADMIN_WEB_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

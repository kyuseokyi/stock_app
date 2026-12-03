import { useEffect, useState } from 'react'
import type { ToastDetail } from '../lib/toast'

interface Toast {
  id: string
  text: string
  icon: string
}

const STREAM_URL =
  (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1') +
  '/notifications/stream'

// SSE 알림 수신 → 우측 하단 토스트 표시
export default function NotificationToaster() {
  const [toasts, setToasts] = useState<Toast[]>([])

  useEffect(() => {
    const es = new EventSource(STREAM_URL)

    const onNotification = (e: MessageEvent<string>) => {
      let payload: { type?: string; title?: string } = {}
      try {
        payload = JSON.parse(e.data) as { type?: string; title?: string }
      } catch {
        return
      }
      const id = `${Date.now()}-${Math.random()}`
      const text =
        payload.type === 'new_post'
          ? `새 글이 등록되었습니다: ${payload.title}`
          : '새 알림이 도착했습니다.'
      setToasts((prev) => [...prev, { id, text, icon: '🔔' }])
      // 5초 후 자동 제거
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 5000)
    }

    es.addEventListener('notification', onNotification)
    return () => {
      es.removeEventListener('notification', onNotification)
      es.close()
    }
  }, [])

  // 클라이언트 수동 토스트(showToast → window 'app:toast' 이벤트) 수신
  useEffect(() => {
    const onToast = (e: Event) => {
      const { text, icon = '🔔' } = (e as CustomEvent<Partial<ToastDetail>>).detail || {}
      if (!text) return
      const id = `${Date.now()}-${Math.random()}`
      setToasts((prev) => [...prev, { id, text, icon }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 5000)
    }
    window.addEventListener('app:toast', onToast)
    return () => window.removeEventListener('app:toast', onToast)
  }, [])

  const dismiss = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id))

  return (
    // 영역을 늘 그려 두고 aria-live 로 알린다 — 저장 결과·입력 오류가 토스트로만 나오는 화면이 많아
    // 화면 읽기 사용자는 이것이 없으면 실패 이유를 듣지 못한다
    <div role="status" aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-lg"
        >
          <span aria-hidden className="mt-0.5 text-lg">{t.icon || '🔔'}</span>
          <p className="flex-1 text-sm text-slate-700">{t.text}</p>
          <button
            onClick={() => dismiss(t.id)}
            className="shrink-0 text-slate-400 hover:text-slate-600"
            aria-label="알림 닫기"
          >
            <span aria-hidden>✕</span>
          </button>
        </div>
      ))}
    </div>
  )
}

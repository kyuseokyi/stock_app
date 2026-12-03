import { useEffect, useRef, useState } from 'react'
import type { ToastDetail } from '../lib/toast'

interface Toast extends ToastDetail {
  id: number
}

const LIFETIME_MS = 5000

// showToast() 가 보내는 'app:toast' 이벤트를 받아 오른쪽 아래에 보여 준다.
// admin_web 에서 화면을 옮겨 올 때 이 수신부가 빠져 안내가 하나도 안 보였다(2026-12-03 점검).
// 알림 영역(aria-live)은 늘 그려 둔다 — 토스트가 생길 때 영역째 새로 붙이면 화면 읽기가 첫 문구를 놓친다.
export default function AppToaster() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const seq = useRef(0)

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const onToast = (e: Event) => {
      const { text, icon = '🔔' } = (e as CustomEvent<Partial<ToastDetail>>).detail ?? {}
      if (!text) return
      const id = ++seq.current
      setToasts((prev) => [...prev, { id, text, icon }])
      const timer = setTimeout(() => {
        timers.delete(timer)
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, LIFETIME_MS)
      timers.add(timer)
    }
    window.addEventListener('app:toast', onToast)
    return () => {
      window.removeEventListener('app:toast', onToast)
      timers.forEach(clearTimeout)
    }
  }, [])

  const dismiss = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id))

  return (
    <div role="status" aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id}
          className="pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-lg">
          <span aria-hidden className="mt-0.5 text-lg">{t.icon}</span>
          <p className="min-w-0 flex-1 break-words text-sm text-ink">{t.text}</p>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="알림 닫기"
            className="-m-2 shrink-0 rounded p-2 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-ring">
            <span aria-hidden>✕</span>
          </button>
        </div>
      ))}
    </div>
  )
}

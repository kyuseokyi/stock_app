import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

// 목록 행(토스식) — 왼쪽(머리글자 원·순위) · 가운데(이름 + 보조 한 줄) · 오른쪽(값 + 아래 작은 값). 높이 60 이상.
// 모바일 src/ui/list-row.tsx 와 같은 역할. 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
export default function ListRow({ to, left, title, sub, right, rightSub }: {
  to: string
  left?: ReactNode
  title: ReactNode
  sub?: ReactNode
  right?: ReactNode
  rightSub?: ReactNode
}) {
  return (
    <Link to={to} className="-mx-2 flex min-h-[60px] items-center gap-3 rounded-field px-2 py-2 text-ink transition hover:bg-canvas">
      {left}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold">{title}</span>
        {sub && <span className="mt-0.5 block truncate text-[13px] tabular-nums text-ink-muted">{sub}</span>}
      </span>
      {(right || rightSub) && (
        <span className="shrink-0 text-right tabular-nums">
          {right && <span className="block text-base font-bold">{right}</span>}
          {rightSub && <span className="block text-[13px] text-ink-muted">{rightSub}</span>}
        </span>
      )}
    </Link>
  )
}

// 머리글자 원 — 이름 첫 글자(36px). 색은 브랜드 연한 파랑 하나(펀드 수익 방향과 섞이지 않게)
export function InitialBadge({ name }: { name: string }) {
  const ch = Array.from(name.trim())[0] ?? '·'
  return (
    <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-strong">
      {ch}
    </span>
  )
}

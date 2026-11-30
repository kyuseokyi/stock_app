import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import Card from './Card'

// 영역(토스식) — 흰 상자 안에 머리줄(제목 18/800 + 오른쪽 회색 '더보기' 링크)과 내용.
// 데스크톱 웹은 휴대폰 앱처럼 가로 꽉 찬 띠가 아니라 기존 Card(둥근 흰 상자) 위에 머리줄을 얹는다.
// 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
export default function Section({ title, status, more, children, className = '' }: {
  title: ReactNode
  /** 제목 옆 작은 회색 글자(예: '확인 중…') */
  status?: ReactNode
  more?: { to: string; label: string }
  children: ReactNode
  className?: string
}) {
  const id = useId()
  return (
    <Card as="section" aria-labelledby={id} padding="none" className={`px-5 pb-4 pt-3 ${className}`}>
      <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
        <h2 id={id} className="text-lg font-extrabold text-ink">
          {title}
          {status && <span className="ml-2 text-xs font-normal text-ink-muted">{status}</span>}
        </h2>
        {more && (
          <Link to={more.to} className="-my-2 inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-ink-muted hover:text-ink">
            {more.label}
          </Link>
        )}
      </div>
      {children}
    </Card>
  )
}

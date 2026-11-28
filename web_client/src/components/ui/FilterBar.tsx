import type { ReactNode } from 'react'
import ScrollRow from './ScrollRow'

// 한 줄 필터 바 — 필터마다 '현재 값 ▾' 버튼 하나(높이 40px). 고르는 일은 버튼이 여는 시트(OptionSheet)에서 한다.
// 기본값에서 바뀐 필터만 파란 바탕(active) — 무엇이 걸려 있는지 한눈에. 넘치면 옆으로 넘긴다.
// 칩 여러 줄(주도주 4~5줄·약 260px)이 목록을 밀어내던 문제 — docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
export function FilterBar({ label, children, fade = 'surface' }: { label: string; children: ReactNode; fade?: 'surface' | 'canvas' }) {
  return (
    <div role="group" aria-label={label}>
      <ScrollRow fade={fade} className="gap-1.5 pb-0">
        {children}
      </ScrollRow>
    </div>
  )
}

const base = 'inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-[10px] text-sm transition'
const tone = (active: boolean) =>
  active ? 'bg-brand-soft font-bold text-brand-strong' : 'bg-fill font-semibold text-ink hover:brightness-95'

/** 시트를 여는 필터 버튼 — 이름은 지금 값('KOSDAQ', '통과 5개↑') */
export function FilterButton({ children, active, onClick }: { children: ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={onClick} className={`${base} gap-0.5 pl-3 pr-2 ${tone(active)}`}>
      {children}
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
        <path d="M7 10l5 5 5-5" />
      </svg>
    </button>
  )
}

/** 켜고 끄는 필터 — 켜진 것이 기본값과 다른 상태가 되도록 이름을 정한다(예: '거래 적은 종목도 보기') */
export function FilterToggle({ children, pressed, onClick }: { children: ReactNode; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={`${base} px-3 ${tone(pressed)}`}>
      {children}
    </button>
  )
}

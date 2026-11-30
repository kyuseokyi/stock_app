// 하나만 고르는 짧은 선택 — 연회색 틀 안 흰 칸(토스식). 기간(1일·5일·20일), 상승/하락처럼 선택지가 2~5개일 때.
// 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
export default function Segmented<T extends string>({ label, value, options, onChange, className = '' }: {
  label: string
  value: T
  options: [T, string][]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`grid gap-1 rounded-xl bg-canvas p-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map(([v, text]) => {
        const on = v === value
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v)}
            className={`min-h-9 rounded-[9px] px-3 text-sm transition ${
              on ? 'bg-surface font-bold text-ink shadow-[0_1px_2px_rgba(28,30,39,0.08)]' : 'font-semibold text-ink-muted hover:text-ink'
            }`}
          >
            {text}
          </button>
        )
      })}
    </div>
  )
}

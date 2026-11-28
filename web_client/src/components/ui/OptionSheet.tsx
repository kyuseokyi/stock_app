import { useState, type ReactNode } from 'react'
import Modal from './Modal'
import Button from './Button'

export interface SheetOption<V> {
  value: V
  label: ReactNode
  /** 스크린리더·검색용 글자 이름(label 이 JSX 일 때) */
  name?: string
}

const row = 'flex min-h-14 w-full items-center justify-between gap-3 text-left text-base'
const check = (
  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
)

/** 하나만 고르는 시트 — 누르면 바로 바뀌고 닫힌다(휴대폰: 아래에서 올라옴, 넓은 화면: 가운데 창 — 공용 Modal) */
export function SingleSheet<V>({ title, description, options, value, onPick, onClose }: {
  title: string
  description?: string
  options: SheetOption<V>[]
  value: V
  onPick: (v: V) => void
  onClose: () => void
}) {
  return (
    <Modal title={title} description={description} onClose={onClose} narrow>
      <ul role="radiogroup" aria-label={title} className="-my-1">
        {options.map((o) => {
          const on = o.value === value
          return (
            <li key={String(o.value)}>
              <button
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={o.name}
                onClick={() => {
                  onPick(o.value)
                  onClose()
                }}
                className={`${row} ${on ? 'font-bold text-brand-strong' : 'text-ink'}`}
              >
                <span>{o.label}</span>
                {on && check}
              </button>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}

/** 여러 개 고르는 시트 — 고른 뒤 '적용'(바로 반영하면 하나 누를 때마다 목록을 다시 불러온다) */
export function MultiSheet<V>({ title, description, options, value, onApply, onClose }: {
  title: string
  description?: string
  options: SheetOption<V>[]
  value: V[]
  onApply: (v: V[]) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<V[]>(value)
  const toggle = (v: V) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]))
  return (
    <Modal title={title} description={description} onClose={onClose} narrow>
      <ul className="-my-1">
        {options.map((o) => {
          const on = picked.includes(o.value)
          return (
            <li key={String(o.value)}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={o.name}
                onClick={() => toggle(o.value)}
                className={`${row} ${on ? 'font-bold text-brand-strong' : 'text-ink'}`}
              >
                <span>{o.label}</span>
                {on && check}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button variant="tertiary" className="flex-1" onClick={() => setPicked([])}>
          모두 해제
        </Button>
        <Button
          className="flex-[2]"
          onClick={() => {
            onApply(picked)
            onClose()
          }}
        >
          적용
        </Button>
      </div>
    </Modal>
  )
}

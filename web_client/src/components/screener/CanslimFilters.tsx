import { useState } from 'react'
import { DEFAULT_FILTERS, LETTER_KEYS, LETTER_NAMES } from '../../lib/canslim'
import type { CanslimSort, LetterKey, MarketFilter, ScreenFilters } from '../../types/screener'
import { FilterBar, FilterButton, FilterToggle } from '../ui/FilterBar'
import { MultiSheet, SingleSheet } from '../ui/OptionSheet'

const MARKETS: { value: MarketFilter; label: string }[] = [
  { value: 'ALL', label: '전체 시장' },
  { value: 'KOSPI', label: 'KOSPI' },
  { value: 'KOSDAQ', label: 'KOSDAQ' },
]
const SORTS: { value: CanslimSort; label: string }[] = [
  { value: 'score', label: '점수순' },
  { value: 'rs', label: 'RS순' },
  { value: 'passCount', label: '통과 수순' },
]
const MIN_PASS = [0, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: n === 0 ? '전부 보기' : `${n}개 이상` }))

type Open = null | 'market' | 'sort' | 'minPass' | 'required'

const labelOf = <V,>(list: { value: V; label: string }[], v: V) => list.find((x) => x.value === v)?.label ?? ''

// 주도주 필터 — 한 줄 필터 바(시장 ▾ · 정렬 ▾ · 통과 수 ▾ · 필수 조건 ▾ · 거래 적은 종목도 보기).
// 예전 칩 4~5줄을 한 줄로. 값·주소·저장 방식은 그대로(ScreenFilters).
export default function CanslimFilters({ value, onChange }: { value: ScreenFilters; onChange: (v: ScreenFilters) => void }) {
  const [open, setOpen] = useState<Open>(null)
  const set = (patch: Partial<ScreenFilters>) => onChange({ ...value, ...patch })
  const close = () => setOpen(null)
  const d = DEFAULT_FILTERS
  const requiredLabel = value.required.length ? `필수 ${value.required.map((k) => k.toUpperCase()).join('·')}` : '필수 조건'

  return (
    <>
      <FilterBar label="주도주 필터">
        <FilterButton active={value.market !== d.market} onClick={() => setOpen('market')}>
          {labelOf(MARKETS, value.market)}
        </FilterButton>
        <FilterButton active={value.sort !== d.sort} onClick={() => setOpen('sort')}>
          {labelOf(SORTS, value.sort)}
        </FilterButton>
        <FilterButton active={value.minPass !== d.minPass} onClick={() => setOpen('minPass')}>
          {value.minPass === 0 ? '통과 수' : `통과 ${value.minPass}개↑`}
        </FilterButton>
        <FilterButton active={value.required.length > 0} onClick={() => setOpen('required')}>
          {requiredLabel}
        </FilterButton>
        <FilterToggle pressed={!value.liquidOnly} onClick={() => set({ liquidOnly: !value.liquidOnly })}>
          거래 적은 종목도 보기
        </FilterToggle>
      </FilterBar>

      {open === 'market' && (
        <SingleSheet title="시장" options={MARKETS} value={value.market} onPick={(market) => set({ market })} onClose={close} />
      )}
      {open === 'sort' && (
        <SingleSheet title="정렬" options={SORTS} value={value.sort} onPick={(sort) => set({ sort })} onClose={close} />
      )}
      {open === 'minPass' && (
        <SingleSheet
          title="통과한 조건 수"
          description="7가지 조건 중 몇 개 이상 통과한 종목만 볼까요?"
          options={MIN_PASS}
          value={value.minPass}
          onPick={(minPass) => set({ minPass })}
          onClose={close}
        />
      )}
      {open === 'required' && (
        <MultiSheet<LetterKey>
          title="꼭 통과할 조건"
          description="고른 조건을 모두 통과한 종목만 보여 줘요."
          options={LETTER_KEYS.map((k) => ({
            value: k,
            name: `${k.toUpperCase()} ${LETTER_NAMES[k]}`,
            label: (
              <>
                <b className="mr-1.5">{k.toUpperCase()}</b>
                {LETTER_NAMES[k]}
              </>
            ),
          }))}
          value={value.required}
          // 고른 순서와 상관없이 C·A·N·S·L·I·M 순서로 둔다(주소·표시가 늘 같게)
          onApply={(picked) => set({ required: LETTER_KEYS.filter((k) => picked.includes(k)) })}
          onClose={close}
        />
      )}
    </>
  )
}

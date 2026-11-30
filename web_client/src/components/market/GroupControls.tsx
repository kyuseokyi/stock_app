import { useState } from 'react'
import Segmented from '../ui/Segmented'
import { FilterButton } from '../ui/FilterBar'
import { SingleSheet } from '../ui/OptionSheet'
import type { GroupSort, Period } from '../../types/market'

export interface GroupControlValue {
  period: Period
  sort: GroupSort
}

const PERIODS: [Period, string][] = [['1d', '1일'], ['5d', '5일'], ['20d', '20일']]
const SORTS: { value: GroupSort; label: string }[] = [
  { value: 'chg', label: '등락률순' },
  { value: 'value', label: '거래대금순' },
]

// 기간 세그먼트 + 정렬 ▾ 한 줄(예전 칩 2줄). 정렬은 기본(등락률순)에서 바꾸면 파랗게.
export default function GroupControls({ value, onChange }: { value: GroupControlValue; onChange: (v: GroupControlValue) => void }) {
  const [sortOpen, setSortOpen] = useState(false)
  const set = <K extends keyof GroupControlValue>(k: K, v: GroupControlValue[K]) => onChange({ ...value, [k]: v })
  return (
    <div className="flex items-center gap-2">
      <Segmented label="기간" value={value.period} options={PERIODS} onChange={(v) => set('period', v)} className="min-w-0 flex-1 sm:max-w-72" />
      <FilterButton active={value.sort !== 'chg'} onClick={() => setSortOpen(true)}>
        {SORTS.find((s) => s.value === value.sort)?.label}
      </FilterButton>
      {sortOpen && (
        <SingleSheet title="정렬" options={SORTS} value={value.sort} onPick={(v) => set('sort', v)} onClose={() => setSortOpen(false)} />
      )}
    </div>
  )
}

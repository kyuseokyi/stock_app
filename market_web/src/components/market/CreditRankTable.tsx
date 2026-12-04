import type { CreditRankItem, CreditSort, SortOrder } from '../../api/credit'
import { CREDIT_SORT_LABEL, diffClass, fmtPct, fmtSignedPct, fmtWonEok } from '../../lib/credit'

// 종목별 신용잔고 순위 표 — 머리글을 누르면 그 기준으로 서버 정렬, 행을 누르면 상세. 좁은 화면은 카드 목록.
interface ListProps {
  items: CreditRankItem[]
  selected: string | null
  onSelect: (item: CreditRankItem) => void
}
interface Props extends ListProps {
  sort: CreditSort
  order: SortOrder
  onSort: (key: CreditSort) => void
}

function SortButton({ k, sort, order, onSort }: { k: CreditSort } & Pick<Props, 'sort' | 'order' | 'onSort'>) {
  const active = sort === k
  return (
    // 정렬 상태는 <th aria-sort> 가 알린다 — 버튼엔 눌림 상태를 두지 않는다
    <button type="button" aria-label={`${CREDIT_SORT_LABEL[k]} 정렬`} onClick={() => onSort(k)}
      className={`inline-flex items-center gap-0.5 whitespace-nowrap ${active ? 'font-semibold text-brand-strong' : 'hover:text-ink'}`}>
      {CREDIT_SORT_LABEL[k]}
      <span aria-hidden className={`inline-block w-3 text-center ${active ? '' : 'opacity-40'}`}>{active ? (order === 'desc' ? '▼' : '▲') : '↕'}</span>
    </button>
  )
}

const ariaSort = (k: CreditSort, sort: CreditSort, order: SortOrder): 'ascending' | 'descending' | 'none' =>
  k === sort ? (order === 'desc' ? 'descending' : 'ascending') : 'none'

const qty = (n: number) => n.toLocaleString('ko-KR')

function MobileList({ items, selected, onSelect }: ListProps) {
  return (
    <ul className="flex flex-col overflow-hidden rounded-card bg-surface md:hidden">
      {items.map((s) => (
        <li key={s.ticker} className="border-t border-line first:border-t-0">
          <button type="button" onClick={() => onSelect(s)} aria-pressed={selected === s.ticker}
            className={`flex w-full flex-col gap-1 px-3 py-2.5 text-left ${selected === s.ticker ? 'bg-brand-soft' : ''}`}>
            <span className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 text-xs text-ink-muted">{s.rank}</span>
                <span className="min-w-0">
                  <span className="font-bold text-ink">{s.name}</span>{' '}
                  <span className="whitespace-nowrap text-xs text-ink-muted">{s.ticker} · {s.market}</span>
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-bold text-ink">{fmtPct(s.loan_bal_rate)}</span>
                <span className={`block text-xs ${diffClass(s.chg5_pct)}`}>5일 {fmtSignedPct(s.chg5_pct)}</span>
              </span>
            </span>
            <span className="flex flex-wrap gap-x-3 text-xs text-ink-muted tabular-nums">
              <span>잔고 <strong className="font-medium text-ink">{fmtWonEok(s.loan_bal_amt)}</strong></span>
              <span>{qty(s.loan_bal_qty)}주</span>
              {s.sector_name && <span className="truncate">업종 {s.sector_name}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export default function CreditRankTable({ items, selected, onSelect, sort, order, onSort }: Props) {
  const sp = { sort, order, onSort }
  if (items.length === 0) {
    return <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">조건에 맞는 종목이 없습니다.</p>
  }
  return (
    <>
      <MobileList items={items} selected={selected} onSelect={onSelect} />
      <div className="hidden overflow-x-auto rounded-card bg-surface md:block">
        <table className="w-full min-w-[680px] border-collapse text-sm">
          <thead>
            <tr className="whitespace-nowrap bg-fill text-right text-xs text-ink-muted">
              <th scope="col" className="px-3 py-2 text-left font-medium">순위</th>
              <th scope="col" aria-sort={ariaSort('name', sort, order)} className="px-3 py-2 text-left font-medium">
                <SortButton k="name" {...sp} /> · 업종
              </th>
              {(['loan_bal_rate', 'loan_bal_amt', 'chg5_pct', 'loan_bal_qty'] as CreditSort[]).map((k) => (
                <th key={k} scope="col" aria-sort={ariaSort(k, sort, order)} className="px-3 py-2 font-medium">
                  <SortButton k={k} {...sp} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.ticker} onClick={() => onSelect(s)}
                className={`cursor-pointer border-t border-line text-right tabular-nums hover:bg-fill ${selected === s.ticker ? 'bg-brand-soft' : ''}`}>
                <td className="px-3 py-2 text-left text-ink-muted">{s.rank}</td>
                <td className="px-3 py-2 text-left">
                  {/* 행 전체가 클릭 대상 — 버튼은 키보드 입구(핸들러 없이 행으로 버블링) */}
                  <button type="button" aria-pressed={selected === s.ticker} className="text-left">
                    <span className="font-semibold text-ink">{s.name}</span>{' '}
                    <span className="text-xs text-ink-muted">{s.ticker} · {s.market}</span>
                  </button>
                  {s.sector_name && <div className="text-xs text-ink-muted">{s.sector_name}</div>}
                </td>
                <td className="px-3 py-2 font-semibold text-ink">{fmtPct(s.loan_bal_rate)}</td>
                <td className="px-3 py-2 text-ink">{fmtWonEok(s.loan_bal_amt)}</td>
                <td className={`px-3 py-2 ${diffClass(s.chg5_pct)}`}>{fmtSignedPct(s.chg5_pct)}</td>
                <td className="px-3 py-2 text-ink-muted">{qty(s.loan_bal_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

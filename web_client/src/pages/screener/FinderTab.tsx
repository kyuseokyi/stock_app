import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Card from '../../components/ui/Card'
import EmptyState from '../../components/ui/EmptyState'
import FinderDetail from '../../components/finder/FinderDetail'
import FinderFilters from '../../components/finder/FinderFilters'
import FinderList from '../../components/finder/FinderList'
import { getFinderScreen } from '../../api/finder'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { screenerQueries } from '../../queries/screenerQueries'
import { DEFAULT_FINDER_FILTERS, FINDER_PAGE, FINDER_SORTS, PRESETS, activeFilterCount, detailFilterCount, sameFinderQuery } from '../../lib/finder'
import type { FinderItem, FinderPreset, FinderQuery, FinderScreen } from '../../types/finder'
import type { MarketFilter } from '../../types/screener'
import PageHeader from '../../components/ui/PageHeader'
import { FilterBar, FilterButton, FilterToggle } from '../../components/ui/FilterBar'
import { SingleSheet } from '../../components/ui/OptionSheet'
import Modal from '../../components/ui/Modal'
import ResultBar from '../../components/ui/ResultBar'
import { ListSkeleton } from '../../components/ui/Skeleton'
import Button from '../../components/ui/Button'

const INITIAL_QUERY: FinderQuery = { preset: null, sort: 'value', filters: DEFAULT_FINDER_FILTERS }

const PRESET_OPTIONS: { value: FinderPreset | null; label: string }[] = [
  { value: null, label: '프리셋 없음' },
  ...PRESETS.map((p) => ({ value: p.key, label: p.label })),
]
const MARKET_OPTIONS: { value: MarketFilter; label: string }[] = [
  { value: 'ALL', label: '전체 시장' },
  { value: 'KOSPI', label: 'KOSPI' },
  { value: 'KOSDAQ', label: 'KOSDAQ' },
]
const SORT_OPTIONS = FINDER_SORTS.map((x) => ({ value: x.key, label: x.label }))
const labelOf = <V,>(list: { value: V; label: string }[], v: V) => list.find((x) => x.value === v)?.label ?? ''

type Open = null | 'preset' | 'market' | 'sort' | 'detail'

// '더 보기'로 이어 붙인 쪽과 진행·실패 표시 — 어느 조건(key)의 것인지 함께 든다
interface MoreState {
  key: string
  items: FinderItem[]
  loading: boolean
  failed: boolean
}
const emptyMore = (key: string): MoreState => ({ key, items: [], loading: false, failed: false })

// 스크리너 '조건검색' 탭 — 한 줄 필터 바(프리셋 ▾ · 시장 ▾ · 정렬 ▾ · 조건 ▾ · 거래 적은 종목도 보기)·목록(50개씩 더 보기). 넓은 화면은 오른쪽 상세, 좁은 화면은 행 펼침.
export default function FinderTab() {
  const wide = useMediaQuery('(min-width: 1024px)')
  const [query, setQuery] = useState<FinderQuery>(INITIAL_QUERY)
  const [open, setOpen] = useState<Open>(null)
  const [selected, setSelected] = useState<string | null>(null)
  // 첫 쪽은 Query, '더 보기'로 이어 붙인 쪽·진행·실패 표시는 조건 키에 묶어 화면이 들고 있다(조건이 바뀌면 비운다 —
  // 조건을 바꾼 뒤 늦게 온 '더 보기' 응답은 키가 달라 새 목록에 붙지 않는다)
  const firstPage = useQuery(screenerQueries.finder(query))
  const condKey = JSON.stringify(query)
  const [more, setMore] = useState<MoreState>(() => emptyMore(condKey))
  if (more.key !== condKey) setMore(emptyMore(condKey))
  // 마지막으로 받은 첫 쪽 — 불러오는 동안·실패 때도 아래 기준일 줄은 직전 값을 보인다(지금 동작).
  // 새로 받으면 고른 종목이 새 목록에 없을 때 닫는다
  const [last, setLast] = useState<FinderScreen | undefined>(firstPage.data)
  if (firstPage.data !== undefined && firstPage.data !== last) {
    const next = firstPage.data
    setLast(next)
    setSelected((cur) => (next.items.some((i) => i.ticker === cur) ? cur : null))
  }
  const date = last?.date ?? null
  const bbSigma = last?.bbSigma ?? 2
  const total = firstPage.data?.total ?? 0
  const sameKey = more.key === condKey
  const items = firstPage.data ? (sameKey ? [...firstPage.data.items, ...more.items] : firstPage.data.items) : []
  const loadingMore = sameKey && more.loading
  const moreFailed = sameKey && more.failed
  // 받은 데이터가 있으면 재조회가 실패해도 그대로 보인다 — 오류 안내는 데이터가 없을 때만
  // ([다시 시도] 중에는 지금처럼 스켈레톤)
  const state: 'loading' | 'ready' | 'failed' =
    firstPage.data !== undefined ? 'ready' : firstPage.isError && !firstPage.isFetching ? 'failed' : 'loading'

  const update = (next: FinderQuery) => setQuery((cur) => (sameFinderQuery(cur, next) ? cur : next))
  const setFilter = (patch: Partial<FinderQuery['filters']>) => update({ ...query, filters: { ...query.filters, ...patch } })
  const close = () => setOpen(null)
  const reset = () => update(INITIAL_QUERY)

  const loadMore = () => {
    const key = condKey
    const shownNow = items
    const patch = (f: (m: MoreState) => MoreState) => setMore((m) => (m.key === key ? f(m) : m))
    patch((m) => ({ ...m, loading: true, failed: false }))
    getFinderScreen(query, items.length)
      .then((s) =>
        patch((m) => {
          const seen = new Set(shownNow.concat(m.items).map((x) => x.ticker))
          return { ...m, items: [...m.items, ...s.items.filter((x) => !seen.has(x.ticker))] }
        }),
      )
      .catch(() => patch((m) => ({ ...m, failed: true })))
      .finally(() => patch((m) => ({ ...m, loading: false })))
  }

  // 넓은 화면은 첫 종목을 오른쪽에 바로 보여준다(좁은 화면은 누를 때만 펼침)
  const shown = selected ?? (wide ? items[0]?.ticker ?? null : null)
  const shownItem = items.find((i) => i.ticker === shown) ?? null
  const onSelect = (ticker: string) => setSelected((cur) => (!wide && cur === ticker ? null : ticker))
  const preset = PRESETS.find((p) => p.key === query.preset)
  // 정렬은 순서라 세지 않는다(주도주와 같은 기준) — 초기화는 정렬까지 처음으로
  const filterCount = activeFilterCount(query.filters) + (query.preset ? 1 : 0)
  const detailCount = detailFilterCount(query.filters)

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="조건검색" description="자주 쓰는 조건(프리셋)이나 직접 고른 조건으로 종목을 찾아요." />

      <Card padding="sm">
        <FilterBar label="조건검색 필터">
          <FilterButton active={query.preset !== null} onClick={() => setOpen('preset')}>
            {preset ? preset.label : '프리셋'}
          </FilterButton>
          <FilterButton active={query.filters.market !== 'ALL'} onClick={() => setOpen('market')}>
            {labelOf(MARKET_OPTIONS, query.filters.market)}
          </FilterButton>
          <FilterButton active={query.sort !== INITIAL_QUERY.sort} onClick={() => setOpen('sort')}>
            {labelOf(SORT_OPTIONS, query.sort)}
          </FilterButton>
          <FilterButton active={detailCount > 0} onClick={() => setOpen('detail')}>
            {detailCount > 0 ? `조건 ${detailCount}개` : '조건'}
          </FilterButton>
          <FilterToggle pressed={!query.filters.liquidOnly} onClick={() => setFilter({ liquidOnly: !query.filters.liquidOnly })}>
            거래 적은 종목도 보기
          </FilterToggle>
        </FilterBar>
        <p className="mt-2 px-1 text-sm text-ink-muted">{preset ? preset.description : '프리셋을 고르거나 조건을 정해 보세요.'}</p>
      </Card>

      {open === 'preset' && (
        <SingleSheet title="프리셋" description="자주 쓰는 조건 묶음이에요." options={PRESET_OPTIONS} value={query.preset} onPick={(p) => update({ ...query, preset: p })} onClose={close} />
      )}
      {open === 'market' && (
        <SingleSheet title="시장" options={MARKET_OPTIONS} value={query.filters.market} onPick={(market) => setFilter({ market })} onClose={close} />
      )}
      {open === 'sort' && (
        <SingleSheet title="정렬" options={SORT_OPTIONS} value={query.sort} onPick={(sort) => update({ ...query, sort })} onClose={close} />
      )}
      {open === 'detail' && (
        <Modal title="조건" description="빈칸은 조건 없음이에요." onClose={close}>
          <FinderFilters
            value={query.filters}
            onApply={(f) => {
              update({ ...query, filters: f })
              close()
            }}
          />
        </Modal>
      )}

      {state === 'failed' && (
        <Card>
          <EmptyState emoji="⚠️" title="목록을 불러오지 못했어요" description="잠시 후 다시 시도해 주세요." />
          <button
            type="button"
            onClick={() => void firstPage.refetch()}
            className="mx-auto mt-2 block rounded-btn bg-fill px-4 py-2 text-sm font-medium text-ink"
          >
            다시 시도
          </button>
        </Card>
      )}
      {state === 'loading' && <ListSkeleton />}
      {state === 'ready' && date === null && (
        <Card><EmptyState emoji="🛠️" title="조건검색 데이터를 준비하고 있어요" description="매일 장 마감 후 계산돼요." /></Card>
      )}
      {state === 'ready' && date !== null && items.length === 0 && (
        <Card>
          {filterCount > 0 && <ResultBar total={0} filterCount={filterCount} onReset={reset} />}
          <EmptyState emoji="🔎" title="조건에 맞는 종목이 없어요" description="조건을 줄여 보세요." />
        </Card>
      )}

      {state === 'ready' && items.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-4">
          <Card>
            <ResultBar className="mb-1" total={total} filterCount={filterCount} onReset={reset} />
            <FinderList
              items={items}
              selected={shown}
              onSelect={onSelect}
              renderInline={wide ? undefined : (it) => <FinderDetail item={it} bbSigma={bbSigma} date={date} />}
            />
            {moreFailed && (
              <p role="alert" className="mt-2 text-center text-xs text-danger">더 불러오지 못했어요. 다시 눌러 주세요.</p>
            )}
            {items.length < total && (
              <Button variant="tertiary" full className="mt-2" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? '불러오는 중…' : `더 보기 (${Math.min(FINDER_PAGE, total - items.length)}개)`}
              </Button>
            )}
          </Card>
          {wide && shownItem && (
            <Card as="aside" className="lg:sticky lg:top-[7.5rem]">
              <FinderDetail item={shownItem} bbSigma={bbSigma} date={date} />
            </Card>
          )}
        </div>
      )}

      <p className="text-xs text-ink-muted">{date ?? '–'} 종가 기준 · 매일 20:30 갱신 · 투자 권유가 아니에요</p>
    </div>
  )
}

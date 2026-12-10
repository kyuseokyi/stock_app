import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Card from '../../components/ui/Card'
import EmptyState from '../../components/ui/EmptyState'
import PatternDetail from '../../components/patterns/PatternDetail'
import PatternList from '../../components/patterns/PatternList'
import { getPatternScreen } from '../../api/patterns'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { screenerQueries } from '../../queries/screenerQueries'
import { PATTERN_KINDS, PATTERN_MARKETS, PATTERN_PAGE, PATTERN_REPORTS, PATTERN_SORTS } from '../../lib/patterns'
import type { PatternItem, PatternQuery, PatternScreen } from '../../types/patterns'
import PageHeader from '../../components/ui/PageHeader'
import { FilterBar, FilterButton } from '../../components/ui/FilterBar'
import { SingleSheet } from '../../components/ui/OptionSheet'
import ResultBar from '../../components/ui/ResultBar'
import { ListSkeleton } from '../../components/ui/Skeleton'
import Button from '../../components/ui/Button'

const INITIAL_QUERY: PatternQuery = { report: 'forming', patternType: null, market: 'ALL', sort: 'pivot_dist' }

const REPORT_OPTIONS = PATTERN_REPORTS.map((r) => ({ value: r.key, label: r.label }))
const KIND_OPTIONS = PATTERN_KINDS.map((k) => ({ value: k.key, label: k.label }))
const MARKET_OPTIONS = PATTERN_MARKETS.map((m) => ({ value: m.key, label: m.label }))
const SORT_OPTIONS = PATTERN_SORTS.map((x) => ({ value: x.key, label: x.label }))
const labelOf = <V,>(list: { value: V; label: string }[], v: V) => list.find((x) => x.value === v)?.label ?? ''

type Open = null | 'report' | 'kind' | 'market' | 'sort'

// '더 보기'로 이어 붙인 쪽과 진행·실패 표시 — 어느 조건(key)의 것인지 함께 든다
interface MoreState {
  key: string
  items: PatternItem[]
  loading: boolean
  failed: boolean
}
const emptyMore = (key: string): MoreState => ({ key, items: [], loading: false, failed: false })

// 스크리너 '패턴' 탭 — 한 줄 필터 바(리포트 ▾ · 패턴 ▾ · 시장 ▾ · 정렬 ▾) + 목록(50개씩 더 보기). 넓은 화면은 오른쪽 상세, 좁은 화면은 행 펼침.
export default function PatternsTab() {
  const wide = useMediaQuery('(min-width: 1024px)')
  const [query, setQuery] = useState<PatternQuery>(INITIAL_QUERY)
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  // 첫 쪽은 Query, '더 보기'로 이어 붙인 쪽·진행·실패 표시는 조건 키에 묶어 화면이 들고 있다(조건이 바뀌면 비운다 —
  // 조건을 바꾼 뒤 늦게 온 '더 보기' 응답은 키가 달라 새 목록에 붙지 않는다)
  const firstPage = useQuery(screenerQueries.patterns(query))
  const condKey = JSON.stringify(query)
  const [more, setMore] = useState<MoreState>(() => emptyMore(condKey))
  if (more.key !== condKey) setMore(emptyMore(condKey))
  // 마지막으로 받은 첫 쪽 — 불러오는 동안·실패 때도 아래 기준일 줄은 직전 값을 보인다(지금 동작).
  // 새로 받으면 고른 종목이 새 목록에 없을 때 닫는다
  const [last, setLast] = useState<PatternScreen | undefined>(firstPage.data)
  if (firstPage.data !== undefined && firstPage.data !== last) {
    const next = firstPage.data
    setLast(next)
    setSelected((cur) => (next.items.some((i) => i.ticker === cur) ? cur : null))
  }
  const date = last?.date ?? null
  const total = firstPage.data?.total ?? 0
  const sameKey = more.key === condKey
  const items = firstPage.data ? (sameKey ? [...firstPage.data.items, ...more.items] : firstPage.data.items) : []
  const loadingMore = sameKey && more.loading
  const moreFailed = sameKey && more.failed
  // 받은 데이터가 있으면 재조회가 실패해도 그대로 보인다 — 오류 안내는 데이터가 없을 때만
  // ([다시 시도] 중에는 지금처럼 스켈레톤)
  const state: 'loading' | 'ready' | 'failed' =
    firstPage.data !== undefined ? 'ready' : firstPage.isError && !firstPage.isFetching ? 'failed' : 'loading'

  const update = (patch: Partial<PatternQuery>) => setQuery((cur) => ({ ...cur, ...patch }))

  const loadMore = () => {
    const key = condKey
    const shownNow = items
    const patch = (f: (m: MoreState) => MoreState) => setMore((m) => (m.key === key ? f(m) : m))
    patch((m) => ({ ...m, loading: true, failed: false }))
    getPatternScreen(query, items.length)
      .then((s) =>
        patch((m) => {
          const seen = new Set(shownNow.concat(m.items).map((x) => x.ticker))
          return { ...m, items: [...m.items, ...s.items.filter((x) => !seen.has(x.ticker))] }
        }),
      )
      .catch(() => patch((m) => ({ ...m, failed: true })))
      .finally(() => patch((m) => ({ ...m, loading: false })))
  }

  const shown = selected ?? (wide ? items[0]?.ticker ?? null : null)
  const shownItem = items.find((i) => i.ticker === shown) ?? null
  const onSelect = (ticker: string) => setSelected((cur) => (!wide && cur === ticker ? null : ticker))
  const report = PATTERN_REPORTS.find((r) => r.key === query.report)
  // 리포트는 보기 방식, 정렬은 순서라 세지 않는다(주도주와 같은 기준) — 초기화는 정렬까지 처음으로
  const filterCount = (query.patternType !== INITIAL_QUERY.patternType ? 1 : 0) + (query.market !== INITIAL_QUERY.market ? 1 : 0)
  const reset = () => update({ patternType: INITIAL_QUERY.patternType, market: INITIAL_QUERY.market, sort: INITIAL_QUERY.sort })

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="차트 패턴" description="컵·쌍바닥·플랫 베이스 같은 돌파 전후 패턴을 찾아요." />

      <Card padding="sm">
        <FilterBar label="패턴 필터">
          <FilterButton active={query.report !== INITIAL_QUERY.report} onClick={() => setOpen('report')}>
            {report?.label}
          </FilterButton>
          <FilterButton active={query.patternType !== INITIAL_QUERY.patternType} onClick={() => setOpen('kind')}>
            {query.patternType ? labelOf(KIND_OPTIONS, query.patternType) : '패턴 종류'}
          </FilterButton>
          <FilterButton active={query.market !== INITIAL_QUERY.market} onClick={() => setOpen('market')}>
            {labelOf(MARKET_OPTIONS, query.market)}
          </FilterButton>
          <FilterButton active={query.sort !== INITIAL_QUERY.sort} onClick={() => setOpen('sort')}>
            {labelOf(SORT_OPTIONS, query.sort)}
          </FilterButton>
        </FilterBar>
        <p className="mt-2 px-1 text-sm text-ink-muted">{report?.description}</p>
        <details className="group mt-1 px-1 text-sm">
          <summary className="-my-1 inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-brand-strong">
            용어 설명
            <span aria-hidden className="inline-block text-xs transition group-open:rotate-180">▾</span>
          </summary>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-field bg-fill/60 p-3 text-ink">
            <dt className="font-semibold">베이스</dt>
            <dd className="text-ink-muted">주가가 오른 뒤 쉬어 가며 만드는 횡보 구간이에요.</dd>
            <dt className="font-semibold">피벗</dt>
            <dd className="text-ink-muted">베이스를 벗어나는지 보는 기준 가격이에요. 종가가 이 가격을 넘으면 돌파로 봐요.</dd>
            <dt className="font-semibold">깊이</dt>
            <dd className="text-ink-muted">베이스 고점에서 가장 많이 내려간 폭이에요.</dd>
            <dt className="font-semibold">길이</dt>
            <dd className="text-ink-muted">베이스가 이어진 거래일 수예요.</dd>
            <dt className="font-semibold">단계</dt>
            <dd className="text-ink-muted">
              상승 흐름에서 몇 번째 베이스인지예요. 앞 베이스보다 피벗이 20% 넘게 오르면 한 단계 올라가고, 덜 오르면 같은 단계에 a·b를 붙여요.
            </dd>
          </dl>
        </details>
      </Card>

      {open === 'report' && (
        <SingleSheet title="리포트" options={REPORT_OPTIONS} value={query.report} onPick={(report) => update({ report })} onClose={close} />
      )}
      {open === 'kind' && (
        <SingleSheet title="패턴 종류" options={KIND_OPTIONS} value={query.patternType} onPick={(patternType) => update({ patternType })} onClose={close} />
      )}
      {open === 'market' && (
        <SingleSheet title="시장" options={MARKET_OPTIONS} value={query.market} onPick={(market) => update({ market })} onClose={close} />
      )}
      {open === 'sort' && (
        <SingleSheet title="정렬" options={SORT_OPTIONS} value={query.sort} onPick={(sort) => update({ sort })} onClose={close} />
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
        <Card><EmptyState emoji="🛠️" title="패턴 데이터를 준비하고 있어요" description="매일 장 마감 후 계산돼요." /></Card>
      )}
      {state === 'ready' && date !== null && items.length === 0 && (
        <Card>
          {filterCount > 0 && <ResultBar total={0} filterCount={filterCount} onReset={reset} />}
          <EmptyState emoji="🔎" title="조건에 맞는 종목이 없어요" description="리포트나 패턴을 바꿔 보세요." />
        </Card>
      )}

      {state === 'ready' && items.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-4">
          <Card>
            <ResultBar className="mb-1" total={total} filterCount={filterCount} onReset={reset} />
            <PatternList
              items={items}
              selected={shown}
              onSelect={onSelect}
              renderInline={wide ? undefined : (it) => <PatternDetail key={it.ticker} item={it} />}
            />
            {moreFailed && (
              <p role="alert" className="mt-2 text-center text-xs text-danger">더 불러오지 못했어요. 다시 눌러 주세요.</p>
            )}
            {items.length < total && (
              <Button variant="tertiary" full className="mt-2" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? '불러오는 중…' : `더 보기 (${Math.min(PATTERN_PAGE, total - items.length)}개)`}
              </Button>
            )}
          </Card>
          {wide && shownItem && (
            <Card as="aside" className="lg:sticky lg:top-[7.5rem]">
              <PatternDetail key={shownItem.ticker} item={shownItem} />
            </Card>
          )}
        </div>
      )}

      <p className="text-xs text-ink-muted">
        {date ?? '–'} 종가 기준 · 매일 20:30 갱신 · 패턴 판정은 참고용이며 투자 권유가 아니에요
      </p>
    </div>
  )
}

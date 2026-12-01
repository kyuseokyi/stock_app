// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Card from '../leaders/components/ui/Card'
import EmptyState from '../leaders/components/ui/EmptyState'
import { chipClass } from '../leaders/components/ui/Chip'
import FinderDetail from '../components/finder/FinderDetail'
import FinderFilters from '../components/finder/FinderFilters'
import FinderList from '../components/finder/FinderList'
import { getFinderScreen } from '../api/finder'
import { useMediaQuery } from '../leaders/hooks/useMediaQuery'
import { screenerQueries } from '../queries/screenerQueries'
import { DEFAULT_FINDER_FILTERS, FINDER_PAGE, FINDER_SORTS, PRESETS, activeFilterCount, sameFinderQuery } from '../lib/finder'
import type { FinderItem, FinderPreset, FinderQuery, FinderScreen } from '../types/finder'
import PageHeader from '../leaders/components/ui/PageHeader'
import ScrollRow from '../leaders/components/ui/ScrollRow'
import { ListSkeleton } from '../leaders/components/ui/Skeleton'
import Button from '../leaders/components/ui/Button'
import ScreenDatasetStatus from '../components/market/ScreenDatasetStatus'
import { getScreenerDataset } from '../api/maScreener'

const INITIAL_QUERY: FinderQuery = { preset: null, sort: 'value', filters: DEFAULT_FINDER_FILTERS }

// '더 보기'로 이어 붙인 쪽과 진행·실패 표시 — 어느 조건(key)의 것인지 함께 든다
interface MoreState {
  key: string
  items: FinderItem[]
  loading: boolean
  failed: boolean
}
const emptyMore = (key: string): MoreState => ({ key, items: [], loading: false, failed: false })

// 관리자 '조건검색' — web_client pages/screener/FinderTab.tsx 이식(원본과 같이 고칠 것).
// 프리셋 칩(하나만)·필터 패널·정렬 칩·목록(50개씩 더 보기). 넓은 화면은 오른쪽 상세, 좁은 화면은 행 펼침.
// 다른 점: 사용자 화면 노출 스위치(STOCK_FINDER·FINDER)와 무관하게 항상 보이고, 상단에 조건검색 데이터 갱신 현황 카드,
// 종목 링크는 /market/verify?ticker=, 오른쪽 상세는 관리자 상단 바 아래(lg:top-20)에 붙는다.
export default function MarketFinder() {
  const wide = useMediaQuery('(min-width: 1024px)')
  const [query, setQuery] = useState<FinderQuery>(INITIAL_QUERY)
  const [panelOpen, setPanelOpen] = useState(false)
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
  const togglePreset = (p: FinderPreset) => update({ ...query, preset: query.preset === p ? null : p })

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
  const filterCount = activeFilterCount(query.filters)

  return (
    <div className="space-y-3 break-keep sm:space-y-4">
      <PageHeader
        title="조건검색"
        description="자주 쓰는 조건(프리셋)이나 직접 고른 조건으로 종목을 찾아요. 사용자 화면 노출 스위치와 무관하게 관리자에게는 항상 보여요."
      />
      <ScreenDatasetStatus datasetKey="screener" label="조건검색(정규장 마감 데이터)" load={getScreenerDataset} unit="종목" name="조건검색" />

      <Card>
        <ScrollRow>
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={query.preset === p.key}
              className={chipClass(query.preset === p.key)}
              onClick={() => togglePreset(p.key)}
            >
              {p.label}
            </button>
          ))}
        </ScrollRow>
        <p className="mt-2 text-sm text-ink-muted">{preset ? preset.description : '프리셋을 고르거나 필터로 조건을 정해 보세요.'}</p>
        <ScrollRow className="mt-3 items-center">
          <button
            type="button"
            aria-expanded={panelOpen}
            className={chipClass(panelOpen || filterCount > 0)}
            onClick={() => setPanelOpen((o) => !o)}
          >
            필터{filterCount > 0 ? ` ${filterCount}` : ''} {panelOpen ? '▲' : '▼'}
          </button>
          <span className="mx-1 w-px shrink-0 self-stretch bg-line" aria-hidden />
          {FINDER_SORTS.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={query.sort === s.key}
              className={chipClass(query.sort === s.key)}
              onClick={() => update({ ...query, sort: s.key })}
            >
              {s.label}
            </button>
          ))}
        </ScrollRow>
        {panelOpen && (
          <div className="mt-3 border-t border-line pt-3">
            <FinderFilters
              value={query.filters}
              onApply={(f) => {
                update({ ...query, filters: f })
                setPanelOpen(false)
              }}
            />
          </div>
        )}
      </Card>

      {state === 'failed' && (
        <Card>
          <EmptyState emoji="⚠️" title="목록을 불러오지 못했어요" description="잠시 뒤 다시 시도해 주세요." />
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
        <Card><EmptyState emoji="🛠️" title="조건검색 데이터를 준비하고 있어요" description="매일 장 마감 후 계산돼요. 데이터 현황에서 '조건검색 계산'을 실행할 수 있어요." /></Card>
      )}
      {state === 'ready' && date !== null && items.length === 0 && (
        <Card><EmptyState emoji="🔎" title="조건에 맞는 종목이 없어요" description="조건을 줄여 보세요." /></Card>
      )}

      {state === 'ready' && items.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-4">
          <Card>
            <p className="mb-1 text-xs text-ink-muted">{total.toLocaleString('ko-KR')}개 종목</p>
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
            <Card as="aside" className="lg:sticky lg:top-20">
              <FinderDetail item={shownItem} bbSigma={bbSigma} date={date} />
            </Card>
          )}
        </div>
      )}

      <p className="text-xs text-ink-muted">{date ?? '–'} 종가 기준 · 매일 20:30 갱신 · 투자 권유가 아니에요</p>
    </div>
  )
}

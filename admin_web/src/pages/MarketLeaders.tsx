// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { getMarketStatus } from '../api/marketAdmin'
import DatasetCard from '../components/market/DatasetCard'
import type { Dataset } from '../types/marketAdmin'
import Card from '../leaders/components/ui/Card'
import EmptyState from '../leaders/components/ui/EmptyState'
import CanslimDetail from '../leaders/components/screener/CanslimDetail'
import CanslimFilters from '../leaders/components/screener/CanslimFilters'
import CanslimList from '../leaders/components/screener/CanslimList'
import MarketStrip from '../leaders/components/screener/MarketStrip'
import { PAGE_SIZE, getCanslimScreen } from '../leaders/api/screener'
import { useMediaQuery } from '../leaders/hooks/useMediaQuery'
import { screenerQueries } from '../queries/screenerQueries'
import { DEFAULT_FILTERS, activeCanslimFilters } from '../leaders/lib/canslim'
import type { CanslimItem, ScreenFilters } from '../leaders/types/screener'
import PageHeader from '../leaders/components/ui/PageHeader'
import FilterPanel from '../leaders/components/ui/FilterPanel'
import { ListSkeleton } from '../leaders/components/ui/Skeleton'
import TodayPicks from '../leaders/components/screener/TodayPicks'
import Button from '../leaders/components/ui/Button'

// 관리자 '주도주' — 웹(web_client/src/pages/ScreenerPage.tsx)과 같은 화면 + 맨 위 CANSLIM 계산 상태 카드.
// 화면 조각은 src/leaders/ 복사본(웹 원본과 같이 고칠 것). 종목 링크는 관리자 '데이터 검증'(/market/verify?ticker=)으로 간다.
export default function MarketLeaders() {
  const wide = useMediaQuery('(min-width: 1024px)')
  const [params, setParams] = useSearchParams()
  const linked = params.get('ticker')
  const [filters, setFilters] = useState<ScreenFilters>(DEFAULT_FILTERS)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  // 첫 쪽(시장 상태 + 목록)은 Query, '더 보기'로 이어 붙인 쪽은 조건 키에 묶어 화면이 들고 있다(조건이 바뀌면 비운다)
  const firstPage = useQuery(screenerQueries.leaders(filters))
  const condKey = JSON.stringify(filters)
  const [more, setMore] = useState<{ key: string; items: CanslimItem[] }>({ key: condKey, items: [] })
  if (more.key !== condKey) setMore({ key: condKey, items: [] })
  // 마지막으로 받은 첫 쪽 — 불러오는 동안·실패 때도 시장 띠는 직전 값을 보인다(지금 동작).
  // 새로 받으면 고른 종목이 새 목록에 없을 때 닫는다
  const [last, setLast] = useState(firstPage.data)
  if (firstPage.data !== undefined && firstPage.data !== last) {
    const next = firstPage.data
    setLast(next)
    setSelected((cur) => (next.screen.items.some((i) => i.ticker === cur) ? cur : null))
  }
  const markets = last?.markets ?? []
  const date = last?.screen.date ?? null
  const total = firstPage.data?.screen.total ?? 0
  const items = firstPage.data
    ? more.key === condKey ? [...firstPage.data.screen.items, ...more.items] : firstPage.data.screen.items
    : []
  // 받은 데이터가 있으면 재조회가 실패해도 그대로 보인다 — 오류 안내는 데이터가 없을 때만
  const state: 'loading' | 'ready' | 'failed' =
    firstPage.data !== undefined ? 'ready' : firstPage.isError && !firstPage.isFetching ? 'failed' : 'loading'

  // 넓은 화면은 첫 종목을 오른쪽에 바로 보여준다(좁은 화면은 누를 때만 펼침)
  const shown = selected ?? (wide ? items[0]?.ticker ?? null : null)

  const loadMore = () => {
    const key = condKey
    setLoadingMore(true)
    getCanslimScreen(filters, items.length)
      // 조건이 바뀐 뒤 늦게 온 응답은 새 목록에 붙이지 않는다
      .then(({ screen }) => setMore((m) => (m.key === key ? { key, items: [...m.items, ...screen.items] } : m)))
      .catch(() => undefined)
      .finally(() => setLoadingMore(false))
  }

  const onSelect = (ticker: string) => setSelected((cur) => (!wide && cur === ticker ? null : ticker))

  return (
    <div className="space-y-3 break-keep sm:space-y-4">
      <PageHeader title="주도주 분석" description="윌리엄 오닐의 CANSLIM 7가지 기준으로 실적과 추세가 강한 종목을 찾아요. 일반 유저 웹과 같은 화면이에요." />
      <CanslimStatus />
      {linked && (
        // 목록 필터(유동성 등)에 걸려 목록에 없을 수도 있어 따로 보여준다
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">주소로 고른 종목</span>
            <button type="button" onClick={() => setParams({}, { replace: true })} className="text-sm font-medium text-brand-strong">
              닫기
            </button>
          </div>
          <CanslimDetail ticker={linked} />
        </Card>
      )}
      <MarketStrip markets={markets} date={date} loading={state === 'loading'} />
      <TodayPicks />
      <Card>
        <FilterPanel activeCount={activeCanslimFilters(filters)}>
          <CanslimFilters value={filters} onChange={setFilters} />
        </FilterPanel>
      </Card>

      {state === 'failed' && (
        <Card><EmptyState emoji="⚠️" title="목록을 불러오지 못했어요" description="잠시 뒤 다시 시도해 주세요." /></Card>
      )}
      {state === 'loading' && <ListSkeleton />}
      {state === 'ready' && date === null && (
        <Card><EmptyState emoji="🛠️" title="분석 데이터를 준비하고 있어요" description="매일 장 마감 후 계산돼요." /></Card>
      )}
      {state === 'ready' && date !== null && items.length === 0 && (
        <Card><EmptyState emoji="🔎" title="조건에 맞는 종목이 없어요" description="통과 수나 '꼭 통과' 조건을 줄여 보세요." /></Card>
      )}

      {state === 'ready' && items.length > 0 && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-4">
          <Card>
            <p className="mb-1 text-xs text-ink-muted">{total.toLocaleString('ko-KR')}개 종목</p>
            <CanslimList
              items={items}
              selected={shown}
              onSelect={onSelect}
              renderInline={wide ? undefined : (t) => <CanslimDetail ticker={t} />}
            />
            {items.length < total && (
              <Button variant="tertiary" full className="mt-2" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? '불러오는 중…' : `더 보기 (${Math.min(PAGE_SIZE, total - items.length)}개)`}
              </Button>
            )}
          </Card>
          {wide && shown && (
            // 관리자 상단 바(약 57px) 아래에 붙는다 — 웹은 상단 바+탭이라 7.5rem
            <Card as="aside" className="lg:sticky lg:top-20">
              <CanslimDetail ticker={shown} />
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

// 관리자용 상태 한 줄 — 데이터 현황(GET /admin/market/status)의 canslim 항목(최신 계산일·종목 수·정상/오래됨/없음).
// 불러오지 못해도 아래 화면(공개 GraphQL)은 그대로 보인다.
function CanslimStatus() {
  const [data, setData] = useState<Dataset | null | 'failed'>(null)

  useEffect(() => {
    let cancelled = false
    getMarketStatus()
      .then((r) => {
        if (!cancelled) setData(r.datasets.find((d) => d.key === 'canslim') ?? 'failed')
      })
      .catch(() => !cancelled && setData('failed'))
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
      <div className="min-w-0 flex-1">
        {data === null && <div className="h-[104px] animate-pulse rounded-xl border border-slate-200 bg-white" aria-hidden />}
        {data === 'failed' && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">
            CANSLIM 계산 상태를 불러오지 못했어요. 아래 화면은 그대로 볼 수 있어요.
          </div>
        )}
        {data !== null && data !== 'failed' && <DatasetCard data={data} />}
      </div>
      <Link
        to="/market/status"
        className="flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-indigo-600 hover:bg-slate-50"
      >
        수집 현황에서 재계산 →
      </Link>
    </div>
  )
}

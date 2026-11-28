import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Card from '../components/ui/Card'
import EmptyState from '../components/ui/EmptyState'
import CanslimDetail from '../components/screener/CanslimDetail'
import CanslimFilters from '../components/screener/CanslimFilters'
import CanslimList from '../components/screener/CanslimList'
import MarketStrip from '../components/screener/MarketStrip'
import { PAGE_SIZE, getCanslimScreen } from '../api/screener'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { DEFAULT_FILTERS, activeCanslimFilters } from '../lib/canslim'
import type { CanslimItem, CanslimMarket, ScreenFilters } from '../types/screener'
import PageHeader from '../components/ui/PageHeader'
import { ListSkeleton } from '../components/ui/Skeleton'
import TodayPicks from '../components/screener/TodayPicks'
import Button from '../components/ui/Button'

// 스크리너 '주도주' 탭 — CANSLIM(윌리엄 오닐). 넓은 화면은 목록 + 오른쪽 상세, 좁은 화면은 행을 눌러 펼침.
// ?ticker= 로 들어오면(테마·업종 상세의 종목) 그 종목 점수표를 바로 보여준다.
export default function ScreenerPage() {
  const wide = useMediaQuery('(min-width: 1024px)')
  const [params, setParams] = useSearchParams()
  const linked = params.get('ticker')
  const [filters, setFilters] = useState<ScreenFilters>(DEFAULT_FILTERS)
  const [markets, setMarkets] = useState<CanslimMarket[]>([])
  const [date, setDate] = useState<string | null>(null)
  const [items, setItems] = useState<CanslimItem[]>([])
  const [total, setTotal] = useState(0)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setState('loading')
    getCanslimScreen(filters)
      .then(({ markets: m, screen }) => {
        if (cancelled) return
        setMarkets(m)
        setDate(screen.date)
        setItems(screen.items)
        setTotal(screen.total)
        setSelected((cur) => (screen.items.some((i) => i.ticker === cur) ? cur : null))
        setState('ready')
      })
      .catch(() => !cancelled && setState('failed'))
    return () => {
      cancelled = true
    }
  }, [filters])

  // 넓은 화면은 첫 종목을 오른쪽에 바로 보여준다(좁은 화면은 누를 때만 펼침)
  const shown = selected ?? (wide ? items[0]?.ticker ?? null : null)

  const loadMore = () => {
    setLoadingMore(true)
    getCanslimScreen(filters, items.length)
      .then(({ screen }) => setItems((cur) => [...cur, ...screen.items]))
      .catch(() => undefined)
      .finally(() => setLoadingMore(false))
  }

  const onSelect = (ticker: string) => setSelected((cur) => (!wide && cur === ticker ? null : ticker))

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="주도주 분석" description="윌리엄 오닐의 CANSLIM 7가지 기준으로 실적과 추세가 강한 종목을 찾아요." />
      {linked && (
        // 목록 필터(유동성 등)에 걸려 목록에 없을 수도 있어 따로 보여준다
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">테마·업종에서 고른 종목</span>
            <button type="button" onClick={() => setParams({}, { replace: true })} className="text-sm font-medium text-brand-strong">
              닫기
            </button>
          </div>
          <CanslimDetail ticker={linked} />
        </Card>
      )}
      <MarketStrip markets={markets} date={date} loading={state === 'loading'} />
      <TodayPicks />
      {/* 한 줄 필터 바 — 칩 여러 줄을 접던 FilterPanel 은 더 필요 없다 */}
      <Card padding="sm">
        <CanslimFilters value={filters} onChange={setFilters} />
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
            <div className="mb-1 flex min-h-9 items-center justify-between text-xs text-ink-muted">
              <span>
                <b className="font-bold text-ink">{total.toLocaleString('ko-KR')}개</b> 종목
                {activeCanslimFilters(filters) > 0 && ` · 필터 ${activeCanslimFilters(filters)}개`}
              </span>
              {activeCanslimFilters(filters) > 0 && (
                <button type="button" onClick={() => setFilters(DEFAULT_FILTERS)} className="min-h-9 font-semibold text-ink-muted hover:text-ink">
                  초기화
                </button>
              )}
            </div>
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
            <Card as="aside" className="lg:sticky lg:top-[7.5rem]">
              <CanslimDetail ticker={shown} />
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  rebuild,
  type ListResult, type PageMeta, type SurgeBand, type SurgeDate, type SurgeSort, type SurgeStock,
} from '../api/dailySurge'
import Pagination from '../components/Pagination'
import DetailPanel, { type Selection } from '../components/dailySurge/DetailPanel'
import PremarketView from '../components/dailySurge/PremarketView'
import SurgeStockTable from '../components/dailySurge/SurgeStockTable'
import PageHeader from '../leaders/components/ui/PageHeader'
import { useMediaQuery } from '../leaders/hooks/useMediaQuery'
import { chipClass } from '../leaders/components/ui/Chip'
import { apiErrorDetail, apiErrorMessage } from '../lib/apiError'
import { DEFAULT_SORT, defaultOrder, nextSort, SORT_OPTIONS, THEME_SOURCE_LABEL, weekday, type SortState, type SurgeTab } from '../lib/dailySurge'
import { hasPermission } from '../lib/permissions'
import { showToast } from '../lib/toast'
import { useMeStore } from '../store/me'
import { screenerQueries } from '../queries/screenerQueries'
import { FullScreenSheet } from '@/components/ui/full-screen-sheet'

// 관리자 '급등락·거래대금 분석' — 날짜별 거래대금 상위·급등·급락 종목(3탭), 머리글·모바일 정렬(8기준 오름·내림),
// 종목별 테마·공시·원인 키워드(배지 → 같은 키워드 거르기)·이유 메모·네이버 뉴스 바로 보기.
// 설계 docs/superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md · docs/superpowers/specs/2026-12-02-daily-surge-sort-design.md
const STOCK_PAGE_SIZE = 30
const EMPTY_META: PageMeta = { total: 0, page: 1, page_size: STOCK_PAGE_SIZE, pages: 1 }

const VIEWS: { id: SurgeTab; label: string; count: (d: SurgeDate) => number }[] = [
  { id: 'value', label: '거래대금 상위', count: (d) => d.value_count },
  { id: 'surge', label: '급등주 +10~+30%', count: (d) => d.surge_count },
  { id: 'plunge', label: '급락주 -10~-30%', count: (d) => d.plunge_count },
]
// 시간대 — 장 마감(22:10 집계, 기본) · 장전(08:32, 2026-12-07-premarket-movers-design.md) · 15시 종가매매(15:00, 2026-12-07-close-bet-design.md)
type Session = 'close' | 'pre' | 'close_bet'
const SESSIONS: { id: Session; label: string }[] = [
  { id: 'close', label: '장 마감' }, { id: 'pre', label: '장전(NXT 프리마켓)' }, { id: 'close_bet', label: '장중 15시(종가매매)' },
]
const BANDS: { id: SurgeBand; label: string }[] = [
  { id: 'all', label: '전체 10~30%' }, { id: '25_30', label: '±25~30% 상·하한가' },
  { id: '15_25', label: '±15~25%' }, { id: '10_15', label: '±10~15%' },
]

export default function MarketDailySurge() {
  const canRebuild = hasPermission(useMeStore((s) => s.user), 'DATA_PIPELINE')
  // 넓은 화면은 오른쪽 상세 패널, 좁은 화면(모바일·태블릿)은 누를 때만 전체 화면 상세(목록 위치·거르기 유지)
  const wide = useMediaQuery('(min-width: 1024px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [session, setSession] = useState<Session>('close')
  const [page, setPage] = useState(1)
  const [date, setDate] = useState<string | null>(null)
  const [view, setView] = useState<SurgeTab>('value')
  const [band, setBand] = useState<SurgeBand>('all')
  const [dartOnly, setDartOnly] = useState(false)
  // 원인 키워드로 거르기(배지·상세 태그를 누르면) — 노트 19번 ⑤ '같은 키워드로 움직인 종목 모아 보기'
  const [keyword, setKeyword] = useState<string | null>(null)
  // 정렬 — 탭을 바꾸면 그 탭 기본 정렬로 되돌린다
  const [sortState, setSortState] = useState<SortState>(DEFAULT_SORT.value)
  const [selection, setSelection] = useState<Selection | null>(null)
  // 수동 집계 날짜(기본: 보고 있는 날짜, 없으면 오늘 KST)
  const [runDate, setRunDate] = useState<string>(() => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10))
  const qc = useQueryClient()

  // 집계된 날짜 — 받으면 보고 있던 날짜가 남아 있으면 그대로, 없으면 최신 날짜
  const datesQ = useQuery(screenerQueries.dailySurge.dates())
  const dates: SurgeDate[] = datesQ.data ?? []
  const [seenDates, setSeenDates] = useState<SurgeDate[] | undefined>(undefined)
  if (datesQ.data !== undefined && datesQ.data !== seenDates) {
    const d = datesQ.data
    setSeenDates(d)
    setDate((cur) => (cur && d.some((x) => x.date === cur) ? cur : d[0]?.date ?? null))
  }

  useEffect(() => { if (date) setRunDate(date) }, [date])

  // 목록 — 고른 탭의 종목 한 쪽(서버 정렬)
  // 날짜·보기·거르기·정렬이 바뀌면 첫 쪽부터 — 렌더 중에 맞춰 옛 쪽 번호로 새 조건을 요청하지 않게 한다
  const filterKey = [date, view, band, dartOnly, sortState.sort, sortState.order, keyword ?? ''].join('|')
  const [seenFilterKey, setSeenFilterKey] = useState(filterKey)
  if (filterKey !== seenFilterKey) {
    setSeenFilterKey(filterKey)
    setPage(1)
  }
  const stocksQ = useQuery(screenerQueries.dailySurge.stocks(date ? {
    date, mode: view, band, dart_only: dartOnly, sort: sortState.sort, order: sortState.order, page, page_size: STOCK_PAGE_SIZE,
    ...(keyword ? { keyword } : {}),
  } : null))
  const listData: ListResult | undefined = stocksQ.data

  // 마지막으로 받은 새 목록 기준으로 쪽 정보·테마 출처·선택을 맞춘다(쪽 넘김 중 이전 쪽 자리표시에는 돌리지 않음).
  // 넓은 화면만 첫 항목을 미리 열어 둔다(좁은 화면은 누를 때 전체 화면으로) — 화면 폭이 바뀌면 다시 맞춘다
  const [seenList, setSeenList] = useState<{ data: ListResult | undefined; wide: boolean }>({ data: undefined, wide })
  const [meta, setMeta] = useState<PageMeta>(EMPTY_META)
  const [themeSource, setThemeSource] = useState<string | null>(null)
  if (listData !== undefined && !stocksQ.isPlaceholderData && (listData !== seenList.data || wide !== seenList.wide)) {
    setSeenList({ data: listData, wide })
    setMeta(listData)
    setThemeSource(listData.theme_source)
    const items = listData.items
    setSelection((cur) => (cur?.kind === 'stock' && items.some((x) => x.ticker === cur.ticker)
      ? cur : wide && items[0] ? { kind: 'stock', ticker: items[0].ticker } : cur))
  }
  const stocks: SurgeStock[] = stocksQ.data?.items ?? []

  // 새로 고침·메모 저장 뒤 다시 받는 동안에는 지금처럼 '불러오는 중…', 쪽 넘김은 이전 쪽을 보여 주며 넘긴다
  const listLoading = !!date && (stocksQ.isPending || (stocksQ.isFetching && !stocksQ.isPlaceholderData))
  // 받은 데이터가 있으면 재조회가 실패해도 그대로 보인다 — 오류 안내는 데이터가 없을 때만
  const failed = (datesQ.isError && !datesQ.isFetching && datesQ.data === undefined)
    || (!!date && stocksQ.isError && !stocksQ.isFetching && stocksQ.data === undefined)
  const state: 'loading' | 'ok' | 'failed' = failed ? 'failed' : datesQ.isPending || listLoading ? 'loading' : 'ok'

  const refreshList = () => { if (date) void stocksQ.refetch() }
  // 메모 저장·지우기 뒤 — 목록(종목)만 다시 받는다(날짜·뉴스는 그대로)
  const onChanged = () => { void qc.invalidateQueries({ queryKey: ['screener', 'dailySurge', 'list'] }) }

  const filterKeyword = (k: string) => {
    setKeyword(k)
    setSheetOpen(false)  // 좁은 화면 상세에서 눌렀으면 목록으로 돌아가 거른 결과를 보여 준다
  }

  const open = (next: Selection) => {
    setSelection(next)
    if (!wide) setSheetOpen(true)
  }

  const idx = useMemo(() => dates.findIndex((d) => d.date === date), [dates, date])
  const current = idx >= 0 ? dates[idx] : null
  const go = (next: string) => { setDate(next); setSelection(null) }

  // 수동 집계 — 서버가 3~5분 뒤 끝내므로 목록은 바로 다시 받지 않는다(관리자가 '새로 고침')
  const rebuildM = useMutation({ mutationFn: (d: string) => rebuild(d) })
  const busy = rebuildM.isPending
  const doRebuild = async () => {
    if (!runDate) return
    try {
      await rebuildM.mutateAsync(runDate)
      showToast(`${runDate} 집계를 시작했습니다. 3~5분 뒤 '새로 고침'을 누르세요.`, { icon: '🔄' })
    } catch (e) {
      const code = apiErrorDetail(e)?.code
      showToast(code === 'ALREADY_RUNNING' ? '이미 집계 중입니다.' : apiErrorMessage(e), { icon: '⚠️' })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="급등락·거래대금 분석"
        description="장 마감 종가 기준 거래대금 상위·급등·급락 종목을 조회하고, 종목별 테마·공시·원인 키워드·이유 메모·네이버 뉴스를 확인합니다. '장전'은 NXT 프리마켓(08:30 무렵) 변동 종목, '장중 15시'는 종가매매용 상승 종목·동반 테마입니다." />

      {/* 시간대 전환 — 아래 '보기' 탭(거래대금·급등·급락)과 겹치지 않게 탭이 아닌 눌림 버튼 묶음 */}
      <div role="group" aria-label="시간대" className="flex gap-2">
        {SESSIONS.map((s) => (
          <button key={s.id} type="button" aria-pressed={session === s.id}
            onClick={() => setSession(s.id)} className={`min-h-[44px] ${chipClass(session === s.id)}`}>
            {s.label}
          </button>
        ))}
      </div>

      {session !== 'close' ? <PremarketView key={session} session={session} /> : (<>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="이전 거래일" disabled={idx < 0 || idx >= dates.length - 1}
          onClick={() => go(dates[idx + 1].date)}
          className="h-11 min-w-[44px] rounded-btn bg-surface px-3 text-ink disabled:opacity-40">‹</button>
        <label htmlFor="surge-date" className="sr-only">거래일</label>
        <select id="surge-date" value={date ?? ''} onChange={(e) => go(e.target.value)}
          className="h-11 rounded-btn bg-surface px-3 text-sm font-medium text-ink">
          {dates.map((d) => <option key={d.date} value={d.date}>{d.date} ({weekday(d.date)})</option>)}
        </select>
        <button type="button" aria-label="다음 거래일" disabled={idx <= 0}
          onClick={() => go(dates[idx - 1].date)}
          className="h-11 min-w-[44px] rounded-btn bg-surface px-3 text-ink disabled:opacity-40">›</button>
        <span className="px-2 text-xs text-ink-muted">
          테마 출처: {themeSource ? THEME_SOURCE_LABEL[themeSource] ?? themeSource : '-'}
        </span>
        <button type="button" onClick={() => { void datesQ.refetch(); refreshList() }}
          className="h-11 rounded-btn bg-surface px-3 text-sm text-ink">새로 고침</button>
        {canRebuild && (
          <div className="ml-auto flex flex-wrap items-center gap-2 rounded-btn bg-surface px-2 py-1">
            <label htmlFor="surge-run-date" className="text-xs text-ink-muted">수동 집계</label>
            <input id="surge-run-date" type="date" value={runDate} onChange={(e) => setRunDate(e.target.value)}
              className="h-9 rounded-field bg-fill px-2 text-sm text-ink" />
            <button type="button" onClick={doRebuild} disabled={busy || !runDate}
              className="h-9 rounded-btn bg-ink px-3 text-sm font-medium text-surface disabled:opacity-50">
              집계 실행
            </button>
          </div>
        )}
      </div>

      {/* 보기 전환 = 화면 전환이라 칩이 아닌 밑줄 탭(web_client TabNav 와 같은 모양) — docs/mobile_design_language.md '모양 = 역할' */}
      <div role="tablist" aria-label="보기" className="flex flex-wrap gap-x-5 border-b border-line">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="tab" aria-selected={view === v.id}
            onClick={() => { setView(v.id); setSortState(DEFAULT_SORT[v.id]); setSelection(null) }}
            className={`-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 text-base transition ${
              view === v.id ? 'border-ink font-bold text-ink' : 'border-transparent font-semibold text-ink-muted hover:text-ink'
            }`}>
            {v.label}{current ? <span className="ml-1 opacity-75">{v.count(current)}</span> : null}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-card bg-surface p-3">
        {view !== 'value' && (
          <>
            <span className="text-xs text-ink-muted">등락 구간</span>
            {BANDS.map((b) => (
              <button key={b.id} type="button" aria-pressed={band === b.id} onClick={() => setBand(b.id)}
                className={chipClass(band === b.id)}>{b.label}</button>
            ))}
          </>
        )}
        <button type="button" aria-pressed={dartOnly} onClick={() => setDartOnly((x) => !x)} className={chipClass(dartOnly)}>
          공시 있는 종목만
        </button>
        {keyword && (
          <button type="button" aria-label={`키워드 #${keyword} 거르기 해제`} onClick={() => setKeyword(null)}
            className={chipClass(true)}>
            키워드: #{keyword} <span aria-hidden>×</span>
          </button>
        )}
        {/* 좁은 화면 정렬 — 표 머리글이 없는 카드 목록용(넓은 화면은 표 머리글을 누른다) */}
        <div className="flex items-center gap-2 md:hidden">
          <label htmlFor="surge-sort" className="text-xs text-ink-muted">정렬 기준</label>
          <select id="surge-sort" value={sortState.sort}
            onChange={(e) => {
              const key = e.target.value as SurgeSort
              setSortState({ sort: key, order: defaultOrder(key) })
            }}
            className="h-9 rounded-field bg-fill px-2 text-sm text-ink">
            {SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <button type="button"
            aria-label={sortState.order === 'desc' ? '정렬 방향 내림차순, 누르면 오름차순' : '정렬 방향 오름차순, 누르면 내림차순'}
            onClick={() => setSortState((cur) => ({ ...cur, order: cur.order === 'desc' ? 'asc' : 'desc' }))}
            className="h-9 rounded-btn bg-fill px-3 text-sm text-ink">
            <span aria-hidden>{sortState.order === 'desc' ? '▼' : '▲'}</span> {sortState.order === 'desc' ? '내림차순' : '오름차순'}
          </button>
        </div>
      </div>

      {state === 'failed' && <p className="rounded-card bg-danger-soft p-4 text-sm text-danger">자료를 불러오지 못했습니다.</p>}
      {state === 'ok' && dates.length === 0 && (
        <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">
          아직 집계된 날짜가 없습니다. 평일 22:10 에 자동으로 집계됩니다.
          {canRebuild ? ' 지금 보려면 위의 수동 집계에서 날짜를 고르고 \'집계 실행\'을 누른 뒤 3~5분 뒤 \'새로 고침\'을 누르세요.' : ' 수동 집계는 데이터 파이프라인 권한이 있는 관리자가 할 수 있습니다.'}
        </p>
      )}

      {date && (
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-[999_1_560px]">
            {state === 'loading' && <p className="text-sm text-ink-muted">불러오는 중…</p>}
            {state === 'ok' && (
              <SurgeStockTable items={stocks} selected={selection?.kind === 'stock' ? selection.ticker : null}
                onSelect={(s) => open({ kind: 'stock', ticker: s.ticker })}
                sort={sortState.sort} order={sortState.order} onSort={(k) => setSortState((cur) => nextSort(cur, k))}
                onKeyword={filterKeyword} />
            )}
            {state === 'ok' && (
              <Pagination page={meta.page} pages={meta.pages} total={meta.total}
                unit="종목"
                onChange={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
            )}
          </div>
          {wide && (
            <aside className="min-w-0 flex-[1_1_420px] rounded-card bg-surface p-4" aria-label="상세">
              <DetailPanel date={date} selection={selection} onChanged={onChanged} onKeyword={filterKeyword} />
            </aside>
          )}
        </div>
      )}

      {!wide && sheetOpen && date && (
        <FullScreenSheet title="상세" onClose={() => setSheetOpen(false)}>
          <DetailPanel date={date} selection={selection} onChanged={onChanged} onKeyword={filterKeyword} />
        </FullScreenSheet>
      )}
      </>)}
    </div>
  )
}

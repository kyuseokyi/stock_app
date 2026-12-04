import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { CreditMarket, CreditMode, CreditRankItem, CreditRanking, CreditSort, CreditSummary } from '../api/credit'
import Pagination from '../components/Pagination'
import CreditRankTable from '../components/market/CreditRankTable'
import { MarketFundsChart } from '../components/market/CreditCharts'
import StockCreditCard from '../components/market/StockCreditCard'
import StockDailyChart from '../leaders/components/screener/StockDailyChart'
import PageHeader from '../leaders/components/ui/PageHeader'
import { chipClass } from '../leaders/components/ui/Chip'
import { useMediaQuery } from '../leaders/hooks/useMediaQuery'
import {
  CREDIT_MODES, CREDIT_SORT_LABEL, DEFAULT_CREDIT_SORT, defaultCreditOrder, diffClass, fmtEok, fmtSignedEok, nextCreditSort,
  type CreditSortState,
} from '../lib/credit'
import { screenerQueries } from '../queries/screenerQueries'
import { FullScreenSheet } from '@/components/ui/full-screen-sheet'

// 관리자 '신용·자금 현황' — 위: 금투협 시장 신용융자·투자자예탁금(억원), 아래: KIS 종목별 신용잔고 순위(4분류·시장·머리글 정렬·쪽 넘김)와 상세.
// 설계 docs/superpowers/specs/2026-12-04-credit-balance-design.md · 기준 명세 docs/credit_balance_and_market_funds_spec_and_plan.md 7절
const PAGE_SIZE = 30
const PERIODS = [{ days: 90, label: '3개월' }, { days: 180, label: '6개월' }, { days: 365, label: '1년' }, { days: 730, label: '2년' }]
const CREDIT_LINES = [
  { key: 'credit_total', label: '전체 신용융자' }, { key: 'credit_kospi', label: '코스피 신용융자' },
  { key: 'credit_kosdaq', label: '코스닥 신용융자' },
] as const
type CreditLineKey = (typeof CREDIT_LINES)[number]['key']
const MARKETS: { id: CreditMarket; label: string }[] = [{ id: 'ALL', label: '전체' }, { id: 'KOSPI', label: 'KOSPI' }, { id: 'KOSDAQ', label: 'KOSDAQ' }]
const SORT_KEYS = Object.keys(CREDIT_SORT_LABEL) as CreditSort[]

function Kpi({ title, value, diff, badge }: { title: string; value: number | null; diff: number | null; badge?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-card bg-surface p-4">
      <span className="text-xs text-ink-muted">{title}</span>
      <strong className="text-xl font-bold text-ink tabular-nums">{fmtEok(value)}</strong>
      <span className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
        <span className={diffClass(diff)}>전일 대비 {fmtSignedEok(diff)}</span>
        {badge && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-brand-strong">{badge}</span>}
      </span>
    </div>
  )
}

function Kpis({ s }: { s: CreditSummary }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi title="전체 신용융자 잔고" value={s.credit_total} diff={s.credit_total_diff} />
      <Kpi title="코스피 신용융자" value={s.credit_kospi} diff={s.credit_kospi_diff} />
      <Kpi title="코스닥 신용융자" value={s.credit_kosdaq} diff={s.credit_kosdaq_diff} />
      <Kpi title="투자자예탁금" value={s.deposit} diff={s.deposit_diff}
        badge={s.credit_to_deposit_pct === null ? undefined : `예탁금 대비 신용 ${s.credit_to_deposit_pct.toFixed(2)}%`} />
    </div>
  )
}

/** 위 — 금투협 시장 자금. 실패·빈 상태여도 아래 종목 순위는 따로 보인다 */
function MarketFunds() {
  const [days, setDays] = useState(180)
  const [line, setLine] = useState<CreditLineKey>('credit_total')
  const q = useQuery(screenerQueries.credit.overview(days))
  const d = q.data
  const lineLabel = CREDIT_LINES.find((l) => l.key === line)?.label ?? ''
  return (
    <section aria-label="시장 신용융자·투자자예탁금" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-ink">시장 신용융자·투자자예탁금 <span className="text-xs font-normal text-ink-muted">금융투자협회</span></h2>
        {d?.latest_date && <span className="text-xs text-ink-muted">기준일 {d.latest_date} · 다음 영업일 오후 반영</span>}
      </div>
      {q.isPending && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      {q.isError && !q.isFetching && (
        <p className="flex flex-wrap items-center gap-2 rounded-card bg-danger-soft p-4 text-sm text-danger">
          시장 자금을 불러오지 못했습니다.
          <button type="button" onClick={() => void q.refetch()} className="rounded-btn bg-surface px-3 py-1 text-ink">다시 시도</button>
        </p>
      )}
      {d && !d.summary && (
        <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">
          {d.configured
            ? '아직 수집된 금투협 자료가 없어요. 평일 14:00 에 수집되고, 데이터 현황에서 바로 수집할 수도 있어요.'
            : '공공데이터포털 키(DATA_GO_KR_API_KEY)가 없어 금투협 자료를 수집하지 않아요.'}
        </p>
      )}
      {d?.summary && (
        <>
          <Kpis s={d.summary} />
          <div className={`flex flex-col gap-2 rounded-card bg-surface p-4 ${q.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={q.isPlaceholderData}>
            <div className="flex flex-wrap items-center gap-2">
              {PERIODS.map((p) => (
                <button key={p.days} type="button" aria-pressed={days === p.days} onClick={() => setDays(p.days)}
                  className={chipClass(days === p.days)}>{p.label}</button>
              ))}
              <span className="mx-1 h-4 w-px bg-line" aria-hidden />
              {CREDIT_LINES.map((l) => (
                <button key={l.key} type="button" aria-pressed={line === l.key} onClick={() => setLine(l.key)}
                  className={chipClass(line === l.key)}>{l.label}</button>
              ))}
            </div>
            <MarketFundsChart series={d.series} creditKey={line} creditLabel={lineLabel} />
          </div>
        </>
      )}
    </section>
  )
}

function CreditDetail({ item }: { item: CreditRankItem }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-bold text-ink">{item.name} <span className="text-sm font-normal text-ink-muted">{item.ticker} · {item.sector_name ?? item.market}</span></h2>
      <StockCreditCard ticker={item.ticker} showEmpty />
      <StockDailyChart ticker={item.ticker} high52w={null} />
      <div className="flex flex-col">
        <Link to={`/ai-lab?ticker=${encodeURIComponent(item.ticker)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-strong">
          🧠 AI 심층 분석 열기 →
        </Link>
        <Link to={`/verify?ticker=${encodeURIComponent(item.ticker)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-strong">
          데이터 검증 열기 →
        </Link>
      </div>
    </div>
  )
}

export default function MarketCredit() {
  // 넓은 화면은 오른쪽 상세, 좁은 화면은 누를 때만 전체 화면 상세(목록 위치·거르기 유지)
  const wide = useMediaQuery('(min-width: 1024px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [mode, setMode] = useState<CreditMode>('rate_high')
  const [market, setMarket] = useState<CreditMarket>('ALL')
  const [sortState, setSortState] = useState<CreditSortState>(DEFAULT_CREDIT_SORT.rate_high)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<CreditRankItem | null>(null)

  // 분류·시장·정렬이 바뀌면 첫 쪽부터 — 렌더 중에 맞춰 옛 쪽 번호로 새 조건을 요청하지 않게 한다
  const filterKey = [mode, market, sortState.sort, sortState.order].join('|')
  const [seenKey, setSeenKey] = useState(filterKey)
  if (filterKey !== seenKey) {
    setSeenKey(filterKey)
    setPage(1)
  }
  const q = useQuery(screenerQueries.credit.ranking({
    mode, market, sort: sortState.sort, order: sortState.order, page, page_size: PAGE_SIZE,
  }))
  const data: CreditRanking | undefined = q.data
  // 새 목록을 받으면 — 넓은 화면만 첫 항목을 미리 연다(좁은 화면은 누를 때)
  const [seenData, setSeenData] = useState<CreditRanking | undefined>(undefined)
  if (data !== undefined && !q.isPlaceholderData && data !== seenData) {
    setSeenData(data)
    setSelected((cur) => (cur && data.items.some((x) => x.ticker === cur.ticker) ? cur : wide ? data.items[0] ?? null : cur))
  }

  const open = (item: CreditRankItem) => {
    setSelected(item)
    if (!wide) setSheetOpen(true)
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="신용·자금 현황"
        description="시장 전체 신용융자·투자자예탁금(금융투자협회)과 종목별 신용잔고(KIS) 순위를 봅니다. 신용잔고는 결제일 기준이라 2거래일 늦은 값이에요." />

      <MarketFunds />

      <section aria-label="종목별 신용잔고" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold text-ink">종목별 신용잔고 <span className="text-xs font-normal text-ink-muted">KIS</span></h2>
          {data?.date && <span className="text-xs text-ink-muted">기준 매매일 {data.date} · {data.total.toLocaleString('ko-KR')}종목</span>}
        </div>

        <div role="group" aria-label="분류" className="flex flex-wrap gap-2">
          {CREDIT_MODES.map((m) => (
            <button key={m.id} type="button" aria-pressed={mode === m.id} title={m.hint}
              onClick={() => { setMode(m.id); setSortState(DEFAULT_CREDIT_SORT[m.id]); setSelected(null) }}
              className={`min-h-[44px] ${chipClass(mode === m.id)}`}>{m.label}</button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-card bg-surface p-3">
          <span className="text-xs text-ink-muted">시장</span>
          {MARKETS.map((m) => (
            <button key={m.id} type="button" aria-pressed={market === m.id} onClick={() => setMarket(m.id)}
              className={chipClass(market === m.id)}>{m.label}</button>
          ))}
          {/* 좁은 화면 정렬 — 표 머리글이 없는 카드 목록용 */}
          <div className="flex items-center gap-2 md:hidden">
            <label htmlFor="credit-sort" className="text-xs text-ink-muted">정렬 기준</label>
            <select id="credit-sort" value={sortState.sort}
              onChange={(e) => { const k = e.target.value as CreditSort; setSortState({ sort: k, order: defaultCreditOrder(k) }) }}
              className="h-9 rounded-field bg-fill px-2 text-sm text-ink">
              {SORT_KEYS.map((k) => <option key={k} value={k}>{CREDIT_SORT_LABEL[k]}</option>)}
            </select>
            <button type="button"
              aria-label={sortState.order === 'desc' ? '정렬 방향 내림차순, 누르면 오름차순' : '정렬 방향 오름차순, 누르면 내림차순'}
              onClick={() => setSortState((cur) => ({ ...cur, order: cur.order === 'desc' ? 'asc' : 'desc' }))}
              className="h-9 rounded-btn bg-fill px-3 text-sm text-ink">
              <span aria-hidden>{sortState.order === 'desc' ? '▼' : '▲'}</span> {sortState.order === 'desc' ? '내림차순' : '오름차순'}
            </button>
          </div>
        </div>

        {q.isError && !q.isFetching && (
          <p className="flex flex-wrap items-center gap-2 rounded-card bg-danger-soft p-4 text-sm text-danger">
            신용잔고 순위를 불러오지 못했습니다.
            <button type="button" onClick={() => void q.refetch()} className="rounded-btn bg-surface px-3 py-1 text-ink">다시 시도</button>
          </p>
        )}
        {q.isPending && <p className="text-sm text-ink-muted">불러오는 중…</p>}
        {data && data.date === null && (
          <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">
            아직 수집된 신용잔고가 없어요. 매일 20:30 파이프라인에서 받고, 데이터 현황에서 '종목별 신용잔고 60일 백필'로 채울 수 있어요.
          </p>
        )}
        {data && data.date !== null && (
          <div className="flex flex-wrap items-start gap-4">
            <div className={`min-w-0 flex-[999_1_560px] ${q.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={q.isPlaceholderData}>
              <CreditRankTable items={data.items} selected={selected?.ticker ?? null} onSelect={open}
                sort={sortState.sort} order={sortState.order} onSort={(k) => setSortState((cur) => nextCreditSort(cur, k))} />
              <Pagination page={data.page} pages={Math.max(1, data.pages)} total={data.total} unit="종목"
                onChange={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
            </div>
            {wide && (
              <aside className="min-w-0 flex-[1_1_420px] rounded-card bg-surface p-4" aria-label="상세">
                {selected ? <CreditDetail item={selected} /> : <p className="text-sm text-ink-muted">종목을 고르면 신용잔고 추이가 보여요.</p>}
              </aside>
            )}
          </div>
        )}
      </section>

      {!wide && sheetOpen && selected && (
        <FullScreenSheet title="상세" onClose={() => setSheetOpen(false)}>
          <CreditDetail item={selected} />
        </FullScreenSheet>
      )}
    </div>
  )
}

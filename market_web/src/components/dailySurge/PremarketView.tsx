import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getPremarket, listPremarketDates, type MoverSession, type PremarketStock, type SessionGroup } from '../../api/dailySurge'
import Pagination from '../Pagination'
import { chipClass } from '../../leaders/components/ui/Chip'
import NaverNewsList from './NaverNewsList'
import { fmtPrice, fmtRate, fmtValue, fmtVolume, rateClass, weekday } from '../../lib/dailySurge'

// 장중 세션 변동 종목 — 장전(NXT 프리마켓 08:32)·15시 종가매매(UN 상승 종목 15:00). 거래대금 큰 순.
// 동반 테마 카드·테마 배지·원인 키워드 배지를 누르면 그 종목만 본다(이 화면 안에서). 키워드 수정은 범위 밖.
// 설계 docs/superpowers/specs/2026-12-07-premarket-movers-design.md · 2026-12-07-close-bet-design.md
const PAGE_SIZE = 20
type Dir = 'all' | 'up' | 'down'
const DIRS: { id: Dir; label: string }[] = [
  { id: 'all', label: '전체' }, { id: 'up', label: '상승' }, { id: 'down', label: '하락' },
]

const LIMIT_UP = 29 // 상한가 근접 표시(+29% 이상)

const NOTE: Record<MoverSession, string> = {
  pre: 'NXT 거래 종목 · 프리마켓(08:00~08:50) 08:30 무렵 기준 · 거래대금 5억·등락률 ±3% 이상 보통주(최대 50)\n원인은 직전 거래일 15:30 ~ 당일 08:30 기사·공시에서 찾아요.',
  close_bet: '통합(KRX+NXT) 시세 15:00 무렵 기준 · 상승률 +4%·거래대금 30억 이상 보통주(최대 200) · 같은 테마 2종목 이상이면 동반 상승 묶음\n원인 키워드는 거래대금 상위 80종목만, 직전 거래일 15:30 ~ 당일 15:00 기사·공시에서 찾아요.',
}
const EMPTY: Record<MoverSession, string> = {
  pre: '아직 장전 집계가 없어요. 평일 08:32 에 자동으로 집계돼요.',
  close_bet: '아직 15시 집계가 없어요. 평일 15:00 에 자동으로 집계돼요(종가 단일가 전).',
}

const httpOnly = (u: string | undefined | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null)

function capturedLabel(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '-'
    : d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' })
}

function GroupCards({ groups, active, onPick }: { groups: SessionGroup[]; active: number | null; onPick: (g: SessionGroup) => void }) {
  // 장전은 상승·하락 묶음이 함께 온다 — 방향별로 제목을 따로 단다
  return (
    <>
      {(['up', 'down'] as const).map((dir) => (
        <GroupSection key={dir} dir={dir} groups={groups.filter((g) => g.direction === dir)} active={active} onPick={onPick} />
      ))}
    </>
  )
}

function GroupSection({ dir, groups, active, onPick }: {
  dir: 'up' | 'down'; groups: SessionGroup[]; active: number | null; onPick: (g: SessionGroup) => void
}) {
  if (groups.length === 0) return null
  const title = `동반 ${dir === 'down' ? '하락' : '상승'} 테마`
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {groups.slice(0, 12).map((g) => (
          <button key={`${g.theme_id}-${g.direction}`} type="button" aria-pressed={active === g.theme_id}
            aria-label={`테마 ${g.theme_name} 종목만 보기`} onClick={() => onPick(g)}
            className={`flex flex-col gap-1 rounded-card p-3 text-left ${active === g.theme_id ? 'bg-brand-soft' : 'bg-surface'}`}>
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-bold text-ink">{g.theme_name}</span>
              <span className={`text-sm font-bold tabular-nums ${rateClass(g.avg_change_rate)}`}>평균 {fmtRate(g.avg_change_rate)}</span>
            </span>
            <span className="text-xs text-ink-muted tabular-nums">
              {g.stock_count}종목 · 대금 {fmtValue(g.value_sum)} · 대장 {g.leader_name}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

function Row({ s, rank, date, onKeyword, onTheme }: {
  s: PremarketStock; rank: number; date: string; onKeyword: (k: string) => void; onTheme: (id: number) => void
}) {
  // 뉴스는 펼칠 때만 받는다(200종목을 한꺼번에 네이버에 묻지 않게) — 목록은 저장하지 않음(약관)
  const [newsOpen, setNewsOpen] = useState(false)
  const newsId = `news-${s.ticker}`
  const kws = (s.reason_keywords ?? []).slice(0, 3)
  const themes = (s.themes ?? []).slice(0, 3)
  return (
    <li className="flex flex-col gap-1.5 border-t border-line px-3 py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-xs text-ink-muted tabular-nums">{rank}</span>
          <span className="min-w-0">
            <span className="font-bold text-ink">{s.name}</span>{' '}
            {s.change_rate >= LIMIT_UP && <span className="mr-1 rounded-sm bg-danger-soft px-1 text-xs text-danger">상한가 근접</span>}
            {s.is_theme_leader && <span className="mr-1 rounded-sm bg-brand-soft px-1 text-xs text-brand-strong">대장</span>}
            <span className="whitespace-nowrap text-xs text-ink-muted">
              {s.ticker} · {s.market}{s.sector_name ? ` · ${s.sector_name}` : ''}
            </span>
          </span>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          <div className={`font-bold ${rateClass(s.change_rate)}`}>{fmtRate(s.change_rate)}</div>
          <div className="text-xs text-ink">{fmtPrice(s.price)}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted tabular-nums">
        <span>대금 <strong className="font-medium text-ink">{fmtValue(s.trading_value)}</strong></span>
        <span>거래량 {fmtVolume(s.volume)}</span>
        <span>전일 종가 {fmtPrice(s.prev_close)}</span>
      </div>
      {themes.length > 0 && (
        <div role="group" aria-label={`${s.name} 소속 테마`} className="flex flex-wrap items-center gap-1">
          {themes.map((t) => (
            <button key={t.id} type="button" aria-label={`테마 ${t.name} 종목만 보기 (${s.name})`} onClick={() => onTheme(t.id)}
              className="inline-flex min-h-[36px] items-center rounded-full bg-fill px-2 text-xs text-ink hover:underline">
              {t.name}{t.moved > 1 ? <span className="ml-1 text-ink-muted">+{t.moved}</span> : null}
            </button>
          ))}
        </div>
      )}
      {(kws.length > 0 || s.reason_us_linked) && (
        <div role="group" aria-label={`${s.name} 원인 키워드`} className="flex flex-wrap items-center gap-1">
          {kws.map((k, i) => (
            <button key={`${k}-${i}`} type="button" aria-label={`키워드 ${k} 종목만 보기 (${s.name})`}
              onClick={() => onKeyword(k)}
              className="inline-flex min-h-[36px] items-center rounded-full bg-brand-soft px-2 text-xs text-brand-strong hover:underline">
              #{k}
            </button>
          ))}
          {s.reason_us_linked && <span role="img" aria-label="전날 미국장 연동" title="전날 미국장 연동" className="text-xs">🇺🇸</span>}
        </div>
      )}
      {s.reason_summary && <p className="text-sm text-ink">{s.reason_summary}</p>}
      {s.dart_items.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs" aria-label={`${s.name} 공시`}>
          {s.dart_items.slice(0, 3).map((d) => {
            const url = httpOnly(d.url)
            const label = `${d.when === 'same' ? '당일' : '전일'} · ${d.title}`
            return (
              <li key={d.rcept_no} className="truncate text-danger">
                {url ? <a href={url} target="_blank" rel="noreferrer noopener" className="hover:underline">{label}</a> : label}
              </li>
            )
          })}
        </ul>
      )}
      <div>
        <button type="button" aria-expanded={newsOpen} aria-controls={newsId} onClick={() => setNewsOpen((v) => !v)}
          className="inline-flex min-h-[36px] items-center rounded-full border border-line px-3 text-xs text-ink hover:bg-fill">
          {newsOpen ? '뉴스 접기' : '뉴스 보기'}
          <span aria-hidden="true" className="ml-1 text-ink-muted">{newsOpen ? '▴' : '▾'}</span>
        </button>
      </div>
      {newsOpen && (
        <div id={newsId} className="flex flex-col gap-4 rounded-card border border-line p-3">
          <NaverNewsList kind="stock" date={date} target={s.ticker} />
          <NaverNewsList kind="stock" date={date} target={s.ticker} variant="exclusive" />
        </div>
      )}
    </li>
  )
}

export default function PremarketView({ session = 'pre' }: { session?: MoverSession }) {
  const datesQ = useQuery({ queryKey: ['screener', 'dailySurge', 'premarket', session, 'dates'], queryFn: () => listPremarketDates(session) })
  const dates = datesQ.data ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const date = picked && dates.some((d) => d.date === picked) ? picked : dates[0]?.date ?? null
  const [dir, setDir] = useState<Dir>('all')
  const [keyword, setKeyword] = useState<string | null>(null)
  const [themeId, setThemeId] = useState<number | null>(null)
  const [page, setPage] = useState(1)

  const listQ = useQuery({
    queryKey: ['screener', 'dailySurge', 'premarket', session, 'list', date],
    queryFn: () => getPremarket(date as string, session),
    enabled: !!date,
  })
  const groups = listQ.data?.groups ?? []
  const themeName = themeId == null ? null
    : groups.find((g) => g.theme_id === themeId)?.theme_name
      ?? listQ.data?.items.flatMap((s) => s.themes ?? []).find((t) => t.id === themeId)?.name ?? null
  const filtered = useMemo(() => (listQ.data?.items ?? []).filter((s) =>
    (dir === 'all' || (dir === 'up' ? s.is_up : s.is_down))
    && (!keyword || (s.reason_keywords ?? []).includes(keyword))
    && (themeId == null || (s.themes ?? []).some((t) => t.id === themeId))), [listQ.data, dir, keyword, themeId])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const cur = Math.min(page, pages)
  const shown = filtered.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE)

  const choose = (next: { date?: string; dir?: Dir; keyword?: string | null; themeId?: number | null }) => {
    if (next.date !== undefined) { setPicked(next.date); setKeyword(null); setThemeId(null) }
    if (next.dir !== undefined) setDir(next.dir)
    if (next.keyword !== undefined) setKeyword(next.keyword)
    if (next.themeId !== undefined) setThemeId(next.themeId)
    setPage(1)
  }

  const loading = datesQ.isPending || (!!date && listQ.isPending)
  const failed = (datesQ.isError && datesQ.data === undefined) || (!!date && listQ.isError && listQ.data === undefined)

  return (
    <div className="flex flex-col gap-3">
      <p className="whitespace-pre-line rounded-card bg-surface px-3 py-2 text-xs text-ink-muted">{NOTE[session]}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`session-date-${session}`} className="sr-only">{session === 'pre' ? '장전 날짜' : '15시 날짜'}</label>
        <select id={`session-date-${session}`} value={date ?? ''} onChange={(e) => choose({ date: e.target.value })}
          className="h-11 rounded-btn bg-surface px-3 text-sm font-medium text-ink">
          {dates.map((d) => <option key={d.date} value={d.date}>{d.date} ({weekday(d.date)}) · {d.count}종목</option>)}
        </select>
        <span className="text-xs text-ink-muted">수집 {capturedLabel(listQ.data?.captured_at ?? null)}</span>
        <button type="button" onClick={() => { void datesQ.refetch(); if (date) void listQ.refetch() }}
          className="h-11 rounded-btn bg-surface px-3 text-sm text-ink">새로고침</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-card bg-surface p-3">
        {/* 15시는 상승 종목만 모아 방향 거르기가 필요 없다 */}
        {session === 'pre' && DIRS.map((d) => (
          <button key={d.id} type="button" aria-pressed={dir === d.id} onClick={() => choose({ dir: d.id })}
            className={chipClass(dir === d.id)}>{d.label}</button>
        ))}
        {themeName && (
          <button type="button" aria-label={`테마 ${themeName} 거르기 해제`} onClick={() => choose({ themeId: null })}
            className={chipClass(true)}>
            테마: {themeName} <span aria-hidden>×</span>
          </button>
        )}
        {keyword && (
          <button type="button" aria-label={`키워드 #${keyword} 거르기 해제`} onClick={() => choose({ keyword: null })}
            className={chipClass(true)}>
            키워드: #{keyword} <span aria-hidden>×</span>
          </button>
        )}
      </div>

      {failed && <p className="rounded-card bg-danger-soft p-4 text-sm text-danger">{session === 'pre' ? '장전' : '15시'} 집계를 불러오지 못했어요.</p>}
      {!failed && loading && <p className="text-sm text-ink-muted">불러오는 중…</p>}
      {!failed && !loading && dates.length === 0 && (
        <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">
          {EMPTY[session]}
        </p>
      )}
      {!failed && !loading && date && (
        <>
          <GroupCards groups={groups} active={themeId}
            onPick={(g) => choose({ themeId: themeId === g.theme_id ? null : g.theme_id })} />
          {shown.length === 0
            ? <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">조건에 맞는 종목이 없어요.</p>
            : (
              <ul className="flex flex-col overflow-hidden rounded-card bg-surface" aria-label={session === 'pre' ? '장전 변동 종목' : '15시 상승 종목'}>
                {shown.map((s, i) => <Row key={s.ticker} s={s} rank={(cur - 1) * PAGE_SIZE + i + 1} date={listQ.data?.date ?? date ?? ""}
                  onKeyword={(k) => choose({ keyword: k })} onTheme={(id) => choose({ themeId: id })} />)}
              </ul>
            )}
          <Pagination page={cur} pages={pages} total={filtered.length} unit="종목"
            onChange={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
        </>
      )}
    </div>
  )
}

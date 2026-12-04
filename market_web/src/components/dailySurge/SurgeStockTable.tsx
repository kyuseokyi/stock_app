import type { SortOrder, SurgeSort, SurgeStock } from '../../api/dailySurge'
import { fmtDiff, fmtPrice, fmtRate, fmtValue, fmtVolume, rateClass, themeLabel } from '../../lib/dailySurge'

// 급등·급락·거래대금 상위·교집합 종목 표 — 이름을 누르면 오른쪽에 종목 상세. 머리글을 누르면 그 기준으로 서버 정렬.
interface ListProps {
  items: SurgeStock[]
  selected: string | null
  onSelect: (s: SurgeStock) => void
  /** 원인 키워드 배지를 누르면 그 키워드 종목만 거른다 */
  onKeyword?: (keyword: string) => void
}
interface Props extends ListProps {
  sort: SurgeSort
  order: SortOrder
  onSort: (key: SurgeSort) => void
}

const SORT_LABEL: Record<SurgeSort, string> = {
  name: '종목명', close: '종가', change_price: '전일대비', change_rate: '등락률',
  volume: '거래량', volume_ratio: '거래량 전일대비(배수)', trading_value: '거래대금', dart_count: '공시 건수',
}

function SortButton({ k, text, sort, order, onSort }: { k: SurgeSort; text: string } & Pick<Props, 'sort' | 'order' | 'onSort'>) {
  const active = sort === k
  return (
    <button type="button" aria-label={`${SORT_LABEL[k]} 정렬`} aria-pressed={active} onClick={() => onSort(k)}
      className={`inline-flex items-center gap-0.5 whitespace-nowrap ${active ? 'font-semibold text-brand-strong' : 'hover:text-ink'}`}>
      {text}
      {/* 화살표 칸 폭 고정 — 활성·비활성이 바뀌어도 머리글 오른쪽 끝선이 숫자와 맞게 */}
      <span aria-hidden className={`inline-block w-3 text-center ${active ? '' : 'opacity-40'}`}>{active ? (order === 'desc' ? '▼' : '▲') : '↕'}</span>
    </button>
  )
}

function ariaSort(keys: SurgeSort[], sort: SurgeSort, order: SortOrder): 'ascending' | 'descending' | 'none' {
  return keys.includes(sort) ? (order === 'desc' ? 'descending' : 'ascending') : 'none'
}

function themeLine(s: SurgeStock): string {
  if (s.primary_theme_name) return `${s.is_theme_leader ? '대장 · ' : ''}${s.primary_theme_name} (동반 묶음)`
  return s.themes.length > 0 ? s.themes.slice(0, 3).map(themeLabel).join(' · ') : '소속 테마 없음'
}

function volumeRatio(s: SurgeStock): string {
  return s.volume_ratio != null ? `${Math.round(s.volume_ratio).toLocaleString('ko-KR')}%` : '-'
}

function Badges({ s }: { s: SurgeStock }) {
  return (
    <>
      {s.dart_items.length > 0 && (
        <span className="whitespace-nowrap rounded-full bg-danger-soft px-2 py-0.5 text-xs text-danger">
          {s.dart_items[0].when === 'same' ? '당일' : '전일'} {s.dart_keywords[0] ?? '공시'}
        </span>
      )}
      {s.note && <span className="whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand-strong">메모</span>}
    </>
  )
}

// 원인 키워드 배지(최대 3) + 미국장 연동 — 버튼 안에 버튼을 둘 수 없어 종목 버튼 바깥(형제)에 둔다
function ReasonChips({ s, onKeyword, className = '' }: { s: SurgeStock; onKeyword?: (k: string) => void; className?: string }) {
  const kws = (s.reason_keywords ?? []).slice(0, 3)
  if (kws.length === 0 && !s.reason_us_linked) return null
  return (
    <div role="group" className={`flex flex-wrap items-center gap-1 ${className}`} aria-label={`${s.name} 원인 키워드`}>
      {kws.map((k, i) => onKeyword ? (
        <button key={`${k}-${i}`} type="button" aria-label={`키워드 ${k} 종목만 보기 (${s.name})`}
          onClick={(e) => { e.stopPropagation(); onKeyword(k) }}
          className="inline-flex min-h-[36px] items-center rounded-full bg-brand-soft px-2 text-xs text-brand-strong hover:underline">
          #{k}
        </button>
      ) : (
        <span key={`${k}-${i}`} className="rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand-strong">#{k}</span>
      ))}
      {s.reason_us_linked && <span role="img" aria-label="전날 미국장 연동" title="전날 미국장 연동" className="text-xs">🇺🇸</span>}
    </div>
  )
}

// 좁은 화면(768px 미만)용 카드 목록 — 7열 표는 최소 760px 이라 휴대폰에서 가로 스크롤이 생긴다.
function MobileList({ items, selected, onSelect, onKeyword }: ListProps) {
  return (
    <ul className="flex flex-col overflow-hidden rounded-card bg-surface md:hidden">
      {items.map((s, i) => (
        <li key={s.ticker} className={`border-t border-line first:border-t-0 ${selected === s.ticker ? 'bg-brand-soft' : ''}`}>
          <button type="button" onClick={() => onSelect(s)} aria-pressed={selected === s.ticker}
            className={`flex w-full flex-col gap-1 px-3 py-2.5 text-left ${selected === s.ticker ? 'bg-brand-soft' : ''}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 text-xs text-ink-muted">{s.rank ?? i + 1}</span>
                <span className="min-w-0">
                  <span className="font-bold text-ink">{s.name}</span>{' '}
                  <span className="whitespace-nowrap text-xs text-ink-muted">{s.ticker} · {s.market}</span>
                </span>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className={`font-bold ${rateClass(s.change_rate)}`}>{fmtRate(s.change_rate)}</div>
                <div className="text-xs text-ink">{fmtPrice(s.close)} <span className={rateClass(s.change_price)}>{fmtDiff(s.change_price)}</span></div>
              </div>
            </div>
            <span className="truncate text-xs text-ink-muted">{themeLine(s)}{s.sector_name ? ` · 업종 ${s.sector_name}` : ''}</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted tabular-nums">
              <span>대금 <strong className="font-medium text-ink">{fmtValue(s.trading_value)}</strong></span>
              <span>거래량 {fmtVolume(s.volume)} ({volumeRatio(s)})</span>
              <Badges s={s} />
            </div>
          </button>
          <ReasonChips s={s} onKeyword={onKeyword} className="px-3 pb-2" />
        </li>
      ))}
    </ul>
  )
}

export default function SurgeStockTable({ items, selected, onSelect, sort, order, onSort, onKeyword }: Props) {
  const sp = { sort, order, onSort }
  if (items.length === 0) {
    return <p className="rounded-card bg-surface p-6 text-center text-sm text-ink-muted">조건에 맞는 종목이 없습니다.</p>
  }
  return (
    <>
    <MobileList items={items} selected={selected} onSelect={onSelect} onKeyword={onKeyword} />
    <div className="hidden overflow-x-auto rounded-card bg-surface md:block">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <thead>
          {/* 머리글은 줄바꿈 없이, 두 값 칸은 셀처럼 위(큰 값)·아래(작은 값) 두 줄로 쌓아 숫자와 끝선을 맞춘다 */}
          <tr className="whitespace-nowrap bg-fill text-right align-bottom text-xs text-ink-muted">
            <th scope="col" className="px-3 py-2 text-left font-medium">순위</th>
            <th scope="col" aria-sort={ariaSort(['name'], sort, order)} className="px-3 py-2 text-left font-medium">
              <SortButton k="name" text="종목" {...sp} /> · 테마
            </th>
            <th scope="col" aria-sort={ariaSort(['close', 'change_price'], sort, order)} className="px-3 py-2 font-medium">
              <div className="flex flex-col items-end gap-0.5">
                <SortButton k="close" text="종가" {...sp} />
                <SortButton k="change_price" text="전일대비" {...sp} />
              </div>
            </th>
            <th scope="col" aria-sort={ariaSort(['change_rate'], sort, order)} className="px-3 py-2 font-medium">
              <SortButton k="change_rate" text="등락률" {...sp} />
            </th>
            <th scope="col" aria-sort={ariaSort(['volume', 'volume_ratio'], sort, order)} className="px-3 py-2 font-medium">
              <div className="flex flex-col items-end gap-0.5">
                <SortButton k="volume" text="거래량" {...sp} />
                <SortButton k="volume_ratio" text="전일대비" {...sp} />
              </div>
            </th>
            <th scope="col" aria-sort={ariaSort(['trading_value'], sort, order)} className="px-3 py-2 font-medium">
              <SortButton k="trading_value" text="거래대금" {...sp} />
            </th>
            <th scope="col" aria-sort={ariaSort(['dart_count'], sort, order)} className="px-3 py-2 text-center font-medium">
              <SortButton k="dart_count" text="공시" {...sp} /> · 메모
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((s, i) => (
            // 행 전체가 클릭 영역. 이름 버튼은 키보드(Tab·Enter)용으로 남기고, 그 클릭은 행으로 올라와 한 번만 처리된다.
            <tr key={s.ticker} onClick={() => onSelect(s)}
              className={`cursor-pointer border-t border-line ${selected === s.ticker ? 'bg-brand-soft' : 'hover:bg-fill'}`}>
              <td className="px-3 py-2 text-ink-muted">{s.rank ?? i + 1}</td>
              <td className="px-3 py-1">
                <button type="button" aria-pressed={selected === s.ticker} className="flex min-h-[44px] flex-col justify-center text-left">
                  <span className="font-bold text-ink">
                    {s.name} <span className="text-xs font-normal text-ink-muted">{s.ticker} · {s.market}</span>
                  </span>
                  <span className="text-xs text-ink-muted">{themeLine(s)}</span>
                  {s.sector_name && <span className="text-xs text-ink-muted">업종 {s.sector_name}</span>}
                </button>
                <ReasonChips s={s} onKeyword={onKeyword} className="pb-1" />
              </td>
              {/* 숫자 칸은 줄바꿈 금지(예: '10.24조' 가 '10.24 / 조' 로 갈라지지 않게) + 자릿수 폭 고정 */}
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                <div className="font-medium text-ink">{fmtPrice(s.close)}</div>
                <div className={`text-xs ${rateClass(s.change_price)}`}>{fmtDiff(s.change_price)}</div>
              </td>
              <td className={`whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums ${rateClass(s.change_rate)}`}>{fmtRate(s.change_rate)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-ink">
                {fmtVolume(s.volume)}
                <div className="text-xs text-ink-muted">{volumeRatio(s)}</div>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-ink">{fmtValue(s.trading_value)}</td>
              <td className="px-3 py-2 text-center">
                <div className="flex flex-wrap justify-center gap-1">
                  <Badges s={s} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  )
}

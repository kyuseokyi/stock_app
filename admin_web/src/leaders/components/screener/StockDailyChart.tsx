// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
// web_client/src/components/screener/StockDailyChart.tsx 복사본 — 원본과 같이 고칠 것 (관리자 추가: shapes = 패턴 모양 — lib/patternShapes 프리미티브, focusFrom = 첫 화면 시작일, showMa5Ma20 = 5·20일선)
import { useEffect, useRef, useState } from 'react'
import { CrosshairMode, LineStyle, createChart, type IPriceLine, type ISeriesApi } from 'lightweight-charts'
import { getDailyCandles, getDailyCandlesBefore } from '../../api/stock'
import { mergeOlder, prependKeepingView, watchLeftEdge } from '../../lib/historyScroll'
import type { DailyCandle } from '../../types/game'
import { sma } from '../../lib/indicators'
import { VolumeProfilePrimitive } from '../../lib/volumeProfile'
import { THEME } from '../../lib/themeColors'
import { PatternShapesPrimitive, type PatternShape } from '../../lib/patternShapes'

const MA50_COLOR = '#f97316'
const MA5_COLOR = '#10b981' // 5일선(관리자 5·20 정배열 스크리너)
const MA20_COLOR = '#ec4899' // 20일선
const VP_LEGEND = 'rgba(100, 116, 139, 0.45)' // 매물대 범례 견본(차트 막대보다 조금 진하게)

export interface ChartPriceLine { price: number; color: string; title?: string; dashed?: boolean }
export interface ChartMarker {
  date: string
  position: 'aboveBar' | 'belowBar'
  shape: 'circle' | 'arrowUp' | 'arrowDown' | 'square'
  color: string
  text?: string
}

// 범례 선 견본 — 차트의 실선/점선을 그대로 흉내 낸다
function Swatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return <span aria-hidden className={`mr-1 inline-block w-3 border-t-2 align-middle ${dashed ? 'border-dashed' : ''}`} style={{ borderColor: color }} />
}

// 스크리너 상세용 일봉 차트 —캔들 + 50일선 + 52주 최고가 점선. 게임 TradingChart(코치·포지션·분봉)와 분리.
// priceLines·markers 는 선택 — 패턴 상세가 피벗·매수/손절 선과 베이스 꼭짓점을 얹을 때 쓴다(없으면 기존과 동일).
export default function StockDailyChart({
  ticker, high52w, priceLines, markers, shapes, shapeLegend, focusFrom, lookbackDays, onMarkersDropped, heightClass = 'h-64',
  showMa5Ma20 = false,
}: {
  ticker: string
  high52w: number | null
  priceLines?: ChartPriceLine[]
  markers?: ChartMarker[]
  /** 패턴 모양(컵 = U자·베이스 = 사각형 등, 현재 베이스 진하게·지난 베이스 옅게) */
  shapes?: PatternShape[]
  /** 첫 화면을 이 날짜(앞 여유 10봉)부터 — 현재 베이스가 크게 보이게. 없으면 전체 */
  focusFrom?: string
  /** 모양 선 범례(색·이름) — 없으면 범례에 넣지 않음 */
  shapeLegend?: { color: string; label: string }[]
  /** 일봉 조회 기간(달력일) — 생략하면 기본(약 280일) */
  lookbackDays?: number
  /** 받은 일봉 기간 밖이라 그리지 못한 마커 수 알림 */
  onMarkersDropped?: (n: number) => void
  /** 차트 높이 Tailwind 클래스 — 생략하면 h-64(스크리너 상세 패널) */
  heightClass?: string
  /** 5일선·20일선을 함께 그린다(관리자 5·20 정배열 스크리너) — 기본 false 면 기존 화면 그대로 */
  showMa5Ma20?: boolean
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const timesRef = useRef<Set<string>>(new Set())
  const linesRef = useRef<IPriceLine[]>([])
  const shapePrimRef = useRef<PatternShapesPrimitive | null>(null)
  const extraRef = useRef({ priceLines, markers, shapes, onMarkersDropped })
  extraRef.current = { priceLines, markers, shapes, onMarkersDropped }
  // 배열은 렌더마다 새로 만들어지므로 내용으로 비교
  const extraKey = JSON.stringify([priceLines ?? null, markers ?? null, shapes ?? null])
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [olderBusy, setOlderBusy] = useState(false) // 왼쪽 끝 — 과거 캔들 받는 중
  const [dataVersion, setDataVersion] = useState(0) // 과거를 붙일 때마다 +1 → 마커 다시 얹기

  // 차트 생성·일봉 조회 — 선/마커가 바뀌어도 다시 만들거나 다시 요청하지 않는다
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const chart = createChart(box, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: THEME.inkMuted },
      grid: { vertLines: { color: THEME.canvas }, horzLines: { color: THEME.canvas } },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      rightPriceScale: { borderColor: THEME.line },
      timeScale: { borderColor: THEME.line },
      localization: { priceFormatter: (p: number) => Math.round(p).toLocaleString('ko-KR') },
    })
    const candles = chart.addCandlestickSeries({
      upColor: THEME.up, downColor: THEME.down, borderUpColor: THEME.up, borderDownColor: THEME.down,
      wickUpColor: THEME.up, wickDownColor: THEME.down,
    })
    const ma50 = chart.addLineSeries({ color: MA50_COLOR, lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
    // 5·20일선 — 켰을 때만 만든다(끄면 기존 차트와 같다)
    const shortMas = showMa5Ma20
      ? ([[5, MA5_COLOR], [20, MA20_COLOR]] as const).map(([n, color]) => ({
          n,
          series: chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }),
        }))
      : []
    const vp = new VolumeProfilePrimitive() // 매물대 — 보이는 구간 기준
    candles.attachPrimitive(vp)
    const shapePrim = new PatternShapesPrimitive() // 패턴 모양 — 캔들 위
    candles.attachPrimitive(shapePrim)
    let cancelled = false
    let rows: DailyCandle[] = []
    let unwatch = () => {}
    // 전체 행으로 캔들·50일선을 다시 그린다(과거를 붙여도 50일선이 이어지도록 처음부터 계산)
    const draw = () => {
      candles.setData(rows.map((c) => ({ time: c.date, open: c.open, high: c.high, low: c.low, close: c.close })))
      const avg = sma(rows.map((c) => c.close), 50)
      ma50.setData(rows.flatMap((c, i) => (avg[i] === null ? [] : [{ time: c.date, value: avg[i] as number }])))
      for (const { n, series } of shortMas) {
        const m = sma(rows.map((c) => c.close), n)
        series.setData(rows.flatMap((c, i) => (m[i] === null ? [] : [{ time: c.date, value: m[i] as number }])))
      }
      timesRef.current = new Set(rows.map((c) => c.date))
      vp.setPoints(rows.map((c) => ({ high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 })))
    }
    // 왼쪽 끝 — 첫 캔들 이전 1년을 받아 앞에 붙인다. 빈 응답 = 저장된 기간의 처음(더 없음)
    const loadOlder = async () => {
      const first = rows[0]?.date
      if (!first) return false
      const older = await getDailyCandlesBefore(ticker, first)
      if (cancelled || older.length === 0) return false
      const merged = mergeOlder(older, rows)
      const added = merged.length - rows.length
      rows = merged
      prependKeepingView(chart, added, draw)
      setDataVersion((v) => v + 1)
      return true
    }
    setState('loading')
    getDailyCandles(ticker, undefined, lookbackDays)
      .then((loaded) => {
        if (cancelled) return
        rows = loaded
        draw()
        if (high52w !== null) {
          candles.createPriceLine({
            price: high52w, color: THEME.inkMuted, lineWidth: 1, lineStyle: LineStyle.Dashed,
            axisLabelVisible: true, title: '', // 이름은 범례에 — 차트 안 이름은 가까운 선끼리 겹친다(축 라벨은 라이브러리가 떼어 놓음)
          })
        }
        seriesRef.current = candles
        shapePrimRef.current = shapePrim
        const fi = focusFrom ? rows.findIndex((c) => c.date >= focusFrom) : -1
        if (fi > 0) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, fi - 10), to: rows.length + 2 })
        else chart.timeScale().fitContent()
        unwatch = watchLeftEdge(chart, loadOlder, (busy) => !cancelled && setOlderBusy(busy))
        setState('ready')
      })
      .catch(() => !cancelled && setState('failed'))
    return () => {
      cancelled = true
      unwatch()
      setOlderBusy(false)
      seriesRef.current = null
      shapePrimRef.current = null
      linesRef.current = []
      chart.remove()
    }
  }, [ticker, high52w, lookbackDays, focusFrom, showMa5Ma20])

  // 피벗·매수/손절 선과 마커 — 일봉이 도착했을 때(state=ready)와 값이 바뀔 때마다 이전 선을 지우고 다시 얹는다
  useEffect(() => {
    const series = seriesRef.current
    if (state !== 'ready' || !series) return
    for (const h of linesRef.current) series.removePriceLine(h)
    linesRef.current = []
    const extra = extraRef.current
    for (const l of extra.priceLines ?? []) {
      linesRef.current.push(series.createPriceLine({
        price: l.price, color: l.color, lineWidth: 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true, title: '',
      }))
    }
    const all = extra.markers ?? []
    const shown = all.filter((m) => timesRef.current.has(m.date))
    series.setMarkers(
      shown
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        .map((m) => ({ time: m.date, position: m.position, shape: m.shape, color: m.color, text: m.text })),
    )
    extra.onMarkersDropped?.(all.length - shown.length)

    // 패턴 모양 — 꼭짓점이 받은 일봉 밖이면 프리미티브가 그 패턴을 건너뛴다(과거를 붙이면 다시 그림)
    shapePrimRef.current?.setShapes(extra.shapes ?? [])
  }, [extraKey, state, dataVersion])

  return (
    <div className={`relative ${heightClass} touch-pan-y`}>
      <div ref={boxRef} className="h-full w-full" />
      {state !== 'ready' && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-muted">
          {state === 'loading' ? '차트를 불러오는 중…' : '차트를 불러오지 못했어요'}
        </div>
      )}
      {olderBusy && (
        <div className="pointer-events-none absolute bottom-8 left-2 rounded-field bg-surface/90 px-1.5 py-0.5 text-xs text-ink-muted">
          이전 캔들을 불러오는 중…
        </div>
      )}
      {/* 범례 — 선 이름을 여기 모은다. 오른쪽 가격 축(약 56px)은 비워 둔다 */}
      <div className="pointer-events-none absolute left-2 right-16 top-1 flex flex-wrap gap-x-3 text-xs text-ink-muted">
        {showMa5Ma20 && <span className="rounded-field bg-surface/80 px-1"><Swatch color={MA5_COLOR} />5일선</span>}
        {showMa5Ma20 && <span className="rounded-field bg-surface/80 px-1"><Swatch color={MA20_COLOR} />20일선</span>}
        <span className="rounded-field bg-surface/80 px-1"><Swatch color={MA50_COLOR} />50일선</span>
        <span className="rounded-field bg-surface/80 px-1"><span aria-hidden className="mr-1 inline-block h-2 w-3 align-middle" style={{ background: VP_LEGEND }} />매물대</span>
        {high52w !== null && <span className="rounded-field bg-surface/80 px-1"><Swatch color={THEME.inkMuted} dashed />52주 고점</span>}
        {(shapeLegend ?? []).map((l) => (
          <span key={l.label} className="rounded-field bg-surface/80 px-1"><Swatch color={l.color} />{l.label}</span>
        ))}
        {(priceLines ?? []).filter((l) => l.title).map((l) => (
          <span key={l.title} className="rounded-field bg-surface/80 px-1"><Swatch color={l.color} dashed={l.dashed} />{l.title}</span>
        ))}
      </div>
    </div>
  )
}

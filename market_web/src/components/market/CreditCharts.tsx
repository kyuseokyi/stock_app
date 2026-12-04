import { useEffect, useRef } from 'react'
import { createChart, type IChartApi, type Time } from 'lightweight-charts'
import type { CreditSeriesPoint, CreditStockPoint } from '../../api/credit'
import { fmtEok } from '../../lib/credit'
import { THEME } from '../../leaders/lib/themeColors'

// 신용·자금 차트 — lightweight-charts(관리자 일봉 차트와 같은 라이브러리, 새 의존성 없음).
// 두 축: 왼쪽·오른쪽 가격 축을 따로 써서 단위가 다른 값(억원·%·예탁금)을 한 그림에 겹친다.
export const CREDIT_COLOR = '#b6265d'   // 신용융자·신용잔고(올림 색 계열 — 늘수록 위험)
export const DEPOSIT_COLOR = '#3c5dc1'  // 투자자예탁금
export const RATE_COLOR = '#f97316'     // 신용잔고 비율(%)
const AMT_BAR_COLOR = 'rgba(182, 38, 93, 0.35)'

const eokFormat = { type: 'custom' as const, minMove: 1, formatter: (p: number) => fmtEok(p) }
const pctFormat = { type: 'custom' as const, minMove: 0.01, formatter: (p: number) => `${p.toFixed(2)}%` }

function baseChart(box: HTMLElement): IChartApi {
  return createChart(box, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: THEME.inkMuted },
    grid: { vertLines: { color: THEME.canvas }, horzLines: { color: THEME.canvas } },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    leftPriceScale: { visible: true, borderColor: THEME.line },
    rightPriceScale: { visible: true, borderColor: THEME.line },
    timeScale: { borderColor: THEME.line },
  })
}

function Legend({ items }: { items: { color: string; label: string; bar?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1">
          <span aria-hidden className={i.bar ? 'inline-block h-2.5 w-2.5 rounded-sm' : 'inline-block w-3 border-t-2'}
            style={i.bar ? { backgroundColor: i.color } : { borderColor: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  )
}

/** 시장 신용융자(왼쪽 축, 고른 시장 하나) + 투자자예탁금(오른쪽 축) — 값은 억원 */
export function MarketFundsChart({ series, creditKey, creditLabel }: {
  series: CreditSeriesPoint[]
  creditKey: 'credit_total' | 'credit_kospi' | 'credit_kosdaq'
  creditLabel: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const chart = baseChart(box)
    const credit = chart.addLineSeries({ color: CREDIT_COLOR, lineWidth: 2, priceScaleId: 'left', priceFormat: eokFormat })
    const deposit = chart.addLineSeries({ color: DEPOSIT_COLOR, lineWidth: 2, priceScaleId: 'right', priceFormat: eokFormat })
    credit.setData(series.filter((p) => p[creditKey] !== null).map((p) => ({ time: p.date as Time, value: p[creditKey] as number })))
    deposit.setData(series.filter((p) => p.deposit !== null).map((p) => ({ time: p.date as Time, value: p.deposit as number })))
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [series, creditKey])
  return (
    <div className="flex flex-col gap-1">
      <div ref={boxRef} className="h-64 w-full" role="img" aria-label={`${creditLabel}과 투자자예탁금 추이 차트`} />
      <Legend items={[{ color: CREDIT_COLOR, label: `${creditLabel}(왼쪽)` }, { color: DEPOSIT_COLOR, label: '투자자예탁금(오른쪽)' }]} />
    </div>
  )
}

/** 종목 신용잔고 금액 막대(왼쪽 축, 억원) + 잔고 비율 선(오른쪽 축, %) */
export function StockCreditChart({ items }: { items: CreditStockPoint[] }) {
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const chart = baseChart(box)
    const amt = chart.addHistogramSeries({ color: AMT_BAR_COLOR, priceScaleId: 'left', priceFormat: eokFormat })
    const rate = chart.addLineSeries({ color: RATE_COLOR, lineWidth: 2, priceScaleId: 'right', priceFormat: pctFormat })
    amt.setData(items.map((p) => ({ time: p.date as Time, value: p.loan_bal_amt / 1e8 })))
    rate.setData(items.map((p) => ({ time: p.date as Time, value: p.loan_bal_rate })))
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [items])
  return (
    <div className="flex flex-col gap-1">
      <div ref={boxRef} className="h-48 w-full" role="img" aria-label="신용잔고 금액과 비율 추이 차트" />
      <Legend items={[{ color: AMT_BAR_COLOR, label: '신용잔고 금액(왼쪽)', bar: true }, { color: RATE_COLOR, label: '신용잔고 비율(오른쪽)' }]} />
    </div>
  )
}

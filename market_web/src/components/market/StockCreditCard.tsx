import { useQuery } from '@tanstack/react-query'
import { screenerQueries } from '../../queries/screenerQueries'
import { diffClass, fmtPct, fmtSignedPct, fmtWonEok } from '../../lib/credit'
import { StockCreditChart } from './CreditCharts'

// 종목 신용잔고 카드(KIS) — 신용·자금 현황·데이터 검증·5·20 정배열·급등락·조건검색 상세가 함께 쓴다.
// 데이터가 없거나 조회가 실패하면 상세 화면을 깨지 않게 조용히 숨긴다(showEmpty 면 '없음' 안내 — 데이터 검증용).
export default function StockCreditCard({ ticker, showEmpty = false }: { ticker: string; showEmpty?: boolean }) {
  const q = useQuery(screenerQueries.credit.stock(ticker))
  const d = q.data
  if (q.isPending) return null
  if (!d || d.items.length === 0) {
    if (!showEmpty) return null
    return (
      <section aria-label="신용잔고 추이" className="rounded-card bg-surface p-4 text-sm text-ink-muted">
        {q.isError
          ? '신용잔고를 불러오지 못했어요. 잠시 후 다시 열어 보세요.'
          : '수집된 신용잔고가 없어요(KIS 신용잔고는 매일 20:30 파이프라인에서 받아요).'}
      </section>
    )
  }
  return (
    <section aria-label="신용잔고 추이" className="flex flex-col gap-2 rounded-card bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-bold text-ink">신용잔고 추이 (KIS)</h3>
        <span className="text-xs text-ink-muted">기준 매매일 {d.latest_date}</span>
      </div>
      <p className="text-sm text-ink tabular-nums">
        신용잔고 비율 <strong>{fmtPct(d.latest_rate)}</strong> · 잔고 <strong>{fmtWonEok(d.latest_amt)}</strong> · 5일{' '}
        <strong className={diffClass(d.chg5_pct)}>{fmtSignedPct(d.chg5_pct)}</strong>
      </p>
      <StockCreditChart items={d.items} />
      <p className="text-xs text-ink-muted">
        신용잔고 비율이 과도하게 높으면 하락 시 반대매매 물량 부담이 커질 수 있어요(참고용). 결제일 기준이라 2거래일 늦은 값이에요.
      </p>
    </section>
  )
}

// 한 줄 필터 바 아래 "N개 종목 · 필터 N개 · 초기화" 줄 — 주도주·조건검색·패턴 공용.
// 결과가 0건일 때도 쓴다(필터를 많이 걸어 비었을 때 한 번에 되돌리게).
export default function ResultBar({ total, filterCount, onReset, className = '' }: {
  total: number
  filterCount: number
  onReset: () => void
  className?: string
}) {
  return (
    <div className={`flex min-h-9 items-center justify-between text-xs text-ink-muted ${className}`}>
      <span>
        <b className="font-bold text-ink">{`${total.toLocaleString('ko-KR')}개 종목`}</b>
        {filterCount > 0 && ` · 필터 ${filterCount}개`}
      </span>
      {filterCount > 0 && (
        <button type="button" onClick={onReset} className="min-h-9 font-semibold text-ink-muted hover:text-ink">
          초기화
        </button>
      )}
    </div>
  )
}

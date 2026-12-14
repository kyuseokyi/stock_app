// 공용 쪽 넘김 — 서버가 준 {page, pages, total} 로 '« ‹ n / N › »'. admin_web Pagination 과 같은 동작(목록은 모두 페이징).
// 쪽 번호는 1부터. 한 쪽뿐이면 개수만 보여 준다(showTotal=false 면 아무것도 안 그린다).
interface Props {
  page: number
  pages: number
  total: number
  onChange: (page: number) => void
  disabled?: boolean
  /** 개수 단위(예: '개') */
  unit?: string
  /** 제목에 개수가 이미 있으면 false */
  showTotal?: boolean
}

export default function Pagination({ page, pages, total, onChange, disabled = false, unit = '개', showTotal = true }: Props) {
  if (!showTotal && pages <= 1) return null
  const btn = 'h-11 min-w-[44px] rounded-btn bg-surface px-3 text-sm text-ink ring-1 ring-inset ring-line hover:bg-line disabled:opacity-40'
  return (
    <nav aria-label="쪽 넘김" className="flex flex-wrap items-center justify-center gap-2 py-3">
      {showTotal && <span className="text-xs text-ink-muted">총 {total.toLocaleString('ko-KR')}{unit}</span>}
      {pages > 1 && (
        <>
          <button type="button" className={btn} aria-label="첫 쪽" disabled={disabled || page <= 1} onClick={() => onChange(1)}>«</button>
          <button type="button" className={btn} aria-label="이전 쪽" disabled={disabled || page <= 1} onClick={() => onChange(page - 1)}>‹</button>
          <span className="min-w-[64px] text-center text-sm tabular-nums text-ink" aria-current="page">{page} / {pages}</span>
          <button type="button" className={btn} aria-label="다음 쪽" disabled={disabled || page >= pages} onClick={() => onChange(page + 1)}>›</button>
          <button type="button" className={btn} aria-label="마지막 쪽" disabled={disabled || page >= pages} onClick={() => onChange(pages)}>»</button>
        </>
      )}
    </nav>
  )
}

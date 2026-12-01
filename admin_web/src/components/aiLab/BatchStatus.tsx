// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
import { useEffect, useRef, useState } from 'react'
import { getBatchLast, type BatchItem, type BatchLast } from '../../api/aiLab'
import { batchActive, batchPhase, batchReasonText, shortTime, type BatchPhase } from '../../lib/aiLab'

// 마지막 일괄 분석 기록 — 언제·무엇을·몇 종목 분석/건너뜀/실패했는지와 종목별 사유.
// 등록·진행 중이면 10초마다 다시 묻고, 끝나면 onFinished(히스토리 새로 고침)를 부른다. 최대 5종목이라 쪽 넘김 없음.
const POLL_MS = 10_000
const SOURCE_LABEL = { surge: '급등 Top', leaders: '주도주 Top' } as const

const PHASE_TEXT: Record<Exclude<BatchPhase, 'none'>, string> = {
  queued: '작업 대기 중',
  queued_stale: '대기가 길어짐 — 워커가 작업을 받지 않았어요',
  running: '분석 중',
  interrupted: '중단됨 — 시간 제한이나 워커 재시작으로 끝까지 돌지 못했어요',
  done: '완료',
  error: '오류로 중단',
}

export default function BatchStatus({ reloadKey, canRun, onFinished, onPick }: {
  reloadKey: number
  canRun: boolean
  onFinished: () => void
  onPick: (ticker: string) => void
}) {
  const [data, setData] = useState<BatchLast | null>(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  const wasActive = useRef(false)
  const finished = useRef(onFinished)
  finished.current = onFinished

  useEffect(() => {
    let alive = true
    getBatchLast()
      .then((r) => {
        if (!alive) return
        setData(r)
        setFailed(false)
        const active = batchActive(batchPhase(r, Date.now()))
        if (wasActive.current && !active) finished.current()
        wasActive.current = active
      })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [reloadKey, tick])

  const phase = batchPhase(data, Date.now())
  const active = batchActive(phase)
  useEffect(() => {
    if (!active) return
    const id = window.setTimeout(() => setTick((x) => x + 1), POLL_MS)
    return () => window.clearTimeout(id)
  }, [active, tick])

  if (failed && !data) return <p className="text-xs text-ink-muted">일괄 분석 기록을 불러오지 못했어요.</p>
  const last = data?.last
  if (!last) return canRun && data ? <p className="text-xs text-ink-muted">아직 일괄 분석 기록이 없어요.</p> : null

  const tone = phase === 'done' && last.failed.length === 0 && !last.stopped ? 'text-ink'
    : phase === 'running' || phase === 'queued' ? 'text-brand-strong' : 'text-danger'
  const rows: { ticker: string; kind: string; reason: string | null; cls: string }[] = [
    ...last.analyzed.map((t) => ({ ticker: t, kind: '분석', reason: null, cls: 'text-ink' })),
    ...last.skipped.map((s: BatchItem) => ({ ticker: s.ticker, kind: '건너뜀', reason: batchReasonText(s.reason), cls: 'text-ink-muted' })),
    ...last.failed.map((s: BatchItem) => ({ ticker: s.ticker, kind: '실패', reason: batchReasonText(s.reason), cls: 'text-danger' })),
  ]
  const done = new Set(rows.map((r) => r.ticker))
  const waiting = last.targets.filter((t) => !done.has(t))

  return (
    <section className="flex flex-col gap-2 rounded-field bg-fill px-3 py-2.5" aria-label="마지막 일괄 분석">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm">
          <span className="font-bold text-ink">마지막 일괄 분석 · {SOURCE_LABEL[last.source] ?? last.source} {last.limit}</span>{' '}
          <span className={`font-semibold ${tone}`}>{phase === 'none' ? '' : PHASE_TEXT[phase]}</span>
        </p>
        <span className="text-xs text-ink-muted">
          {last.started_at ? `시작 ${shortTime(last.started_at)}` : `등록 ${shortTime(last.queued_at)}`}
          {last.finished_at ? ` · 끝 ${shortTime(last.finished_at)}` : ''}
        </span>
      </div>
      {(last.targets.length > 0 || phase === 'done') && (
        <p className="text-xs text-ink-muted">
          대상 {last.targets.length} · 분석 {last.analyzed.length} · 건너뜀 {last.skipped.length} · 실패 {last.failed.length}
          {waiting.length > 0 && active ? ` · 남음 ${waiting.length}` : ''}
        </p>
      )}
      {last.stopped && <p className="text-xs text-danger">멈춤: {batchReasonText(last.stopped)}</p>}
      {last.error && <p className="text-xs text-danger">오류: {last.error}</p>}
      {rows.length > 0 && (
        <ul className="flex flex-col gap-1">
          {rows.map((r) => (
            <li key={`${r.kind}-${r.ticker}`} className="flex flex-wrap items-center gap-x-2 text-sm">
              <button type="button" onClick={() => onPick(r.ticker)}
                className="min-h-[32px] font-mono text-brand-strong underline-offset-2 hover:underline"
                aria-label={`${r.ticker} 열기`}>
                {r.ticker}
              </button>
              <span className={`text-xs font-semibold ${r.cls}`}>{r.kind}</span>
              {r.reason && <span className="text-xs text-ink-muted">{r.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

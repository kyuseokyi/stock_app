// @vitest-environment jsdom
// 마지막 일괄 분석 — 상태 판단(대기·진행·중단·완료), 사유 문구, 종목 누르기, 진행 중 다시 묻기·끝나면 onFinished.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { BatchLast, BatchRecord } from '../../api/aiLab'
import { batchPhase, batchReasonText, QUEUED_STALE_MS } from '../../lib/aiLab'

const getBatchLast = vi.fn<() => Promise<BatchLast>>()
vi.mock('../../api/aiLab', () => ({ getBatchLast: () => getBatchLast() }))

import BatchStatus from './BatchStatus'

const rec = (o: Partial<BatchRecord> = {}): BatchRecord => ({
  status: 'done', source: 'surge', limit: 5, queued_at: '2026-11-30T14:00:00+09:00',
  started_at: '2026-11-30T14:00:05+09:00', finished_at: '2026-11-30T14:03:10+09:00',
  targets: ['005930', '000660', '035720'], analyzed: ['005930'],
  skipped: [{ ticker: '000660', reason: 'TODAY_EXISTS' }], failed: [{ ticker: '035720', reason: 'NO_RESPONSE' }],
  stopped: null, error: null, ...o,
})

beforeEach(() => {
  getBatchLast.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('batchPhase', () => {
  const now = Date.parse('2026-11-30T14:05:00+09:00')
  it('기록과 잠금으로 상태를 정한다', () => {
    expect(batchPhase(null, now)).toBe('none')
    expect(batchPhase({ running: false, last: null }, now)).toBe('none')
    expect(batchPhase({ running: false, last: rec() }, now)).toBe('done')
    expect(batchPhase({ running: true, last: rec({ status: 'running' }) }, now)).toBe('running')
    expect(batchPhase({ running: false, last: rec({ status: 'running' }) }, now)).toBe('interrupted')
    expect(batchPhase({ running: false, last: rec({ status: 'error' }) }, now)).toBe('error')
    expect(batchPhase({ running: false, last: rec({ status: 'queued' }) }, now)).toBe('queued')
    expect(batchPhase({ running: true, last: rec({ status: 'queued' }) }, now)).toBe('running')
    const late = Date.parse('2026-11-30T14:00:00+09:00') + QUEUED_STALE_MS + 1
    expect(batchPhase({ running: false, last: rec({ status: 'queued' }) }, late)).toBe('queued_stale')
  })
  it('사유 코드를 문구로 바꾸고 모르는 코드는 그대로 보인다', () => {
    expect(batchReasonText('NO_RESPONSE')).toContain('AI 서버 응답 없음')
    expect(batchReasonText('ConnectionError')).toBe('기타 오류 (ConnectionError)')
  })
})

describe('BatchStatus', () => {
  it('완료 기록의 개수·종목별 사유를 보여 주고 종목을 누르면 연다', async () => {
    getBatchLast.mockResolvedValue({ running: false, last: rec() })
    const onPick = vi.fn()
    render(<BatchStatus reloadKey={0} canRun onFinished={vi.fn()} onPick={onPick} />)
    expect(await screen.findByText('완료')).toBeTruthy()
    expect(screen.getByText('대상 3 · 분석 1 · 건너뜀 1 · 실패 1')).toBeTruthy()
    expect(screen.getByText('AI 서버 응답 없음(혼잡·오류)')).toBeTruthy()
    expect(screen.getByText('오늘 리포트가 이미 있음')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '035720 열기' }))
    expect(onPick).toHaveBeenCalledWith('035720')
  })

  it('기록이 없으면 실행 권한이 있을 때만 안내한다', async () => {
    getBatchLast.mockResolvedValue({ running: false, last: null })
    const { unmount } = render(<BatchStatus reloadKey={0} canRun onFinished={vi.fn()} onPick={vi.fn()} />)
    expect(await screen.findByText('아직 일괄 분석 기록이 없어요.')).toBeTruthy()
    unmount()
    render(<BatchStatus reloadKey={0} canRun={false} onFinished={vi.fn()} onPick={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByText('아직 일괄 분석 기록이 없어요.')).toBeNull()
  })

  it('잠금이 풀렸는데 기록이 진행 중이면 중단으로 보인다', async () => {
    getBatchLast.mockResolvedValue({ running: false, last: rec({ status: 'running', finished_at: null }) })
    render(<BatchStatus reloadKey={0} canRun onFinished={vi.fn()} onPick={vi.fn()} />)
    expect(await screen.findByText(/중단됨/)).toBeTruthy()
  })

  it('진행 중이면 10초마다 다시 묻고, 끝나면 onFinished 를 부른다', async () => {
    vi.useFakeTimers()
    const running = rec({ status: 'running', finished_at: null, analyzed: [], skipped: [], failed: [] })
    getBatchLast.mockResolvedValueOnce({ running: true, last: running }).mockResolvedValue({ running: false, last: rec() })
    const onFinished = vi.fn()
    render(<BatchStatus reloadKey={0} canRun onFinished={onFinished} onPick={vi.fn()} />)
    await act(async () => {})
    expect(screen.getByText('분석 중')).toBeTruthy()
    expect(onFinished).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(10_000) })
    await act(async () => {})
    expect(getBatchLast).toHaveBeenCalledTimes(2)
    expect(screen.getByText('완료')).toBeTruthy()
    expect(onFinished).toHaveBeenCalledTimes(1)
  })
})

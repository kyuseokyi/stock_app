// @vitest-environment jsdom
// 조건검색 탭 — 로딩·성공·준비 중·빈·오류(다시 시도)·정렬 변경·더 보기(중복 제거·실패 안내)·선택 유지.
// 데이터 조회 방식을 바꿔도 이 테스트는 그대로 통과해야 한다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { deferred, refetchActiveFailing, renderWithClient } from '../../test/query'
import { DEFAULT_FINDER_FILTERS } from '../../lib/finder'
import type { FinderItem, FinderQuery, FinderScreen } from '../../types/finder'

const getFinderScreen = vi.fn<(q: FinderQuery, offset?: number) => Promise<FinderScreen>>()
vi.mock('../../api/finder', () => ({ getFinderScreen: (q: FinderQuery, o?: number) => getFinderScreen(q, o) }))
vi.mock('../../components/finder/FinderDetail', () => ({ default: ({ item }: { item: FinderItem }) => <div>상세 {item.ticker}</div> }))

import FinderTab from './FinderTab'

const item = (t: string): FinderItem => ({
  ticker: t, name: `종목${t}`, market: 'KOSPI', sectorName: null, close: 1000, chg1d: 1, value: 1e9, mcap: null,
  volRatio20: null, rsi14: null, maOrder: 0, isNewHigh: false, gcDays: null, vpAbovePct: null, per: null, pbr: null,
  roe: null, bbPosition: null, bbWidthPct: null,
})
const scr = (date: string | null, total: number, ts: string[]): FinderScreen => ({ date, total, bbSigma: 2, items: ts.map(item) })

beforeEach(() => {
  getFinderScreen.mockReset()
})
afterEach(() => cleanup())

const last = () => getFinderScreen.mock.lastCall?.[0]
// 한 줄 필터 바 — '현재 값 ▾' 버튼을 눌러 시트를 열고 선택지를 고른다
const pick = (button: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: button }))
  fireEvent.click(screen.getByRole('radio', { name: option }))
}

describe('FinderTab', () => {
  it('불러오는 동안 스켈레톤', async () => {
    getFinderScreen.mockReturnValue(deferred<FinderScreen>().promise)
    renderWithClient(<FinderTab />)
    expect(await screen.findByText('목록을 불러오고 있어요')).toBeTruthy()
  })

  it('성공하면 목록·개수', async () => {
    getFinderScreen.mockResolvedValue(scr('2026-11-26', 2, ['A', 'B']))
    renderWithClient(<FinderTab />)
    expect(await screen.findByText('종목A')).toBeTruthy()
    expect(screen.getByText('2개 종목')).toBeTruthy()
    expect(screen.getByText(/2026-11-26 종가 기준/)).toBeTruthy()
    expect(getFinderScreen.mock.calls[0][1]).toBeUndefined()
  })

  it('기준일이 없으면 준비 중, 비어 있으면 빈 안내', async () => {
    getFinderScreen.mockResolvedValueOnce(scr(null, 0, []))
    renderWithClient(<FinderTab />)
    expect(await screen.findByText('조건검색 데이터를 준비하고 있어요')).toBeTruthy()
    cleanup()
    getFinderScreen.mockResolvedValueOnce(scr('2026-11-26', 0, []))
    renderWithClient(<FinderTab />)
    expect(await screen.findByText('조건에 맞는 종목이 없어요')).toBeTruthy()
  })

  it('실패하면 오류 안내, 다시 시도로 다시 불러온다', async () => {
    getFinderScreen.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(scr('2026-11-26', 1, ['A']))
    renderWithClient(<FinderTab />)
    expect(await screen.findByText('목록을 불러오지 못했어요')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('종목A')).toBeTruthy()
    expect(screen.queryByText('목록을 불러오지 못했어요')).toBeNull()
    expect(getFinderScreen).toHaveBeenCalledTimes(2)
  })

  it('정렬을 바꾸면 그 정렬로 다시 불러온다', async () => {
    getFinderScreen.mockImplementation(async (q) => (q.sort === 'chg' ? scr('2026-11-26', 1, ['C']) : scr('2026-11-26', 1, ['A'])))
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    pick('거래대금', '등락률')
    expect(await screen.findByText('종목C')).toBeTruthy()
    expect(screen.queryByText('종목A')).toBeNull()
    expect(getFinderScreen.mock.lastCall?.[0].sort).toBe('chg')
  })

  it('더 보기는 이어 붙이며 겹치는 종목은 뺀다', async () => {
    getFinderScreen.mockImplementation(async (_q, offset) => (offset ? scr('2026-11-26', 3, ['B', 'C']) : scr('2026-11-26', 3, ['A', 'B'])))
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (1개)' }))
    expect(await screen.findByText('종목C')).toBeTruthy()
    expect(getFinderScreen.mock.lastCall?.[1]).toBe(2)
    expect(screen.getAllByText('종목B')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull()
  })

  it('더 보기가 실패하면 안내, 다시 누르면 지운다', async () => {
    let failMore = true
    getFinderScreen.mockImplementation(async (_q, offset) => {
      if (offset && failMore) throw new Error('x')
      return offset ? scr('2026-11-26', 3, ['C']) : scr('2026-11-26', 3, ['A', 'B'])
    })
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (1개)' }))
    expect(await screen.findByText('더 불러오지 못했어요. 다시 눌러 주세요.')).toBeTruthy()
    failMore = false
    fireEvent.click(screen.getByRole('button', { name: '더 보기 (1개)' }))
    expect(await screen.findByText('종목C')).toBeTruthy()
    expect(screen.queryByText('더 불러오지 못했어요. 다시 눌러 주세요.')).toBeNull()
  })

  it('고른 종목은 새 목록에 있으면 유지, 없으면 닫는다', async () => {
    getFinderScreen.mockImplementation(async (q) => {
      if (q.sort === 'chg') return scr('2026-11-26', 2, ['B', 'A'])
      if (q.sort === 'rsi') return scr('2026-11-26', 1, ['C'])
      return scr('2026-11-26', 2, ['A', 'B'])
    })
    renderWithClient(<FinderTab />)
    fireEvent.click(await screen.findByRole('button', { name: /종목A/ }))
    expect(await screen.findByText('상세 A')).toBeTruthy()
    pick('거래대금', '등락률')
    await waitFor(() => expect(getFinderScreen.mock.lastCall?.[0].sort).toBe('chg'))
    expect(await screen.findByText('상세 A')).toBeTruthy()
    pick('등락률', 'RSI')
    expect(await screen.findByText('종목C')).toBeTruthy()
    expect(screen.queryByText(/상세/)).toBeNull()
  })

  it('캐시된 데이터가 있을 때 재조회가 실패해도 목록이 그대로', async () => {
    getFinderScreen.mockResolvedValue(scr('2026-11-26', 1, ['A']))
    const { client } = renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    await refetchActiveFailing(client, () => getFinderScreen.mockRejectedValue(new Error('x')))
    expect(getFinderScreen).toHaveBeenCalledTimes(2)
    expect(screen.getByText('종목A')).toBeTruthy()
    expect(screen.queryByText('목록을 불러오지 못했어요')).toBeNull()
  })
})

describe('FinderTab 한 줄 필터', () => {
  // 중괄호 필수 — 화살표가 mock 을 돌려주면 vitest 가 그것을 정리 함수로 인자 없이 불러 버린다
  beforeEach(() => {
    getFinderScreen.mockResolvedValue(scr('2026-11-27', 1, ['A']))
  })

  it('프리셋·시장을 시트에서 고르면 그 조건으로 다시 불러오고 버튼 이름이 바뀐다', async () => {
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    pick('프리셋', '골든크로스')
    await waitFor(() => expect(last()?.preset).toBe('golden_cross'))
    expect(screen.getByRole('button', { name: '골든크로스' })).toBeTruthy()
    pick('전체 시장', 'KOSDAQ')
    await waitFor(() => expect(last()?.filters.market).toBe('KOSDAQ'))
    expect(await screen.findByText(/필터 2개/)).toBeTruthy()
  })

  it('거래 적은 종목도 보기 = liquidOnly 끄기', async () => {
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    fireEvent.click(screen.getByRole('button', { name: '거래 적은 종목도 보기' }))
    await waitFor(() => expect(last()?.filters.liquidOnly).toBe(false))
  })

  it('조건 시트 — 적용하면 반영하고 버튼에 개수, 시트의 초기화는 시장을 유지', async () => {
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    pick('전체 시장', 'KOSPI')
    fireEvent.click(screen.getByRole('button', { name: '조건' }))
    fireEvent.change(screen.getByRole('group', { name: 'RSI(14)' }).querySelectorAll('input')[1], { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: '적용' }))
    await waitFor(() => expect(last()?.filters.rsiMax).toBe(30))
    expect(last()?.filters.market).toBe('KOSPI')
    fireEvent.click(screen.getByRole('button', { name: '조건 1개' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '초기화' }))
    fireEvent.click(screen.getByRole('button', { name: '적용' }))
    await waitFor(() => expect(last()?.filters.rsiMax).toBeNull())
    expect(last()?.filters.market).toBe('KOSPI')
  })

  it('0건이어도 초기화로 처음 조건으로 돌아간다', async () => {
    getFinderScreen.mockImplementation(async (q) => (q.preset ? scr('2026-11-27', 0, []) : scr('2026-11-27', 1, ['A'])))
    renderWithClient(<FinderTab />)
    await screen.findByText('종목A')
    pick('프리셋', '신고가')
    expect(await screen.findByText('조건에 맞는 종목이 없어요')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    expect(await screen.findByText('종목A')).toBeTruthy()
    expect(last()).toEqual({ preset: null, sort: 'value', filters: DEFAULT_FINDER_FILTERS })
  })
})

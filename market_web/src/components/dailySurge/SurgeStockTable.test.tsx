import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SurgeStock } from '../../api/dailySurge'
import SurgeStockTable from './SurgeStockTable'

function stock(over: Partial<SurgeStock> = {}): SurgeStock {
  return {
    date: '2026-11-27', ticker: '005930', name: '삼성전자', market: 'KOSPI',
    close: 60000, prev_close: 54000, change_price: 6000, change_rate: 11.11,
    volume: 1_000_000, volume_ratio: 250, trading_value: 60_000_000_000,
    is_surge: true, is_plunge: false, is_top_value: false,
    surge_rank: 1, plunge_rank: null, value_rank: null,
    primary_theme_id: null, primary_theme_name: '반도체', is_theme_leader: true,
    dart_items: [], dart_keywords: [], themes: [], sector_name: '전기전자', rank: 1,
    ...over,
  }
}

describe('SurgeStockTable', () => {
  it('좁은 화면용 카드 목록은 표 없이 종목을 보여 주고 누르면 선택된다', () => {
    const onSelect = vi.fn()
    const items = [stock(), stock({ ticker: '000660', name: 'SK하이닉스', rank: 2 })]
    const { container } = render(<SurgeStockTable items={items} selected="000660" onSelect={onSelect}
      sort="trading_value" order="desc" onSort={() => {}} />)

    const list = container.querySelector('ul')!
    expect(list.className).toContain('md:hidden')
    const buttons = within(list).getAllByRole('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[1]).toHaveAttribute('aria-pressed', 'true')
    expect(within(list).getAllByText(/대장 · 반도체 \(동반 묶음\) · 업종 전기전자/)).toHaveLength(2)

    fireEvent.click(buttons[0])
    expect(onSelect).toHaveBeenCalledWith(items[0])
  })

  it('표는 행 어디를 눌러도 그 종목이 한 번 선택된다(이름 버튼을 눌러도 두 번 불리지 않는다)', () => {
    const onSelect = vi.fn()
    const items = [stock(), stock({ ticker: '000660', name: 'SK하이닉스', rank: 2, trading_value: 9_000_000_000 })]
    render(<SurgeStockTable items={items} selected={null} onSelect={onSelect}
      sort="trading_value" order="desc" onSort={() => {}} />)
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)  // 머리글 제외
    expect(rows[1].className).toContain('cursor-pointer')

    fireEvent.click(within(rows[1]).getAllByRole('cell')[5])  // 거래대금 칸
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenLastCalledWith(items[1])

    fireEvent.click(within(rows[0]).getByRole('button', { name: /삼성전자/ }))
    expect(onSelect).toHaveBeenCalledTimes(2)
    expect(onSelect).toHaveBeenLastCalledWith(items[0])
  })

  it('표는 넓은 화면(md 이상)에서만 보인다', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="trading_value" order="desc" onSort={() => {}} />)
    const wrap = screen.getByRole('table').parentElement!
    expect(wrap.className).toContain('hidden')
    expect(wrap.className).toContain('md:block')
  })

  it('머리글 버튼을 누르면 그 키로 onSort, 활성 열은 aria-sort 와 화살표', () => {
    const onSort = vi.fn()
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="change_rate" order="desc" onSort={onSort} />)
    const table = screen.getByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '종목명 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '종가 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '전일대비 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '거래량 전일대비(배수) 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '공시 건수 정렬' }))
    expect(onSort.mock.calls.map((c) => c[0])).toEqual(['name', 'close', 'change_price', 'volume_ratio', 'dart_count'])
    const rateTh = within(table).getByRole('columnheader', { name: /등락률/ })
    expect(rateTh.getAttribute('aria-sort')).toBe('descending')
    expect(rateTh.textContent).toContain('▼')
    expect(within(table).getByRole('columnheader', { name: /거래대금/ }).getAttribute('aria-sort')).toBe('none')
    expect(within(table).getByRole('columnheader', { name: /순위/ }).querySelector('button')).toBeNull()
  })

  it('복합 머리글은 안쪽 키 중 활성 키의 방향을 표시', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="volume_ratio" order="asc" onSort={() => {}} />)
    const th = within(screen.getByRole('table')).getByRole('columnheader', { name: /거래량/ })
    expect(th.getAttribute('aria-sort')).toBe('ascending')
  })

  it('종목별 대표 테마·업종 줄은 그대로', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="trading_value" order="desc" onSort={() => {}} />)
    const table = screen.getByRole('table')
    expect(within(table).getByText('대장 · 반도체 (동반 묶음)')).toBeTruthy()
    expect(within(table).getByText('업종 전기전자')).toBeTruthy()
  })

  it('원인 키워드 배지(최대 3)와 미국장 표시 — 배지를 누르면 거르기만 하고 종목은 고르지 않는다', () => {
    const onSelect = vi.fn()
    const onKeyword = vi.fn()
    const s = stock({ reason_keywords: ['양자내성암호', 'NSA권고', '사이버보안', '넷째'], reason_us_linked: true })
    const { container } = render(<SurgeStockTable items={[s]} selected={null} onSelect={onSelect} onKeyword={onKeyword}
      sort="trading_value" order="desc" onSort={() => {}} />)
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('button', { name: /^키워드 .* 종목만 보기/ })).toHaveLength(3)
    expect(within(table).getByRole('img', { name: '전날 미국장 연동' })).toBeTruthy()
    fireEvent.click(within(table).getByRole('button', { name: '키워드 NSA권고 종목만 보기 (삼성전자)' }))
    expect(onKeyword).toHaveBeenCalledWith('NSA권고')
    expect(onSelect).not.toHaveBeenCalled()
    // 카드 목록도 종목 버튼 바깥에 배지(버튼 안에 버튼 금지)
    const list = container.querySelector('ul')!
    const chip = within(list).getByRole('button', { name: '키워드 양자내성암호 종목만 보기 (삼성전자)' })
    expect(chip.closest('button[aria-pressed]')).toBeNull()
    fireEvent.click(chip)
    expect(onKeyword).toHaveBeenLastCalledWith('양자내성암호')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('원인 키워드 필드가 없는 옛 응답도 그대로 그린다', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="trading_value" order="desc" onSort={() => {}} />)
    expect(screen.queryByRole('button', { name: /종목만 보기/ })).toBeNull()
  })
})

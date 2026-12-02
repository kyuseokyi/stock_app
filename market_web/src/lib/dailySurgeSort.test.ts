import { describe, expect, it } from 'vitest'
import { DEFAULT_SORT, defaultOrder, nextSort, SORT_OPTIONS } from './dailySurge'

describe('급등락 정렬 규칙', () => {
  it('탭 기본 정렬', () => {
    expect(DEFAULT_SORT.value).toEqual({ sort: 'trading_value', order: 'desc' })
    expect(DEFAULT_SORT.surge).toEqual({ sort: 'change_rate', order: 'desc' })
    expect(DEFAULT_SORT.plunge).toEqual({ sort: 'change_rate', order: 'asc' })
  })
  it('같은 키를 다시 누르면 방향만 뒤집는다', () => {
    expect(nextSort({ sort: 'close', order: 'desc' }, 'close')).toEqual({ sort: 'close', order: 'asc' })
    expect(nextSort({ sort: 'close', order: 'asc' }, 'close')).toEqual({ sort: 'close', order: 'desc' })
  })
  it('다른 키는 그 키의 기본 방향(name 만 오름차순)', () => {
    expect(nextSort({ sort: 'close', order: 'asc' }, 'volume')).toEqual({ sort: 'volume', order: 'desc' })
    expect(nextSort({ sort: 'close', order: 'desc' }, 'name')).toEqual({ sort: 'name', order: 'asc' })
  })
  it('기본 방향은 종목명만 오름차순', () => {
    expect(defaultOrder('name')).toBe('asc')
    expect(['close', 'change_price', 'change_rate', 'volume', 'volume_ratio', 'trading_value', 'dart_count']
      .map((k) => defaultOrder(k as Parameters<typeof defaultOrder>[0]))).toEqual(Array(7).fill('desc'))
  })
  it('모바일 선택지는 8종', () => {
    expect(SORT_OPTIONS.map((o) => o.id)).toEqual([
      'trading_value', 'change_rate', 'name', 'close', 'change_price', 'volume', 'volume_ratio', 'dart_count',
    ])
  })
})

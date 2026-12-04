// 신용·자금 현황 표시 형식 — 조·억 경계, 부호, 빈 값, 정렬 전환.
import { describe, expect, it } from 'vitest'
import { fmtEok, fmtPct, fmtSignedEok, fmtSignedPct, fmtWonEok, nextCreditSort } from './credit'

describe('credit format', () => {
  it('억원 값을 1조 이상은 조, 미만은 억으로', () => {
    expect(fmtEok(245107.04)).toBe('24.51조')
    expect(fmtEok(10000)).toBe('1.00조')
    expect(fmtEok(8389.4)).toBe('8,389억')
    expect(fmtEok(null)).toBe('–')
  })
  it('원 값을 억 단위로', () => {
    expect(fmtWonEok(3_342_955_460_000)).toBe('3.34조')
    expect(fmtWonEok(42_000_000_000)).toBe('420억')
    expect(fmtWonEok(null)).toBe('–')
  })
  it('부호 붙은 증감', () => {
    expect(fmtSignedEok(1250.5)).toBe('+1,251억')
    expect(fmtSignedEok(-3100)).toBe('-3,100억')
    expect(fmtSignedEok(0)).toBe('0억')
    expect(fmtSignedPct(4.83)).toBe('+4.8%')
    expect(fmtSignedPct(-15)).toBe('-15.0%')
    expect(fmtSignedPct(null)).toBe('–')
    expect(fmtPct(0.274)).toBe('0.27%')
  })
  it('같은 머리글을 다시 누르면 방향만 바뀌고, 다른 머리글은 그 기본 방향', () => {
    expect(nextCreditSort({ sort: 'loan_bal_rate', order: 'desc' }, 'loan_bal_rate')).toEqual({ sort: 'loan_bal_rate', order: 'asc' })
    expect(nextCreditSort({ sort: 'loan_bal_rate', order: 'desc' }, 'name')).toEqual({ sort: 'name', order: 'asc' })
    expect(nextCreditSort({ sort: 'name', order: 'asc' }, 'chg5_pct')).toEqual({ sort: 'chg5_pct', order: 'desc' })
  })
})

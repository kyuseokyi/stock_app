import { describe, expect, it } from 'vitest'
import { chgColor, chgTextColor } from './treemap'

// WCAG 상대 휘도·대비 — 히트맵 칸 색과 그 위 글자 색이 4.5:1 이상인지
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('히트맵 색 대비', () => {
  const samples = [-6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6]
  it.each(samples)('1일 %s%% 칸의 글자 대비 4.5:1 이상', (chg) => {
    expect(contrast(chgColor(chg, '1d'), chgTextColor(chg, '1d'))).toBeGreaterThanOrEqual(4.5)
  })
  it('상승 가장 진한 칸은 리뉴얼 상승 빨강, 하락은 파랑', () => {
    expect(chgColor(9, '1d')).toBe('#D42B37')
    expect(chgColor(-9, '1d')).toBe('#2F64D6')
  })
})

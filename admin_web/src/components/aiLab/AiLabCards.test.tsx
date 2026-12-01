// @vitest-environment jsdom
// AI 실험실 간소화(docs/ai_lab_fundamental_simplification_spec.md) — 정량 카드 기본적 분석 모드·리포트 간략 모드,
// 기술적 부품(SEPA·백테스트·포지션)은 mode="full" 로 그대로 보존되는지, 기본 스킬셋 계산.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { FUNDAMENTAL_SKILLS, fundamentalSkills } from '../../lib/aiLab'
import QuantCard from './QuantCard'
import ReportCard from './ReportCard'
import { Q, R } from '../../test/aiLabFixtures'

afterEach(cleanup)

describe('QuantCard', () => {
  it('기본(기본적 분석)은 업종 비교·분기 실적·DART 만, RS·SEPA·백테스트·포지션·분할 경고는 숨긴다', () => {
    render(<QuantCard q={Q} />)
    const card = screen.getByRole('region', { name: '기본적 분석' })
    expect(within(card).getByText(/업종 비교/)).toBeTruthy()
    expect(within(card).getByText(/분기 실적 추세/)).toBeTruthy()
    expect(within(card).getByText(/DART 공시 분류/)).toBeTruthy()
    expect(within(card).getByText(/20일 평균 거래대금/)).toBeTruthy()
    expect(card.textContent).not.toMatch(/RS 88|SEPA|셋업 백테스트|포지션 크기/)
    expect(within(card).queryByRole('note')).toBeNull()
  })

  it('mode="full" 이면 보존한 기술적 부품을 예전처럼 모두 그린다', () => {
    render(<QuantCard q={Q} mode="full" />)
    const card = screen.getByRole('region', { name: '정량 분석' })
    expect(card.textContent).toMatch(/RS 88/)
    expect(within(card).getByText('SEPA 추세 템플릿 8조건')).toBeTruthy()
    expect(within(card).getByText('셋업 백테스트 (신호일 종가 진입)')).toBeTruthy()
    expect(within(card).getByText('시장 폭 · 손절 · 포지션 크기')).toBeTruthy()
    expect(within(card).getByRole('note')).toBeTruthy()
  })
})

describe('ReportCard', () => {
  it('기본(간략)은 요약·가설·DART 촉매·가치 해석을 펼치고, 인과 사슬·EV 는 접힌 상세에 둔다', () => {
    render(<ReportCard report={R} saved={false} />)
    const card = screen.getByRole('region', { name: 'AI 리포트' })
    expect(within(card).getByText('실적 개선')).toBeTruthy()
    expect(within(card).getByText('공공 클라우드 수주가 실적을 끌어올린다')).toBeTruthy()
    expect(within(card).getByText('수주 취소 공시')).toBeTruthy()
    expect(within(card).getByText('단일판매ㆍ공급계약체결')).toBeTruthy()
    expect(within(card).getByText('업종 대비 PER 이 낮다')).toBeTruthy()
    expect(card.textContent).not.toMatch(/SEPA 해석 문장|포지션 해석 문장/)
    const details = card.querySelector('details')
    expect(details).not.toBeNull()
    expect(details!.open).toBe(false)
    expect(within(details as HTMLElement).getByText('상세 시나리오·인과 사슬 보기')).toBeTruthy()
    expect(within(details as HTMLElement).getByText('보안 수주')).toBeTruthy()
    expect(within(details as HTMLElement).getByText(/3시나리오 기대값/)).toBeTruthy()
    // 순서: 요약 → 가설 → DART → 가치 해석 → 상세
    const text = card.textContent ?? ''
    const idx = ['3줄 요약', '투자 가설', 'DART 공시 촉매 랭킹', '항목별 해석', '상세 시나리오'].map((t) => text.indexOf(t))
    expect(idx.every((v) => v >= 0)).toBe(true)
    expect([...idx].sort((a, b) => a - b)).toEqual(idx)
  })

  it('mode="full" 이면 예전처럼 SEPA·포지션 해석과 인과 사슬·EV 를 펼쳐 보인다', () => {
    render(<ReportCard report={R} saved mode="full" />)
    const card = screen.getByRole('region', { name: 'AI 리포트' })
    expect(card.textContent).toMatch(/SEPA 해석 문장/)
    expect(card.textContent).toMatch(/포지션 해석 문장/)
    expect(card.querySelector('details')).toBeNull()
    expect(within(card).getByText('보안 수주')).toBeTruthy()
  })
})

describe('fundamentalSkills', () => {
  it('카탈로그가 없으면 기본 4종, 있으면 설치된 것만 — 기술적 스킬은 넣지 않는다', () => {
    expect(FUNDAMENTAL_SKILLS).toEqual(['financial_checks', 'k_dart', 'ev_and_catalysts', 'logic_chain'])
    expect(fundamentalSkills(null)).toEqual([...FUNDAMENTAL_SKILLS])
    const all = ['ev_and_catalysts', 'exposure_sizing', 'financial_checks', 'k_dart', 'logic_chain', 'sepa_strategy', 'setup_backtest']
    expect(fundamentalSkills(all)).toEqual([...FUNDAMENTAL_SKILLS])
    expect(fundamentalSkills(['k_dart', 'sepa_strategy'])).toEqual(['k_dart'])
    expect(fundamentalSkills(['sepa_strategy'])).toEqual([...FUNDAMENTAL_SKILLS])
  })
})

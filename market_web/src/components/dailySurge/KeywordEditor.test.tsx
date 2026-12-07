// @vitest-environment jsdom
// 원인 키워드 — 보기·수정·복원·태그 거르기·검색 루틴 링크(API 는 가짜).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithClient } from '../../test/query'
import type * as Api from '../../api/dailySurge'

const api = {
  putKeywords: vi.fn<typeof Api.putKeywords>(),
  deleteKeywords: vi.fn<typeof Api.deleteKeywords>(),
}
vi.mock('../../api/dailySurge', () => ({
  putKeywords: (b: Api.KeywordOverride) => api.putKeywords(b),
  deleteKeywords: (d: string, t: string) => api.deleteKeywords(d, t),
}))
const showToast = vi.fn()
vi.mock('../../lib/toast', () => ({ showToast: (...a: unknown[]) => showToast(...a) }))

import KeywordEditor, { SearchRoutineLinks } from './KeywordEditor'

const stock = (over: Partial<Api.SurgeStock> = {}): Api.SurgeStock => ({
  date: '2026-12-04', ticker: '204840', name: '가나보안', market: 'KOSDAQ', close: 1000, prev_close: 800,
  change_price: 200, change_rate: 25, volume: 1, volume_ratio: null, trading_value: 1e9, is_surge: true,
  is_plunge: false, is_top_value: false, surge_rank: 1, plunge_rank: null, value_rank: null, primary_theme_id: null,
  primary_theme_name: null, is_theme_leader: false, dart_items: [], dart_keywords: [], themes: [], sector_name: null,
  reason_keywords: ['양자내성암호', 'NSA권고'], reason_summary: '미 NSA 권고', reason_us_linked: true,
  reason_source: 'hybrid',
  reason_meta: { mode: 'hybrid', us_note: 'PANW +14%',
    first_source: { press: '뉴스핌', date: '2026-12-04', time: '09:18', title: 't', url: 'https://news.example/1' } },
  ...over,
})

beforeEach(() => {
  api.putKeywords.mockReset()
  api.deleteKeywords.mockReset()
  showToast.mockReset()
})

describe('KeywordEditor', () => {
  it('자동값을 보여 주고 태그를 누르면 그 키워드로 거른다', () => {
    const onKeyword = vi.fn()
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock()} onSaved={() => {}} onKeyword={onKeyword} />)
    expect(screen.getByText('AI 정제')).toBeTruthy()
    expect(screen.getByText('미 NSA 권고')).toBeTruthy()
    expect(screen.getByText(/미국장 연동 — PANW \+14%/)).toBeTruthy()
    const link = screen.getByRole('link', { name: /첫 보도 09:18 뉴스핌/ })
    expect(link).toHaveAttribute('href', 'https://news.example/1')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('button', { name: '자동값 복원' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '키워드 양자내성암호 종목만 보기' }))
    expect(onKeyword).toHaveBeenCalledWith('양자내성암호')
  })

  it('키워드가 없으면 안내 문구를 보여 준다(옛 서버 응답처럼 필드가 없어도)', () => {
    const s = stock()
    delete s.reason_keywords
    delete s.reason_source
    delete s.reason_meta
    renderWithClient(<KeywordEditor date="2026-12-04" stock={{ ...s, reason_summary: null, reason_us_linked: false }}
      onSaved={() => {}} />)
    expect(screen.getByText(/아직 자동으로 찾은 키워드가 없습니다/)).toBeTruthy()
  })

  it('수정해서 저장하면 쉼표·엔터로 나눈 키워드(최대 5)와 요약·미국장 연동을 보낸다', async () => {
    api.putKeywords.mockResolvedValue({ date: '2026-12-04', ticker: '204840', keywords: [], summary: null, us_linked: false })
    const onSaved = vi.fn()
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock()} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: '키워드 수정' }))
    fireEvent.click(screen.getByRole('button', { name: '키워드 NSA권고 빼기' }))
    const input = screen.getByLabelText(/키워드 \(쉼표·엔터로 구분/)
    fireEvent.change(input, { target: { value: '#사이버보안, 양자내성암호' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: 'PQC, 보안주, 여섯째, 일곱째' } })
    fireEvent.change(screen.getByLabelText('한 줄 촉매 요약'), { target: { value: '  수동 요약 ' } })
    fireEvent.click(screen.getByRole('checkbox', { name: '전날 미국장 연동' }))
    fireEvent.click(screen.getByRole('button', { name: '키워드 저장' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(api.putKeywords).toHaveBeenCalledWith({
      date: '2026-12-04', ticker: '204840', keywords: ['양자내성암호', '사이버보안', 'PQC', '보안주', '여섯째'],
      summary: '수동 요약', us_linked: false,
    })
  })

  it('저장 실패는 안내하고 편집을 유지한다', async () => {
    api.putKeywords.mockRejectedValue(new Error('x'))
    const onSaved = vi.fn()
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock()} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: '키워드 수정' }))
    fireEvent.click(screen.getByRole('button', { name: '키워드 저장' }))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '키워드 저장' })).toBeTruthy()
  })

  it('수동 수정이면 자동값 복원을 할 수 있다', async () => {
    api.deleteKeywords.mockResolvedValue()
    const onSaved = vi.fn()
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock({ reason_source: 'manual' })} onSaved={onSaved} />)
    expect(screen.getByText('수동 수정')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '자동값 복원' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(api.deleteKeywords).toHaveBeenCalledWith('2026-12-04', '204840')
  })
})

describe('KeywordEditor 리뷰 반영', () => {
  it('한글 조합 중 Enter 는 태그로 넣지 않는다', () => {
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock({ reason_keywords: [] })} onSaved={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '키워드 수정' }))
    const input = screen.getByLabelText(/키워드 \(쉼표·엔터로 구분/)
    fireEvent.change(input, { target: { value: '양자내성암' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(screen.queryByRole('button', { name: /빼기$/ })).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('button', { name: '키워드 양자내성암 빼기' })).toBeTruthy()
  })

  it('http(s) 가 아닌 첫 보도 주소는 링크로 만들지 않는다', () => {
    renderWithClient(<KeywordEditor date="2026-12-04" onSaved={() => {}} stock={stock({
      reason_meta: { mode: 'rule', first_source: { press: 'x', time: '09:00', title: 't', url: 'javascript:alert(1)' } } })} />)
    expect(screen.queryByRole('link', { name: /첫 보도/ })).toBeNull()
  })

  it('저장 직후 다시 받기 전에도 저장한 값을 보여 준다', async () => {
    api.putKeywords.mockResolvedValue({ date: '2026-12-04', ticker: '204840', keywords: ['새말'], summary: null, us_linked: false })
    renderWithClient(<KeywordEditor date="2026-12-04" stock={stock()} onSaved={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '키워드 수정' }))
    fireEvent.click(screen.getByRole('button', { name: '키워드 양자내성암호 빼기' }))
    fireEvent.click(screen.getByRole('button', { name: '키워드 NSA권고 빼기' }))
    fireEvent.change(screen.getByLabelText(/키워드 \(쉼표·엔터로 구분/), { target: { value: '새말' } })
    fireEvent.click(screen.getByRole('button', { name: '키워드 저장' }))
    expect(await screen.findByText('#새말')).toBeTruthy()
    expect(screen.queryByText('#양자내성암호')).toBeNull()
    expect(screen.getByText('수동 수정')).toBeTruthy()
  })
})

describe('SearchRoutineLinks', () => {
  it('노트 19번 검색어 6개([단독] 포함)를 새 탭 네이버 뉴스 검색으로 연다(키워드 없으면 5개)', () => {
    const { unmount } = renderWithClient(<SearchRoutineLinks stock={stock()} />)
    const links = within(screen.getByRole('region', { name: '원인 찾기 검색' })).getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual([
      '[특징주] 가나보안 ↗', '[단독] 가나보안 ↗', '가나보안 급등 ↗', '가나보안 왜 ↗', '"양자내성암호" 관련주 ↗', '미국 증시 마감 ↗',
    ])
    expect(links[0]).toHaveAttribute('target', '_blank')
    expect(links[0].getAttribute('href')).toBe(
      `https://search.naver.com/search.naver?where=news&sort=1&pd=4&query=${encodeURIComponent('[특징주] 가나보안')}`)
    unmount()
    renderWithClient(<SearchRoutineLinks stock={stock({ reason_keywords: [], is_surge: false, is_plunge: true, change_rate: -15 })} />)
    const down = within(screen.getByRole('region', { name: '원인 찾기 검색' })).getAllByRole('link')
    expect(down.map((a) => a.textContent)).toEqual(['[특징주] 가나보안 ↗', '[단독] 가나보안 ↗', '가나보안 급락 ↗', '가나보안 왜 ↗', '미국 증시 마감 ↗'])
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TradingGameQuizzes from './TradingGameQuizzes'

const quiz = vi.hoisted(() => ({
  listQuizzes: vi.fn(), getQuiz: vi.fn(), createQuiz: vi.fn(), deleteQuiz: vi.fn(),
  generateQuizzes: vi.fn(), updateQuiz: vi.fn(),
}))
vi.mock('../config', () => ({ GAME_API_URL: 'http://game.test' }))
vi.mock('../api/quizAdmin', () => quiz)
vi.mock('../api/stockClient', () => ({ getChartData: vi.fn(), searchStocks: vi.fn() }))
vi.mock('../components/QuizChartPreview', () => ({ default: () => null }))

describe('TradingGameQuizzes 목록', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    quiz.listQuizzes.mockResolvedValue({
      items: [{ id: 7, ticker: '005930', base_date: '2026-11-20', pattern_type: '쌍바닥', answer: 'UP',
        actual_change: '3.2', is_active: true, attempt_count: 4, created_at: null }],
      total: 1, page: 1, size: 20,
    })
    quiz.getQuiz.mockReturnValue(new Promise(() => {}))  // 상세는 열렸는지만 본다
  })

  it('행마다 키보드로 갈 수 있는 버튼이 있고, 누르면 상세를 한 번만 연다', async () => {
    render(<TradingGameQuizzes />)
    const open = await screen.findByRole('button', { name: /퀴즈 7번 상세/ })
    expect(open).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(open)  // 버튼 클릭은 행으로 올라가 한 번만 처리
    await waitFor(() => expect(quiz.getQuiz).toHaveBeenCalledTimes(1))
    expect(quiz.getQuiz).toHaveBeenCalledWith(7)
    expect(screen.getByRole('button', { name: /퀴즈 7번 상세/ })).toHaveAttribute('aria-pressed', 'true')
  })
})

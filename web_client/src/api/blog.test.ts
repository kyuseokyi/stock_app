import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.fn()
vi.mock('./client', () => ({ default: { get: (...args: unknown[]) => get(...args) } }))

import { listComments, toCommentPage } from './blog'
import type { CommentOut } from '../types/api'

const c = (id: number): CommentOut => ({
  id, post_id: 1, author_id: 2, author_name: '가', content: `c${id}`, created_at: '2026-12-01', updated_at: '2026-12-01',
})

describe('댓글 목록 쪽 응답', () => {
  beforeEach(() => get.mockReset())

  it('옛 서버 배열 응답은 한 쪽짜리로 감싼다', () => {
    expect(toCommentPage([c(1), c(2)], 20)).toEqual({ items: [c(1), c(2)], total: 2, page: 1, page_size: 20, pages: 1 })
  })

  it('page·page_size 를 보내고 쪽 응답은 그대로 쓴다', async () => {
    const page = { items: [c(3)], total: 41, page: 3, page_size: 20, pages: 3 }
    get.mockResolvedValueOnce({ data: page })
    expect(await listComments(7, 3)).toEqual(page)
    expect(get).toHaveBeenCalledWith('/blogs/7/comments', { params: { page: 3, page_size: 20 } })
  })
})

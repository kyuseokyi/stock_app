import client from './client'
import { toPaged } from './moderation'
import type { CommentOut, Id, PagedList } from '../types/api'

export const COMMENTS_PAGE_SIZE = 20

// 댓글(comments) API 모듈
/** 댓글 한 쪽(오래된순) — 범위 밖 page 는 서버가 마지막 쪽으로 맞춘다. 옛 서버의 배열 응답은 한 쪽짜리로 */
export const listComments = async (
  blogId: Id,
  page = 1,
  pageSize = COMMENTS_PAGE_SIZE,
): Promise<PagedList<CommentOut>> => {
  const { data } = await client.get<PagedList<CommentOut> | CommentOut[]>(`/blogs/${blogId}/comments`, {
    params: { page, page_size: pageSize },
  })
  return toPaged(data, pageSize)
}

export const createComment = async (blogId: Id, content: string): Promise<CommentOut> => {
  const { data } = await client.post<CommentOut>(`/blogs/${blogId}/comments`, { content })
  return data
}

export const updateComment = async (commentId: Id, content: string): Promise<CommentOut> => {
  const { data } = await client.put<CommentOut>(`/comments/${commentId}`, { content })
  return data
}

export const deleteComment = async (commentId: Id): Promise<void> => {
  await client.delete(`/comments/${commentId}`)
}

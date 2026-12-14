import client from './client'
import type { BlockOut, BlogListOut, BlogOut, BoardOut, CommentOut, CommentPage, Id, ReportReason } from '../types/api'

// 게시판/게시글/댓글 조회 API + 댓글 작성·삭제·신고, 내 차단 목록
export const listBoards = async (): Promise<BoardOut[]> => {
  const { data } = await client.get<BoardOut[]>('/boards', { params: { only_active: true } })
  return data
}

interface ListBlogsParams {
  boardId?: number
  /** true 면 홈 추천 글만(featured_at 최신순) */
  featured?: boolean
  page?: number
  size?: number
}

export const listBlogs = async ({ boardId, featured, page = 1, size = 10 }: ListBlogsParams = {}): Promise<BlogListOut> => {
  const params: Record<string, number | boolean> = { page, size }
  if (boardId != null) params.board_id = boardId
  if (featured) params.featured = true
  const { data } = await client.get<BlogListOut>('/blogs', { params })
  return data // { total, page, size, items }
}

export const getBlog = async (id: Id): Promise<BlogOut> => {
  const { data } = await client.get<BlogOut>(`/blogs/${id}`)
  return data
}

export const COMMENTS_PAGE_SIZE = 20

/** 쪽 응답으로 맞춤 — 옛 서버(page 모름)는 배열을 주므로 한 쪽짜리로 감싼다(서버·웹 배포 순서와 무관하게 동작) */
export function toCommentPage(data: CommentPage | CommentOut[], pageSize: number): CommentPage {
  if (Array.isArray(data)) return { items: data, total: data.length, page: 1, page_size: pageSize, pages: 1 }
  return data
}

// 댓글 목록 한 쪽(오래된순). 범위 밖 page 는 서버가 마지막 쪽으로 맞춘다
export const listComments = async (blogId: Id, page = 1, pageSize = COMMENTS_PAGE_SIZE): Promise<CommentPage> => {
  const { data } = await client.get<CommentPage | CommentOut[]>(`/blogs/${blogId}/comments`, {
    params: { page, page_size: pageSize },
  })
  return toCommentPage(data, pageSize)
}

// 댓글 작성 (로그인 필요 — client 인터셉터가 Bearer 부착)
export const createComment = async (blogId: Id, content: string): Promise<CommentOut> => {
  const { data } = await client.post<CommentOut>(`/blogs/${blogId}/comments`, { content })
  return data
}

// 내 댓글 삭제 (본인만)
export const deleteComment = async (commentId: Id): Promise<void> => {
  await client.delete(`/comments/${commentId}`)
}

// 댓글 신고 — detail 은 기타(other)일 때만. 3명째 신고면 hidden=true
export const reportComment = async (
  commentId: Id,
  body: { reason: ReportReason; detail?: string },
): Promise<{ ok: boolean; hidden: boolean }> => {
  const { data } = await client.post<{ ok: boolean; hidden: boolean }>(`/comments/${commentId}/reports`, body)
  return data
}

// 내 차단 목록 / 차단 / 해제
export const listBlocks = async (): Promise<BlockOut[]> => {
  const { data } = await client.get<BlockOut[]>('/me/blocks')
  return data
}

export const blockUser = async (userId: Id): Promise<void> => {
  await client.post(`/me/blocks/${userId}`)
}

export const unblockUser = async (userId: Id): Promise<void> => {
  await client.delete(`/me/blocks/${userId}`)
}

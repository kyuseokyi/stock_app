import client from './client'
import type {
  AdminUserListOut,
  AdminUserOut,
  ChartPostOut,
  PagedList,
  ReportedCommentOut,
  ReportStatusFilter,
  ResolveAction,
  ResolveResult,
} from '../types/api'

// 댓글 신고 관리·회원 관리 (blog /api/v1/admin, 관리자 토큰)

export const REPORTS_PAGE_SIZE = 30

/** 쪽 응답으로 맞춤 — 옛 서버(page 모름)는 배열을 주므로 한 쪽짜리로 감싼다(서버·웹 배포 순서와 무관하게 동작) */
export function toPaged<T>(data: PagedList<T> | T[], pageSize: number): PagedList<T> {
  if (Array.isArray(data)) return { items: data, total: data.length, page: 1, page_size: pageSize, pages: 1 }
  return data
}

/** 신고 목록 한 쪽 — page 를 주면 서버가 쪽 응답을 준다(없으면 옛 배열 응답) */
export const listCommentReports = async (
  status: ReportStatusFilter = 'pending',
  page = 1,
  pageSize = REPORTS_PAGE_SIZE,
): Promise<PagedList<ReportedCommentOut>> => {
  const { data } = await client.get<PagedList<ReportedCommentOut> | ReportedCommentOut[]>('/admin/comment-reports', {
    params: { status, page, page_size: pageSize },
  })
  return toPaged(data, pageSize)
}

export const resolveCommentReport = async (
  commentId: number,
  action: ResolveAction,
): Promise<ResolveResult> => {
  const { data } = await client.post<ResolveResult>(`/admin/comment-reports/${commentId}/resolve`, {
    action,
  })
  return data
}

export const listAdminUsers = async (
  q: string,
  page = 1,
  size = 20,
  marketDataOnly = false,
  provider = '', // 로그인 방식 필터(KAKAO·NAVER·GOOGLE·APPLE·LOCAL). 빈 값=전체
): Promise<AdminUserListOut> => {
  const params: Record<string, string | number | boolean> = { page, size }
  if (q.trim()) params.q = q.trim()
  if (marketDataOnly) params.market_data_access = true
  if (provider) params.provider = provider
  const { data } = await client.get<AdminUserListOut>('/admin/users', { params })
  return data
}

export const setCommentBan = async (userId: number, banned: boolean): Promise<AdminUserOut> => {
  const { data } = await client.patch<AdminUserOut>(`/admin/users/${userId}/comment-ban`, { banned })
  return data
}

// 회원별 시세 열람 권한 켜기·끄기(관리자 계정은 400 ADMIN_ALWAYS_ALLOWED — 항상 허용)
export const setMarketDataAccess = async (userId: number, enabled: boolean): Promise<AdminUserOut> => {
  const { data } = await client.patch<AdminUserOut>(`/admin/users/${userId}/market-data-access`, { enabled })
  return data
}

export const updateUserNickname = async (userId: number, nickname: string): Promise<AdminUserOut> => {
  const { data } = await client.patch<AdminUserOut>(`/admin/users/${userId}/nickname`, { nickname })
  return data
}

// 차트 포함 글 점검(조회 전용) — 정리는 기존 글 편집 화면에서 직접 한다
export const CHART_POSTS_PAGE_SIZE = 30

export const listChartPosts = async (
  page = 1,
  pageSize = CHART_POSTS_PAGE_SIZE,
): Promise<PagedList<ChartPostOut>> => {
  const { data } = await client.get<PagedList<ChartPostOut> | ChartPostOut[]>('/admin/blog/chart-posts', {
    params: { page, page_size: pageSize },
  })
  return toPaged(data, pageSize)
}

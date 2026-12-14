// 백엔드 pydantic 응답 스키마와 1:1 대응하는 REST DTO 타입(web_client 사용분만).
// 출처: backend/apps/auth/schemas.py, backend/apps/blog/schemas.py (datetime → ISO 문자열)

/** 경로 파라미터(useParams 문자열)와 숫자 id 를 모두 받는 식별자 */
export type Id = number | string

export type UserRole = 'FREE' | 'PREMIUM' | 'ADMIN'

// ---- auth ----
export interface UserOut {
  id: number
  email: string | null
  nickname: string | null
  role: UserRole
  /** 현재 약관 동의가 필요한지(서버 UserOut.terms_required). 옛 저장값·구 서버는 없음 → 동의 불필요로 본다 */
  terms_required?: boolean
  /** 로그인 방식(KAKAO·NAVER·GOOGLE·APPLE). null=공급자 없음(관리자·게스트·심사), 없음=옛 저장값·구 서버 */
  provider?: string | null
}

export interface TokenResponse {
  access_token: string
  token_type: string
  user: UserOut
}

/** 간편 로그인 공급자 — 출처: backend/apps/auth/routers/social.py */
export type SocialProvider = 'kakao' | 'naver'

/** GET /auth/social/providers — 공급자별 활성 여부(버튼 노출용) */
export type SocialProviders = Record<SocialProvider, boolean>

// ---- board ----
export interface BoardOut {
  id: number
  name: string
  order_index: number
  is_active: boolean
  comments_enabled: boolean
  min_role_required: UserRole
  created_at: string
  updated_at: string
}

// ---- blog ----
export interface BlogOut {
  id: number
  board_id: number
  title: string
  content: string
  thumbnail_url: string | null
  author_id: number | null
  view_count: number
  featured_at: string | null
  created_at: string
  updated_at: string
}

export interface BlogListOut {
  total: number
  page: number
  size: number
  items: BlogOut[]
}

// ---- comment ----
export interface CommentOut {
  id: number
  post_id: number
  author_id: number | null
  author_name: string | null
  content: string
  created_at: string
  updated_at: string
  /** 신고 누적으로 가려짐(content '' · author_name null). 옛 서버엔 없을 수 있어 선택 */
  hidden?: boolean
  /** 로그인 사용자가 쓴 댓글(⋯ 메뉴: 삭제). 옛 서버엔 없을 수 있어 선택 */
  is_mine?: boolean
}

/** 댓글 목록 한 쪽 — page 를 주면 서버가 준다(옛 서버의 배열 응답은 api/blog 가 한 쪽짜리로 맞춘다) */
export interface CommentPage {
  items: CommentOut[]
  total: number
  page: number
  page_size: number
  pages: number
}

/** 신고 사유(서버 값) */
export type ReportReason = 'abuse' | 'spam' | 'sexual' | 'privacy' | 'scam' | 'other'

/** 내 차단 목록 항목. 출처: backend/apps/blog/routers/blocks.py */
export interface BlockOut {
  user_id: number
  nickname: string | null
  blocked_at: string
}

// ---- SSE ----
/** blog SSE `notification` 이벤트 data(새 글). 출처: backend/apps/blog/routers/blogs.py publish_event */
export interface NewPostEvent {
  type: 'new_post'
  post_id: number
  board_id: number
  title: string
}

/** 펀드 리포트 갱신 신호(서버가 리포트 게시 시 발행). 클라이언트는 date 로 분기하지 않고 갱신만 한다 */
export interface FundReportUpdatedEvent {
  type: 'fund_report_updated'
  date: string
}

export type NotificationEvent = NewPostEvent | FundReportUpdatedEvent

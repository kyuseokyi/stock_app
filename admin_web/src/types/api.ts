// 백엔드 pydantic 스키마와 1:1 대응하는 REST DTO 타입.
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
  // 슈퍼 관리자(관리자 계정 생성·관리 가능). 옛 로그인 정보에는 없을 수 있다 → 없으면 false 로 본다
  is_super_admin?: boolean
  // 관리자 등급·최종 권한(로그인·/auth/me 가 채움). 옛 로그인 정보에는 없을 수 있다
  admin_tier?: AdminTier | null
  permissions?: AdminPermissionKey[]
}

// 관리자 권한 키 — backend/shared/admin_permissions.py 와 같게 유지
export type AdminPermissionKey =
  | 'SCREENER_VIEW'
  | 'SCREENER_SETTINGS'
  | 'DATA_PIPELINE'
  | 'APP_UPDATE_MANAGE'
  | 'AD_MANAGE'
  | 'CONTENT_MANAGE'
  | 'GAME_MANAGE'
  | 'ADMIN_ROLE_MANAGE'
export type AdminTier = 'SUPER_ADMIN' | 'OPERATOR' | 'ANALYST' | 'EDITOR'
export type EditableTier = Exclude<AdminTier, 'SUPER_ADMIN'>

export interface PermissionMeta {
  key: AdminPermissionKey
  label: string
  description: string
  grantable: boolean
}
export interface TierPolicy {
  tier: EditableTier
  label: string
  permissions: AdminPermissionKey[]
}
export interface RolePolicies {
  permissions: PermissionMeta[]
  tiers: TierPolicy[]
}

// 관리자 계정 — GET/POST /api/v1/auth/admin/accounts (슈퍼 관리자 전용)
export interface AdminAccount {
  id: number
  login_id: string | null
  nickname: string | null
  is_active: boolean
  is_super_admin: boolean
  admin_tier: AdminTier | null
  custom_permissions: AdminPermissionKey[]
  created_at: string | null
}

export interface TokenResponse {
  access_token: string
  token_type: string
  user: UserOut
}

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

export interface BoardCreate {
  name: string
  order_index?: number
  is_active?: boolean
  comments_enabled?: boolean
  min_role_required?: UserRole
}

export interface BoardUpdate {
  name?: string | null
  order_index?: number | null
  is_active?: boolean | null
  comments_enabled?: boolean | null
  min_role_required?: UserRole | null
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

export interface BlogCreate {
  board_id: number
  title: string
  content: string
  thumbnail_url?: string | null
  author_id?: number | null
  notify?: boolean // 요청 전용 — 참이면 앱 새 글 푸시(작성 때만, 수정에는 없음)
}

export interface BlogUpdate {
  board_id?: number | null
  title?: string | null
  content?: string | null
  thumbnail_url?: string | null
  featured?: boolean | null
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
}

// ── 펀드 리포트 알림(blog /api/v1/admin) ──
export type PushSendMode = 'now' | 'test' | 'scheduled'
export type PushSendStatus = 'scheduled' | 'sending' | 'done' | 'failed' | 'cancelled'

export interface PushSendOut {
  id: number
  kind: string
  mode: PushSendMode
  ref_date: string
  title: string
  body: string
  status: PushSendStatus
  scheduled_at: string | null
  started_at: string | null
  finished_at: string | null
  target_count: number
  success_count: number
  failure_count: number
  template_id: number | null
  created_by: number | null
  created_by_nickname: string | null
  created_at: string
}

export interface PushSendListOut {
  items: PushSendOut[]
  total: number
}

/** 관리자 단순 테스트 알림 — 관리자 본인 기기로만 (POST /admin/push-test) */
export interface TestPushIn {
  title: string
  body: string
}

export interface TestPushOut {
  target_count: number
}

export interface FundNoticePreviewOut {
  target_count: number
  my_device_count: number
  already_sent: boolean
  last_send: PushSendOut | null
}

export interface FundNoticeCreate {
  date: string
  title: string
  body: string
  mode: PushSendMode
  scheduled_at?: string
  template_id?: number | null
  force?: boolean
}

export interface PushTemplateOut {
  id: number
  title: string
  body: string
  last_sent_at: string | null
  created_at: string
  updated_at: string
}

export interface PushTemplateIn {
  title: string
  body: string
}

// ── 댓글 신고 관리·회원 관리(blog /api/v1/admin) — backend/apps/blog/moderation_schemas.py ──
export type ReportReason = 'abuse' | 'spam' | 'sexual' | 'privacy' | 'scam' | 'other'
/** 목록 필터 — 처리(actioned)된 신고는 댓글이 지워져 목록에 남지 않으므로 대기/전체만 쓴다 */
export type ReportStatusFilter = 'pending' | 'all'
export type ResolveAction = 'delete' | 'dismiss' | 'ban_author'

export interface ReportedCommentOut {
  comment_id: number
  content: string
  post_id: number
  post_title: string
  author_id: number
  author_nickname: string | null
  author_comment_banned: boolean
  report_count: number
  reason_counts: Partial<Record<ReportReason, number>> & Record<string, number>
  last_reported_at: string
  hidden: boolean
}

/** 서버 쪽 응답(page 쿼리를 줄 때) — {items, total, page, page_size, pages}, 쪽 번호는 1부터 */
export interface PagedList<T> {
  items: T[]
  total: number
  page: number
  page_size: number
  pages: number
}

export interface ResolveResult {
  ok: boolean
  action: ResolveAction
}

// 차트 포함 글 점검(관리자 조회 전용) — GET /admin/blog/chart-posts. 본문은 내려오지 않는다
export interface ChartPostOut {
  id: number
  title: string
  board_id: number
  board_name: string | null
  created_at: string
  updated_at: string
  featured: boolean // 홈 추천(메인 노출)
  chart_count: number // alt="차트 스냅샷" 이미지 수
  other_inline_images: number // 그 외 data:image 내장 이미지 수
}

export interface AdminUserOut {
  id: number
  email: string | null
  nickname: string | null
  role: UserRole
  provider: string | null
  is_active: boolean
  comment_banned: boolean
  comment_banned_at: string | null
  /** 시세 열람 권한(A안 — 운영자 본인 확인용). 관리자는 이 값과 무관하게 항상 허용. 옛 서버 응답엔 없을 수 있다 */
  market_data_access?: boolean
  created_at: string
}

export interface AdminUserListOut {
  total: number
  page: number
  size: number
  items: AdminUserOut[]
}

import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { createComment, getBlog, listComments } from '../api/blog'
import CommentMenuModal from '../components/CommentMenuModal'
import { commentErrorMessage, commentMenu, commentView, errorParts } from '../lib/commentActions'
import { useBoardStore } from '../store/boards'
import { useAuthStore } from '../store/auth'
import { isNotFound } from '../lib/errorCode'
import { formatKstShort } from '../lib/format'
import LoginModal from '../components/LoginModal'
import Card from '../components/ui/Card'
import AdSlot from '../components/ads/AdSlot'
import { useAdConfig } from '../hooks/useAdConfig'
import Button from '../components/ui/Button'
import EmptyState from '../components/ui/EmptyState'
import Pagination from '../components/ui/Pagination'
import type { BlogOut, CommentOut, CommentPage } from '../types/api'
import { useDocumentTitle } from '../hooks/useDocumentTitle'

// 댓글 목록은 토큰 선택이지만 잘못된·만료 토큰이면 401 — 인터셉터가 로그아웃(저장 토큰 삭제)한 뒤 한 번만 익명으로 다시 받는다
// (글 본문과 Promise.all 로 묶여 있어 그대로 두면 글 화면 전체가 "불러오지 못했어요"가 된다)
// 한 쪽씩(오래된순) 받는다 — 범위 밖 page 는 서버가 마지막 쪽으로 맞춘다
const loadComments = (blogId: string, page: number): Promise<CommentPage> =>
  listComments(blogId, page).catch((err: unknown) => {
    if (axios.isAxiosError(err) && err.response?.status === 401) return listComments(blogId, page)
    throw err
  })

const NO_COMMENTS: CommentPage = { items: [], total: 0, page: 1, page_size: 20, pages: 1 }

export default function PostDetailPage() {
  // posts/:id 라우트 전용 → id 는 항상 존재(타입상 string | undefined). `!` 는 타입 표기용.
  const id = useParams().id!
  const boards = useBoardStore((s) => s.boards)
  const user = useAuthStore((s) => s.user)
  const [post, setPost] = useState<BlogOut | null>(null)
  useDocumentTitle(post?.title)
  // 지금 보고 있는 댓글 쪽(items·total·page·pages)
  const [meta, setMeta] = useState<CommentPage>(NO_COMMENTS)
  const comments = meta.items
  // 댓글 쪽 요청 번호 — 늦게 온 옛 쪽 응답이 지금 쪽을 덮지 않게
  const commentSeq = useRef(0)
  const commentsRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const [notFound, setNotFound] = useState(false) // 없는 글(404) — 오류가 아니라 안내
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [commentError, setCommentError] = useState('')
  const [loginOpen, setLoginOpen] = useState(false)
  const [menuFor, setMenuFor] = useState<CommentOut | null>(null) // ⋯ 메뉴를 연 댓글
  const ads = useAdConfig()

  useEffect(() => {
    setLoading(true)
    setNotFound(false)
    setError('')
    const seq = ++commentSeq.current
    Promise.all([getBlog(id), loadComments(id, 1)])
      .then(([p, c]) => {
        setPost(p)
        if (seq === commentSeq.current) setMeta(c)
      })
      .catch((err) => {
        if (isNotFound(err)) setNotFound(true)
        else setError('게시글을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
      })
      .finally(() => setLoading(false))
  }, [id])

  // 쪽 하나 받기 — 성공하면 그 쪽으로 바꾼다(서버가 맞춘 쪽 번호를 따른다). 실패는 호출한 쪽이 정한다
  const showPage = useCallback(
    (page: number): Promise<void> => {
      const seq = ++commentSeq.current
      return loadComments(id, page).then((c) => {
        if (seq === commentSeq.current) setMeta(c)
      })
    },
    [id],
  )

  // 신고·차단·삭제 뒤 지금 쪽 새로고침(서버가 신고·차단한 댓글을 빼고 준다. 쪽이 비면 마지막 쪽으로) — 실패는 조용히(기존 목록 유지)
  const reloadComments = useCallback(() => {
    showPage(meta.page).catch(() => {})
  }, [showPage, meta.page])

  const changePage = (page: number) => {
    showPage(page)
      .then(() => commentsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
      .catch(() => {})
  }

  // 로그인·로그아웃으로 사용자가 바뀌면 댓글을 다시 받는다(is_mine·차단 반영이 사용자마다 다름). 첫 렌더는 위 effect 가 받음.
  const userId = user?.id ?? null
  const prevUserId = useRef(userId)
  useEffect(() => {
    if (prevUserId.current === userId) return
    prevUserId.current = userId
    reloadComments()
  }, [userId, reloadComments])

  const submitComment = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const text = content.trim()
    if (!text) return
    setSubmitting(true)
    setCommentError('')
    try {
      const created = await createComment(id, text)
      setContent('')
      // 오래된순이라 새 댓글은 마지막 쪽 끝 — 마지막 쪽(넘치면 서버가 맞춤)으로 옮겨 보여 준다. 못 받으면 지금 쪽 끝에 붙인다
      await showPage(meta.pages + 1).catch(() => {
        // 방금 내가 쓴 댓글
        setMeta((m) => ({ ...m, items: [...m.items, { ...created, is_mine: true }], total: m.total + 1 }))
      })
    } catch (err) {
      // 403 은 코드별(COMMENT_BANNED·TERMS_REQUIRED), 코드 없으면 기존 "댓글을 받지 않아요"
      const { status, body } = errorParts(err)
      setCommentError(commentErrorMessage('submit', status, body))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <p className="py-10 text-center text-ink-muted">불러오는 중…</p>
  if (notFound)
    return (
      <EmptyState
        emoji="📭"
        title="글을 찾을 수 없어요"
        description="삭제됐거나 주소가 바뀐 글이에요."
        action={<Button onClick={() => navigate('/community')}>블로그로</Button>}
      />
    )
  if (!post) return <p className="py-10 text-center text-danger">{error}</p>

  const board = boards.find((b) => b.id === post.board_id)
  const commentsEnabled = board?.comments_enabled ?? true
  // 열린 ⋯ 메뉴의 항목(로그아웃되면 'login' 이 돼 모달이 닫힌다)
  const openMenu = menuFor ? commentMenu(menuFor, Boolean(user)) : null

  return (
    <div>
      <Link to={board ? `/boards/${board.id}` : '/'} className="text-sm text-ink-muted hover:text-brand-strong">
        ← 목록으로
      </Link>

      <Card as="article" className="mt-3 sm:p-6">
        {board && (
          <span className="mb-2 inline-block rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand-strong">
            {board.name}
          </span>
        )}
        <h1 className="mb-2 text-2xl font-bold text-ink">{post.title}</h1>
        <p className="mb-6 text-sm text-ink-muted">
          {formatKstShort(post.created_at)} · 조회 {post.view_count}
        </p>
        <div
          className="post-content text-ink"
          dangerouslySetInnerHTML={{ __html: post.content }}
        />
      </Card>

      {/* 광고 자리(WEB_POST_DETAIL_BOTTOM) — 본문이 끝나고 댓글로 넘어가기 전 */}
      <AdSlot config={ads} slotKey="WEB_POST_DETAIL_BOTTOM" className="mt-6 min-h-[100px]" />

      <div ref={commentsRef} className="scroll-mt-4" />
      <Card as="section" className="mt-6 sm:p-6">
        <h2 className="mb-4 text-lg font-extrabold text-ink">
          댓글 <span className="text-brand-strong">{meta.total}</span>
        </h2>

        <ul className="space-y-3">
          {comments.length === 0 ? (
            <li className="py-4 text-center text-sm text-ink-muted">아직 댓글이 없어요.</li>
          ) : (
            comments.map((c) => {
              const view = commentView(c, '익명')
              if (view.hidden) {
                return (
                  <li key={c.id} className="rounded-field bg-canvas px-4 py-3 text-sm text-ink-muted">
                    {view.text}
                  </li>
                )
              }
              const menu = commentMenu(c, Boolean(user))
              return (
                <li key={c.id} className="rounded-field bg-canvas px-4 py-3">
                  <div className="flex items-start gap-2">
                    <p className="min-w-0 flex-1 text-sm font-medium text-ink">
                      {view.author}
                      <span className="ml-2 text-xs font-normal text-ink-muted">
                        {formatKstShort(c.created_at)}
                      </span>
                    </p>
                    {menu.kind !== 'none' && (
                      <button
                        type="button"
                        onClick={() => (menu.kind === 'login' ? setLoginOpen(true) : setMenuFor(c))}
                        aria-label="댓글 메뉴"
                        aria-haspopup="dialog"
                        className="-my-2 -mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-fill hover:text-ink"
                      >
                        <span aria-hidden className="text-base font-bold leading-none">⋯</span>
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-ink">{view.text}</p>
                </li>
              )
            })
          )}
        </ul>
        <Pagination page={meta.page} pages={meta.pages} total={meta.total} onChange={changePage} showTotal={false} />

        {/* 댓글 작성 영역 */}
        {!commentsEnabled ? (
          <p className="mt-5 rounded-field bg-canvas px-4 py-3 text-center text-sm text-ink-muted">
            이 게시판은 댓글을 받지 않아요.
          </p>
        ) : user ? (
          <form onSubmit={submitComment} className="mt-5">
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder={`${user.nickname} 님, 댓글을 남겨 주세요`}
              className="w-full rounded-field border border-line bg-fill px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
            {commentError && <p className="mt-1 text-sm text-danger">{commentError}</p>}
            <div className="mt-2 flex justify-end">
              <Button
                type="submit"
                disabled={submitting || !content.trim()}
                loading={submitting}
                loadingText="등록 중…"
              >
                댓글 등록
              </Button>
            </div>
          </form>
        ) : (
          <button
            onClick={() => setLoginOpen(true)}
            className="mt-5 w-full rounded-field bg-canvas px-4 py-3 text-center text-sm text-brand-strong hover:brightness-95"
          >
            로그인하고 댓글 작성하기
          </button>
        )}
      </Card>

      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
      {menuFor && openMenu?.kind === 'actions' && (
        <CommentMenuModal
          comment={menuFor}
          actions={openMenu.actions}
          onClose={() => setMenuFor(null)}
          onChanged={reloadComments}
        />
      )}
    </div>
  )
}

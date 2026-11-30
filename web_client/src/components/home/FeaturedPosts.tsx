import { type ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listBlogs } from '../../api/blog'
import { withErrorCode } from '../../lib/errorCode'
import type { BlogListOut } from '../../types/api'
import Section from '../ui/Section'
import { Skeleton } from '../ui/Skeleton'

// 추천 글(관리자가 고른 글, featured_at 최신순) — 홈 아래쪽. 앱 홈 탭과 같은 데이터.
const toPreview = (html: string, n = 100) => {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return text.length > n ? text.slice(0, n) + '…' : text
}

// more=false: 커뮤니티 안 옆 칸처럼 '커뮤니티 ›' 링크가 제자리를 가리킬 때 숨긴다.
// title·moreLabel: 홈은 '📌 추천 블로그 글'·'블로그 전체 보기 ›'(기본값은 기존 문구 — 커뮤니티 옆 칸 등 그대로)
export default function FeaturedPosts({
  limit,
  more = true,
  title = '추천 글',
  moreLabel = '커뮤니티 ›',
  framed = false,
}: {
  limit: number
  more?: boolean
  title?: ReactNode
  moreLabel?: string
  /** 홈 전용 — 흰 영역(Section) 안에 글을 구분선 목록으로. 기본(false)은 지금처럼 글마다 카드(커뮤니티 옆 칸) */
  framed?: boolean
}) {
  const [items, setItems] = useState<BlogListOut['items']>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    listBlogs({ featured: true, size: limit })
      .then((res) => setItems(res.items))
      .catch((err) => setError(withErrorCode('추천 글을 불러오지 못했어요.', err)))
      .finally(() => setLoading(false))
  }, [limit])

  const list = (
    <>
      {error && <p className="rounded-field bg-danger-soft px-4 py-2 text-sm text-danger">{error}</p>}
      {loading ? (
        <div aria-busy="true" className="space-y-2">
          <p role="status" className="sr-only">추천 글을 불러오고 있어요</p>
          {Array.from({ length: limit }, (_, i) => <Skeleton key={i} className={framed ? 'h-[88px] rounded-field' : 'h-[124px] rounded-card'} />)}
        </div>
      ) : items.length === 0 && !error ? (
        <p className="py-6 text-center text-sm text-ink-muted">아직 추천 글이 없어요.</p>
      ) : (
        <ul className={framed ? 'divide-y divide-line' : 'space-y-2'}>
          {items.map((p) => (
            <li key={p.id}>
              <Link to={`/posts/${p.id}`} className={framed ? '-mx-2 block rounded-field px-2 py-3 transition hover:bg-canvas' : 'block rounded-card bg-surface p-4 transition hover:bg-line'}>
                <h3 className="text-balance font-semibold text-ink">{p.title}</h3>
                <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{toPreview(p.content)}</p>
                <p className="mt-2 text-xs text-ink-muted">
                  {new Date(p.created_at).toLocaleDateString('ko-KR')} · 조회 {p.view_count}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
  if (framed) {
    return (
      <Section title={title} more={more ? { to: '/community', label: moreLabel } : undefined}>
        {list}
      </Section>
    )
  }
  return (
    <section aria-labelledby="featured-title">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="featured-title" className="text-lg font-bold text-ink">{title}</h2>
        {more && (
          <Link to="/community" className="-my-2 inline-flex min-h-11 items-center text-sm font-medium text-brand-strong">
            {moreLabel}
          </Link>
        )}
      </div>
      {list}
    </section>
  )
}

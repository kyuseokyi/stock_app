// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
// web_client/src/components/ui/Card.tsx 복사본 — 원본과 같이 고칠 것
import type { ElementType, HTMLAttributes } from 'react'

interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType
  /** 안쪽 여백 — md 16px(기본) · sm 12px(지수 카드처럼 촘촘한 격자) · none(행이 꽉 차는 목록) */
  padding?: 'md' | 'sm' | 'none'
}

const PADDING = { md: 'p-4', sm: 'p-3', none: '' } as const

// 토스 스타일 카드: surface(흰색) 채움, 큰 라운드. 블루 배너(코치·퀴즈)만 bg-sky-soft 전달.
// as로 렌더 태그를 바꿔 시맨틱 보존(예: as="article" / as="section").
export default function Card({ as: Tag = 'div', padding = 'md', className = '', children, ...props }: CardProps) {
  // className에 bg-* 가 있으면 기본 surface를 빼서 색 충돌(CSS 순서 의존)을 막는다.
  const bg = /(^|\s)bg-/.test(className) ? '' : 'bg-surface'
  return (
    <Tag className={`rounded-card ${bg} ${PADDING[padding]} ${className}`} {...props}>
      {children}
    </Tag>
  )
}

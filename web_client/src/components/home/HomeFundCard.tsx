import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useFundFigures } from '../../hooks/useFundFigures'
import type { FundEntry } from '../../lib/fundCore'
import { FUND_LOGIN_DESCRIPTION, FUNDS_PATH } from '../../lib/fundGate'
import { loadFunds } from '../../lib/fundStore'
import { homeFundCardState } from '../../lib/homeSections'
import { useAuthStore } from '../../store/auth'
import { openLogin } from '../../store/loginPrompt'
import Button from '../ui/Button'
import { FundRow, FundTotal } from '../fund/FundRow'
import Section from '../ui/Section'

// 홈 최상단 '내 펀드' 영역 — 비로그인(로그인 안내) / 로그인 + 펀드 없음(등록 안내) / 펀드 있음(펀드명·기준일 한 줄 + 오른쪽 누적수익율·평가금).
// 펀드 목록은 서버가 아니라 이 브라우저(로그인 계정별)에 있다 — 내 펀드 화면과 같은 lib/fundStore·fundCore 로 읽는다.
// key={uid}: 계정이 바뀌면 목록을 새로 읽는다(이전 계정 펀드가 남지 않게).
export default function HomeFundCard() {
  const uid = useAuthStore((s) => s.user?.id ?? null)
  return <HomeFundCardBody key={uid ?? 'guest'} uid={uid} />
}

const NO_FUNDS: FundEntry[] = []

const linkBtn =
  'inline-flex h-11 items-center justify-center rounded-btn bg-brand px-4 text-sm font-semibold text-white transition hover:brightness-95'

function HomeFundCardBody({ uid }: { uid: number | null }) {
  const [funds] = useState(() => loadFunds(uid))
  const state = homeFundCardState(uid, funds)
  // 등록된 펀드 전부를 넘긴다(합계 조건) — 손님·빈 목록이면 읽지 않는다
  const { lines, figures, total, running } = useFundFigures(state.kind === 'funds' ? funds : NO_FUNDS)

  return (
    <Section
      title="내 펀드"
      status={running && state.kind === 'funds' ? '확인 중…' : undefined}
      more={
        state.kind === 'funds'
          ? { to: FUNDS_PATH, label: state.more > 0 ? `전체 ${state.funds.length + state.more}개 보기 ›` : '전체 보기 ›' }
          : undefined
      }
    >
      {state.kind === 'guest' && (
        <div className="pb-1">
          <p className="font-bold text-ink">
            <span aria-hidden>🔒 </span>내 펀드 수익률 확인하기
          </p>
          <p className="mt-1 text-sm text-ink-muted">로그인하면 내 펀드 수익률과 운용 리포트를 한눈에 볼 수 있어요.</p>
          <Button
            className="mt-4"
            onClick={() => openLogin({ description: FUND_LOGIN_DESCRIPTION, returnTo: FUNDS_PATH })}
          >
            로그인하고 내 펀드 보기 ›
          </Button>
        </div>
      )}

      {state.kind === 'empty' && (
        <div className="pb-1">
          <p className="font-bold text-ink">
            <span aria-hidden>💰 </span>등록된 펀드가 아직 없어요
          </p>
          <p className="mt-1 text-sm text-ink-muted">내 펀드를 등록하고 수익률 리포트를 받아보세요.</p>
          <Link to={FUNDS_PATH} className={`mt-4 ${linkBtn}`}>
            + 내 펀드 등록하기 ›
          </Link>
        </div>
      )}

      {state.kind === 'funds' && <FundTotal total={total} />}

      {state.kind === 'funds' && (
        <ul>
          {state.funds.map((f) => (
            <li key={f.id}>
              <FundRow fund={f} to={`${FUNDS_PATH}/${f.id}`} line={lines[f.id]} fig={figures[f.id]} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

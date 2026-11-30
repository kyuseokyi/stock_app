import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { displayName, fundStatusLine, readValidCache, useAutoRefreshStatus, type ViewCell } from '../../lib/fundCore'
import { fundRefresher } from '../../lib/fundAutoRefresh'
import { FUND_LOGIN_DESCRIPTION, FUNDS_PATH } from '../../lib/fundGate'
import { loadFunds, localCache } from '../../lib/fundStore'
import { homeFundCardState, homeFundFigures, homeFundTotal } from '../../lib/homeSections'
import { useAuthStore } from '../../store/auth'
import { openLogin } from '../../store/loginPrompt'
import Button from '../ui/Button'
import ListRow, { InitialBadge } from '../ui/ListRow'
import Section from '../ui/Section'

// 홈 최상단 '내 펀드' 영역 — 비로그인(로그인 안내) / 로그인 + 펀드 없음(등록 안내) / 펀드 있음(펀드명·기준일 한 줄 + 오른쪽 누적수익율·평가금).
// 펀드 목록은 서버가 아니라 이 브라우저(로그인 계정별)에 있다 — 내 펀드 화면과 같은 lib/fundStore·fundCore 로 읽는다.
// key={uid}: 계정이 바뀌면 목록을 새로 읽는다(이전 계정 펀드가 남지 않게).
export default function HomeFundCard() {
  const uid = useAuthStore((s) => s.user?.id ?? null)
  return <HomeFundCardBody key={uid ?? 'guest'} uid={uid} />
}

// 수익률 색 — 내 펀드 상세(FundReportView)와 같은 규칙
const TONE: Record<ViewCell['tone'], string> = { up: 'text-up', down: 'text-down', zero: 'text-ink-muted', '': '' }

const linkBtn =
  'inline-flex h-11 items-center justify-center rounded-btn bg-brand px-4 text-sm font-semibold text-white transition hover:brightness-95'

function HomeFundCardBody({ uid }: { uid: number | null }) {
  const [funds] = useState(() => loadFunds(uid))
  const state = homeFundCardState(uid, funds)
  const status = useAutoRefreshStatus(fundRefresher)
  const [lines, setLines] = useState<Record<string, string>>({})
  const [figures, setFigures] = useState<Record<string, ReturnType<typeof homeFundFigures>>>({})
  const [total, setTotal] = useState<ReturnType<typeof homeFundTotal>>(null)

  // 한 줄(기준일·확인 시각)·오른쪽 값·합계 — 자동 갱신이 끝날 때마다 캐시를 다시 읽는다(내 펀드 목록과 같은 방식).
  // 합계는 조건(모두 현재평가금·같은 기준일·값이 다 있음)이 맞을 때만(homeFundTotal)
  useEffect(() => {
    const s = homeFundCardState(uid, funds)
    if (s.kind !== 'funds') return
    // 합계는 등록된 펀드 전부가 필요하다(보이는 3개만이 아니라) — 목록은 최대 10개
    const all = funds
    let alive = true
    const now = Date.now()
    // 같은 캐시 항목에서 기준일 줄과 오른쪽 값(수익률·평가금)을 함께 꺼낸다
    void Promise.all(
      all.map(async (f) => {
        const entry = await readValidCache(localCache, f.id)
        return [f.id, fundStatusLine(entry, now), homeFundFigures(entry?.report ?? null)] as const
      }),
    ).then((rows) => {
      if (!alive) return
      setLines(Object.fromEntries(rows.map(([id, line]) => [id, line])))
      setFigures(Object.fromEntries(rows.map(([id, , fig]) => [id, fig])))
      setTotal(homeFundTotal(rows.map(([, , fig]) => fig)))
    })
    return () => {
      alive = false
    }
  }, [uid, funds, status.version])

  return (
    <Section
      title="내 펀드"
      status={status.running && state.kind === 'funds' ? '확인 중…' : undefined}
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

      {state.kind === 'funds' && total && (
        <div className="mb-2">
          <p className="text-[30px] font-extrabold leading-tight tracking-tight text-ink tabular-nums">
            {total.text}
            <span className="ml-0.5 text-xl font-bold">{total.unit}</span>
          </p>
          <p className="mt-0.5 text-xs text-ink-muted">펀드 {total.count}개 평가금 합계 · 기준일 {total.evalDate}</p>
        </div>
      )}

      {state.kind === 'funds' && (
        <ul>
          {state.funds.map((f) => {
            const fig = figures[f.id]
            return (
              <li key={f.id}>
                <ListRow
                  to={`${FUNDS_PATH}/${f.id}`}
                  left={<InitialBadge name={displayName(f)} />}
                  title={displayName(f)}
                  sub={lines[f.id] || '리포트를 열어 최신 수익률을 확인해 보세요'}
                  right={fig?.returnPct && <span className={TONE[fig.returnPct.tone]}>{fig.returnPct.text}{fig.returnPct.unit}</span>}
                  rightSub={fig?.value && `${fig.value.text}${fig.value.unit}`}
                />
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

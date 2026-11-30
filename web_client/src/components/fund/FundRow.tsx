import ListRow, { InitialBadge } from '../ui/ListRow'
import { displayName, type FundEntry, type ViewCell } from '../../lib/fundCore'
import type { HomeFundFigures, homeFundTotal } from '../../lib/homeSections'

// 수익률 색 — 내 펀드 상세(FundReportView)와 같은 규칙
const TONE: Record<ViewCell['tone'], string> = { up: 'text-up', down: 'text-down', zero: 'text-ink-muted', '': '' }

/** 펀드 한 줄 — 머리글자 원·이름·기준일 줄 + 오른쪽 누적수익율(색)·평가금. 홈·내 펀드 목록 공용 */
export function FundRow({ fund, to, line, fig }: { fund: FundEntry; to: string; line?: string; fig?: HomeFundFigures | null }) {
  const name = displayName(fund)
  return (
    <ListRow
      to={to}
      left={<InitialBadge name={name} />}
      title={name}
      sub={line || '리포트를 열어 최신 수익률을 확인해 보세요'}
      right={fig?.returnPct && <span className={TONE[fig.returnPct.tone]}>{fig.returnPct.text}{fig.returnPct.unit}</span>}
      rightSub={fig?.value && `${fig.value.text}${fig.value.unit}`}
    />
  )
}

/** 여러 펀드 평가금 합계(조건이 맞을 때만 — homeFundTotal 이 null 이면 그리지 않는다) */
export function FundTotal({ total }: { total: ReturnType<typeof homeFundTotal> }) {
  if (!total) return null
  return (
    <div className="mb-2">
      <p className="text-[30px] font-extrabold leading-tight tracking-tight text-ink tabular-nums">
        {total.text}
        <span className="ml-0.5 text-xl font-bold">{total.unit}</span>
      </p>
      <p className="mt-0.5 text-xs text-ink-muted">펀드 {total.count}개 평가금 합계 · 기준일 {total.evalDate}</p>
    </div>
  )
}

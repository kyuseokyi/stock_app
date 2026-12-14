// 히스토리 화면 모델 — 기간 필터·차트 좌표·표시 포맷(B안 규칙, formatValue)을 여기서 끝내고 페이지는 그리기만.
// 기간은 마지막 기록 날짜 기준 문자열 비교(Date.now 에 기대지 않아 결정적).
// web_client/src/lib/fundCore 에 같은 파일이 있다 — scripts/check-fund-core-sync.sh
import type { DisclosureRates } from './disclosure';
import { fillGaps, type FilledRow } from './gap-fill';
import { own, type FundHistory, type HistoryPoint } from './history';
import { monthLedger, yearSummary, type FlowEvent, type MonthRow } from './month-ledger';
import { formatValue, type ViewCell } from './view';

export type HistoryRange = '1m' | '3m' | 'all';
// gapFrom: 바로 이전 기록이 '직전 평일'보다 앞이면 그 날짜(M.D) — 그 사이가 빠졌다는 표시(공휴일은 모름)
// kind: real 실제 기록 · exact 하루짜리 빈 날(리포트로 계산한 정확한 값) · est 공시 비율로 나눈 추정 · sum 나눌 수 없는 구간 합계(date 는 'M.D~M.D', label '3일 합계')
// flow: 이 기록까지 들어온 입출금(순액), flowNote: 날짜를 모르면 'M.D~M.D 사이'
export type RowKind = 'real' | 'exact' | 'est' | 'sum';
export type HistoryRowView = {
  date: string;
  value: ViewCell;
  day: ViewCell;
  month: ViewCell;
  gapFrom: string | null;
  kind: RowKind;
  label: string;
  flow: ViewCell | null;
  flowLabel: '' | '입금' | '출금'; // 그날 입출금 상태(순액 부호) — 없으면 ''
  flowNote: string;
  valueNote: string; // 채운 날 평가금을 비운 이유(사이 입출금·달 바뀜으로 입금일을 모름). 그 밖엔 ''
};
/** 채운 날 평가금은 두 기록 사이 입출금이 없을 때만 계산된다(gap-fill 3-5) — 비면 이유를 보여 준다 */
export const VALUE_NOTE_NO_FLOW_DATE = '입출금일 몰라 평가금 생략';
/** rates: 공시 일일수익률(빈 날 채우기), startDate: 계좌 초기화/시작일. 없으면 실제 기록만(예전과 같음) */
export type HistoryOptions = { rates?: DisclosureRates; startDate?: string; month?: string }; // month: 'YYYY-MM' 이면 그 달만(기간 무시)
// 당일 손익금 막대 차트 — 누적 평가금은 입금·복리로 늘 우상향이라 흐름이 안 보인다.
// 좌표는 0..1(1=위). x = 막대 가운데, from = 0원 기준선, to = 값. width = 칸 너비 대비 막대 비율.
export type HistoryBar = { x: number; from: number; to: number; tone: 'up' | 'down' | 'zero'; filled: boolean }; // filled = 계산·추정한 날(테두리만)
export type HistoryChartView = { bars: HistoryBar[]; zero: number; width: number; min: ViewCell; max: ViewCell; start: string; end: string };
export type HistoryView = {
  accounts: string[];
  account: string;
  range: HistoryRange;
  chart: HistoryChartView | null; // 고른 기간의 당일 손익 기록이 CHART_MIN 건 미만이면 null
  chartNeed: number; // 차트까지 더 쌓여야 할 기록 수(계좌 전체 기준, 0 = 기다릴 필요 없음)
  rows: HistoryRowView[]; // 최신이 위
  current: { value: ViewCell; date: string } | null; // 목록 위 '현재 평가금' — 계좌의 마지막 실제 기록(기간 무관)
  total: number; // 선택 계좌의 전체 기록 수(기간 무관)
  filled: boolean; // 계산·추정·합계 줄이 하나라도 있으면 안내를 보여준다
};

/** 처음 등록한 펀드는 며칠치만 있어 막대가 몇 개뿐이면 의미가 없다 — 거래일 한 주(5건)부터 그린다 */
export const CHART_MIN = 5;
const BAR_WIDTH = 0.6;

const RANGE_DAYS: Record<HistoryRange, number | null> = { '1m': 31, '3m': 92, all: null };
const DAY_MS = 86_400_000;

const dot = (iso: string) => iso.replace(/-/g, '.');
const cell = (label: string, n: number | null): ViewCell =>
  n === null ? { text: '—', unit: '', tone: '', raw: '' } : formatValue(label, String(n));

/** 'YYYY-MM-DD' 에서 days 일 전 날짜(UTC 성분끼리 계산 — 시간대 영향 없음) */
function daysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - days * DAY_MS).toISOString().slice(0, 10);
}

/** UTC 기준 요일로 토·일 판단 */
function isWeekend(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 || w === 6;
}

/** 직전 평일(토·일 건너뜀) */
function prevWeekday(iso: string): string {
  let d = daysBefore(iso, 1);
  while (isWeekend(d)) d = daysBefore(d, 1);
  return d;
}

/** 'YYYY-MM-DD' → 'M.D' */
function md(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(m)}.${Number(d)}`;
}

type Bar = { v: number; filled: boolean };

/** 값 목록 → 막대(가로 = 순번, 빠진 칸 없이 붙인다). 0원 기준선이 늘 보이게 범위에 0 포함 */
function barsOf(vals: Bar[], label: string, start: string, end: string): HistoryChartView {
  const values = vals.map((b) => b.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  const span = hi - lo;
  const y = (n: number) => (span === 0 ? 0.5 : (n - lo) / span);
  const zero = y(0);
  const n = vals.length;
  return {
    bars: vals.map((b, i) => ({
      x: (i + 0.5) / n,
      from: zero,
      to: y(b.v),
      tone: b.v > 0 ? 'up' : b.v < 0 ? 'down' : 'zero',
      filled: b.filled,
    })),
    zero,
    width: BAR_WIDTH,
    min: cell(label, min),
    max: cell(label, max),
    start,
    end,
  };
}

type DayRow = Exclude<FilledRow, { kind: 'sum' }> & { day: number };
const isDayRow = (r: FilledRow): r is DayRow => r.kind !== 'sum' && r.day !== null;

/** 당일 손익 막대 — 실제 기록이 CHART_MIN 건 미만이면 null(채운 날은 세지 않는다), 합계 줄은 막대 없음 */
function chartOf(rows: FilledRow[]): HistoryChartView | null {
  const ds = rows.filter(isDayRow);
  if (ds.filter((r) => r.kind === 'real').length < CHART_MIN) return null;
  return barsOf(
    ds.map((r) => ({ v: r.day, filled: r.kind !== 'real' })),
    '당일 손익금',
    dot(ds[0].date),
    dot(ds[ds.length - 1].date),
  );
}

const keyDate = (r: FilledRow) => (r.kind === 'sum' ? r.to : r.date);
const flowCell = (n: number) => formatValue('입출금', String(n));
const flowNote = (f: FlowEvent) => (f.from === f.to ? '' : `${md(f.from)}~${md(f.to)} 사이`);

/** 실제 기록 날짜 → 그 기록까지 들어온 입출금(월 장부 계산과 같은 규칙) */
function flowsByDate(all: HistoryPoint[], rates: DisclosureRates): Map<string, FlowEvent> {
  const out = new Map<string, FlowEvent>();
  if (!all.length) return out;
  const dates = new Set(all.map((p) => p.date));
  for (const m of monthLedger(all, rates, all[all.length - 1].date))
    for (const f of m.flows) if (dates.has(f.to) && !out.has(f.to)) out.set(f.to, f); // 월말 남은 차이는 기록 줄에 붙이지 않는다
  return out;
}

/** 마지막 실제 기록 중 평가금이 있는 것 — 목록 위 '현재 평가금' */
function currentOf(all: HistoryPoint[]): HistoryView['current'] {
  const p = [...all].reverse().find((x) => typeof x.value === 'number');
  return p ? { value: cell('현재평가금', p.value), date: dot(p.date) } : null;
}

export function toHistoryView(h: FundHistory, account: string, range: HistoryRange, opts: HistoryOptions = {}): HistoryView {
  const accounts = Object.keys(h.accounts);
  const name = accounts.includes(account) ? account : (accounts[0] ?? '');
  const all = own(h.accounts, name) ?? [];
  const filled: FilledRow[] = opts.rates ? fillGaps(all, opts.rates, opts.startDate) : all.map((p) => ({ ...p, kind: 'real' }));
  const days = RANGE_DAYS[range];
  const from = days === null || all.length === 0 ? '' : daysBefore(all[all.length - 1].date, days);
  const last = all.length ? all[all.length - 1].date : '';
  const start = from && from <= last ? filled.findIndex((r) => keyDate(r) >= from) : 0; // 가린 날짜로 from 이 넘치면 필터 안 함
  const shown = opts.month ? filled.filter((r) => keyDate(r).startsWith(`${opts.month}-`)) : filled.slice(Math.max(0, start));
  const offset = opts.month ? filled.findIndex((r) => keyDate(r).startsWith(`${opts.month}-`)) : Math.max(0, start);
  const flows = flowsByDate(all, opts.rates ?? {});
  return {
    accounts,
    account: name,
    range,
    chart: chartOf(shown),
    chartNeed: Math.max(0, CHART_MIN - all.filter((p) => p.day !== null).length),
    rows: shown
      .map((r, i): HistoryRowView => {
        const prev = filled[offset + i - 1];
        if (r.kind === 'sum') {
          return {
            date: `${dot(r.from)}~${md(r.to)}`,
            value: cell('', null),
            day: cell('당일 손익금', r.total),
            month: cell('', null),
            gapFrom: null,
            kind: 'sum',
            label: `${r.days}일 합계`,
            flow: null,
            flowLabel: '',
            flowNote: '',
            valueNote: '',
          };
        }
        const f = r.kind === 'real' ? flows.get(r.date) : undefined;
        return {
          date: dot(r.date),
          value: cell('현재평가금', r.value),
          day: cell('당일 손익금', r.day),
          month: cell('월 손익금', r.month),
          gapFrom: r.kind === 'real' && prev && keyDate(prev) < prevWeekday(r.date) ? md(keyDate(prev)) : null,
          kind: r.kind,
          label: '',
          flow: f ? flowCell(f.amount) : null,
          flowLabel: !f || f.amount === 0 ? '' : f.amount > 0 ? '입금' : '출금',
          flowNote: f ? flowNote(f) : '',
          valueNote: r.kind !== 'real' && r.value === null ? VALUE_NOTE_NO_FLOW_DATE : '',
        };
      })
      .reverse(),
    total: all.length,
    current: currentOf(all),
    filled: shown.some((r) => r.kind !== 'real'),
  };
}


// ── 월별 탭(월 수익금 장부) — docs/superpowers/specs/2026-12-08-fund-history-stats-design.md 5절 ──

/** status: '진행 중' · '월말 N일 기록 없음' · '월말 기록 없음' · ''(그 달 확정). mtd: 이번 달만 — 지난달 같은 날짜까지보다 */
export type MonthRowView = {
  key: string; // 'YYYY-MM' — 누르면 그 달 일별로
  label: string; // '2026.12'
  pnl: ViewCell;
  rate: ViewCell;
  flow: ViewCell | null; // 순입금(0 이면 null)
  flowNote: string; // '12.01' · '11.06~11.17 사이' 등을 ' · ' 로 이음
  status: string;
  current: boolean;
  mtd: { diff: ViewCell; est: boolean } | null;
};
export type YearCardView = {
  year: string;
  pnl: ViewCell; // 올해 번 돈
  rate: ViewCell; // 월 수익률을 곱해 이은 연 수익률
  rateLabel: string; // '수익률' 또는 '수익률(11~12월)'
  flow: ViewCell; // 올해 넣은 돈(순입금)
  growth: ViewCell; // 평가금 증가 = 넣은 돈 + 번 돈
  best: { label: string; pnl: ViewCell } | null;
  worst: { label: string; pnl: ViewCell } | null;
  totalIn: ViewCell | null; // 리포트 입출금 총계(계좌 시작일부터 넣은 돈−뺀 돈) — 최신 기록에 있을 때만
};
export type MonthView = {
  accounts: string[];
  account: string;
  years: string[]; // 최신 연도가 앞
  year: string;
  card: YearCardView | null;
  chart: HistoryChartView | null; // 달 막대 — 2달 이상일 때
  rows: MonthRowView[]; // 최신 달이 위
  total: number; // 선택 계좌의 전체 기록 수
};

const MONTH_CHART_MIN = 2;
const ymDot = (m: string) => m.replace('-', '.');
const rateCell = (r: number | null) => (r === null ? cell('', null) : formatValue('수익율', `${(r * 100).toFixed(4)}%`));
const dom = (iso: string) => Number(iso.slice(8, 10));
const monthNo = (m: string) => Number(m.slice(5));
const spanLabel = ([a, b]: [string, string]) => (a === b ? `${monthNo(a)}월` : `${monthNo(a)}~${monthNo(b)}월`);
const MTD_MAX_GAP = 4; // 지난달 비교 줄이 비교일보다 이만큼(달력 일) 넘게 앞이면 비교하지 않는다(주말·연휴 정도만 허용)

function statusOf(m: MonthRow): string {
  if (m.current) return '진행 중';
  if (m.tail.kind === 'missing') return `월말 ${m.tail.days}일 기록 없음`;
  if (m.tail.kind === 'unknown') return '월말 기록 없음';
  return '';
}

/** 이번 달 수익금 − 지난달 같은 날짜까지의 월 손익(빈 날 채운 값 포함). 지난달 그 날짜까지 값이 없으면 null */
function mtdOf(cur: MonthRow, filled: FilledRow[]): MonthRowView['mtd'] {
  if (!cur.current || cur.pnl === null) return null;
  const [y, mo] = cur.ym.split('-').map(Number);
  const prev = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
  const day = dom(cur.lastDate);
  const hit = filled.filter((r): r is DayRow => isDayRow(r) && r.date.startsWith(prev) && dom(r.date) <= day && r.month !== null).pop();
  if (!hit || day - dom(hit.date) > MTD_MAX_GAP) return null;
  return { diff: cell('월 손익금', cur.pnl - (hit.month as number)), est: hit.kind === 'est' };
}

export function toMonthView(
  h: FundHistory,
  account: string,
  year: string | null,
  opts: HistoryOptions & { today: string },
): MonthView {
  const accounts = Object.keys(h.accounts);
  const name = accounts.includes(account) ? account : (accounts[0] ?? '');
  const all = own(h.accounts, name) ?? [];
  const ledger = monthLedger(all, opts.rates ?? {}, opts.today);
  const years = [...new Set(ledger.map((m) => m.ym.slice(0, 4)))];
  const y = year && years.includes(year) ? year : (years[0] ?? opts.today.slice(0, 4));
  const ms = ledger.filter((m) => m.ym.startsWith(`${y}-`));
  const filled = opts.rates ? fillGaps(all, opts.rates, opts.startDate) : all.map((p): FilledRow => ({ ...p, kind: 'real' }));
  const sum = yearSummary(ledger, y);
  const latestTotal = [...all].reverse().find((p) => typeof p.flowTotal === 'number')?.flowTotal;
  const withPnl = [...ms].reverse().filter((m) => m.pnl !== null);
  return {
    accounts,
    account: name,
    years,
    year: y,
    card: ms.length
      ? {
          year: y,
          pnl: cell('손익금', sum.pnl),
          rate: rateCell(sum.rate),
          rateLabel: sum.rateSpan ? `수익률(${spanLabel(sum.rateSpan)})` : '수익률',
          flow: flowCell(sum.flowNet),
          growth: cell('손익금', sum.pnl + sum.flowNet),
          best: sum.best ? { label: `${Number(sum.best.ym.slice(5))}월`, pnl: cell('손익금', sum.best.pnl) } : null,
          worst: sum.worst ? { label: `${Number(sum.worst.ym.slice(5))}월`, pnl: cell('손익금', sum.worst.pnl) } : null,
          totalIn: typeof latestTotal === 'number' ? formatValue('입출금 총계', String(latestTotal)) : null,
        }
      : null,
    chart:
      withPnl.length >= MONTH_CHART_MIN
        ? barsOf(
            withPnl.map((m) => ({ v: m.pnl as number, filled: m.current })),
            '손익금',
            ymDot(withPnl[0].ym),
            ymDot(withPnl[withPnl.length - 1].ym),
          )
        : null,
    rows: ms.map((m) => ({
      key: m.ym,
      label: ymDot(m.ym),
      pnl: cell('손익금', m.pnl),
      rate: rateCell(m.rate),
      flow: m.flowNet ? flowCell(m.flowNet) : null,
      flowNote: m.flows.map((f) => (f.from === f.to ? md(f.to) : `${md(f.from)}~${md(f.to)} 사이`)).join(' · '),
      status: statusOf(m),
      current: m.current,
      mtd: mtdOf(m, filled),
    })),
    total: all.length,
  };
}

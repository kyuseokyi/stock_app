// 월 수익금 장부 — 순수 함수(docs/superpowers/specs/2026-12-08-fund-history-stats-design.md 3·4절).
// 저장하지 않는다: 재료(월 손익금·월간 입출금 총계·입출금 총계·전월말 평가금)가 날짜별 기록에 이미 저장·백업되므로
// 화면을 그릴 때마다 계산한다. 평가금 증가분은 수익이 아니다(입금 섞임) — 수익은 리포트 손익금으로만 센다.
// web_client/src/lib/fundCore 에 같은 파일이 있다 — scripts/check-fund-core-sync.sh
import type { DisclosureRates } from './disclosure';
import type { HistoryPoint } from './history';

/** 입출금 한 건(순액). from === to 면 날짜 확정, 아니면 그 구간 어딘가. report = 월간 입출금 총계 차이, calc = 평가금−손익 계산 */
export type FlowEvent = { from: string; to: string; amount: number; source: 'report' | 'calc' };
/** 그 달 마지막 기록 뒤 월말까지: complete = 빠진 거래일 없음, missing = 공시로 센 빠진 거래일 수, unknown = 공시가 없어 평일 수만 앎 */
export type MonthTail = { kind: 'complete' } | { kind: 'missing'; days: number } | { kind: 'unknown'; weekdays: number };
export type MonthRow = {
  ym: string; // 'YYYY-MM'
  pnl: number | null; // 월 수익금
  rate: number | null; // 월 수익률(소수) — 수정 디츠
  flowNet: number | null; // 월 순입금
  flowIn: number; // 확인된 입금 합
  flowOut: number; // 확인된 출금 합(양수)
  flows: FlowEvent[];
  startValue: number | null; // 월초 평가금(전월말 평가금)
  endValue: number | null; // 월말(또는 마지막 기록) 평가금
  lastDate: string; // 그 달 마지막 실제 기록일
  exactEnd: boolean; // 다음 달 기록의 리포트 값으로 월말까지 확정
  current: boolean; // 오늘이 속한 달(진행 중)
  tail: MonthTail;
};

const ym = (iso: string) => iso.slice(0, 7);
const dom = (iso: string) => Number(iso.slice(8, 10));
const num = (v: number | null | undefined): v is number => typeof v === 'number';
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function daysInMonth(m: string): number {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** from 다음 날 ~ to 앞날 사이(둘 다 제외)의 평일 수 — 같은 달 안에서만 쓴다 */
function weekdaysBetween(from: string, to: string): number {
  const m = ym(to);
  const [y, mo] = m.split('-').map(Number);
  let n = 0;
  for (let d = (ym(from) === m ? dom(from) : 0) + 1; d < dom(to); d++) {
    const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/** 같은 달 두 날짜 사이(둘 다 제외)에 거래일이 없는지 — 공시가 그 달을 덮으면 공시로, 아니면 평일로 판단 */
function adjacent(from: string, to: string, rates: DisclosureRates, covered: boolean): boolean {
  if (covered) return !Object.keys(rates).some((d) => d > from && d < to);
  return weekdaysBetween(from, to) === 0;
}

/** 그 달 기록들 사이 입출금 — 월간 입출금 총계 차이(report), 없으면 평가금 차이 − 월 손익 차이(calc) */
function flowsOf(pts: HistoryPoint[], startValue: number | null, rates: DisclosureRates, covered: boolean): FlowEvent[] {
  const m = ym(pts[0].date);
  const out: FlowEvent[] = [];
  pts.forEach((b, i) => {
    const a = pts[i - 1];
    let amount: number | null = null;
    let source: FlowEvent['source'] = 'report';
    if (num(b.flowMonth) && (!a || num(a.flowMonth))) amount = b.flowMonth - (a ? (a.flowMonth as number) : 0);
    else if (num(b.value) && num(b.month)) {
      source = 'calc';
      if (a && num(a.value) && num(a.month)) amount = b.value - a.value - (b.month - a.month);
      else if (!a && num(startValue)) amount = b.value - startValue - b.month;
    }
    if (amount === null || amount === 0) return;
    const from = a ? a.date : `${m}-00`;
    const known = adjacent(from, b.date, rates, covered);
    out.push({ from: known ? b.date : a ? next(a.date) : `${m}-01`, to: b.date, amount, source });
  });
  return out;
}

/** 'YYYY-MM' 다음 달 */
function nextYm(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
}

function next(iso: string): string {
  const [y, mo, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
}

/** 수정 디츠 — 입출금은 들어온 날부터 월말까지 남은 일수 비율만큼 분모에. 구간만 아는 것은 구간 가운데 날로 */
function dietz(pnl: number, start: number, flows: FlowEvent[], m: string): number | null {
  const D = daysInMonth(m);
  const weighted = flows.reduce((s, f) => {
    const day = Math.round((dom(f.from) + dom(f.to)) / 2);
    return s + (f.amount * (D - day + 1)) / D;
  }, 0);
  const base = start + weighted;
  return base > 0 ? pnl / base : null;
}

function tailOf(last: string, rates: DisclosureRates, covered: boolean): MonthTail {
  const m = ym(last);
  if (covered) {
    const days = Object.keys(rates).filter((d) => ym(d) === m && d > last).length;
    return days ? { kind: 'missing', days } : { kind: 'complete' };
  }
  const weekdays = weekdaysBetween(last, `${m}-${String(daysInMonth(m) + 1).padStart(2, '0')}`);
  return weekdays ? { kind: 'unknown', weekdays } : { kind: 'complete' };
}

/** 계좌 하나의 실제 기록(날짜 오름차순) → 달별 장부(최신 달이 앞). today: 'YYYY-MM-DD'(진행 중 판단) */
export function monthLedger(points: HistoryPoint[], rates: DisclosureRates, today: string): MonthRow[] {
  const byMonth = new Map<string, HistoryPoint[]>();
  for (const p of points) {
    const k = ym(p.date);
    byMonth.set(k, [...(byMonth.get(k) ?? []), p]);
  }
  const months = [...byMonth.keys()].sort();
  const rows = months.map((m, idx): MonthRow => {
    const pts = byMonth.get(m) as HistoryPoint[];
    const last = pts[pts.length - 1];
    // 공시가 그 달 첫 기록 이전부터 마지막 기록까지 덮을 때만 공시로 거래일을 판단(중간부터만 저장된 경우 제외)
    const covered = Object.keys(rates).some((d) => ym(d) === m && d <= pts[0].date) && has(rates, last.date);
    // 이웃 달만 쓴다 — 기록 없는 달이 끼면 전월·다음 달 값으로 이 달을 계산하지 않는다
    const prevPts = idx > 0 && nextYm(months[idx - 1]) === m ? (byMonth.get(months[idx - 1]) as HistoryPoint[]) : [];
    const prevLast = prevPts[prevPts.length - 1];
    // 월초 평가금: 리포트 전월말 평가금, 없으면 전월 마지막 기록이 전월 마지막 거래일일 때 그 평가금
    const reported = pts.find((p) => num(p.prevMonthEnd))?.prevMonthEnd ?? null;
    const prevComplete = !!prevLast && rowsTailComplete(prevLast, rates);
    const startValue = num(reported) ? reported : prevComplete && num(prevLast.value) ? prevLast.value : null;

    const flows = flowsOf(pts, startValue, rates, covered);
    let pnl: number | null = last.month;
    let flowNet: number | null = num(last.flowMonth) ? last.flowMonth : null;
    let endValue = last.value;
    let exactEnd = false;
    // 다음 달 첫 기록 B 의 리포트 값으로 월말까지 확정(마지막 기록 뒤 빈 날 포함)
    const b = idx + 1 < months.length && months[idx + 1] === nextYm(m) ? (byMonth.get(months[idx + 1]) as HistoryPoint[])[0] : undefined;
    const a = pts.find((p) => num(p.flowTotal) && num(p.flowMonth));
    if (b && a && num(b.prevMonthEnd) && num(b.flowTotal) && num(b.flowMonth) && num(startValue)) {
      endValue = b.prevMonthEnd;
      flowNet = b.flowTotal - b.flowMonth - ((a.flowTotal as number) - (a.flowMonth as number));
      pnl = endValue - startValue - flowNet;
      exactEnd = true;
      const known = flows.reduce((s, f) => s + f.amount, 0);
      const end = `${m}-${daysInMonth(m)}`;
      // 마지막 기록 뒤 월말까지의 입출금(남은 차이). 마지막 기록이 월말이면 그날로 둔다(구간 역전 방지)
      if (flowNet !== known) flows.push({ from: last.date < end ? next(last.date) : end, to: end, amount: flowNet - known, source: 'report' });
    } else if (flowNet === null && num(startValue) && num(last.value) && num(last.month)) {
      flowNet = last.value - startValue - last.month; // 평가금 항등식(4-1 실측: 리포트와 원 단위 일치)
    }
    return {
      ym: m,
      pnl,
      rate: num(pnl) && num(startValue) ? dietz(pnl, startValue, flows, m) : null,
      flowNet,
      flowIn: flows.reduce((s, f) => s + Math.max(0, f.amount), 0),
      flowOut: flows.reduce((s, f) => s + Math.max(0, -f.amount), 0),
      flows,
      startValue,
      endValue,
      lastDate: last.date,
      exactEnd,
      current: m === ym(today),
      tail: exactEnd ? { kind: 'complete' } : tailOf(last.date, rates, covered),
    };
  });
  return rows.reverse();
}

/** 전월 마지막 기록이 그 달 마지막 거래일인지(월초 평가금으로 써도 되는지) */
function rowsTailComplete(last: HistoryPoint, rates: DisclosureRates): boolean {
  const m = ym(last.date);
  const covered = Object.keys(rates).some((d) => ym(d) === m) && has(rates, last.date);
  return tailOf(last.date, rates, covered).kind === 'complete';
}

export type YearSummary = {
  year: string;
  pnl: number; // 수익금 합(값 있는 달만)
  rate: number | null; // 수익률을 아는 달끼리 곱해 이은 연 수익률(하나도 없으면 null)
  rateSpan: [string, string] | null; // 수익률 없는 달이 있어 일부 달만 이었으면 이은 첫 달·끝 달 'YYYY-MM'
  flowNet: number; // 순입금 합(값 있는 달만)
  best: MonthRow | null; // 끝난 달 중
  worst: MonthRow | null;
  months: number; // 수익금이 있는 달 수
};

export function yearSummary(rows: MonthRow[], year: string): YearSummary {
  const ms = rows.filter((r) => r.ym.startsWith(`${year}-`) && num(r.pnl));
  const pnl = ms.reduce((s, r) => s + (r.pnl as number), 0);
  const rated = ms.filter((r) => num(r.rate));
  const rate = rated.length ? rated.reduce((g, r) => g * (1 + (r.rate as number)), 1) - 1 : null;
  const rateSpan: [string, string] | null =
    rated.length && rated.length < ms.length ? [rated[rated.length - 1].ym, rated[0].ym] : null; // ms 는 최신 달이 앞
  const sorted = ms.filter((r) => !r.current).sort((x, y) => (y.pnl as number) - (x.pnl as number)); // 진행 중인 달은 비교에서 뺀다
  return {
    year,
    pnl,
    rate,
    rateSpan,
    flowNet: ms.reduce((s, r) => s + (r.flowNet ?? 0), 0),
    best: sorted[0] ?? null,
    worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    months: ms.length,
  };
}

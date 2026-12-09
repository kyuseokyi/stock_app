// 히스토리 빈 날 채우기 — 순수 함수(docs/superpowers/specs/2026-11-30-fund-history-gap-fill-design.md 3절).
// 정확한 값은 리포트(월 손익금)에서, 공시 일일수익률은 합계를 날짜별로 나누는 비율로만 쓴다.
// 확신할 수 없으면 채우지 않거나 합계 한 줄만 낸다. 채운 값은 저장하지 않고 화면을 그릴 때마다 다시 계산한다.
// web_client/src/lib/fundCore 에 같은 파일이 있다 — scripts/check-fund-core-sync.sh
import type { DisclosureRates } from './disclosure';
import type { HistoryPoint } from './history';

/** real = 실제 기록, exact = 하루짜리 빈 날(리포트로 계산한 정확한 값), est = 공시 비율로 나눈 추정 */
export type FilledDay = HistoryPoint & { kind: 'real' | 'exact' | 'est' };
/** 나눌 수 없는 구간 — 합계만 정확하다 */
export type GapSum = { kind: 'sum'; from: string; to: string; days: number; total: number };
export type FilledRow = FilledDay | GapSum;

const ym = (iso: string) => iso.slice(0, 7);
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** G 를 복리 반영 비율 w_i = r_i × Π_{j<i}(1+r_j) 로 나눈다. 나눌 수 없으면 null(3-3) */
function split(total: number, rates: number[]): number[] | null {
  if (new Set(rates.map(sign)).size !== 1) return null; // 부호가 섞임(0 섞임 포함)
  const w: number[] = [];
  let grow = 1;
  for (const r of rates) {
    w.push(r * grow);
    grow *= 1 + r;
  }
  const sum = w.reduce((x, y) => x + y, 0);
  if (sum === 0 || sign(sum) !== sign(total)) return null;
  const out = w.map((x) => Math.round((total * x) / sum));
  out[out.length - 1] += total - out.reduce((x, y) => x + y, 0); // 반올림 차이는 마지막 빈 날에
  return out;
}

/** A(앞 실제 기록, 없을 수 있음)와 B 사이 빈 날 — B 와 같은 달, 공시에 줄이 있는 날만. 채울 수 없으면 [] */
function gapRows(a: HistoryPoint | undefined, b: HistoryPoint, rates: DisclosureRates, startDate?: string): FilledRow[] {
  // 공시에 B 날짜 줄이 없으면(공시가 늦게 올라옴) 사이 날도 빠졌을 수 있다 — 채우지 않고 다음에 다시 계산
  if (!Object.prototype.hasOwnProperty.call(rates, b.date)) return [];
  if (b.month === null || b.day === null) return [];
  if (!a && !startDate) return []; // 첫 기록 앞은 계좌 시작일을 알 때만 — 개설 전 날에 손익을 나누지 않도록
  const month = ym(b.date);
  const sameMonth = !!a && ym(a.date) === month;
  if (sameMonth && a.month === null) return [];
  const lo = sameMonth ? a.date : `${month}-00`; // 이전 달이거나 없으면 B 달 1일부터
  const dates = Object.keys(rates)
    .filter((d) => d > lo && d < b.date && (!startDate || d >= startDate))
    .sort();
  if (!dates.length) return [];
  const base = sameMonth ? (a.month as number) : 0;
  const total = b.month - b.day - base; // 3-2: 빈 날 손익 합계 G(리포트 값이라 정확)

  const parts = dates.length === 1 ? [total] : split(total, dates.map((d) => rates[d].r));
  if (!parts) return [{ kind: 'sum', from: dates[0], to: dates[dates.length - 1], days: dates.length, total }];

  // 3-5: 같은 달이고 그 사이 입출금이 없으면(|R| ≤ 1원) 평가금도 누적으로 채운다
  const canValue = sameMonth && a.value !== null && b.value !== null && Math.abs(b.value - b.day - a.value - total) <= 1;
  const kind = dates.length === 1 ? 'exact' : 'est';
  let acc = 0;
  return dates.map((date, i) => {
    acc += parts[i];
    return {
      date,
      value: canValue ? (a.value as number) + acc : null,
      day: parts[i],
      month: base + acc,
      recordedAt: 0,
      kind,
    };
  });
}

/**
 * 계좌 하나의 실제 기록(날짜 오름차순)에 빈 날을 끼워 넣는다(오름차순). 실제 기록은 바꾸지 않는다.
 * startDate: 계좌 초기화/시작일(YYYY-MM-DD) — 그 전 날은 채우지 않는다. 이전 달 남은 날은 비워 둔다(3-4 v1).
 */
export function fillGaps(points: HistoryPoint[], rates: DisclosureRates, startDate?: string): FilledRow[] {
  const out: FilledRow[] = [];
  points.forEach((b, i) => {
    out.push(...gapRows(points[i - 1], b, rates, startDate), { ...b, kind: 'real' });
  });
  return out;
}

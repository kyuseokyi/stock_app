import type { DisclosureRates } from './disclosure';
import { fillGaps, type FilledRow } from './gap-fill';
import type { HistoryPoint } from './history';

const P = (date: string, value: number | null, day: number | null, month: number | null): HistoryPoint => ({ date, value, day, month, recordedAt: 1 });
const R = (m: Record<string, number>): DisclosureRates =>
  Object.fromEntries(Object.entries(m).map(([d, r]) => [d, { r, days: 1 }]));
const filled = (rows: FilledRow[]) => rows.filter((r) => r.kind !== 'real');

describe('fillGaps', () => {
  it('1. 같은 달 빈 날 하루 — 정확한 값 = B.month − B.day − A.month, 평가금도 채움', () => {
    const a = P('2026-11-10', 1000, 10, 100);
    const b = P('2026-11-12', 1050, 20, 150);
    const rows = fillGaps([a, b], R({ '2026-11-10': 0.01, '2026-11-11': 0.002, '2026-11-12': 0.001 }));
    expect(rows.map((r) => r.kind)).toEqual(['real', 'exact', 'real']);
    expect(rows[1]).toEqual({ date: '2026-11-11', value: 1030, day: 30, month: 130, recordedAt: 0, kind: 'exact' });
  });

  it('2. 같은 달 빈 날 3일 — 복리 비율로 나누고 합계는 원 단위까지 G, 반올림 차이는 마지막 날', () => {
    const a = P('2026-11-09', null, 0, 0);
    const b = P('2026-11-13', null, 0, 100);
    const rows = filled(fillGaps([a, b], R({ '2026-11-10': 0.01, '2026-11-11': 0.01, '2026-11-12': 0.01, '2026-11-13': 0.01 })));
    const days = rows.map((r) => (r.kind === 'sum' ? NaN : (r.day as number)));
    expect(rows.every((r) => r.kind === 'est')).toBe(true);
    expect(days).toEqual([33, 33, 34]); // w = .01, .0101, .010201 → 32.99, 33.32, 33.65 → 반올림 33·33·34
    expect(days.reduce((x, y) => x + y, 0)).toBe(100);
    expect(rows.map((r) => (r.kind === 'sum' ? 0 : r.month))).toEqual([33, 66, 100]);
  });

  it('3. 월초부터 빈 경우 — G = B.month − B.day, 계좌 시작일 전 날은 제외', () => {
    const a = P('2026-10-30', 500, 5, 50);
    const b = P('2026-11-04', 600, 10, 40);
    const rates = R({ '2026-10-30': 0.01, '2026-11-02': 0.01, '2026-11-03': 0.01, '2026-11-04': 0.01 });
    const rows = filled(fillGaps([a, b], rates));
    expect(rows.map((r) => r.kind === 'sum' ? '' : r.date)).toEqual(['2026-11-02', '2026-11-03']);
    expect(rows.reduce((s, r) => s + (r.kind === 'sum' ? 0 : (r.day as number)), 0)).toBe(30);
    expect(rows.every((r) => r.kind !== 'sum' && r.value === null)).toBe(true); // 이전 달 A — 평가금 모름
    const fromStart = filled(fillGaps([b], rates, '2026-11-03'));
    expect(fromStart).toEqual([{ date: '2026-11-03', value: null, day: 30, month: 30, recordedAt: 0, kind: 'exact' }]);
  });

  it('3-1. 첫 기록 앞은 계좌 시작일을 모르면 채우지 않는다', () => {
    expect(filled(fillGaps([P('2026-11-04', 1, 1, 9)], R({ '2026-11-03': 0.01, '2026-11-04': 0.01 })))).toEqual([]);
  });

  it('4. 공시에 없는 날(휴장일)은 채우지 않는다', () => {
    const rows = fillGaps([P('2026-11-06', 0, 0, 0), P('2026-11-09', 0, 0, 0)], R({ '2026-11-06': 0.01, '2026-11-09': 0.01 }));
    expect(rows.map((r) => r.kind)).toEqual(['real', 'real']);
  });

  it('5. 부호가 섞임 / Σr = 0 / Σr 과 G 의 부호가 다름 → 합계 줄', () => {
    const a = P('2026-11-09', null, 0, 0);
    const b = P('2026-11-12', null, 0, 100);
    const sum = { kind: 'sum', from: '2026-11-10', to: '2026-11-11', days: 2, total: 100 };
    expect(filled(fillGaps([a, b], R({ '2026-11-10': 0.01, '2026-11-11': -0.01, '2026-11-12': 0 })))).toEqual([sum]);
    expect(filled(fillGaps([a, b], R({ '2026-11-10': 0, '2026-11-11': 0, '2026-11-12': 0 })))).toEqual([sum]);
    expect(filled(fillGaps([a, b], R({ '2026-11-10': -0.01, '2026-11-11': -0.02, '2026-11-12': 0 })))).toEqual([sum]);
  });

  it('6. 공시가 B 날짜까지 올라오지 않았으면 그 구간은 채우지 않는다', () => {
    const rows = fillGaps([P('2026-11-09', 0, 0, 0), P('2026-11-12', 0, 0, 9)], R({ '2026-11-10': 0.01, '2026-11-11': 0.01 }));
    expect(filled(rows)).toEqual([]);
  });

  it('7·8. A 가 이전 달이면 이전 달 남은 날은 비우고 이번 달만, 기록 없는 달은 건드리지 않는다', () => {
    const rates = R({ '2026-09-29': 0.01, '2026-09-30': 0.01, '2026-10-15': 0.01, '2026-11-02': 0.01, '2026-11-03': 0.01 });
    const rows = filled(fillGaps([P('2026-09-28', 0, 0, 0), P('2026-11-03', 0, 1, 11)], rates));
    expect(rows.map((r) => (r.kind === 'sum' ? r.from : r.date))).toEqual(['2026-11-02']);
  });

  it('9. 평가금 — 그 사이 입출금이 있으면(|R| > 1) 손익만 채우고 평가금은 null', () => {
    const a = P('2026-11-10', 1000, 10, 100);
    const b = P('2026-11-12', 1050 + 500, 20, 150); // 500원 입금
    const [g] = filled(fillGaps([a, b], R({ '2026-11-11': 0.01, '2026-11-12': 0.01 })));
    expect(g).toMatchObject({ day: 30, value: null });
  });

  it('10. month·day 가 null 이면 계산하지 않는다', () => {
    const rates = R({ '2026-11-11': 0.01, '2026-11-12': 0.01 });
    expect(filled(fillGaps([P('2026-11-10', 0, 0, null), P('2026-11-12', 0, 1, 5)], rates))).toEqual([]);
    expect(filled(fillGaps([P('2026-11-10', 0, 0, 1), P('2026-11-12', 0, null, 5)], rates))).toEqual([]);
  });

  it('12. 실제 기록은 그대로(같은 객체 값), 순서는 날짜 오름차순', () => {
    const pts = [P('2026-11-10', 1, 1, 1), P('2026-11-12', 2, 2, 5)];
    const rows = fillGaps(pts, R({ '2026-11-10': 0.01, '2026-11-11': 0.01, '2026-11-12': 0.01 }));
    expect(rows.filter((r) => r.kind === 'real')).toEqual(pts.map((p) => ({ ...p, kind: 'real' })));
    expect(rows.map((r) => (r.kind === 'sum' ? r.from : r.date))).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
  });
});

import type { DisclosureRates } from './disclosure';
import type { HistoryPoint } from './history';
import { monthLedger, yearSummary, type MonthRow } from './month-ledger';

const P = (date: string, value: number, day: number, month: number, extra: Partial<HistoryPoint> = {}): HistoryPoint => ({
  date, value, day, month, recordedAt: 1, ...extra,
});
const R = (...dates: string[]): DisclosureRates => Object.fromEntries(dates.map((d) => [d, { r: 0.001, days: 1 }]));
const byYm = (rows: MonthRow[], m: string) => rows.find((r) => r.ym === m) as MonthRow;

describe('monthLedger — 리포트 입출금 값이 있는 달', () => {
  // 12월: 전월말 1000, 12-01 입금 300(월초 첫 거래일), 12-01 손익 5, 12-02 손익 8
  const pts = [
    P('2026-12-01', 1305, 5, 5, { flowMonth: 300, flowTotal: 5300, prevMonthEnd: 1000 }),
    P('2026-12-02', 1313, 8, 13, { flowMonth: 300, flowTotal: 5300, prevMonthEnd: 1000 }),
  ];
  const rows = monthLedger(pts, R('2026-12-01', '2026-12-02'), '2026-12-02');

  it('진행 중인 달 — 수익금 = 마지막 기록 월 손익금, 순입금 = 월간 입출금 총계, 월초 = 전월말 평가금', () => {
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ym: '2026-12', pnl: 13, flowNet: 300, flowIn: 300, flowOut: 0, startValue: 1000, endValue: 1313, current: true, exactEnd: false });
  });

  it('입금 날짜 — 월 첫 거래일 기록이면 그날로 확정(report)', () => {
    expect(rows[0].flows).toEqual([{ from: '2026-12-01', to: '2026-12-01', amount: 300, source: 'report' }]);
  });

  it('수정 디츠 — 월초 입금은 분모에 거의 다 들어간다(31일 중 31일)', () => {
    expect(rows[0].rate).toBeCloseTo(13 / 1300, 10);
  });
});

describe('monthLedger — 옛 기록(입출금 항목 없음)', () => {
  // 10-30(금, 10월 마지막 거래일) 평가금 1000. 11월: 11-05 / (빈 날) / 11-17 / 11-30
  const pts = [
    P('2026-10-30', 1000, 1, 50),
    P('2026-11-05', 1220, 4, 20), // 11-02 입금 200(평가금 1000 + 200 + 손익 20)
    P('2026-11-17', 1350, 3, 50), // 그 사이 입금 100
    P('2026-11-30', 1380, 6, 80),
  ];

  it('월초 평가금 = 전월 마지막 기록(그 뒤 평일이 없으면), 입출금은 평가금 − 손익 차이로 계산(calc)', () => {
    const nov = byYm(monthLedger(pts, {}, '2026-12-09'), '2026-11');
    expect(nov).toMatchObject({ pnl: 80, startValue: 1000, flowNet: 300, flowIn: 300, current: false, tail: { kind: 'complete' } });
    expect(nov.flows).toEqual([
      { from: '2026-11-01', to: '2026-11-05', amount: 200, source: 'calc' }, // 11-02~04 평일이 있어 날짜 모름
      { from: '2026-11-06', to: '2026-11-17', amount: 100, source: 'calc' },
    ]);
  });

  it('첫 달은 월초 평가금을 몰라 수익률·순입금 null', () => {
    expect(byYm(monthLedger(pts, {}, '2026-12-09'), '2026-10')).toMatchObject({ pnl: 50, rate: null, flowNet: null, startValue: null });
  });

  it('최신 달이 앞', () => {
    expect(monthLedger(pts, {}, '2026-12-09').map((r) => r.ym)).toEqual(['2026-11', '2026-10']);
  });
});

describe('monthLedger — 월말 남은 날', () => {
  const pts = [P('2026-11-26', 1000, 1, 40, { prevMonthEnd: 900, flowMonth: 0, flowTotal: 500 })];

  it('공시가 그 달을 덮으면 빠진 거래일 수(missing)', () => {
    const [nov] = monthLedger(pts, R('2026-11-26', '2026-11-27', '2026-11-30'), '2026-12-01');
    expect(nov.tail).toEqual({ kind: 'missing', days: 2 });
  });

  it('공시가 없으면 남은 평일 수만(unknown)', () => {
    const [nov] = monthLedger(pts, {}, '2026-12-01');
    expect(nov.tail).toEqual({ kind: 'unknown', weekdays: 2 }); // 11-27(금)·11-30(월)
  });

  it('다음 달 첫 기록의 리포트 값으로 월말까지 확정 — 남은 날 손익·입출금까지 포함', () => {
    // 11-26 뒤: 손익 +15, 11-30 입금 50 → 전월말 평가금 1065, 누적 입출금 550
    const dec = P('2026-12-01', 1070, 5, 5, { prevMonthEnd: 1065, flowMonth: 0, flowTotal: 550 });
    const nov = byYm(monthLedger([...pts, dec], {}, '2026-12-01'), '2026-11');
    expect(nov).toMatchObject({ pnl: 1065 - 900 - 50, flowNet: 50, endValue: 1065, exactEnd: true, tail: { kind: 'complete' } });
    expect(nov.pnl).toBe(115); // 마지막 기록 월 손익 40 + 남은 날 75
    expect(nov.flows).toEqual([{ from: '2026-11-27', to: '2026-11-30', amount: 50, source: 'report' }]);
  });
});

describe('monthLedger — 기록 없는 달이 낀 경우', () => {
  it('10월·12월만 기록 — 10월을 12월 기록의 전월말 평가금으로 확정하지 않고, 12월 월초도 10월 값으로 잡지 않는다', () => {
    const oct = P('2026-10-30', 1000, 1, 50, { prevMonthEnd: 900, flowMonth: 0, flowTotal: 100 });
    const dec = P('2026-12-01', 2000, 5, 5, { flowMonth: 0, flowTotal: 100 }); // 전월말 평가금 없음
    const rows = monthLedger([oct, dec], {}, '2026-12-01');
    expect(byYm(rows, '2026-10')).toMatchObject({ pnl: 50, exactEnd: false });
    expect(byYm(rows, '2026-12')).toMatchObject({ startValue: null, rate: null });
  });
});

describe('monthLedger — 공시가 그 달 중간부터만 저장됨', () => {
  it('첫 기록보다 뒤부터 있는 공시로는 입출금 날짜를 확정하지 않는다', () => {
    const pts = [
      P('2026-12-03', 1000, 0, 0, { prevMonthEnd: 1000, flowMonth: 0 }),
      P('2026-12-10', 1100, 0, 0, { prevMonthEnd: 1000, flowMonth: 100 }),
    ];
    const [dec] = monthLedger(pts, R('2026-12-10', '2026-12-15'), '2026-12-15');
    expect(dec.flows).toEqual([{ from: '2026-12-04', to: '2026-12-10', amount: 100, source: 'report' }]);
  });
});

describe('monthLedger — 출금', () => {
  it('출금은 flowOut 에 양수로', () => {
    const pts = [
      P('2026-12-01', 900, 0, 0, { prevMonthEnd: 1000, flowMonth: -100, flowTotal: 0 }),
    ];
    expect(monthLedger(pts, R('2026-12-01'), '2026-12-01')[0]).toMatchObject({ flowNet: -100, flowIn: 0, flowOut: 100 });
  });
});

describe('yearSummary', () => {
  const row = (ym: string, pnl: number | null, rate: number | null, flowNet: number | null = 0): MonthRow => ({
    ym, pnl, rate, flowNet, flowIn: 0, flowOut: 0, flows: [], startValue: null, endValue: null, lastDate: `${ym}-28`,
    exactEnd: false, current: false, tail: { kind: 'complete' },
  });

  it('합계·월 수익률을 곱해 이은 연 수익률·최고·최저 달', () => {
    const rows = [row('2026-03', 30, 0.03, 100), row('2026-02', -10, -0.01), row('2026-01', 20, 0.02, 200), row('2025-12', 99, 0.5)];
    const y = yearSummary(rows, '2026');
    expect(y).toMatchObject({ year: '2026', pnl: 40, flowNet: 300, months: 3 });
    expect(y.rate).toBeCloseTo(1.03 * 0.99 * 1.02 - 1, 10);
    expect(y.best?.ym).toBe('2026-03');
    expect(y.worst?.ym).toBe('2026-02');
  });

  it('진행 중인 달은 합계에는 넣고 최고·최저 비교에서는 뺀다', () => {
    const cur = { ...row('2026-03', -50, -0.01), current: true };
    const y = yearSummary([cur, row('2026-02', 10, 0.01), row('2026-01', 20, 0.02)], '2026');
    expect(y.pnl).toBe(-20);
    expect([y.best?.ym, y.worst?.ym]).toEqual(['2026-01', '2026-02']);
  });

  it('수익률 없는 달은 빼고 이어 붙이고 시작 달을 알린다, 달이 하나면 최저 없음', () => {
    expect(yearSummary([row('2026-02', 5, 0.1), row('2026-01', 5, null)], '2026')).toMatchObject({ rateSpan: ['2026-02', '2026-02'] });
    expect(yearSummary([row('2026-03', 5, null), row('2026-02', 5, 0.1), row('2026-01', 5, 0.1)], '2026').rateSpan).toEqual(['2026-01', '2026-02']);
    expect(yearSummary([row('2026-02', 5, 0.1), row('2026-01', 5, null)], '2026').rate).toBeCloseTo(0.1, 10);
    expect(yearSummary([row('2026-01', 5, null)], '2026')).toMatchObject({ rate: null, rateSpan: null, best: { ym: '2026-01' }, worst: null });
    expect(yearSummary([], '2026')).toMatchObject({ pnl: 0, rate: null, best: null, months: 0 });
  });
});

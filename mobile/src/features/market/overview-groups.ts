// 시장 칩 묶음 — 지수·거시 지표를 국내 증시 / 밤사이 미국 증시 / 돈의 흐름 / 국내 경제지표 / 미국 경제지표로 나눈다(웹 '세계 시장' 탭과 같은 분류).
// 모바일 홈에는 시장 노트가 없어 국내 지수도 이 칩에 남긴다. 처음 보는 코드도 버리지 않고 가까운 묶음 끝에 붙인다.
import { toneOf, type Tone } from './format';
import type { MacroValue, MarketIndex } from './types';

/** 미국 증시 순서(KIS 해외지수) — 목록에 없는 미국 코드는 뒤에 붙는다 */
export const US_ORDER = ['US:SPX', 'US:COMP', 'US:NDX', 'US:SOX', 'US:DJI'];
/** 돈의 흐름 — 원/달러·VIX(지수) + 미 국채 금리(FRED) */
export const FLOW_CODES = ['FX:USDKRW', 'US:VIX'];
export const RATE_SERIES = ['DGS10', 'DGS2'];
/** 국내 경제지표(한국은행 ECOS) 순서 — 원/달러(ECOS:USDKRW)는 홈 전용이라 넣지 않는다 */
export const KR_MACRO_SERIES = [
  'ECOS:BASE_RATE', 'ECOS:KTB3Y', 'ECOS:KTB10Y', 'ECOS:CPI', 'ECOS:UNEMP', 'ECOS:CURRENT_ACCOUNT',
];
/** 국내 경제지표 출처 — 한국은행 작성분 외에 소비자물가·실업률은 통계청 작성(ECOS 경유)이라 함께 밝힌다(웹과 같은 문구) */
export const KR_MACRO_NOTE = '출처 한국은행 경제통계시스템(ECOS) · 소비자물가·실업률은 통계청 작성';
/** 매 영업일 관측되는 시리즈(FRED 국채·금리차, ECOS 기준금리·국고채) — 카드에 월이 아니라 날짜로 표시 */
export const DAILY_SERIES = ['DGS10', 'DGS2', 'T10Y2Y', 'ECOS:BASE_RATE', 'ECOS:KTB3Y', 'ECOS:KTB10Y'];
/** 오르는 게 좋은 일이 아닌 지표 — 상승 색 대신 회색에 부호, 뜻을 한 줄로(웹 MarketTab 과 같은 문구) */
export const NEUTRAL_HINT: Record<string, string> = {
  'FX:USDKRW': '오르면 원화 약세',
  'US:VIX': '공포지수 · 오르면 불안이 커졌다는 뜻',
};

/** 지수 등락률 색 — 오르는 게 좋은 일이 아닌 지표(NEUTRAL_HINT)는 본문색, 나머지는 상승·하락 색 */
export function indexTone(ix: Pick<MarketIndex, 'code' | 'chg1d'>): Tone {
  return NEUTRAL_HINT[ix.code] ? 'flat' : toneOf(ix.chg1d);
}

export interface OverviewGroups {
  kr: MarketIndex[];
  us: MarketIndex[];
  flow: MarketIndex[];
  rates: MacroValue[];
  krMacro: MacroValue[];
  otherMacro: MacroValue[];
}

const orderBy = <T,>(items: T[], key: (t: T) => string, order: string[]): T[] =>
  [...items].sort((a, b) => {
    const ia = order.indexOf(key(a));
    const ib = order.indexOf(key(b));
    return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
  });

export function groupOverview(indices: MarketIndex[], macro: MacroValue[]): OverviewGroups {
  const kr = indices.filter((i) => i.region === 'KR');
  const flow = orderBy(
    indices.filter((i) => FLOW_CODES.includes(i.code) || (i.region !== 'KR' && i.region !== 'US')),
    (i) => i.code,
    FLOW_CODES,
  );
  const us = orderBy(
    indices.filter((i) => i.region === 'US' && !FLOW_CODES.includes(i.code)),
    (i) => i.code,
    US_ORDER,
  );
  const rates = orderBy(macro.filter((m) => RATE_SERIES.includes(m.seriesId)), (m) => m.seriesId, RATE_SERIES);
  // 한국은행 ECOS 원/달러(ECOS:USDKRW)는 홈 '오늘 시장 참고' 전용 — '미국 경제지표'에 섞지 않는다(시장 탭은 그대로)
  const otherMacro = macro.filter((m) => !RATE_SERIES.includes(m.seriesId) && !m.seriesId.startsWith('ECOS:'));
  // 국내 경제지표 — 정해 둔 목록만(처음 보는 ECOS 코드는 서버가 이름을 붙여 줘도 순서를 모르니 넣지 않는다)
  const krMacro = orderBy(macro.filter((m) => KR_MACRO_SERIES.includes(m.seriesId)), (m) => m.seriesId, KR_MACRO_SERIES);
  return { kr, us, flow, rates, krMacro, otherMacro };
}

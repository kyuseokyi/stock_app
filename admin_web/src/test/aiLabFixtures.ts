// AI 실험실 테스트 공용 예시 데이터 — 정량 미리 보기(Q)·저장 리포트(R). 숫자는 화면 확인용 가짜 값.
import type { AiReport, QuantPreview } from '../api/aiLab'

const ratios = { per: 10, pbr: 1.2, roe: 12 }
export const Q: QuantPreview = {
  ticker: '053800', name: '안랩', market: 'KOSDAQ', sector_m: '소프트웨어', as_of: '2026-11-30', close: 71500,
  bars_used: 500, split_cut: { date: '2025-01-02', jump_pct: 60, dropped: 10 },
  liquidity: { rs: 88, avg_value_20d: 48_000_000_000, canslim_date: '2026-11-30' },
  sepa: { evaluable: true, reason: null, bars: 500, conditions: [], pass_count: 8, evaluable_count: 8, all_pass: true, stage: 2 },
  backtest: { bars: 500, cooldown: 5, setups: {}, today: [] },
  market_breadth: { count: 900, pct_above_ma20: 61, pct_above_ma50: 56, regime: 'BULL', risk_range_pct: [1.5, 2], market: 'KOSDAQ', date: '2026-11-30' },
  stop: { close: 71500, stop: 65780, basis: '8%', pct_stop: 65780, low_10: 66000, stop_distance_pct: 8 },
  position: null, position_error: null,
  dart: { available: true, days: 90, items: [], positive_count: 0, negative_count: 0, overhang: false, fatal: false },
  peer_valuation: { target: ratios, median: ratios, gap_pct: { per: 0, pbr: 0, roe: 0 }, sample: { per: 5, pbr: 5, roe: 5 }, sector_m: '소프트웨어' },
  earnings_trend: { quarters: [], op_growth_series: [], accelerating: null, decelerating: null, latest: null },
  annual: null,
}

const node = { title: '노드', evidence: '근거' }
const scenario = { target_price: 80000, probability_pct: 40, expected_return_pct: 11.9, rationale: '업종 대비 저평가', confidence: 'MEDIUM' as const }
export const R: AiReport = {
  id: 1, ticker: '053800', stock_name: '안랩', as_of_date: '2026-11-30', quant_facts: Q,
  sepa_analysis: { ...Q.sepa, comment: 'SEPA 해석 문장' },
  vibe_backtest: Q.backtest,
  exposure_and_sizing: { comment: '포지션 해석 문장' },
  logic_chain_and_thesis: {
    logic_chain: { trigger: { title: '보안 수주', evidence: 'e' }, business: node, earnings_flow: node, price_momentum: node },
    thesis: { signal: 'STRENGTHEN', hypothesis: '공공 클라우드 수주가 실적을 끌어올린다', kill_switch: ['수주 취소 공시'] },
  },
  ev_scenarios: { base_close: 71500, scenarios: { bull: scenario, base: scenario, bear: scenario }, weighted_ev_pct: 5.2, prob_sum_raw: 100, normalized: false },
  k_dart_and_valuation: { comment: '업종 대비 PER 이 낮다' },
  dart_catalysts: [{ rcept_no: '20261120000111', title: '단일판매ㆍ공급계약체결', rcept_dt: '20261120', url: 'https://dart.fss.or.kr/x', impact_grade: 'deal_funding', stars: 4, sentiment: 0.6, interpretation: '수주' }],
  overall_verdict: 'STRONG_SETUP', executive_summary: '실적 개선\n업종 대비 저평가\n수주 공시', model_name: 'gemini',
  created_at: '2026-11-30T10:00:00Z', updated_at: null,
}

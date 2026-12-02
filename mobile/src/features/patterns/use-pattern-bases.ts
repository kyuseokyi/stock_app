import { useCallback, useEffect, useState } from 'react';

import { errorCode } from '@/features/market/format';
import { createLatest } from '@/features/market/latest';

import { fetchPatternBases } from './api';
import type { PatternBases } from './types';

// ticker = 이 상태가 어느 종목의 것인지(종목이 바뀐 직후 이전 종목 data 를 숨기는 데 쓴다)
type State = { ticker: string; data: PatternBases | null; loading: boolean; error: string | null };

/** 종목 상세 '차트 패턴' — 점수·차트 조회와 독립(실패해도 다른 영역은 그대로). 실패·베이스 없음은 영역 숨김 */
export function usePatternBases(ticker: string) {
  const [state, setState] = useState<State>({ ticker, data: null, loading: true, error: null });
  const [gate] = useState(createLatest);

  // 종목이 바뀌면 렌더 중에 이전 종목 data 를 비우고 "불러오는 중"으로(이전 종목 data 가 한 프레임도 보이지 않음)
  if (state.ticker !== ticker) setState({ ticker, data: null, loading: true, error: null });

  // 받아 넣는다(상태는 응답 콜백 안에서만 바꾼다). id 보다 뒤에 시작한 요청이 있으면 버린다
  const fetchInto = useCallback(
    (id: number): Promise<void> =>
      fetchPatternBases(ticker).then(
        (data) => {
          if (gate.isLatest(id)) setState({ ticker, data, loading: false, error: null });
        },
        (e: unknown) => {
          // 다시 조회가 실패하면 이전 data 도 비워 영역을 숨긴다
          if (gate.isLatest(id)) setState({ ticker, data: null, loading: false, error: errorCode(e) });
        },
      ),
    [ticker, gate],
  );

  /** [다시 시도] — data 는 둔 채 "불러오는 중"으로 바꾸고 다시 받는다 */
  const reload = useCallback(async () => {
    const id = gate.next();
    setState((s) => ({ ...s, ticker, loading: true, error: null }));
    await fetchInto(id);
  }, [ticker, gate, fetchInto]);

  // 마운트·종목 변경 시 조회 — 상태는 위에서 이미 "불러오는 중"
  useEffect(() => {
    void fetchInto(gate.next());
  }, [gate, fetchInto]);

  useEffect(
    () => () => {
      gate.next();
    },
    [gate],
  );

  return { data: state.data, loading: state.loading, error: state.error, reload };
}

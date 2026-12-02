import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { kstDateString } from '@/features/game/lib/format';

import { stampFetch } from './auto-refresh';
import { fetchMarketCalendar, fetchMarketGroups, fetchMarketOverview } from './api';
import { errorCode, shiftDate } from './format';
import { createLatest } from './latest';
import type { CalendarEvent, GroupItem, MarketOverview } from './types';

type Data = { overview: MarketOverview; themes: GroupItem[]; date: string | null; events: CalendarEvent[] };
type State = { data: Data | null; loading: boolean; error: string | null };

/**
 * 개요·주도 테마 Top 5·다가오는 일정 3건을 따로 불러온다. 개요가 실패하면 오류, 나머지는 실패해도 그 칸만 비운다.
 * prev 를 주면(복귀 재조회) 실패한 칸은 비우지 않고 이전 값을 유지한다.
 */
async function fetchAll(prev?: Data | null): Promise<Data> {
  const today = kstDateString();
  const [ov, th, ev] = await Promise.allSettled([
    fetchMarketOverview(),
    fetchMarketGroups('theme', '1d', 'chg', 0, 5),
    fetchMarketCalendar(today, shiftDate(today, 60)),
  ]);
  if (ov.status === 'rejected') throw ov.reason;
  return {
    overview: ov.value,
    themes: th.status === 'fulfilled' ? th.value.items : prev?.themes ?? [],
    date: th.status === 'fulfilled' ? th.value.date : prev?.date ?? null,
    events: ev.status === 'fulfilled' ? ev.value.slice(0, 3) : prev?.events ?? [],
  };
}

export function useMarketOverview() {
  const [state, setState] = useState<State>({ data: null, loading: true, error: null });
  // 요청 번호 — 늦게 도착한 옛 응답(당겨서 새로고침·자동 새로고침)이 새 결과를 덮지 않게
  const [gate] = useState(createLatest);
  // 자동 새로고침·복귀 재조회가 렌더 없이 보는 최신 데이터(데이터 유무 판정도 이것으로) — 커밋 직후(동기) 넣는다
  const latestData = useRef<Data | null>(null);
  useLayoutEffect(() => {
    latestData.current = state.data;
  }, [state.data]);
  // 전체(개요·테마·일정)를 마지막으로 받은 시각 — 30초 자동 갱신은 개요만 받으므로 여기에 남기지 않는다
  const fetchedAt = useRef<number | null>(null);

  // 전체를 받아 넣는다(상태는 응답 콜백 안에서만 바꾼다). id 보다 뒤에 시작한 요청이 있으면 버린다
  const fetchInto = useCallback(
    (id: number): Promise<void> =>
      stampFetch(fetchedAt, () => fetchAll()).then(
        (data) => {
          if (gate.isLatest(id)) setState({ data, loading: false, error: null });
        },
        (e: unknown) => {
          if (gate.isLatest(id)) setState({ data: null, loading: false, error: errorCode(e) });
        },
      ),
    [gate],
  );

  /** [다시 시도] — "불러오는 중"으로 바꾸고 전체를 다시 받는다 */
  const reload = useCallback(async () => {
    const id = gate.next();
    setState((s) => ({ ...s, loading: true, error: null }));
    await fetchInto(id);
  }, [gate, fetchInto]);

  /** 당겨서 새로고침 — 기존 내용 유지, 성공하면 교체(실패는 throw) */
  const refresh = useCallback(async () => {
    const id = gate.next();
    const data = await stampFetch(fetchedAt, () => fetchAll());
    if (gate.isLatest(id)) setState({ data, loading: false, error: null });
  }, [gate]);

  /** 복귀 재조회 — 테마·일정까지 전체를 조용히 다시 받는다. 일부가 실패해도 그 칸은 이전 값을 유지한다 */
  const silentRefreshAll = useCallback(async () => {
    const id = gate.current();
    const data = await stampFetch(fetchedAt, () => fetchAll(latestData.current));
    if (gate.isLatest(id)) setState((s) => ({ ...s, data, error: null }));
  }, [gate]);

  /**
   * 장중 자동 새로고침 — 개요(지수·거시)만 다시 받아 바꾼다(테마·일정은 하루 한 번 바뀌므로 다시 받지 않음).
   * 번호를 올리지 않아 진행 중인 전체 새로고침을 막지 않고, 그 뒤에 시작된 전체 새로고침이 있으면 결과를 버린다.
   * 아직 데이터가 없으면(첫 로딩·오류 화면) 요청도 보내지 않는다(복구는 [다시 시도]·당겨서 새로고침). 실패는 호출한 쪽(createSilentRunner)이 삼킨다.
   */
  const silentRefresh = useCallback(async () => {
    if (latestData.current == null) return; // 첫 로딩·오류 화면에서는 요청 자체를 보내지 않는다
    const id = gate.current();
    const overview = await fetchMarketOverview();
    if (!gate.isLatest(id)) return;
    setState((s) => (s.data ? { ...s, data: { ...s.data, overview } } : s));
  }, [gate]);

  // 첫 조회 — 처음 상태가 이미 "불러오는 중"이라 요청만 보낸다
  useEffect(() => {
    void fetchInto(gate.next());
  }, [gate, fetchInto]);

  return { ...state, reload, refresh, silentRefresh, silentRefreshAll, fetchedAt };
}

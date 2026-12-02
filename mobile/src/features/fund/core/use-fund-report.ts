// 리포트 화면 훅(웹·앱 공용) — 캐시를 먼저 보여주고, 열 때마다 원본을 다시 가져온다.
// cache 는 모듈 상수로 넘길 것(참조가 바뀌면 다시 가져온다). web_client/src/lib/fundCore 와 동일.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { FundEntry } from './funds';
import { fetchReportHtml, readValidCache, refreshReport, type CacheEntry, type CachePort } from './refresh';
import { isFundError, type FundErrorCode } from './types';

export type ReportState = { entry: CacheEntry | null; refreshing: boolean; error: FundErrorCode | null };

export function useFundReport(
  fund: FundEntry | null,
  cache: CachePort,
): ReportState & { refresh: () => void; reload: () => void } {
  const id = fund?.id ?? null;
  const url = fund?.url ?? null;
  const [state, setState] = useState<ReportState>({ entry: null, refreshing: id !== null, error: null });
  const alive = useRef(true);
  const currentId = useRef(id); // 펀드가 바뀐 뒤 도착한 이전 펀드의 응답은 버린다
  // 커밋 직후(동기) 갱신 — 렌더 중 초기화와 이 갱신 사이에 이전 펀드 응답이 끼어들 틈이 없게
  useLayoutEffect(() => {
    currentId.current = id;
  }, [id]);

  // 펀드·주소·캐시가 바뀌면 렌더 중에 상태를 맞춘다 — 요청은 아래 effect 가 보낸다.
  // 펀드가 바뀌면 비우고, 원본을 다시 가져올 수 있으면 refreshing 으로(예전 effect 의 초기화 + refresh() 첫 줄과 같은 결과)
  const [prev, setPrev] = useState({ id, url, cache });
  if (prev.id !== id || prev.url !== url || prev.cache !== cache) {
    setPrev({ id, url, cache });
    if (prev.id !== id) setState({ entry: null, refreshing: id !== null, error: null });
    if (id !== null && url !== null) setState((s) => ({ ...s, refreshing: true, error: null }));
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // 원본을 가져와 넣는다(상태는 응답 콜백 안에서만 바꾼다)
  const fetchLatest = useCallback(() => {
    if (id === null || url === null) return;
    const isCurrent = () => alive.current && currentId.current === id;
    refreshReport({ id, url }, { fetchHtml: (u) => fetchReportHtml(u), cache, now: Date.now })
      .then(({ entry }) => {
        if (isCurrent()) setState({ entry, refreshing: false, error: null });
      })
      .catch((e: unknown) => {
        if (isCurrent()) {
          setState((s) => ({ ...s, refreshing: false, error: isFundError(e) ? e.fundCode : 'fetch' }));
        }
      });
  }, [id, url, cache]);

  /** 다시 가져오기(버튼) — 오류를 지우고 refreshing 으로 바꾼 뒤 가져온다 */
  const refresh = useCallback(() => {
    if (id === null || url === null) return;
    setState((s) => ({ ...s, refreshing: true, error: null }));
    fetchLatest();
  }, [id, url, fetchLatest]);

  // 원본을 가져오지 않고 캐시만 다시 읽는다 — 자동 갱신이 이 펀드를 새로 가져온 뒤 열린 화면이 부른다
  const reload = useCallback(() => {
    if (id === null) return;
    void readValidCache(cache, id)
      .then((c) => {
        if (c && alive.current && currentId.current === id) {
          setState((s) => (s.entry && s.entry.fetchedAt >= c.fetchedAt ? s : { ...s, entry: c, error: null }));
        }
      })
      .catch(() => {});
  }, [id, cache]);

  useEffect(() => {
    if (id === null) return; // 상태 초기화는 위 렌더 중 조정, currentId 는 layout effect 가 이미 했다
    void readValidCache(cache, id)
      .then((c) => {
        if (alive.current && currentId.current === id && c) setState((s) => (s.entry ? s : { ...s, entry: c }));
      })
      .catch(() => {});
    fetchLatest();
  }, [id, cache, fetchLatest]);

  return { ...state, refresh, reload };
}

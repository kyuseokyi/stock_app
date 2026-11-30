import { useEffect, useState } from 'react';

import { homeFundFigures, homeFundTotal, type HomeFundFigures } from '@/features/home/home-sections';

import { fundRefresher } from './auto-refresh';
import { fundStatusLine, readValidCache, useAutoRefreshStatus, type FundEntry } from './core';
import { fileCache } from './fund-store';

/**
 * 펀드 목록의 캐시를 읽어 행마다 기준일 줄·오른쪽 값(누적수익율·평가금)과 조건부 합계를 만든다 — 홈·내 펀드 화면 공용(웹 hooks/useFundFigures 와 같음).
 * funds 는 등록된 펀드 전부를 넘긴다(합계 조건: 모두 현재평가금·같은 기준일·값이 다 있음, home-sections.homeFundTotal).
 * null 이면 읽지 않는다(목록을 아직 못 읽음·손님). 자동 갱신이 끝날 때마다(status.version) 다시 읽는다.
 */
export function useFundFigures(funds: readonly FundEntry[] | null) {
  const status = useAutoRefreshStatus(fundRefresher);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [figures, setFigures] = useState<Record<string, HomeFundFigures | null>>({});
  const [total, setTotal] = useState<ReturnType<typeof homeFundTotal>>(null);

  useEffect(() => {
    if (!funds || funds.length === 0) return;
    let alive = true;
    const now = Date.now();
    void Promise.all(
      funds.map(async (f) => {
        const entry = await readValidCache(fileCache, f.id).catch(() => null);
        return [f.id, fundStatusLine(entry, now), homeFundFigures(entry?.report ?? null)] as const;
      }),
    ).then((rows) => {
      if (!alive) return;
      setLines(Object.fromEntries(rows.map(([id, line]) => [id, line])));
      setFigures(Object.fromEntries(rows.map(([id, , fig]) => [id, fig])));
      setTotal(homeFundTotal(rows.map(([, , fig]) => fig)));
    });
    return () => {
      alive = false;
    };
  }, [funds, status.version]);

  return { lines, figures, total, running: status.running };
}

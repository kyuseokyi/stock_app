import { useEffect, useState } from 'react'
import { fundStatusLine, readValidCache, useAutoRefreshStatus, type FundEntry } from '../lib/fundCore'
import { fundRefresher } from '../lib/fundAutoRefresh'
import { localCache } from '../lib/fundStore'
import { homeFundFigures, homeFundTotal, type HomeFundFigures } from '../lib/homeSections'

/**
 * 펀드 목록의 캐시를 읽어 행마다 기준일 줄·오른쪽 값(누적수익율·평가금)과 조건부 합계를 만든다 — 홈·내 펀드 화면 공용.
 * funds 는 등록된 펀드 전부를 넘긴다(합계 조건: 모두 현재평가금·같은 기준일·값이 다 있음, lib/homeSections.homeFundTotal).
 * 자동 갱신이 끝날 때마다(status.version) 다시 읽는다. running 은 '확인 중…' 표시에 쓴다.
 */
export function useFundFigures(funds: readonly FundEntry[]) {
  const status = useAutoRefreshStatus(fundRefresher)
  const [lines, setLines] = useState<Record<string, string>>({})
  const [figures, setFigures] = useState<Record<string, HomeFundFigures | null>>({})
  const [total, setTotal] = useState<ReturnType<typeof homeFundTotal>>(null)

  useEffect(() => {
    if (funds.length === 0) return
    let alive = true
    const now = Date.now()
    void Promise.all(
      funds.map(async (f) => {
        const entry = await readValidCache(localCache, f.id)
        return [f.id, fundStatusLine(entry, now), homeFundFigures(entry?.report ?? null)] as const
      }),
    ).then((rows) => {
      if (!alive) return
      setLines(Object.fromEntries(rows.map(([id, line]) => [id, line])))
      setFigures(Object.fromEntries(rows.map(([id, , fig]) => [id, fig])))
      setTotal(homeFundTotal(rows.map(([, , fig]) => fig)))
    })
    return () => {
      alive = false
    }
  }, [funds, status.version])

  return { lines, figures, total, running: status.running }
}

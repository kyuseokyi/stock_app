import { useEffect, useState, type KeyboardEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { deleteKeywords, putKeywords, type ReasonSource, type SurgeStock } from '../../api/dailySurge'
import { apiErrorMessage } from '../../lib/apiError'
import { naverNewsSearchUrl, routineQueries } from '../../lib/dailySurge'
import { showToast } from '../../lib/toast'

// 상승·하락 원인 키워드 — 자동 수집(공개 RSS·Google News 제목 → 규칙 추출 → AI 정제) 결과를 보여 주고, 관리자가 고치거나 되돌린다.
// 수정은 날짜·종목별로 따로 저장돼 다음 자동 집계가 덮어쓰지 않는다. 네이버 검색 결과는 키워드에 쓰지 않는다(약관).
// 설계 docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md
const MAX_KEYWORDS = 5
const MAX_LEN = 20

const SOURCE_LABEL: Record<ReasonSource, string> = { manual: '수동 수정', hybrid: 'AI 정제', rule: '자동 추출' }

const clean = (raw: string): string => raw.trim().replace(/^#+/, '').trim()

interface Props {
  date: string
  stock: SurgeStock
  onSaved: () => void
  /** 키워드 태그를 누르면 목록을 그 키워드로 거른다 */
  onKeyword?: (keyword: string) => void
}

export default function KeywordEditor({ date, stock, onSaved, onKeyword }: Props) {
  const keywords = stock.reason_keywords ?? []
  const source = stock.reason_source ?? null
  const meta = stock.reason_meta ?? null
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<string[]>(keywords)
  const [input, setInput] = useState('')
  const [summary, setSummary] = useState(stock.reason_summary ?? '')
  const [usLinked, setUsLinked] = useState(!!stock.reason_us_linked)
  const putM = useMutation({ mutationFn: putKeywords })
  const deleteM = useMutation({ mutationFn: () => deleteKeywords(date, stock.ticker) })
  const busy = putM.isPending || deleteM.isPending

  const reset = () => {
    setDraft(stock.reason_keywords ?? [])
    setInput('')
    setSummary(stock.reason_summary ?? '')
    setUsLinked(!!stock.reason_us_linked)
  }
  // 다른 종목·날짜로 바뀌거나 저장 뒤 새 값을 받으면 보기 모드로
  useEffect(() => { reset(); setEditing(false) }, [date, stock])

  /** 입력칸의 말(쉼표로 여러 개 가능)을 태그로 더한 결과 */
  const withInput = (list: string[], text: string): string[] => {
    const out = [...list]
    for (const part of text.split(',')) {
      const k = clean(part).slice(0, MAX_LEN)
      if (k && !out.some((x) => x.toLowerCase() === k.toLowerCase()) && out.length < MAX_KEYWORDS) out.push(k)
    }
    return out
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      setDraft((cur) => withInput(cur, input))
      setInput('')
    }
  }

  const save = async () => {
    const list = withInput(draft, input)
    try {
      await putM.mutateAsync({ date, ticker: stock.ticker, keywords: list, summary: summary.trim() || null, us_linked: usLinked })
      setEditing(false)
      onSaved()
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }
  const restore = async () => {
    try {
      await deleteM.mutateAsync()
      onSaved()
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }

  const first = meta?.first_source ?? null
  return (
    <section className="flex flex-col gap-2 rounded-field bg-fill p-3" aria-label="상승·하락 원인 키워드">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
          상승·하락 원인 키워드
          {source && <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-normal text-ink-muted">{SOURCE_LABEL[source]}</span>}
        </h3>
        {!editing && (
          <div className="flex gap-2">
            {source === 'manual' && (
              <button type="button" onClick={restore} disabled={busy}
                className="min-h-[36px] rounded-btn bg-surface px-3 text-xs text-ink disabled:opacity-50">자동값 복원</button>
            )}
            <button type="button" onClick={() => setEditing(true)}
              className="min-h-[36px] rounded-btn bg-surface px-3 text-xs font-medium text-brand-strong">키워드 수정</button>
          </div>
        )}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          {draft.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label="고른 키워드">
              {draft.map((k) => (
                <li key={k}>
                  <button type="button" aria-label={`키워드 ${k} 빼기`} onClick={() => setDraft((cur) => cur.filter((x) => x !== k))}
                    className="min-h-[36px] rounded-full bg-surface px-3 text-xs text-ink">#{k} ×</button>
                </li>
              ))}
            </ul>
          )}
          <label htmlFor={`kw-input-${stock.ticker}`} className="text-xs text-ink-muted">
            키워드 (쉼표·엔터로 구분, 최대 {MAX_KEYWORDS}개)
          </label>
          <input id={`kw-input-${stock.ticker}`} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKeyDown}
            disabled={draft.length >= MAX_KEYWORDS} maxLength={MAX_LEN * MAX_KEYWORDS}
            placeholder={draft.length >= MAX_KEYWORDS ? '최대 개수입니다' : '예: 양자내성암호, NSA권고'}
            className="h-10 rounded-field bg-surface px-2 text-sm text-ink" />
          <label htmlFor={`kw-summary-${stock.ticker}`} className="text-xs text-ink-muted">한 줄 촉매 요약</label>
          <input id={`kw-summary-${stock.ticker}`} value={summary} maxLength={300} onChange={(e) => setSummary(e.target.value)}
            placeholder="예: 미국 NSA 양자내성암호 전환 권고 + 미국 보안주 급등"
            className="h-10 rounded-field bg-surface px-2 text-sm text-ink" />
          <label className="flex min-h-[36px] items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={usLinked} onChange={(e) => setUsLinked(e.target.checked)} />
            전날 미국장 연동
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { reset(); setEditing(false) }}
              className="min-h-[36px] rounded-btn bg-surface px-3 text-xs text-ink">키워드 수정 취소</button>
            <button type="button" onClick={save} disabled={busy}
              className="min-h-[36px] rounded-btn bg-brand px-3 text-xs font-medium text-ink disabled:opacity-50">키워드 저장</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {keywords.length > 0 ? (
            <ul className="flex flex-wrap gap-1" aria-label="원인 키워드">
              {keywords.map((k) => (
                <li key={k}>
                  {onKeyword ? (
                    <button type="button" onClick={() => onKeyword(k)} aria-label={`키워드 ${k} 종목만 보기`}
                      className="min-h-[32px] rounded-full bg-brand-soft px-2.5 text-xs font-medium text-brand-strong hover:underline">#{k}</button>
                  ) : (
                    <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand-strong">#{k}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">
              {source === 'manual' ? '키워드를 비워 두었습니다.' : '아직 자동으로 찾은 키워드가 없습니다. 아래 검색 루틴으로 찾아 직접 적어 주세요.'}
            </p>
          )}
          {stock.reason_summary && <p className="text-sm text-ink">{stock.reason_summary}</p>}
          {stock.reason_us_linked && (
            <p className="text-xs text-ink">🇺🇸 미국장 연동{meta?.us_note ? ` — ${meta.us_note}` : ''}</p>
          )}
          {first?.url && (
            <a href={first.url} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-[32px] w-fit items-center text-xs text-brand-strong hover:underline">
              첫 보도 {first.time} {first.press} · 원문 보기 ↗
            </a>
          )}
        </div>
      )}
      <p className="text-xs text-ink-muted">기사 제목·공시로 자동 추출합니다(본문·네이버 검색 결과는 쓰지 않음). 수정하면 날짜별로 남습니다.</p>
    </section>
  )
}

/** 1클릭 외부 검색 — 네이버 뉴스 최신순·1일 검색 페이지를 새 탭으로 연다(API 호출·저장 없음) */
export function SearchRoutineLinks({ stock }: { stock: SurgeStock }) {
  return (
    <section className="flex flex-col gap-2" aria-label="원인 찾기 검색">
      <h3 className="text-sm font-bold text-ink">원인 찾기 검색 (새 탭)</h3>
      <div className="flex flex-wrap gap-1.5">
        {routineQueries(stock).map((q) => (
          <a key={q} href={naverNewsSearchUrl(q)} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-[36px] items-center rounded-btn bg-fill px-3 text-xs text-ink hover:bg-brand-soft">
            {q} ↗
          </a>
        ))}
      </div>
    </section>
  )
}

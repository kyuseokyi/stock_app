import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { cancelPushSend, createFundNotice, listPushSends, previewFundNotice, sendTestPush } from '../api/fundNotices'
import Pagination from '../components/Pagination'
import { createPushTemplate, deletePushTemplate, listPushTemplates, updatePushTemplate } from '../api/pushTemplates'
import { apiErrorDetail, apiErrorMessage } from '../lib/apiError'
import { minScheduleLocal, renderPushText, todayKst } from '../lib/pushText'
import { showToast } from '../lib/toast'
import type { FundNoticePreviewOut, PushSendMode, PushSendOut, PushTemplateOut } from '../types/api'
import { confirmAction } from '@/lib/confirm'

const TAB_LABEL = { send: '발송', templates: '문구 템플릿', test: '테스트 알림' } as const
const MODE_LABEL: Record<PushSendMode, string> = { now: '즉시', test: '테스트', scheduled: '예약' }
const STATUS_LABEL: Record<PushSendOut['status'], string> = {
  scheduled: '예약됨', sending: '발송 중', done: '완료', failed: '실패', cancelled: '취소',
}
const STATUS_CLASS: Record<PushSendOut['status'], string> = {
  scheduled: 'bg-amber-100 text-amber-700',
  sending: 'bg-indigo-100 text-indigo-700',
  done: 'bg-green-100 text-green-700',
  failed: 'bg-red-100 text-red-700',
  cancelled: 'bg-slate-100 text-slate-500',
}
const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden'
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '-')

function errorCode(e: unknown): string | undefined {
  const d: unknown = apiErrorDetail(e)
  return typeof d === 'object' && d !== null && 'code' in d ? String((d as { code: unknown }).code) : undefined
}

// 펀드 리포트 알림 — 작성·발송(테스트/즉시/예약) · 발송 이력 · 문구 템플릿 · 단순 테스트 알림
export default function FundNoticesPage() {
  const [tab, setTab] = useState<'send' | 'templates' | 'test'>('send')
  return (
    <div>
      <h2 className="mb-6 text-2xl font-bold text-slate-900">펀드 리포트 알림</h2>
      <div className="mb-4 flex gap-2">
        {(['send', 'templates', 'test'] as const).map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === t ? 'bg-indigo-600 text-white' : 'border border-slate-200 bg-white text-slate-600'}`}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {tab === 'send' ? <SendPanel /> : tab === 'templates' ? <TemplatesPanel /> : <TestPushPanel />}
    </div>
  )
}

const SENDS_PAGE_SIZE = 30 // 발송 이력 한 쪽 크기(기존에 한 번에 보이던 30건과 맞춤)

function SendPanel() {
  const [date, setDate] = useState(todayKst())
  const [templates, setTemplates] = useState<PushTemplateOut[]>([])
  const [templateId, setTemplateId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [preview, setPreview] = useState<FundNoticePreviewOut | null>(null)
  const [scheduleAt, setScheduleAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [sends, setSends] = useState<PushSendOut[]>([])
  const [sendPage, setSendPage] = useState(1)
  const [sendTotal, setSendTotal] = useState(0)
  const sendPages = Math.max(1, Math.ceil(sendTotal / SENDS_PAGE_SIZE))

  // 발송 이력 한 쪽 — 서버는 limit/offset + total 을 준다(응답 모양은 그대로)
  const loadSends = useCallback(async () => {
    try {
      const res = await listPushSends(SENDS_PAGE_SIZE, (sendPage - 1) * SENDS_PAGE_SIZE)
      const pages = Math.max(1, Math.ceil(res.total / SENDS_PAGE_SIZE))
      if (sendPage > pages) {
        setSendPage(pages) // 이력이 줄어 쪽이 넘치면 마지막 쪽으로(바뀐 쪽으로 다시 불러온다)
        return
      }
      setSends(res.items)
      setSendTotal(res.total)
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }, [sendPage])

  // 새로 보낸 건은 맨 위에 생기므로 1쪽으로 간다(이미 1쪽이면 바로 다시 불러온다)
  const loadSendsFirstPage = useCallback(async () => {
    if (sendPage !== 1) setSendPage(1)
    else await loadSends()
  }, [sendPage, loadSends])

  const loadPreview = useCallback(async () => {
    if (!date) return
    try {
      setPreview(await previewFundNotice(date))
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }, [date])

  const applyTemplate = (t: PushTemplateOut) => {
    setTemplateId(t.id)
    setTitle(t.title)
    setBody(t.body)
  }

  useEffect(() => {
    void listPushTemplates()
      .then((list) => {
        setTemplates(list)
        const first = list[0]
        if (!first) return
        // 사용자가 이미 입력한 값은 유지하고, 비어 있을 때만 첫 템플릿으로 채운다
        setTitle((cur) => cur || first.title)
        setBody((cur) => cur || first.body)
        setTemplateId((cur) => cur ?? first.id)
      })
      .catch((e) => showToast(apiErrorMessage(e), { icon: '⚠️' }))
  }, [])

  useEffect(() => {
    void loadSends()
  }, [loadSends])

  useEffect(() => {
    void loadPreview()
  }, [loadPreview])

  // 발송 중 행이 있으면 5초마다 이력·미리보기 새로고침
  useEffect(() => {
    if (!sends.some((s) => s.status === 'sending')) return
    const id = setInterval(() => {
      void loadSends()
      void loadPreview()
    }, 5000)
    return () => clearInterval(id)
  }, [sends, loadSends, loadPreview])

  async function submit(mode: PushSendMode, force = false): Promise<void> {
    if (!title.trim() || !body.trim()) {
      showToast('제목과 본문을 입력하세요.', { icon: '⚠️' })
      return
    }
    if (mode === 'scheduled' && !scheduleAt) {
      showToast('예약 시각을 입력하세요.', { icon: '⚠️' })
      return
    }
    // 즉시 발송은 되돌릴 수 없다 — 대상 기기 수를 보여 주고 한 번 묻는다(force 재시도는 이미 물은 뒤라 건너뜀).
    // 묻는 동안에도 busy 로 버튼을 막아 연타로 확인창·발송이 두 번 나가지 않게 하고, 기기 수는 묻기 직전에 새로 받는다.
    if (mode === 'now' && !force) {
      setBusy(true)
      let n = preview?.target_count
      try {
        const fresh = await previewFundNotice(date)
        setPreview(fresh)
        n = fresh.target_count
      } catch {
        // 미리보기를 못 받아도 확인은 묻는다(마지막으로 본 수 또는 '전체')
      }
      const who = n == null ? '대상 기기 전체' : `대상 기기 ${n.toLocaleString('ko-KR')}대`
      const ok = await confirmAction(`${who}에 지금 바로 알림을 보낼까요? 보낸 알림은 되돌릴 수 없어요.`,
        { danger: true, confirmLabel: '지금 발송' })
      if (!ok) {
        setBusy(false)
        return
      }
    }
    setBusy(true)
    try {
      await createFundNotice({
        date, title, body, mode, template_id: templateId, force,
        ...(mode === 'scheduled' ? { scheduled_at: new Date(scheduleAt).toISOString() } : {}),
      })
      showToast(mode === 'test' ? '내 기기로 테스트 발송했어요.' : mode === 'now' ? '발송을 시작했어요.' : '예약했어요.', { icon: '✅' })
      await Promise.all([loadSendsFirstPage(), loadPreview()])
    } catch (e) {
      if (errorCode(e) === 'already_sent' && !force) {
        if (await confirmAction('이 기준일에 이미 보냈거나 예약된 알림이 있어요. 그래도 보낼까요?')) await submit(mode, true)
      } else {
        showToast(apiErrorMessage(e), { icon: '⚠️' })
      }
    } finally {
      setBusy(false)
    }
  }

  async function onCancel(id: number) {
    if (!await confirmAction('예약을 취소할까요?')) return
    try {
      await cancelPushSend(id)
      showToast('예약을 취소했어요.', { icon: '✅' })
      await Promise.all([loadSends(), loadPreview()])
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }

  const myDevices = preview?.my_device_count ?? 0

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-slate-600">
            기준일
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </label>
          <label className="text-sm text-slate-600">
            템플릿
            <select
              value={templateId ?? ''}
              onChange={(e) => {
                const t = templates.find((x) => x.id === Number(e.target.value))
                if (t) applyTemplate(t)
                else setTemplateId(null)
              }}
              className={inputClass}
            >
              <option value="">직접 입력</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm text-slate-600">
          제목 <span className="text-slate-400">({title.length}/100)</span>
          <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </label>
        <label className="block text-sm text-slate-600">
          본문 <span className="text-slate-400">({body.length}/500) · {'{date}'} 는 기준일(M월 D일)로 바뀝니다</span>
          <textarea value={body} maxLength={500} rows={2} onChange={(e) => setBody(e.target.value)} className={inputClass} />
        </label>

        <div className="rounded-xl bg-slate-100 p-3">
          <p className="mb-1 text-xs text-slate-500">폰 알림 미리보기</p>
          <div className="rounded-lg bg-white p-3 shadow-xs">
            <p className="text-sm font-semibold text-slate-900">{renderPushText(title, date) || '제목'}</p>
            <p className="text-sm text-slate-600">{renderPushText(body, date) || '본문'}</p>
          </div>
        </div>

        <p className="text-sm text-slate-600">
          대상 기기 <b>{preview?.target_count ?? '-'}</b>대
          {preview?.already_sent && preview.last_send ? (
            <span className="ml-2 text-amber-600">
              · 이 기준일 {STATUS_LABEL[preview.last_send.status]} ({fmt(preview.last_send.scheduled_at ?? preview.last_send.started_at)})
            </span>
          ) : null}
        </p>

        <div className="flex flex-wrap items-end gap-2">
          <button
            disabled={busy || myDevices === 0}
            onClick={() => void submit('test')}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            title={myDevices === 0 ? '앱에서 관리자 계정으로 로그인·알림 허용한 기기가 없어요' : undefined}
          >
            테스트 발송 (내 기기 {myDevices}대)
          </button>
          <button
            disabled={busy}
            onClick={() => void submit('now')}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            지금 발송
          </button>
          <label className="text-sm text-slate-600">
            예약 시각
            <input
              type="datetime-local"
              min={minScheduleLocal()}
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              className={inputClass}
            />
          </label>
          <button
            disabled={busy || !scheduleAt}
            onClick={() => void submit('scheduled')}
            className="rounded-lg border border-indigo-300 bg-white px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
          >
            예약 발송
          </button>
        </div>
      </section>

      <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              {['기준일', '제목', '종류', '상태', '대상', '성공/실패', '보낸 사람', '시각', ''].map((h, i) => (
                <th key={i} className="px-4 py-3 font-medium">{h || <span className="sr-only">동작</span>}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sends.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">발송 이력이 없습니다.</td></tr>
            ) : (
              sends.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">{s.ref_date}</td>
                  <td className="px-4 py-3">{renderPushText(s.title, s.ref_date)}</td>
                  <td className="px-4 py-3">{MODE_LABEL[s.mode]}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLASS[s.status]}`}>{STATUS_LABEL[s.status]}</span>
                  </td>
                  <td className="px-4 py-3">{s.target_count}</td>
                  <td className="px-4 py-3">{s.success_count}/{s.failure_count}</td>
                  <td className="px-4 py-3">{s.created_by_nickname ?? '-'}</td>
                  <td className="px-4 py-3">{fmt(s.mode === 'scheduled' ? s.scheduled_at : s.started_at)}</td>
                  <td className="px-4 py-3">
                    {s.status === 'scheduled' ? (
                      <button onClick={() => void onCancel(s.id)} className="text-sm font-medium text-red-500 hover:text-red-700">취소</button>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <Pagination page={sendPage} pages={sendPages} total={sendTotal} onChange={setSendPage} unit="건" />
      </section>
    </div>
  )
}

function TemplatesPanel() {
  const [list, setList] = useState<PushTemplateOut[]>([])
  const [editing, setEditing] = useState<PushTemplateOut | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')

  const load = useCallback(async () => {
    try {
      setList(await listPushTemplates())
    } catch (e) {
      showToast(apiErrorMessage(e), { icon: '⚠️' })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function startEdit(t: PushTemplateOut | null) {
    setEditing(t)
    setTitle(t?.title ?? '')
    setBody(t?.body ?? '')
  }

  async function onSave(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !body.trim()) {
      showToast('제목과 본문을 입력하세요.', { icon: '⚠️' })
      return
    }
    try {
      if (editing) await updatePushTemplate(editing.id, { title, body })
      else await createPushTemplate({ title, body })
      showToast('템플릿을 저장했어요.', { icon: '✅' })
      startEdit(null)
      await load()
    } catch (err) {
      showToast(apiErrorMessage(err), { icon: '⚠️' })
    }
  }

  async function onDelete(t: PushTemplateOut) {
    if (!await confirmAction(`'${t.title}' 템플릿을 삭제할까요?`, { danger: true, confirmLabel: '삭제' })) return
    try {
      await deletePushTemplate(t.id)
      await load()
    } catch (err) {
      showToast(apiErrorMessage(err), { icon: '⚠️' })
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSave} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm font-medium text-slate-700">{editing ? `템플릿 수정 (#${editing.id})` : '새 템플릿'}</p>
        <input value={title} maxLength={100} placeholder="제목" aria-label="템플릿 제목" onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        <textarea
          value={body}
          maxLength={500}
          rows={2}
          aria-label="템플릿 본문"
          placeholder="본문 — {date} 는 기준일(M월 D일)로 바뀝니다"
          onChange={(e) => setBody(e.target.value)}
          className={inputClass}
        />
        <div className="flex gap-2">
          <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">저장</button>
          {editing ? (
            <button type="button" onClick={() => startEdit(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600">취소</button>
          ) : null}
        </div>
      </form>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>{['제목', '본문', '마지막 발송', ''].map((h, i) => <th key={i} className="px-4 py-3 font-medium">{h || <span className="sr-only">동작</span>}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((t) => (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">{t.title}</td>
                <td className="px-4 py-3 text-slate-600">{t.body}</td>
                <td className="px-4 py-3">{fmt(t.last_sent_at)}</td>
                <td className="space-x-3 px-4 py-3 text-right">
                  <button onClick={() => startEdit(t)} className="text-sm font-medium text-indigo-600 hover:text-indigo-800">수정</button>
                  <button onClick={() => void onDelete(t)} className="text-sm font-medium text-red-500 hover:text-red-700">삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// 단순 테스트 알림 — 입력한 문구를 그대로 내 기기로. 펀드 리포트·발송 이력과 무관(앱은 탭하면 열기만 한다)
function TestPushPanel() {
  const [title, setTitle] = useState('테스트 알림')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<string | null>(null)
  const ready = title.trim() !== '' && body.trim() !== ''

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    try {
      const r = await sendTestPush({ title: title.trim(), body: body.trim() })
      const at = new Date().toLocaleTimeString('ko-KR', { timeStyle: 'short' })
      setLast(`${at} · 내 기기 ${r.target_count}대로 보냈어요`)
      showToast(`내 기기 ${r.target_count}대로 보냈어요`, { icon: '📨' })
    } catch (err) {
      showToast(apiErrorMessage(err), { icon: '⚠️' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void send(e)} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-500">
        입력한 문구를 <b>관리자 계정으로 로그인하고 알림을 허용한 내 기기</b>로만 보냅니다. 다른 사용자에게는 가지 않고 발송 이력에도 남지 않아요.
        앱이 화면에 떠 있으면 알림이 보이지 않을 수 있으니 앱을 닫거나 다른 화면으로 나간 뒤 보내세요.
      </p>
      <label className="block text-sm text-slate-600">
        제목 <span className="text-slate-400">({title.length}/100)</span>
        <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
      </label>
      <label className="block text-sm text-slate-600">
        본문 <span className="text-slate-400">({body.length}/500)</span>
        <textarea value={body} maxLength={500} rows={2} onChange={(e) => setBody(e.target.value)} className={inputClass} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={!ready || busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
        >
          {busy ? '보내는 중…' : '내 기기로 보내기'}
        </button>
        {last && <span className="text-sm text-slate-500">{last}</span>}
      </div>
    </form>
  )
}

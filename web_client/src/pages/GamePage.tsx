import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import LoginModal from '../components/LoginModal'
import Button from '../components/ui/Button'
import Card from '../components/ui/Card'
import EmptyState from '../components/ui/EmptyState'
import AcademyModal from '../components/game/AcademyModal'
import ActivePositionCard from '../components/game/ActivePositionCard'
import ChartQuizModal from '../components/game/ChartQuizModal'
import CoachBanner from '../components/game/CoachBanner'
import MarketStatusBanner from '../components/game/MarketStatusBanner'
import { useVisibleInterval } from '../hooks/useVisibleInterval'
import { MARKET_STATUS_POLL_MS, shouldPollMarketStatus } from '../lib/gameWs'
import GameHeader from '../components/game/GameHeader'
import GameRulesModal from '../components/game/GameRulesModal'
import LeaderboardModal from '../components/game/LeaderboardModal'
import NudgeToaster from '../components/game/NudgeToaster'
import SrActionModal from '../components/game/SrActionModal'
import { srEventName, type SrLevel } from '../lib/srLevels'
import { SrWatcher, type SrEvent } from '../lib/srWatch'
import OrderPanel from '../components/game/OrderPanel'
import QuestModal from '../components/game/QuestModal'
import QuizBanner from '../components/game/QuizBanner'
import SentimentBar from '../components/game/SentimentBar'
import StreakRewardModal from '../components/game/StreakRewardModal'
import TradingChart from '../components/game/TradingChart'
import { useGameAccess } from '../hooks/useGameAccess'
import { useGameRules } from '../hooks/useGameRules'
import { gameVisible } from '../lib/marketAccess'
import { useGameWebSocket } from '../hooks/useGameWebSocket'
import { canPartialClose } from '../lib/partialClose'
import { isQuizPrimeTime } from '../lib/quiz'
import { useAuthStore } from '../store/auth'
import { useTradingGameStore } from '../store/tradingGame'
import type { Leverage, OrderOptions, Ratio, Side } from '../types/game'
import { useEduGameAccess, useRealMarketSwitch } from '../hooks/useGameAccess'
import { gameEntryMode } from '../lib/marketAccess'
import EduDailyGamePage from './EduDailyGamePage'

const RANK_POLL_MS = 30_000
const PRIME_CHECK_MS = 60_000

type ActiveModal = 'ranking' | 'rules' | 'quest' | 'academy' | 'quiz' | 'streak' | null
type PrivateModal = Exclude<ActiveModal, 'ranking' | 'rules' | null>

// 실제 시세 게임 게이트(A안 설계 3-5) — 요청자 기준 features.real_market 이 true 일 때만 게임 화면을 마운트한다.
// 게임 화면은 마운트되자마자 WS·캔들·장운영 상태를 부르므로, 허용 전에는 마운트하지 않아야 403·WS 차단 요청이 생기지 않는다.
// 메뉴에서는 숨지만 주소로 바로 들어오면 안내 카드. 판단값을 묻는 동안은 '불러오는 중'.
export default function GamePage() {
  const access = useGameAccess()
  // 게임 모드 = 관리자 전역 스위치 REAL_MARKET 하나(edu/features 의 real_market_switch, 사용자별 판정 아님).
  // ON → 실시간 게임만(아래 기존 실시간 게이트 그대로) / OFF → 가상 데이터(교육용 종가) 게임만 / 둘 다 닫힘 → 안내 카드.
  // 두 게임을 함께 보이거나 전환하는 탭은 두지 않는다.
  const eduAccess = useEduGameAccess()
  const realMarketSwitch = useRealMarketSwitch()
  const entry = gameEntryMode(access, eduAccess, realMarketSwitch)
  if (entry === 'loading') return <p className="py-16 text-center text-ink-muted">불러오는 중…</p>
  if (entry === 'edu') return <EduDailyGamePage />
  // 보여 줄 게임 없음(스위치 OFF + 가상 데이터 게임 OFF 등) — 관리자·열람 회원이 주소로 들어와도 실시간 게임을 열지 않는다
  if (entry === 'none') {
    return <EmptyState emoji="🎮" title="지금은 게임을 이용할 수 없어요" description="지금은 열려 있는 게임이 없어요. 다음에 다시 찾아 주세요." />
  }
  if (access === null) return <p className="py-16 text-center text-ink-muted">불러오는 중…</p>
  if (!gameVisible(access)) {
    return (
      <EmptyState
        emoji="🎮"
        title="지금은 게임을 이용할 수 없어요"
        description="실제 시세로 하는 트레이딩 게임은 현재 열려 있지 않아요."
      />
    )
  }
  return <GameScreen />
}

// 실시간 트레이딩 게임 — 상태별 분기: 서버 미설정/시즌 없음 → 준비 중, 연결 실패 → 재시도, 정상 → 트레이딩 화면
// 모달은 한 번에 하나(activeModal). 랭킹·규칙은 공개, 퀘스트·아카데미·퀴즈는 로그인 필요.
function GameScreen() {
  const token = useAuthStore((s) => s.token)
  const userId = useAuthStore((s) => s.user?.id ?? null)
  const expireSession = useAuthStore((s) => s.expireSession)
  const loggedIn = token !== null
  // 스토어 전체 구독 대신 쓰는 필드만 성격별로 고른다(꺼내는 이름은 그대로) — 고르지 않은 필드(toasts 등)가 바뀌어도 다시 그려지지 않는다
  // 시즌·내 상태
  const {
    status, season, account, position, myRank, coach, academyUnlocked, streak, quizDisabled,
    submitting, closing, marketStatus, streamEpoch,
  } = useTradingGameStore(useShallow((s) => ({
    status: s.status, season: s.season, account: s.account, position: s.position, myRank: s.myRank, coach: s.coach,
    academyUnlocked: s.academyUnlocked, streak: s.streak, quizDisabled: s.quizDisabled,
    submitting: s.submitting, closing: s.closing, marketStatus: s.marketStatus, streamEpoch: s.streamEpoch,
  })))
  // 실시간 시세(틱마다 바뀜)
  const { lastPrice, sentiment } = useTradingGameStore(useShallow((s) => ({ lastPrice: s.lastPrice, sentiment: s.sentiment })))
  // 동작 함수(참조가 바뀌지 않음)
  const { loadSeason, loadPrivate, resetPrivate, refreshRank, placeOrder, closePosition, loadMarketStatus } = useTradingGameStore(
    useShallow((s) => ({
      loadSeason: s.loadSeason, loadPrivate: s.loadPrivate, resetPrivate: s.resetPrivate, refreshRank: s.refreshRank,
      placeOrder: s.placeOrder, closePosition: s.closePosition, loadMarketStatus: s.loadMarketStatus,
    })),
  )
  const [loginOpen, setLoginOpen] = useState(false)
  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const pushToast = useTradingGameStore((s) => s.pushToast)

  // 지지·저항 대응(설계 2026-10-27 §7) — 포지션 보유 + 페이지가 보이는 중일 때만 틱마다 감지.
  // 조건이 빠지면 reset(돌아왔을 때 그사이 움직임으로 모달이 바로 뜨지 않게 기준부터)
  const [srLevels, setSrLevels] = useState<SrLevel[]>([])
  const [srEvent, setSrEvent] = useState<SrEvent | null>(null)
  const watcherRef = useRef(new SrWatcher())
  const hasPosition = position !== null
  useEffect(() => {
    const w = watcherRef.current
    if (!loggedIn || !hasPosition || lastPrice === null || document.visibilityState !== 'visible') {
      w.reset()
      return
    }
    const events = w.update(srLevels, lastPrice, Date.now())
    // 다른 모달이 열려 있으면 버린다(재알림 간격은 이미 적용됨)
    if (events.length > 0 && activeModal === null && !loginOpen) setSrEvent((cur) => cur ?? events[0])
  }, [lastPrice, srLevels, hasPosition, loggedIn, activeModal, loginOpen])
  // 포지션이 사라지면 모달 이벤트도 비운다 — 렌더 중 파생 상태 갱신(앱 game.tsx 와 같은 방식)
  if (!hasPosition && srEvent !== null) setSrEvent(null)
  const [primeTime, setPrimeTime] = useState(() => isQuizPrimeTime(new Date()))
  const rulesState = useGameRules() // 공개 /rules — 페이지당 1회 요청(규칙 모달·수수료 안내·심리 바 주기)
  const ready = status === 'ready'

  useEffect(() => {
    loadSeason()
  }, [loadSeason])

  // 장운영 상태 배너 초기값 — 화면을 열 때·WS 재연결/화면 복귀(streamEpoch) 때. 이후 변화는 WS market_status
  useEffect(() => {
    if (ready) void loadMarketStatus()
  }, [ready, season?.ticker, streamEpoch, loadMarketStatus])
  // 배너가 떠 있는 동안만 재조회 — 해제 이벤트를 놓쳐 서버가 시간 초과로 정상 처리한 경우에도 배너가 내려가게
  useVisibleInterval(() => void loadMarketStatus(), MARKET_STATUS_POLL_MS, ready && shouldPollMarketStatus(marketStatus))

  // 로그인 상태가 바뀌면 개인 데이터 로드/초기화
  useEffect(() => {
    if (!ready) return
    if (loggedIn) loadPrivate()
    else resetPrivate()
  }, [ready, loggedIn, loadPrivate, resetPrivate])

  // 로그아웃 시 로그인 전용 모달 닫기(랭킹·규칙은 공개라 유지)
  useEffect(() => {
    if (!loggedIn) setActiveModal((m) => (m === 'ranking' || m === 'rules' ? m : null))
  }, [loggedIn])

  // 보유 중 실시간 ROI 로 순위가 움직이므로 주기적으로 갱신
  useEffect(() => {
    if (!ready || !loggedIn) return
    const t = setInterval(() => refreshRank(), RANK_POLL_MS)
    return () => clearInterval(t)
  }, [ready, loggedIn, refreshRank])

  // 장 마감 후/주말 퀴즈 배너 — 1분마다 재판정(페이지를 켜 둔 채 15:30 을 넘기는 경우)
  useEffect(() => {
    const t = setInterval(() => setPrimeTime(isQuizPrimeTime(new Date())), PRIME_CHECK_MS)
    return () => clearInterval(t)
  }, [])

  // 4401 → 로그아웃 + 안내(reason 'SESSION_REPLACED' = 다른 기기 로그인, 그 외 만료)
  useGameWebSocket(token, ready, (reason) =>
    expireSession(token, reason === 'SESSION_REPLACED' ? 'replaced' : 'expired'),
  )

  if (status === 'unavailable' || status === 'no-season') {
    return (
      <EmptyState
        emoji="🎮"
        title="시즌을 준비하고 있어요"
        description="곧 실시간 가상 트레이딩이 열려요. 조금만 기다려 주세요!"
      />
    )
  }
  if (status === 'error') {
    return (
      <EmptyState
        emoji="🔌"
        title="게임 서버에 연결할 수 없어요"
        description="잠시 후 다시 시도해 주세요."
        action={<Button onClick={() => loadSeason()}>다시 시도</Button>}
      />
    )
  }
  if (!ready || !season) return <p className="py-16 text-center text-ink-muted">불러오는 중…</p>

  const handleOrder = (side: Side, ratio: Ratio, leverage: Leverage, opts?: OrderOptions) => {
    if (!loggedIn) {
      setLoginOpen(true)
      return
    }
    placeOrder(side, ratio, leverage, opts)
  }

  const openPrivate = (m: PrivateModal) => {
    if (!loggedIn) {
      setLoginOpen(true)
      return
    }
    setActiveModal(m)
  }
  const closeModal = () => setActiveModal(null)

  return (
    // lg 미만은 OrderPanel 이 화면 아래 고정 바 → 마지막 내용이 가리지 않게 그 높이만큼 아래 여백.
    // lg 이상은 2단(왼쪽 차트·정보 / 오른쪽 주문 패널이 스크롤을 따라옴) — 노트북에서도 버튼이 늘 보이게
    <div className="space-y-3 pb-32 sm:space-y-4 lg:pb-0">
      <GameHeader
        season={season}
        account={account}
        myRank={myRank}
        loggedIn={loggedIn}
        streak={streak}
        showQuiz={!quizDisabled}
        onOpenRanking={() => setActiveModal('ranking')}
        onOpenQuest={() => openPrivate('quest')}
        onOpenQuiz={() => openPrivate('quiz')}
        onOpenStreak={() => openPrivate('streak')}
        onOpenRules={() => setActiveModal('rules')}
      />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-4">
        <div className="space-y-3 sm:space-y-4">
          {/* 차트를 위로 — 모바일에서 차트와 하단 주문 바가 한 화면에 들어오게. 코치·심리·안내는 차트 아래 */}
          <MarketStatusBanner status={marketStatus} />
          <TradingChart ticker={season.ticker} lastPrice={lastPrice} coach={coach} position={position} onSrLevels={setSrLevels} />
          {position && (
            <ActivePositionCard
              position={position}
              lastPrice={lastPrice}
              closing={closing}
              onClose={() => closePosition()}
              partialClose={canPartialClose(rulesState.rules, position.pnl_amount)}
              onPartialClose={(portion) => void closePosition(portion)}
            />
          )}
          {!loggedIn && (
            // 비로그인 — 주문 버튼은 눌러도 로그인 창만 뜨므로, 무엇을 하는 곳인지와 참여 방법을 먼저 알린다
            <Card className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-extrabold text-ink">로그인하고 참여해 보세요</h2>
                <p className="mt-0.5 text-sm text-ink-muted">가상 자금으로 실시간 시세에 상승·하락 주문을 넣고 주간 순위를 겨뤄요. 실제 돈은 들지 않아요.</p>
              </div>
              <Button onClick={() => setLoginOpen(true)} className="shrink-0">로그인</Button>
            </Card>
          )}
          <CoachBanner coach={coach} />
          <SentimentBar sentiment={sentiment} intervalSec={rulesState.rules?.sentiment_interval_sec} />
          {primeTime && !quizDisabled && <QuizBanner onOpen={() => openPrivate('quiz')} />}
        </div>
        {/* top: 고정 헤더(약 101px) 아래 여백 */}
        <aside className="lg:sticky lg:top-[7.5rem]">
          <OrderPanel
            hasPosition={position !== null}
            academyUnlocked={academyUnlocked}
            submitting={submitting}
            onOrder={handleOrder}
            onLockedLeverage={() => openPrivate('academy')}
            feePct={rulesState.rules?.fee_roundtrip_pct ?? null}
            onOpenRules={() => setActiveModal('rules')}
          />
        </aside>
      </div>
      {/* 모달은 NudgeToaster 보다 먼저 렌더 — 같은 z-40 에서 토스트가 모달 위에 보이게 */}
      {activeModal === 'ranking' && <LeaderboardModal seasonId={season.id} seasonPeriod={season.period} myUserId={userId} onClose={closeModal} />}
      {activeModal === 'rules' && <GameRulesModal rulesState={rulesState} season={season} onClose={closeModal} />}
      {activeModal === 'quest' && <QuestModal onClose={closeModal} />}
      {activeModal === 'academy' && <AcademyModal onClose={closeModal} />}
      {activeModal === 'quiz' && <ChartQuizModal onClose={closeModal} />}
      {activeModal === 'streak' && <StreakRewardModal onClose={closeModal} />}
      {srEvent !== null && position !== null && (
        <SrActionModal
          event={srEvent}
          name={srEvent.name ?? srEventName(srEvent.type)}
          position={position}
          closing={closing}
          onClosePosition={() => {
            setSrEvent(null)
            void closePosition()
          }}
          partialClose={canPartialClose(rulesState.rules, position.pnl_amount)}
          onPartialClose={(portion) => {
            setSrEvent(null)
            void closePosition(portion)
          }}
          onHold={() => {
            setSrEvent(null)
            pushToast({ kind: 'info', icon: '✊', message: '홀딩을 선택했어요. 다음 지지·저항에서 다시 알려 드릴게요.' })
          }}
          onDismiss={() => setSrEvent(null)}
        />
      )}
      <NudgeToaster />
      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
    </div>
  )
}

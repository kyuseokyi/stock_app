# 신용잔고·시장 자금 Phase 4 (market_web 화면) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** market_web 에 `/credit`(신용·자금 현황) 화면을 만들고, 종목 상세 4곳에 신용잔고 카드(StockCreditCard)를 넣고, 조건검색에 신용 프리셋 2개·신용비율 필터를 더한다.

**Architecture:** Phase 3 의 관리자 REST(`/api/v1/admin/market/credit/*`)를 `api/credit.ts` → `screenerQueries.credit` 로 감싼다. 차트는 이미 쓰는 `lightweight-charts`(명세의 echarts-for-react 대신 — 새 의존성 없음)로 `components/market/CreditCharts.tsx` 에 모은다. 화면 구성(넓은 화면 오른쪽 상세·좁은 화면 전체 화면 시트·머리글 정렬·모바일 정렬 select·쪽 넘김)은 급등락 화면과 같다.

**범위 밖:** web_client·mobile·admin_web 은 고치지 않는다. market_web 의 조건검색 파일은 web_client 복사본이지만, 신용 프리셋·필터는 관리자 전용이라 market_web 에만 더한다(파일 머리 주석에 차이를 적는다).

검증: `cd market_web && npx tsc -b && npx vitest run && npm run build`

---

### Task 1: API·쿼리·포맷
- `api/credit.ts`: 타입 `CreditOverview·CreditSummary·CreditSeriesPoint·CreditRanking·CreditRankItem·CreditStock·CreditStockPoint`, 함수 `getCreditOverview(days)`·`getCreditRanking(params)`·`getCreditStock(ticker, days)`.
- `queries/screenerQueries.ts`: `credit.overview(days)`·`credit.ranking(params)`(같은 조건에서 쪽만 바뀌면 이전 쪽 유지)·`credit.stock(ticker)`.
- `lib/credit.ts`: `fmtEok(억원)` — 1조 이상 `XX.XX조`, 미만 `X,XXX억`; `fmtWonEok(원)`; `fmtSignedEok`; `fmtPct`; 정렬 헬퍼 `CREDIT_SORT_LABEL`·`nextCreditSort`.
- 테스트 `lib/credit.test.ts`: 조·억 경계, 부호, null 은 '–'.

### Task 2: 차트와 StockCreditCard
- `components/market/CreditCharts.tsx`: `MarketFundsChart`(왼쪽 축 신용융자 선 하나 — 전체·코스피·코스닥 중 고른 것, 오른쪽 축 예탁금 선), `StockCreditChart`(잔고 금액 막대 + 잔고 비율 선, 비율은 오른쪽 축). `ResizeObserver` 로 폭 맞춤, 언마운트 때 `remove()`.
- `components/market/StockCreditCard.tsx`: `useQuery(screenerQueries.credit.stock(ticker))`. 머리 `신용잔고 추이 (KIS)` + `기준 매매일 YYYY-MM-DD` + 요약 `잔고비율 X.XX% · 잔고 XXX억 · 5일 +X.X%`, 차트, 안내 한 줄. 데이터 없음·실패면 `showEmpty` 일 때만 "수집된 신용잔고가 없어요", 아니면 아무것도 그리지 않는다.
- 테스트 `StockCreditCard.test.tsx`(차트는 mock): 요약 표시, 빈 결과 숨김, 실패 숨김, `showEmpty` 안내.

### Task 3: `/credit` 화면
- `pages/MarketCredit.tsx`:
  - 위: 금투협 KPI 4장(전체·코스피·코스닥 신용융자 + 전일 대비, 예탁금 + 예탁금 대비 신용 비율 배지), 기간 칩 90·180(기본)·365·730, 신용 선 토글(전체·코스피·코스닥), 차트. 데이터 없으면 안내(키 없음/아직 수집 전 구분). 아래 순위는 독립적으로 보인다.
  - 아래: 탭 4개(`rate_high` 신용비율 상위·`amt_high` 신용금액 상위·`surge_5d` 5일 급증·`drop_5d` 5일 급감), 시장 칩, 표(순위·종목(업종·시장)·신용비율·신용잔고(억)·5일 증감·잔고주수, 머리글 정렬), 좁은 화면 카드 목록 + 정렬 select·방향 토글, 쪽 넘김(30건).
  - 상세: 넓은 화면 오른쪽 `aside`, 좁은 화면 `FullScreenSheet` — StockCreditCard + StockDailyChart + AI 심층 분석·데이터 검증 링크.
- `lib/navPermissions.ts` 종목 분석 그룹에 `{ to: '/credit', label: '신용·자금 현황', icon: '💳', perms: ['SCREENER_VIEW'] }`, `App.tsx` lazy 라우트.
- 테스트 `MarketCredit.test.tsx`: KPI·차트 자리, 금투협 빈 상태에서도 순위 표시, 탭·시장·정렬 바꾸면 조건이 바뀌어 다시 요청·1쪽으로, 행 누르면 상세.

### Task 4: 종목 상세 4곳·조건검색
- `MarketVerify.tsx`(showEmpty), `MaScreenerDetail.tsx`, `dailySurge/DetailPanel.tsx`, `finder/FinderDetail.tsx` 에 `<StockCreditCard ticker=… />`. 해당 화면 테스트에는 카드 mock 을 더한다.
- 조건검색: `types/finder.ts`(프리셋 `credit_high`·`credit_drop`, NumKey `creditRateMin`·`creditRateMax`), `lib/finder.ts`(PRESETS·NUM_KEYS), `FinderFilters.tsx`(행 `신용잔고 비율`). GraphQL 이름은 서버 자동 변환 `creditRateMin`·`creditRateMax` 와 같다.
- 전체 검증·커밋.

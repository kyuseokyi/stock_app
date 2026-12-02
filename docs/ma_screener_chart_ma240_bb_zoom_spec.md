# 5·20 정배열 스크리너 종목 차트 개선 명세서 (240일선 · 볼린저밴드 · 기본 2단계 확대 줌)

> 작성일: 2026-12-02  
> 대상: `market_web` (`/ma-screener` — [`MaScreenerDetail.tsx`](../market_web/src/components/maScreener/MaScreenerDetail.tsx) 및 [`StockDailyChart.tsx`](../market_web/src/leaders/components/screener/StockDailyChart.tsx))  
> 관련 원 명세: [`docs/admin_ma5_20_screener_spec_and_plan.md`](admin_ma5_20_screener_spec_and_plan.md)  
> ⚠️ **회귀 방지 원칙**: `admin_web/`의 동결된 옛 화면(`CLAUDE.md` 8번) 및 `web_client/`는 수정하지 않는다. `StockDailyChart`에 추가하는 신규 props는 모두 기본값 `false` / `undefined`로 두어 다른 화면(`주도주`, `급등락`, `조건검색`, `차트 패턴`)의 차트 모양과 조회 기간을 100% 그대로 유지한다.

---

## 1. 요구사항 요약 (2026-12-02 확정)

`market_web`의 **5·20 정배열 스크리너(`/ma-screener`)** 상세 종목 차트에 아래 3가지를 기본 적용한다.

1. **240일 이동평균선 (`MA240`) 추가** — 기존 5·20·50일선에 더해 1년 장기 추세선(240일선)을 함께 표시.
2. **볼린저밴드 기본값 (`BB(20, 2σ)`) 추가** — 별도 토글 없이 기본 표시(상·하단 실선 + 반투명 채움).
3. **기본 줌 단계 2단계 확대** — 기존 `fitContent()`(약 190봉 전체) 대비 2단계 확대된 기본 뷰(최근 약 **100봉**)로 초기 표시하고, 마우스 휠·드래그로 자유롭게 축소/과거 스크롤 가능.

> 백엔드 API / DB 스키마 변경은 **불필요**하다. (`stock_api` GraphQL `getChartData`가 이미 임의 기간의 일봉 조회를 지원함.)

---

## 2. 세부 기술 설계 (`market_web`)

### 2-1. 240일선 (`showMa240`) 및 조회 기간(룩백) 자동 확장
- **핵심 주의점**:
  - 현재 [`market_web/src/leaders/api/stock.ts`](../market_web/src/leaders/api/stock.ts#L17)의 기본 조회 기간은 `LOOKBACK_DAYS = 280`(달력 280일 ≈ **약 190거래일**)이다.
  - 280일치만 조회하면 거래일 수가 240봉에 못 미쳐 `sma(closes, 240)` 결과가 전부 `null`이 되고 **240일선이 전혀 그려지지 않는다**.
- **해결 규칙**:
  - `StockDailyChart`에 선택 prop `showMa240?: boolean` (기본 `false`) 추가.
  - `showMa240`이 `true`일 때 일봉 조회 달력일을 최소 **`620`일** 이상으로 자동 확장한다(달력 620일 ≈ 약 420거래일 = 240거래일 워밍업 + 최근 약 180거래일 전 구간 표시):
    ```ts
    const MA240_MIN_LOOKBACK_DAYS = 620
    const effectiveLookback = showMa240
      ? Math.max(lookbackDays ?? 280, MA240_MIN_LOOKBACK_DAYS)
      : lookbackDays
    ```
  - 왼쪽 끝 스크롤 과거 이어 받기(`loadOlder`) 시 `draw()`가 전체 `rows`로 `sma(closes, 240)`을 재계산하므로, 과거 구간으로 넘겨도 240일선이 끊기지 않고 이어진다.
  - 상장 후 240거래일 미만인 신규 상장 종목은 `sma` 결과가 `null`인 구간을 자연스럽게 건너뛰어 오류 없이 표시한다.
- **색상 및 범례**:
  - 색상: `MA240_COLOR = '#334155'` (진한 슬레이트 — 기존 `MA5` 초록 `#10b981`, `MA20` 핑크 `#ec4899`, `MA50` 주황 `#f97316`, 볼린저 인디고 `rgba(99, 102, 241, 0.7)`와 명확히 구분되는 국내 MTS 1년선 관례 색).
  - 시리즈 옵션: `lineWidth: 1` (또는 시인성에 따라 `2`), `priceLineVisible: false`, `lastValueVisible: false`.
  - 상단 범례에 `{showMa240 && <span><Swatch color={MA240_COLOR} />240일선</span>}` 표시.

### 2-2. 볼린저밴드 기본값 (`showBollinger`, 기간 20 · 승수 2σ)
- **순수 계산 함수 추가 (`market_web/src/leaders/lib/indicators.ts`)**:
  - 프로젝트 표준인 [`web_client/src/lib/indicators.ts`](../web_client/src/lib/indicators.ts)와 동일한 계산식(`BB_PERIOD = 20`, `BB_K = 2`, 모표준편차 기반 `bollinger()`)을 추가한다:
    ```ts
    export const BB_PERIOD = 20
    export const BB_K = 2
    export interface Band { upper: number; middle: number; lower: number }
    export function bollinger(values: number[], period: number = BB_PERIOD, k: number = BB_K): (Band | null)[]
    ```
- **상·하단 채움 Primitive 이식 (`market_web/src/leaders/lib/bandFill.ts`)**:
  - [`web_client/src/lib/bandFill.ts`](../web_client/src/lib/bandFill.ts)의 `BandFill` 클래스(`ISeriesPrimitive<Time>`, `zOrder: () => 'bottom'`)를 `market_web/src/leaders/lib/bandFill.ts`로 이식해 상·하단 밴드 사이를 캔들 아래 레이어에 반투명 채움으로 그린다.
- **차트 렌더링 규칙 (`StockDailyChart.tsx`)**:
  - 선택 prop `showBollinger?: boolean` (기본 `false`) 추가.
  - 색상(프로젝트 표준 `TradingChart`·`EduChart`와 동일):
    - `BB_COLOR = 'rgba(99, 102, 241, 0.7)'`
    - `BB_FILL = 'rgba(99, 102, 241, 0.07)'`
  - 시리즈 구성:
    - 상단선(`bbUpper`)·하단선(`bbLower`): `color: BB_COLOR`, `lineWidth: 1`, `priceLineVisible: false`, `lastValueVisible: false`, `crosshairMarkerVisible: false`.
    - `BandFill(BB_FILL)`을 `bbUpper.attachPrimitive(band)`로 부착.
    - **중심선 중복 방지**: 볼린저 중심선은 20일 단순이동평균과 동일하다. `showMa5Ma20`이 `true`일 때는 이미 `20일선(#ec4899)`이 그려지므로 별도 중심선을 생략해 선 겹침을 방지하고, `showMa5Ma20`이 `false`일 때만 `bbMiddle`(`LineStyle.Dashed`)을 그린다.
  - `draw()` 안에서 `bollinger(closes)`를 계산해 상·하단(+필요 시 중심) 데이터와 `band.setPoints(...)`를 함께 갱신한다(과거 이어 받기 시에도 자동 연장).
  - 상단 범례에 `{showBollinger && <span><Swatch color={BB_COLOR} />볼린저(20,2)</span>}` 표시.

### 2-3. 기본 줌 2단계 확대 (`initialVisibleBars`)
- **기존 동작과 문제점**:
  - 기존 정배열 스크리너 차트([`MaScreenerDetail.tsx`](../market_web/src/components/maScreener/MaScreenerDetail.tsx#L39))는 `focusFrom` 없이 `StockDailyChart`를 호출해 `chart.timeScale().fitContent()`가 실행되며, 기본 280달력일 기준 약 **190봉**이 한 화면에 들어왔다.
  - 240일선 워밍업을 위해 `effectiveLookback = 620`일로 늘린 상태에서 `fitContent()`를 그대로 두면 약 420봉이 한 화면에 압축되어 오히려 2배 이상 축소되는 문제가 발생한다.
- **줌 2단계 확대 설계**:
  - `StockDailyChart`에 선택 prop `initialVisibleBars?: number` (기본 `undefined`) 추가.
  - 초기 표시 범위 우선순위:
    ```ts
    const fi = focusFrom ? rows.findIndex((c) => c.date >= focusFrom) : -1
    if (fi > 0) {
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, fi - 10), to: rows.length + 2 })
    } else if (initialVisibleBars && rows.length > initialVisibleBars) {
      chart.timeScale().setVisibleLogicalRange({ from: rows.length - initialVisibleBars, to: rows.length + 2 })
    } else {
      chart.timeScale().fitContent()
    }
    ```
  - **정배열 스크리너 기본값: `initialVisibleBars={100}`**
    - 기준 비교: 기존 기본 뷰(`fitContent()`, ≈190봉) → 1단계 확대(≈140봉) → **2단계 확대(≈100봉, 최근 약 4.5~5개월치 일봉)**.
    - 캔들·5/20/50/240일선·볼린저밴드 폭이 한눈에 시원하게 보이며, 왼쪽으로 드래그하거나 축소하면 이미 로드된 420봉과 `watchLeftEdge` 추가 과거 1년치까지 매끈하게 탐색된다.
  - `useEffect` 의존성 배열에 `showMa240`, `showBollinger`, `initialVisibleBars`를 포함한다.

### 2-4. 정배열 스크리너 상세 화면 적용 (`MaScreenerDetail.tsx`)
- [`market_web/src/components/maScreener/MaScreenerDetail.tsx`](../market_web/src/components/maScreener/MaScreenerDetail.tsx#L39)의 `<StockDailyChart>` 호출을 아래처럼 갱신:
  ```tsx
  <StockDailyChart
    ticker={item.ticker}
    high52w={null}
    showMa5Ma20
    showMa240
    showBollinger
    initialVisibleBars={100}
    heightClass="h-72"
  />
  ```
- 상단 범례 예상 표시 순서: `5일선` · `20일선` · `50일선` · `240일선` · `볼린저(20,2)` · `매물대` (컨테이너 폭에 따라 `flex-wrap`으로 자연 줄바꿈, 우측 가격축 `right-16` 여백 유지).

---

## 3. 변경 파일 목록 및 구현 순서 (Claude Code 실행 플랜)

1. **`market_web/src/leaders/lib/indicators.ts`**: `BB_PERIOD`, `BB_K`, `Band`, `bollinger()` 추가.
2. **`market_web/src/leaders/lib/bandFill.ts`** (신규): `web_client/src/lib/bandFill.ts`와 동일한 `BandFill` primitive 추가.
3. **`market_web/src/leaders/components/screener/StockDailyChart.tsx`**:
   - `showMa240`, `showBollinger`, `initialVisibleBars` 선택 props 추가(모두 기본 off/undefined).
   - `showMa240` 시 최소 620일 룩백 자동 적용 및 240일선 시리즈·범례 추가.
   - `showBollinger` 시 볼린저(20,2) 상·하단 + `BandFill` 채움(+ `showMa5Ma20` 미사용 시 중심선 점선) + 범례 추가.
   - `initialVisibleBars` 지정 시 `setVisibleLogicalRange`로 최근 N봉 기본 줌 적용.
4. **`market_web/src/components/maScreener/MaScreenerDetail.tsx`**:
   - `<StockDailyChart>`에 `showMa240`, `showBollinger`, `initialVisibleBars={100}` 전달.
5. **단위 테스트 추가 & 검증**:
   - `market_web/src/leaders/lib/indicators.test.ts`: `sma(240)` 경계값 및 `bollinger(20, 2)` 수치 정확도 검증.
   - `market_web/src/leaders/components/screener/StockDailyChart.test.tsx`:
     - `showMa240` 활성화 시 `getDailyCandles`에 `lookbackDays >= 620` 전달 및 `240일선` 범례 표시 검증.
     - `showBollinger` 활성화 시 `볼린저(20,2)` 범례 표시 검증.
     - `initialVisibleBars={100}` 전달 시 `setVisibleLogicalRange({ from: rows.length - 100, to: rows.length + 2 })` 호출 및 `fitContent` 미호출 검증.
     - 기본 props 호출 시(기존 화면 회귀) `lookbackDays === undefined`, `fitContent()` 호출, `240일선`·`볼린저(20,2)` 범례 미노출 검증.
   - `cd market_web && npm test && npm run build` 전체 통과 확인.

---

## 4. 주의사항 체크리스트
- [ ] **`admin_web` / `web_client` 미수정**: `git diff admin_web/ web_client/`가 비어 있는지 확인.
- [ ] **타 화면 차트 회귀 없음**: `MarketLeaders`, `MarketDailySurge`, `MarketFinder`, `MarketPatterns`에서는 `showMa240`·`showBollinger`·`initialVisibleBars`가 꺼져 있어 기존과 동일하게 동작.
- [ ] **240일선 워밍업 확인**: 실제 종목(예: `005930` 삼성전자)에서 첫 화면 왼쪽 끝부터 오른쪽 끝까지 240일선이 끊김 없이 그려지는지 확인.
- [ ] **모바일/좁은 화면 범례 겹침 확인**: 6개 범례 항목이 `right-16` 가격축을 침범하지 않고 자연스럽게 줄바꿈되는지 확인.

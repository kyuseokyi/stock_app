# 급등락·거래대금 분석 화면 간소화 및 컬럼별 정렬 명세서

> 작성일: 2026-12-02  
> 대상: `market_web` (`/daily-surge`) + `backend` (`stock_api` daily-surge 조회 정렬 키 확장)  
> 원 구현 설계: [`docs/superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md`](superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md)  
> ⚠️ `admin_web/src/pages/MarketDailySurge.tsx`는 동결 보존 대상(`CLAUDE.md` 8번)이므로 수정하지 않는다.

---

## 1. 변경 목적 및 확정 요구사항

### 1-1. 배경
- 현재 `market_web`의 [`MarketDailySurge.tsx`](../market_web/src/pages/MarketDailySurge.tsx)는 상단 탭이 **6개**(`테마 묶음`, `급등주 +10~+30%`, `급락주 -10~-30%`, `거래대금 상위`, `급등+거래대금`, `급락+거래대금`)로 지나치게 세분화되어 있고, 목록 정렬도 상단 드롭다운 단방향(내림차순 고정)으로만 가능해 화면 탐색이 번거롭다.

### 1-2. 확정 요구사항 (2026-12-02)
1. **탭 3개로 간소화**: `테마 묶음`·`급등+거래대금`·`급락+거래대금` 탭을 제거하고 **`거래대금 상위` / `급등주` / `급락주`** 3개 분류 탭만 둔다.
2. **개별 종목별 테마 정보 유지(필수)**:
   - 테마 묶음 **탭**만 없애는 것이며, **각 개별 종목의 소속 테마·대표 테마(대장주 표시)·업종 정보는 목록 행과 상세 패널 모두에서 그대로 표시**한다.
   - 종목 상세 패널의 `소속 테마` 배지 및 `대표 테마 종목 성적표`도 그대로 유지한다.
3. **목록 컬럼별 정렬(오름차순/내림차순 토글)**:
   - 데스크톱 테이블의 각 컬럼 헤더를 클릭해 **서버 사이드 전체 정렬**(`sort` + `order: asc|desc`)을 전환할 수 있어야 한다.
   - 모바일 카드 목록에서도 상단 정렬 선택 + 오름/내림차순 토글로 모든 컬럼 기준 정렬을 동일하게 지원한다.
4. **Zero Deletion(하위 호환 및 기존 데이터 보존)**:
   - 백엔드 DB 테이블(`daily_surge_theme_groups`), 수집기(`collector.analyze_daily_surge`), API 엔드포인트(`GET /groups`, `GET /{date}/themes/{id}`, `mode=surge_value|plunge_value`)는 **삭제하지 않고 100% 보존**한다. (개별 종목의 `primary_theme_name`·`is_theme_leader`·`themes`·상세 성적표가 이 데이터를 계속 사용한다.)
   - `market_web/src/components/dailySurge/ThemeGroupList.tsx` 등 기존 파일도 삭제하지 않고 보존한다.

---

## 2. UI / UX 상세 설계 (`market_web`)

### 2-1. 상단 탭 구성 (6개 → 3개)

| 순서 | `mode` 값 | 탭 라벨 | 배지 카운트 | 기본 정렬 (`sort`, `order`) |
|---|---|---|---|---|
| 1 **(기본 탭)** | `value` | **거래대금 상위** | `d.value_count` | `trading_value`, `desc` |
| 2 | `surge` | **급등주** (+10~+30%) | `d.surge_count` | `change_rate`, `desc` |
| 3 | `plunge` | **급락주** (-10~-30%) | `d.plunge_count` | `change_rate`, `asc` |

- 화면 진입 시 기본 탭은 **`거래대금 상위` (`mode='value'`)**로 한다.
- 페이지 제목/설명 정돈:
  - `PageHeader` 제목: `급등락·거래대금 분석`
  - 설명: `"장 마감 종가 기준 거래대금 상위·급등·급락 종목을 조회하고, 종목별 테마·공시·이유 메모·네이버 뉴스를 확인합니다."`
  - 사이드바(`market_web/src/lib/navPermissions.ts`): `급등락·거래대금 분석`으로 라벨 통일(경로 `/daily-surge` 유지).
- 보조 필터 바:
  - `등락 구간` 칩(`전체 10~30%`, `±25~30% 상·하한가`, `±15~25%`, `±10~15%`): `surge`·`plunge` 탭에서만 노출(`value` 탭에서는 숨김, 기존과 동일).
  - `공시 있는 종목만` 토글 칩: 모든 탭에서 노출.

### 2-2. 개별 종목 테마 표시 유지 범위
- **데스크톱 테이블 (`SurgeStockTable.tsx`)**:
  - `종목 · 테마` 셀에 기존과 동일하게 종목명·티커·시장 아래 **`themeLine(s)`** (`대장 · {primary_theme_name} (동반 묶음)` 또는 소속 테마 최대 3개)와 **`업종 {sector_name}`** 표시.
- **모바일 카드 (`MobileList`)**:
  - 기존과 동일하게 `{themeLine(s)} · 업종 {sector_name}` 라인 표시.
- **우측 상세 패널 / 모바일 시트 (`DetailPanel.tsx`)**:
  - 종목 선택 시 `업종`, `소속 테마` 배지(`동반 N (전체 M)`), `이유 메모`, `DART 공시`, `대표 테마 [테마명] 종목 성적표`, `네이버 뉴스 바로 보기`, `일봉 차트`, `AI 심층 분석 열기 →` 링크 모두 그대로 유지.
  - 빈 상태 안내 문구를 `"왼쪽에서 종목을 고르세요."`로 자연스럽게 정리.

### 2-3. 컬럼별 클릭 정렬 UX (`SurgeStockTable.tsx` + `MarketDailySurge.tsx`)

#### 테이블 7열 헤더별 정렬 매핑

| 열 | 헤더 구성 | 클릭 시 `sort` 키 | 첫 클릭 기본 `order` | 비고 |
|---|---|---|---|---|
| 1 | `순위` | *(정렬 불가 — 정렬 결과 순번)* | — | 서버가 계산한 전체 순위(`s.rank`) 표시 |
| 2 | **`종목`** · 테마 | `name` | `asc` (가→하) | 종목명 가나다순 |
| 3 | **`종가`** / **`전일대비`** | `close` / `change_price` | `desc` | 헤더 내 2개 미니 정렬 버튼으로 폭 유지 |
| 4 | **`등락률`** | `change_rate` | `desc` *(단, `plunge` 탭 초기값은 `asc`)* | 상승/하락률 정렬 |
| 5 | **`거래량`** (`전일대비`) | `volume` / `volume_ratio` | `desc` | 헤더 내 2개 미니 정렬 버튼으로 폭 유지 |
| 6 | **`거래대금`** | `trading_value` | `desc` | `value` 탭 초기 정렬 |
| 7 | **`공시`**·메모 | `dart_count` | `desc` | 당일/전일 DART 공시 건수순 |

#### 상호작용 규칙
1. **초기 정렬 및 탭 전환**:
   - 탭 전환(`value` / `surge` / `plunge`) 시 커스텀 정렬을 해제하고 해당 탭의 기본 정렬(`value`→`trading_value desc`, `surge`→`change_rate desc`, `plunge`→`change_rate asc`)로 자동 초기화한다.
2. **컬럼 클릭 토글**:
   - 현재 활성 컬럼을 다시 클릭 → `desc` ↔ `asc` 방향 반전.
   - 다른 컬럼을 클릭 → 해당 컬럼의 기본 방향(`name`은 `asc`, 나머지 숫자형은 `desc`)으로 전환.
   - 정렬 변경 시 `page`를 `1`로 리셋한다.
3. **시각 표시 & 접근성**:
   - 활성 정렬 버튼: 강조 색(`text-brand-strong font-semibold`) + 방향 화살표(`▼` = `desc`, `▲` = `asc`).
   - 비활성 정렬 버튼: 호버 강조(`hover:text-ink`) + 은은한 `↕` 표시(`opacity-40`).
   - `<th>`에 `aria-sort="descending" | "ascending" | "none"` 지정(복합 헤더는 내부 두 키 중 활성 키가 있으면 그 방향 표시, 각 `<button>`에 명시적 `aria-label` 예: `"종가 정렬"`, `"전일대비 정렬"`).
4. **모바일(`md` 미만) 정렬 컨트롤**:
   - 모바일 카드 목록에는 테이블 헤더가 없으므로, 필터 바 안에 `md:hidden` 영역으로 **정렬 기준 `<select>`**(8종 전체: 거래대금, 등락률, 종목명, 종가, 전일대비, 거래량, 거래량 배수, 공시 건수) + **`▲ 오름` / `▼ 내림` 토글 버튼**을 배치해 데스크톱 테이블 헤더와 동일한 정렬 상태를 공유한다.
   - 데스크톱(`md` 이상)에서는 테이블 컬럼 헤더가 직접 정렬 컨트롤 역할을 하므로 중복 드롭다운을 숨겨(`md:hidden`) 필터 바를 깔끔하게 유지한다.

---

## 3. 백엔드 변경 설계 (`backend/apps/stock_api/`)

> DB 스키마·마이그레이션 변경 없음. 기존 `GET /api/v1/admin/market/daily-surge`의 `sort` 허용 목록을 5종 → 8종으로 확장하고, 문자열·계산 컬럼·`None` 값 정렬을 안전하게 처리한다.

### 3-1. 라우터 스키마 확장 (`backend/apps/stock_api/routers/daily_surge_admin.py`)
- `Sort` 타입 확장 (기존 5종 100% 하위 호환):
  ```python
  Sort = Literal[
      "name",
      "close",
      "change_price",
      "change_rate",
      "volume",
      "volume_ratio",
      "trading_value",
      "dart_count",
  ]
  ```
- `order: Literal["asc", "desc"] | None = None` 파라미터는 이미 구현되어 있으므로 그대로 유지.

### 3-2. 정렬 서비스 보강 (`backend/apps/stock_api/services/daily_surge_query.py`)
- 기존 `list_stocks()`의 `-(v or 0)` 방식은 문자열(`name`)과 `None` 처리(오름차순 시 `None`이 맨 위로 올라오거나 문자열에 `-` 연산 오류)에 적합하지 않으므로 전용 헬퍼 `_sort_stocks(picked, key, desc)`로 분리한다.
- **`sort`만 주어지고 `order`가 `None`일 때의 기본 방향**:
  - `sort == "name"` → `"asc"` (가나다순)
  - 그 외 7종 → `"desc"`
  - `sort is None` → 기존 `_default_sort(mode)` 그대로 (`surge`→`change_rate desc`, `plunge`→`change_rate asc`, `value`→`trading_value desc`).
- **정렬 구현 규칙 (`_sort_stocks`)**:
  1. **`name`**: `(s.name or "", s.ticker)` 기준 정렬(`reverse=desc`).
  2. **`dart_count`**: 동률 시 거래대금 큰 종목이 먼저 오도록 `(-s.trading_value, s.ticker)` 선행 정렬 후 안정 정렬로 `len(s.dart_items or [])` 기준 `reverse=desc`.
  3. **숫자 컬럼 (`close`, `change_price`, `change_rate`, `volume`, `volume_ratio`, `trading_value`)**:
     - `None` 값은 오름차순/내림차순과 무관하게 **항상 맨 뒤(`nulls last`)**로 보낸다.
     - 동률 시 `s.ticker` 오름차순으로 안정적인 tie-breaker 보장:
       ```python
       non_null = [s for s in picked if getattr(s, key) is not None]
       nulls = [s for s in picked if getattr(s, key) is None]
       non_null.sort(key=lambda s: s.ticker)
       non_null.sort(key=lambda s: getattr(s, key), reverse=desc)
       nulls.sort(key=lambda s: s.ticker)
       return non_null + nulls
       ```
- `ranks = {s.ticker: i for i, s in enumerate(picked, 1)}` 및 `_page(picked, page, page_size)` 로직은 그대로 유지하여 페이지가 넘어가도 전체 순위가 정확히 이어지게 한다.

---

## 4. 프론트엔드 API·타입 변경 (`market_web`)

1. **`market_web/src/api/dailySurge.ts`**:
   - `SurgeSort` 확장:
     ```ts
     export type SurgeSort =
       | 'name'
       | 'close'
       | 'change_price'
       | 'change_rate'
       | 'volume'
       | 'volume_ratio'
       | 'trading_value'
       | 'dart_count'
     ```
   - `SortOrder = 'asc' | 'desc'` 타입 export.
   - `ListParams`는 이미 `sort?: SurgeSort`, `order?: 'asc' | 'desc'`를 가지고 있으므로 그대로 활용.
2. **`market_web/src/queries/screenerQueries.ts`**:
   - `screenerQueries.dailySurge.stocks(params)`의 `queryKey`가 `params` 전체(`sort`, `order` 포함)를 키로 쓰고 있고, `placeholderData`도 `{ ...params, page: 0 }` 비교를 하므로 `sort`/`order` 변경 시 이전 정렬 결과와 섞이지 않고 자연스럽게 재조회된다.
   - `groups` 쿼리 정의는 Zero Deletion 원칙으로 유지(미호출).

---

## 5. 단계별 구현 및 검증 플랜 (Claude Code 실행 순서)

### Step 1 — 백엔드 정렬 키 확장 & 테스트
1. `backend/apps/stock_api/routers/daily_surge_admin.py`의 `Sort`에 `"name"`, `"close"`, `"dart_count"` 추가.
2. `backend/apps/stock_api/services/daily_surge_query.py`에 `_sort_stocks()` 적용(`name` 문자열, `dart_count` 공시 건수, 숫자 컬럼 `None` 항상 맨 뒤, `sort="name"` 기본 `"asc"`).
3. `backend/tests/test_daily_surge_api.py`에 테스트 추가:
   - `sort=name` (`asc`/`desc`, 미지정 시 기본 `asc`)
   - `sort=close` (`asc`/`desc`)
   - `sort=dart_count` (`asc`/`desc`, 동률 시 거래대금 우선)
   - `sort=volume_ratio`에서 `volume_ratio=None` 종목이 `asc`/`desc` 모두 맨 뒤에 위치함 검증
   - 기존 `groups` / `surge_value` / `plunge_value` 회귀 통과 확인
4. `cd backend && uv run pytest tests/test_daily_surge_*.py && ruff check apps/stock_api/` 통과.

### Step 2 — `market_web` 탭 간소화 & 컬럼별 정렬 UI 구현
1. `market_web/src/api/dailySurge.ts`의 `SurgeSort` 확장.
2. `market_web/src/components/dailySurge/SurgeStockTable.tsx`:
   - Props 확장: `sort: SurgeSort`, `order: 'asc' | 'desc'`, `onSort: (key: SurgeSort) => void`
   - 7개 컬럼 중 6개 영역(`종목`, `종가/전일대비`, `등락률`, `거래량/전일대비`, `거래대금`, `공시·메모`)에 클릭 정렬 버튼 + `▲`/`▼`/`↕` 아이콘 + `aria-sort` 구현.
   - 개별 종목 테마(`themeLine`)·업종 표시 100% 유지.
3. `market_web/src/pages/MarketDailySurge.tsx`:
   - `VIEWS`를 3개 탭(`value`: 거래대금 상위, `surge`: 급등주, `plunge`: 급락주)으로 단순화, 기본 탭 `value`.
   - `sort`·`order` 상태 관리(`DEFAULT_SORT` 테이블 기반, 탭 전환 시 리셋, 같은 컬럼 재클릭 시 `desc ↔ asc` 토글, 변경 시 `page = 1`).
   - `listStocks` 호출에 `sort`, `order` 항상 전달.
   - 모바일(`md:hidden`) 전용 정렬 `<select>` + `▲/▼` 방향 토글 버튼 연동.
   - 종목 선택·상세 패널(`DetailPanel`)의 소속 테마·대표 테마 성적표·메모·공시·뉴스·차트 동작 100% 유지.
4. `market_web/src/lib/navPermissions.ts`: 사이드바 라벨 `급등락·거래대금 분석` 정리(경로 `/daily-surge` 유지).
5. 테스트 갱신 및 추가:
   - `market_web/src/components/dailySurge/SurgeStockTable.test.tsx`: 컬럼 헤더 클릭 `onSort` 호출, 활성 `aria-sort`·화살표, 개별 종목 테마·업종 라인 유지 검증.
   - `market_web/src/pages/MarketDailySurge.test.tsx`: 3개 탭만 노출, 초기 `거래대금 상위(value)` 조회, 탭 전환 시 기본 정렬 초기화, 컬럼 클릭 정렬 전환·방향 토글·1쪽 리셋, 종목 상세(메모 저장/삭제·재조회) 검증.
6. 검증:
   - `cd market_web && npm test && npm run build` 전체 통과
   - `admin_web/` 파일 변경 없음(`git diff admin_web/` 비어 있음) 확인.

---

## 6. 주의사항 체크리스트
- [ ] **`admin_web` 미수정**: `CLAUDE.md` 8번에 따라 동결된 `admin_web/src/pages/MarketDailySurge.tsx`는 건드리지 않는다.
- [ ] **개별 종목 테마 보존**: 목록 행(`themeLine` + `업종`)과 우측 상세(`소속 테마` 배지 + `대표 테마 종목 성적표`)가 빠지지 않고 그대로 표시되는지 육안·테스트 확인.
- [ ] **`None` 정렬 안전성**: `volume_ratio`가 `null`인 종목이 오름차순 정렬 시 맨 위로 올라오지 않고 항상 맨 뒤에 배치되는지 확인.
- [ ] **페이징 연동**: 2쪽 이상에서 컬럼 정렬을 바꿨을 때 1쪽으로 돌아가고 `rank`가 1부터 다시 이어지는지 확인.

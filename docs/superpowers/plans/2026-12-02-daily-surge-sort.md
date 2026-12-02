# 급등락·거래대금 분석 3탭 간소화·컬럼별 정렬 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** market_web `/daily-surge` 를 3탭(거래대금 상위·급등주·급락주)으로 줄이고, 표 머리글·모바일 정렬 컨트롤로 8가지 기준 서버 정렬(오름·내림)을 지원한다.

**Architecture:** 백엔드는 `sort` 허용 값을 8종으로 넓히고 정렬을 `_sort_stocks` 헬퍼로 뺀다(응답 형식 그대로). 프론트는 화면 상태 `sort`·`order` 를 두고 `SurgeStockTable` 머리글 버튼과 모바일 select·방향 버튼이 같은 상태를 바꾼다.

**Tech Stack:** FastAPI·SQLAlchemy(async)·pytest(sqlite) / React 19·TanStack Query·Vitest·Testing Library·Tailwind v4.

설계: `docs/superpowers/specs/2026-12-02-daily-surge-sort-design.md` · 기준 명세: `docs/daily_surge_ui_simplification_and_column_sort_spec.md`

---

## 공통 규칙

- 모든 메모·보고·커밋 메시지는 한국어. 커밋 끝에 아래 두 줄:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_013MeFnUBS6sftEbAG76GtNS
  ```
- worktree 에서만 작업(메인 폴더 `stock_app` 은 다른 세션이 쓴다). `admin_web/` 은 **수정 금지**(동결).
- 금지 명령: `git add -A`, `git add .`, `git stash`, `git reset`, `git checkout --`, `rm -rf`, `sleep`. `git add` 는 경로 지정.
- `.env*`·`mobile/secrets` 를 열지 않는다. 실제 외부 API 호출 금지.
- 백엔드: conda `stock_app` 이 없으면 worktree 안에서 `uv sync` 후 `uv run`. ruff 는 `uvx ruff check --select E9,F63,F7,F82`(훅과 같은 규칙).
- 프론트 빌드: `VITE_AUTH_BASE_URL=http://localhost:8001/api/v1 VITE_STOCK_API_URL=http://localhost:8002/graphql npm run build`, 확인 뒤 `rm -r dist`.

---

## 1부 — 백엔드 (`feature/daily-surge-sort-api`)

준비(메인 폴더에서): `git worktree add ../wt-surge-api -b feature/daily-surge-sort-api dev` → 이후 `../wt-surge-api/backend` 에서 작업.

### Task 1: 정렬 키 8종 — 실패 테스트

**Files:**
- Test: `backend/tests/test_daily_surge_api.py` (파일 끝에 추가)

시드(`_seed`) 사실: 급등 = F(29.9%, 대금 300), A(20%, 1200), B(15%, 1150). 이름은 `이름{ticker}`. `close = 100 + rate`. 공시는 C 만 1건. `volume_ratio` 는 모두 300.

- [ ] **Step 1: 테스트 추가**

```python
async def _list(client, **params):
    base = {"date": "2026-11-26"}
    return (await client.get(BASE, params={**base, **params})).json()["items"]


async def test_sort_name_default_asc_and_desc(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:  # 이름 순서가 티커 순서와 다르게
        b = await s.get(DailySurgeStock, (T, "B"))
        b.name = "가나다"
        await s.commit()
    asc = await _list(client, mode="surge", sort="name")  # order 생략 → 가나다순
    assert [i["ticker"] for i in asc] == ["B", "A", "F"]
    assert [i["rank"] for i in asc] == [1, 2, 3]
    desc = await _list(client, mode="surge", sort="name", order="desc")
    assert [i["ticker"] for i in desc] == ["F", "A", "B"]


async def test_sort_close_both_orders(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    assert [i["ticker"] for i in await _list(client, mode="surge", sort="close")] == ["F", "A", "B"]
    assert [i["ticker"] for i in await _list(client, mode="surge", sort="close", order="asc")] == ["B", "A", "F"]


async def test_sort_dart_count_ties_by_trading_value(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    # value 모드 = V(대금 90000, 공시 0), A(1200, 0), C(800, 1)
    desc = await _list(client, mode="value", sort="dart_count")
    assert [i["ticker"] for i in desc] == ["C", "V", "A"]  # 공시 많은 순, 동률은 대금 큰 순
    asc = await _list(client, mode="value", sort="dart_count", order="asc")
    assert [i["ticker"] for i in asc] == ["V", "A", "C"]  # 동률은 방향과 무관하게 대금 큰 순


async def test_sort_numeric_nulls_always_last(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    async with maker() as s:
        a = await s.get(DailySurgeStock, (T, "A"))
        a.volume_ratio = None
        f = await s.get(DailySurgeStock, (T, "F"))
        f.volume_ratio = 500.0
        await s.commit()
    desc = await _list(client, mode="surge", sort="volume_ratio", order="desc")
    assert [i["ticker"] for i in desc] == ["F", "B", "A"]
    asc = await _list(client, mode="surge", sort="volume_ratio", order="asc")
    assert [i["ticker"] for i in asc] == ["B", "F", "A"]  # None 은 오름차순에서도 맨 뒤


async def test_sort_rejects_unknown_key(api, maker):
    client, state = api
    state["user"] = await _seed(maker)
    r = await client.get(BASE, params={"date": "2026-11-26", "mode": "surge", "sort": "nope"})
    assert r.status_code == 422
```

- [ ] **Step 2: 실패 확인**

Run: `uv run pytest tests/test_daily_surge_api.py -k "sort_name or sort_close or dart_count or nulls_always or unknown_key" -q`
Expected: name·close·dart_count 테스트는 422 응답이라 `KeyError: 'items'` 등으로 FAIL, nulls·unknown_key 는 PASS(이미 맞는 동작 — 고정용).

### Task 2: 정렬 구현

**Files:**
- Modify: `backend/apps/stock_api/routers/daily_surge_admin.py:35`
- Modify: `backend/apps/stock_api/services/daily_surge_query.py` (`list_stocks` 의 정렬 부분, 약 130~139행)

- [ ] **Step 1: 라우터 `Sort` 확장**

```python
Sort = Literal["name", "close", "change_price", "change_rate", "volume", "volume_ratio", "trading_value", "dart_count"]
```

- [ ] **Step 2: 서비스에 헬퍼 추가 (`_page` 정의 바로 아래)**

```python
def _sort_stocks(picked: list, key: str, desc: bool) -> list:
    """목록 정렬 — name 은 가나다, dart_count 는 공시 건수(동률은 거래대금 큰 순), 숫자는 None 을 항상 맨 뒤로."""
    if key == "name":
        return sorted(picked, key=lambda s: (s.name or "", s.ticker), reverse=desc)
    if key == "dart_count":
        base = sorted(picked, key=lambda s: (-s.trading_value, s.ticker))
        return sorted(base, key=lambda s: len(s.dart_items or []), reverse=desc)  # 안정 정렬 — 동률은 base 순서
    non_null = sorted((s for s in picked if getattr(s, key) is not None), key=lambda s: s.ticker)
    non_null.sort(key=lambda s: getattr(s, key), reverse=desc)
    nulls = sorted((s for s in picked if getattr(s, key) is None), key=lambda s: s.ticker)
    return non_null + nulls
```

주의: `name` 내림차순에서 `reverse=True` 는 티커 동률 순서도 뒤집는다(같은 이름 종목은 사실상 없음 — 허용).

- [ ] **Step 3: `list_stocks` 정렬 부분 교체**

기존:
```python
    key, default_order = _default_sort(mode)
    if sort is not None:
        key, default_order = sort, "desc"
    desc = (order or default_order) == "desc"

    def _key(s: DailySurgeStock):
        v = getattr(s, key)
        return (v is None, -(v or 0) if desc else (v or 0), s.ticker)

    picked.sort(key=_key)
```
바꿀 코드:
```python
    key, default_order = _default_sort(mode)
    if sort is not None:
        key, default_order = sort, ("asc" if sort == "name" else "desc")
    picked = _sort_stocks(picked, key, (order or default_order) == "desc")
```

- [ ] **Step 4: 통과 확인**

Run: `uv run pytest tests/test_daily_surge_api.py -q`
Expected: 전부 PASS(기존 `test_list_modes_defaults_and_notes`·`test_list_band_dart_market_sort`·`test_list_paging`·`test_groups*` 포함 — 기존 순서와 같아야 한다).

- [ ] **Step 5: 전체 검증**

Run: `uv run pytest -q -o addopts=""` → 마지막 줄 `N passed`. `uvx ruff check --select E9,F63,F7,F82 apps tests` → `All checks passed!`

- [ ] **Step 6: 커밋**

```bash
git add apps/stock_api/routers/daily_surge_admin.py apps/stock_api/services/daily_surge_query.py tests/test_daily_surge_api.py
git commit -m "feat(daily-surge): 목록 정렬 키 8종(name·close·dart_count 추가) — 문자열·공시 건수 정렬, None 은 항상 맨 뒤"
```

리뷰(메인 세션 몫): `api-contract-reviewer` 에 위 3개 파일만.

---

## 2부 — market_web (`feature/daily-surge-3tabs`, 1부 머지 뒤)

준비: `git worktree add ../wt-surge-web -b feature/daily-surge-3tabs dev` → `../wt-surge-web/market_web` 에서 `npm ci`.

### Task 3: 정렬 타입·규칙 모듈

**Files:**
- Modify: `market_web/src/api/dailySurge.ts:9`
- Modify: `market_web/src/lib/dailySurge.ts` (파일 끝에 추가)
- Test: `market_web/src/lib/dailySurgeSort.test.ts` (새 파일)

- [ ] **Step 1: 타입 확장 (`api/dailySurge.ts`)**

```ts
export type SurgeSort =
  | 'name' | 'close' | 'change_price' | 'change_rate'
  | 'volume' | 'volume_ratio' | 'trading_value' | 'dart_count'
export type SortOrder = 'asc' | 'desc'
```
`ListParams.order` 는 `order?: SortOrder` 로 바꾼다.

- [ ] **Step 2: 실패 테스트 (`lib/dailySurgeSort.test.ts`)**

```ts
import { describe, expect, it } from 'vitest'
import { DEFAULT_SORT, nextSort, SORT_OPTIONS } from './dailySurge'

describe('급등락 정렬 규칙', () => {
  it('탭 기본 정렬', () => {
    expect(DEFAULT_SORT.value).toEqual({ sort: 'trading_value', order: 'desc' })
    expect(DEFAULT_SORT.surge).toEqual({ sort: 'change_rate', order: 'desc' })
    expect(DEFAULT_SORT.plunge).toEqual({ sort: 'change_rate', order: 'asc' })
  })
  it('같은 키를 다시 누르면 방향만 뒤집는다', () => {
    expect(nextSort({ sort: 'close', order: 'desc' }, 'close')).toEqual({ sort: 'close', order: 'asc' })
    expect(nextSort({ sort: 'close', order: 'asc' }, 'close')).toEqual({ sort: 'close', order: 'desc' })
  })
  it('다른 키는 그 키의 기본 방향(name 만 오름차순)', () => {
    expect(nextSort({ sort: 'close', order: 'asc' }, 'volume')).toEqual({ sort: 'volume', order: 'desc' })
    expect(nextSort({ sort: 'close', order: 'desc' }, 'name')).toEqual({ sort: 'name', order: 'asc' })
  })
  it('모바일 선택지는 8종', () => {
    expect(SORT_OPTIONS.map((o) => o.id)).toEqual([
      'trading_value', 'change_rate', 'name', 'close', 'change_price', 'volume', 'volume_ratio', 'dart_count',
    ])
  })
})
```

Run: `npx vitest run src/lib/dailySurgeSort.test.ts` → FAIL(`DEFAULT_SORT` 없음).

- [ ] **Step 3: 구현 (`lib/dailySurge.ts` 끝)**

```ts
import type { SortOrder, SurgeSort } from '../api/dailySurge'

export type SortState = { sort: SurgeSort; order: SortOrder }
export type SurgeTab = 'value' | 'surge' | 'plunge'

// 탭 기본 정렬 — 탭을 바꾸면 이 값으로 되돌린다
export const DEFAULT_SORT: Record<SurgeTab, SortState> = {
  value: { sort: 'trading_value', order: 'desc' },
  surge: { sort: 'change_rate', order: 'desc' },
  plunge: { sort: 'change_rate', order: 'asc' },
}

// 같은 키 → 방향 반전, 다른 키 → 그 키 기본 방향(종목명만 가나다 오름차순)
export function nextSort(cur: SortState, key: SurgeSort): SortState {
  if (cur.sort === key) return { sort: key, order: cur.order === 'desc' ? 'asc' : 'desc' }
  return { sort: key, order: key === 'name' ? 'asc' : 'desc' }
}

export const SORT_OPTIONS: { id: SurgeSort; label: string }[] = [
  { id: 'trading_value', label: '거래대금' }, { id: 'change_rate', label: '등락률' },
  { id: 'name', label: '종목명' }, { id: 'close', label: '종가' },
  { id: 'change_price', label: '전일대비' }, { id: 'volume', label: '거래량' },
  { id: 'volume_ratio', label: '거래량 배수' }, { id: 'dart_count', label: '공시 건수' },
]
```
(이미 `lib/dailySurge.ts` 가 `api/dailySurge` 에서 타입을 import 하고 있으면 그 줄에 합친다.)

- [ ] **Step 4: 통과 확인** — 같은 명령 PASS. **커밋:** `git add market_web/src/api/dailySurge.ts market_web/src/lib/dailySurge.ts market_web/src/lib/dailySurgeSort.test.ts` → `feat(market_web): 급등락 정렬 키 8종 타입·탭 기본 정렬·토글 규칙`

### Task 4: 표 머리글 정렬

**Files:**
- Modify: `market_web/src/components/dailySurge/SurgeStockTable.tsx`
- Test: `market_web/src/components/dailySurge/SurgeStockTable.test.tsx`

- [ ] **Step 1: 실패 테스트 추가** (기존 `stock()` 도우미 재사용. 기존 두 테스트의 렌더에도 `sort="trading_value" order="desc" onSort={() => {}}` 를 넘기도록 고친다)

```tsx
  it('머리글 버튼을 누르면 그 키로 onSort, 활성 열은 aria-sort 와 화살표', () => {
    const onSort = vi.fn()
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="change_rate" order="desc" onSort={onSort} />)
    const table = screen.getByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: '종목명 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '종가 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '전일대비 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '거래량 배수 정렬' }))
    fireEvent.click(within(table).getByRole('button', { name: '공시 건수 정렬' }))
    expect(onSort.mock.calls.map((c) => c[0])).toEqual(['name', 'close', 'change_price', 'volume_ratio', 'dart_count'])
    const rateTh = within(table).getByRole('columnheader', { name: /등락률/ })
    expect(rateTh.getAttribute('aria-sort')).toBe('descending')
    expect(rateTh.textContent).toContain('▼')
    expect(within(table).getByRole('columnheader', { name: /거래대금/ }).getAttribute('aria-sort')).toBe('none')
    expect(within(table).getByRole('columnheader', { name: /순위/ }).querySelector('button')).toBeNull()
  })

  it('복합 머리글은 안쪽 키 중 활성 키의 방향을 표시', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="volume_ratio" order="asc" onSort={() => {}} />)
    const th = within(screen.getByRole('table')).getByRole('columnheader', { name: /거래량/ })
    expect(th.getAttribute('aria-sort')).toBe('ascending')
  })

  it('종목별 대표 테마·업종 줄은 그대로', () => {
    render(<SurgeStockTable items={[stock()]} selected={null} onSelect={() => {}}
      sort="trading_value" order="desc" onSort={() => {}} />)
    const table = screen.getByRole('table')
    expect(within(table).getByText('대장 · 반도체 (동반 묶음)')).toBeTruthy()
    expect(within(table).getByText('업종 전기전자')).toBeTruthy()
  })
```

Run: `npx vitest run src/components/dailySurge/SurgeStockTable.test.tsx` → FAIL(정렬 버튼 없음).

- [ ] **Step 2: 구현**

`Props` 에 추가하고 머리글을 정렬 버튼으로 바꾼다. `MobileList` 는 `items·selected·onSelect` 만 받으므로 그대로 두고, `SurgeStockTable` 에서 `MobileList` 에 넘길 때 그 세 개만 넘긴다.

```tsx
import type { SortOrder, SurgeSort, SurgeStock } from '../../api/dailySurge'

interface ListProps {
  items: SurgeStock[]
  selected: string | null
  onSelect: (s: SurgeStock) => void
}
interface Props extends ListProps {
  sort: SurgeSort
  order: SortOrder
  onSort: (key: SurgeSort) => void
}

const SORT_LABEL: Record<SurgeSort, string> = {
  name: '종목명', close: '종가', change_price: '전일대비', change_rate: '등락률',
  volume: '거래량', volume_ratio: '거래량 배수', trading_value: '거래대금', dart_count: '공시 건수',
}

function SortButton({ k, text, sort, order, onSort }: { k: SurgeSort; text: string } & Pick<Props, 'sort' | 'order' | 'onSort'>) {
  const active = sort === k
  return (
    <button type="button" aria-label={`${SORT_LABEL[k]} 정렬`} onClick={() => onSort(k)}
      className={`inline-flex items-center gap-0.5 ${active ? 'font-semibold text-brand-strong' : 'hover:text-ink'}`}>
      {text}
      <span aria-hidden className={active ? '' : 'opacity-40'}>{active ? (order === 'desc' ? '▼' : '▲') : '↕'}</span>
    </button>
  )
}

function ariaSort(keys: SurgeSort[], sort: SurgeSort, order: SortOrder): 'ascending' | 'descending' | 'none' {
  return keys.includes(sort) ? (order === 'desc' ? 'descending' : 'ascending') : 'none'
}
```

머리글(`<thead>`) 교체:
```tsx
<tr className="bg-fill text-right text-xs text-ink-muted">
  <th scope="col" className="px-3 py-2 text-left font-medium">순위</th>
  <th scope="col" aria-sort={ariaSort(['name'], sort, order)} className="px-3 py-2 text-left font-medium">
    <SortButton k="name" text="종목" {...sp} /> · 테마
  </th>
  <th scope="col" aria-sort={ariaSort(['close', 'change_price'], sort, order)} className="px-3 py-2 font-medium">
    <SortButton k="close" text="종가" {...sp} /> / <SortButton k="change_price" text="전일대비" {...sp} />
  </th>
  <th scope="col" aria-sort={ariaSort(['change_rate'], sort, order)} className="px-3 py-2 font-medium">
    <SortButton k="change_rate" text="등락률" {...sp} />
  </th>
  <th scope="col" aria-sort={ariaSort(['volume', 'volume_ratio'], sort, order)} className="px-3 py-2 font-medium">
    <SortButton k="volume" text="거래량" {...sp} /> (<SortButton k="volume_ratio" text="전일대비" {...sp} />)
  </th>
  <th scope="col" aria-sort={ariaSort(['trading_value'], sort, order)} className="px-3 py-2 font-medium">
    <SortButton k="trading_value" text="거래대금" {...sp} />
  </th>
  <th scope="col" aria-sort={ariaSort(['dart_count'], sort, order)} className="px-3 py-2 text-center font-medium">
    <SortButton k="dart_count" text="공시" {...sp} />·메모
  </th>
</tr>
```
`const sp = { sort, order, onSort }` 를 컴포넌트 안에 둔다. 본문(`<tbody>`)·`themeLine`·업종 줄·`MobileList` 는 바꾸지 않는다.

- [ ] **Step 3: 통과 확인** — 같은 명령 PASS. **커밋:** 두 파일 → `feat(market_web): 급등락 표 머리글 클릭 정렬(aria-sort·방향 화살표)`

### Task 5: 화면 3탭·정렬 상태·모바일 정렬

**Files:**
- Modify: `market_web/src/pages/MarketDailySurge.tsx`
- Modify: `market_web/src/components/dailySurge/DetailPanel.tsx:57` (빈 상태 문구)
- Modify: `market_web/src/lib/navPermissions.ts:21` (라벨)
- Test: `market_web/src/pages/MarketDailySurge.test.tsx`

- [ ] **Step 1: 테스트 고쳐 쓰기(실패 먼저)**

기존 테스트는 기본 탭이 '테마 묶음'이라 `listGroups`·`getThemeDetail` 에 기대고 있다. 기본 탭이 `value` 가 되므로 아래처럼 바꾼다(테스트 이름·의도는 유지):
- 맨 위 주석의 "관리자 급등락·테마 분석" → "급등락·거래대금 분석".
- `'날짜를 받고 첫 날짜의 테마 묶음을 보여 준다'` → `'날짜를 받고 첫 날짜의 거래대금 상위를 보여 준다'`: `listStocks` 가 `stocksPage([stock('005930','삼성전자')])` 를 돌려주고, 표에 삼성전자가 보이며 `listStocks` 마지막 호출이 `{ date:'2026-11-26', mode:'value', band:'all', dart_only:false, sort:'trading_value', order:'desc', page:1, page_size:30 }`, `listGroups` 는 한 번도 불리지 않음.
- 로딩·목록 오류·다음 쪽·새로 고침·수동 집계·캐시 테스트: `listGroups`/`groupsPage` → `listStocks`/`stocksPage`(쪽 테스트는 `stocksPage` 에 `page`·`pages` 를 넣을 수 있게 도우미를 넓힌다), 확인 텍스트는 종목 이름으로.
- 메모 저장·지우기·캐시 테스트: `getThemeDetail`/`themeDetail` → `getStockDetail` 과 종목 상세 응답(`Api.StockDetail` 타입을 보고 최소 필드로 만드는 `stockDetail(note)` 도우미 추가). 상세는 종목을 눌러 연다.
- `'보기를 급등주로 바꾸면 종목 표'` → 마지막 호출 기대값을 `{ ..., mode:'surge', sort:'change_rate', order:'desc', ... }` 로.

새 테스트 추가:
```tsx
  it('탭은 3개뿐이고 기본은 거래대금 상위', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, '').trim()))
      .toEqual(['거래대금 상위', '급등주 +10~+30%', '급락주 -10~-30%'])
    expect(screen.getByRole('tab', { name: /거래대금 상위/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('머리글 정렬 — 다른 열은 기본 방향, 같은 열은 반전, 1쪽으로, 탭 전환 시 기본 정렬', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockImplementation(async (p) => ({ ...stocksPage([stock('005930', '삼성전자')]), page: p.page ?? 1, pages: 3 }))
    renderWithClient(<MarketDailySurge />)
    const table = await screen.findByRole('table')
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
    fireEvent.click(screen.getByRole('button', { name: '다음 쪽' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
    fireEvent.click(within(table).getByRole('button', { name: '종목명 정렬' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'value', sort: 'name', order: 'asc', page: 1 })))
    fireEvent.click(within(await screen.findByRole('table')).getByRole('button', { name: '종목명 정렬' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'name', order: 'desc', page: 1 })))
    fireEvent.click(screen.getByRole('tab', { name: /급락주/ }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'plunge', sort: 'change_rate', order: 'asc', page: 1 })))
  })

  it('모바일 정렬 — 기준 선택과 방향 버튼이 같은 정렬 상태를 바꾼다', async () => {
    api.listDates.mockResolvedValue([D1])
    api.listStocks.mockResolvedValue(stocksPage([stock('005930', '삼성전자')]))
    renderWithClient(<MarketDailySurge />)
    await screen.findByRole('table')
    fireEvent.change(screen.getByLabelText('정렬 기준'), { target: { value: 'volume' } })
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'volume', order: 'desc' })))
    fireEvent.click(screen.getByRole('button', { name: '오름차순으로' }))
    await waitFor(() => expect(api.listStocks).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'volume', order: 'asc' })))
  })
```

Run: `npx vitest run src/pages/MarketDailySurge.test.tsx` → FAIL(기본 탭이 아직 묶음).

- [ ] **Step 2: 화면 구현 (`MarketDailySurge.tsx`)**

1. import 정리: `ThemeGroupList`, `GroupPage`, `ThemeGroup`, `GROUP_PAGE_SIZE` 사용 제거(파일·쿼리 정의는 지우지 않는다). `DEFAULT_SORT`, `nextSort`, `SORT_OPTIONS`, `SortState`, `SurgeTab` 을 `../lib/dailySurge` 에서 import.
2. 탭:
   ```tsx
   const VIEWS: { id: SurgeTab; label: string; count: (d: SurgeDate) => number }[] = [
     { id: 'value', label: '거래대금 상위', count: (d) => d.value_count },
     { id: 'surge', label: '급등주 +10~+30%', count: (d) => d.surge_count },
     { id: 'plunge', label: '급락주 -10~-30%', count: (d) => d.plunge_count },
   ]
   ```
   `type View` 와 기존 `SORTS` 상수는 지운다.
3. 상태: `const [view, setView] = useState<SurgeTab>('value')`, `const [sortState, setSortState] = useState<SortState>(DEFAULT_SORT.value)`. 기존 `sort` 상태는 지운다.
4. 탭 클릭: `onClick={() => { setView(v.id); setSortState(DEFAULT_SORT[v.id]); setSelection(null) }}`.
5. 조회: `groupsQ` 제거, `listQ = stocksQ`:
   ```tsx
   const stocksQ = useQuery(screenerQueries.dailySurge.stocks(date ? {
     date, mode: view, band, dart_only: dartOnly, sort: sortState.sort, order: sortState.order, page, page_size: STOCK_PAGE_SIZE,
   } : null))
   ```
   `listData` 타입은 `ListResult | undefined`, 선택 맞춤은 기존 `else` 분기(종목)만 남긴다. `groups`·`view === 'groups'` 분기를 모두 지운다.
6. 1쪽 리셋: `useEffect(() => { setPage(1) }, [date, view, band, dartOnly, sortState])`.
7. 표: `<SurgeStockTable ... sort={sortState.sort} order={sortState.order} onSort={(k) => setSortState((cur) => nextSort(cur, k))} />`, `Pagination` 의 `unit="종목"`.
8. 필터 바(항상 노출): 등락 구간 칩(`view !== 'value'` 일 때)·공시 칩은 그대로, 기존 데스크톱 정렬 select 를 지우고 모바일 전용 영역을 추가:
   ```tsx
   <div className="flex items-center gap-2 md:hidden">
     <label htmlFor="surge-sort" className="text-xs text-ink-muted">정렬 기준</label>
     <select id="surge-sort" value={sortState.sort}
       onChange={(e) => setSortState((cur) => ({ sort: e.target.value as SurgeSort, order: cur.sort === e.target.value ? cur.order : (e.target.value === 'name' ? 'asc' : 'desc') }))}
       className="h-9 rounded-field bg-fill px-2 text-sm text-ink">
       {SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
     </select>
     <button type="button" aria-label={sortState.order === 'desc' ? '오름차순으로' : '내림차순으로'}
       onClick={() => setSortState((cur) => ({ ...cur, order: cur.order === 'desc' ? 'asc' : 'desc' }))}
       className="h-9 rounded-btn bg-fill px-3 text-sm text-ink">
       {sortState.order === 'desc' ? '▼ 내림' : '▲ 오름'}
     </button>
   </div>
   ```
9. 머리말: `<PageHeader title="급등락·거래대금 분석" description="장 마감 종가 기준 거래대금 상위·급등·급락 종목을 조회하고, 종목별 테마·공시·이유 메모·네이버 뉴스를 확인합니다." />`, 파일 맨 위 주석도 같은 이름으로.

- [ ] **Step 3: 빈 상태 문구·사이드바 라벨**

`DetailPanel.tsx:57` → `왼쪽에서 종목을 고르세요.` / `navPermissions.ts:21` → `label: '급등락·거래대금 분석'`. 이 문구를 단언하는 테스트가 있으면(`grep -rn "테마나 종목을 고르세요\|급등락·테마 분석" market_web/src`) 함께 고친다.

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run src/pages/MarketDailySurge.test.tsx src/components/dailySurge` → PASS.

- [ ] **Step 5: 커밋** — 바꾼 파일 경로를 지정해 `git add` → `feat(market_web): 급등락 화면 3탭(거래대금 상위 기본)·정렬 상태·모바일 정렬 기준/방향, 이름을 급등락·거래대금 분석으로`

### Task 6: 전체 검증

- [ ] `npx tsc --noEmit` 오류 0
- [ ] `npm test` 전부 PASS
- [ ] 가짜 env 로 `npm run build` 성공 → `rm -r dist`
- [ ] `git diff dev --stat -- ../admin_web` 출력 없음
- [ ] `grep -rn "ThemeGroupList" src` — 컴포넌트 파일만 남고 화면 import 는 없음(파일 보존 확인)

리뷰(메인 세션 몫): `ecc:react-reviewer` 에 `api/dailySurge.ts`·`lib/dailySurge.ts`·`SurgeStockTable.tsx`·`MarketDailySurge.tsx`·`DetailPanel.tsx`·`navPermissions.ts`·테스트 파일만.

## 배포 순서

백엔드(1부) → market_web(2부). 새 정렬 키를 옛 백엔드가 받으면 422 이므로 같은 push 라도 dev 배포는 두 워크플로가 동시에 돈다 — 웹이 먼저 끝나면 1분 남짓 `name`·`close`·`dart_count` 정렬만 422(기본 정렬은 영향 없음). 상용은 백엔드→웹 순서라 문제없다.

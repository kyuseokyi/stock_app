# 급등락·거래대금 분석 — 3탭 간소화·컬럼별 정렬 확정 설계

> 작성일: 2026-12-02 · 기준 명세: [`docs/daily_surge_ui_simplification_and_column_sort_spec.md`](../../daily_surge_ui_simplification_and_column_sort_spec.md)
> 이 문서는 기준 명세를 코드와 대조한 결과와 확정 결정만 적는다. 화면·API 세부는 기준 명세를 따른다.
> `admin_web` 은 동결(CLAUDE.md 8번) — 수정하지 않는다.

## 1. 코드 대조 결과

| 명세 전제 | 실제 코드 | 결정 |
|---|---|---|
| `-(v or 0)` 정렬이라 `None` 이 위로 올 수 있음 | 정렬 키 `(v is None, …)` 가 이미 `None` 을 방향과 무관하게 맨 뒤로 보냄 | 버그가 아니라 **유지할 동작** — 테스트로 고정 |
| `name` 정렬 시 오류 | 맞음 — 문자열에 `-` 를 붙여 내림차순에서 `TypeError` | `_sort_stocks` 분리의 실제 이유 |
| `dart_count` 정렬 | 컬럼 없음 — `len(dart_items)` 로 계산 | 특수 처리 |
| `close`·`change_price` | 둘 다 `nullable=False` | 숫자 컬럼 규칙 그대로 |
| API 사용처 | market_web·admin_web(동결)만. mobile·web_client 미사용 | `Literal` 확장만이라 하위 호환 위험 없음 |
| 테마 묶음 탭 제거 | `DetailPanel` 의 `Selection.kind='theme'`(묶음 상세)으로 가는 길이 사라짐 | 타입·코드 보존(Zero Deletion), 화면에서 import 만 제거 |
| 페이지 테스트 | `'첫 날짜의 테마 묶음을 보여 준다'` 가 묶음 탭 전제 | "거래대금 상위 기본 탭" 테스트로 교체 |

## 2. 확정 결정

1. 정렬 상태는 화면 상태(`useState`)에 둔다. 탭·날짜·쪽도 화면 상태라 일관되고, URL 동기화는 범위 밖.
2. 백엔드 `order` 미지정 기본: `sort=name` → `asc`, 그 외 → `desc`, `sort` 미지정 → 기존 `_default_sort(mode)`.
3. `_sort_stocks(picked, key, desc)`:
   - `name`: `(name or "", ticker)` 기준, `reverse=desc`.
   - `dart_count`: `(-trading_value, ticker)` 선행 정렬 → 안정 정렬로 `len(dart_items)` `reverse=desc`(동률이면 방향과 무관하게 거래대금 큰 순).
   - 숫자: `None` 은 항상 맨 뒤, 동률은 `ticker` 오름차순.
4. 응답 형식·`_page`·`rank`(거르기·정렬 뒤 전체 순위) 변경 없음.
5. 프론트 정렬 규칙: 탭 전환 → 그 탭 기본 정렬(`value`→`trading_value desc`, `surge`→`change_rate desc`, `plunge`→`change_rate asc`), 같은 키 재클릭 → 방향 반전, 다른 키 → 그 키 기본 방향, 정렬 변경 → 1쪽.
6. 화면 요청은 항상 `sort`·`order` 를 보낸다(서버 기본에 기대지 않음).

## 3. 브랜치·검토

| 순서 | 브랜치 | 범위 | 리뷰어 |
|---|---|---|---|
| 1 | `feature/daily-surge-sort-api` | backend `daily_surge_admin.py`·`daily_surge_query.py`·`tests/test_daily_surge_api.py` | `api-contract-reviewer` |
| 2 | `feature/daily-surge-3tabs` | market_web `api/dailySurge.ts`·`SurgeStockTable.tsx`·`MarketDailySurge.tsx`·`navPermissions.ts`·테스트 | `ecc:react-reviewer` |

배포 순서: 백엔드 → market_web(새 정렬 키를 옛 백엔드가 받으면 422).

## 4. 검증

- backend: `uv run pytest tests/test_daily_surge_*.py` + 전체 pytest, ruff(훅 규칙).
- market_web: `npx tsc --noEmit`, `npm test`, 가짜 env 로 `npm run build`.
- `git diff dev -- admin_web` 비어 있음.

# 급등락 원인 키워드 구현 계획

> **에이전트 작업자용:** superpowers:executing-plans 로 작업 단위마다 실행한다. 단계는 체크박스(`- [ ]`)로 추적한다.

**목표:** 급등·급락·거래대금 상위 종목마다 상승·하락 원인 키워드(최대 3개)·한 줄 요약·미국장 연동을 자동 저장하고, market_web 급등락 화면에서 배지·필터·수동 수정으로 보여 준다.

**구조:** 수집(공개 RSS·Google News 제목만) → 1차 규칙 추출(순수 함수) → Gemini 25종목 배치 정제(실패 시 규칙 결과) → `run_day` 저장 단계에 선택 주입(`Deps.keywords`). 조회는 관리자 전용 서비스에서 수동 수정 표를 우선 병합.

**기술:** Python 3.12·httpx·xml.etree·pydantic·SQLAlchemy·Alembic / React·TanStack Query·Vitest.

설계: [`docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md`](../specs/2026-12-04-daily-surge-reason-keywords-design.md) · 명세: [`docs/daily_surge_reason_keywords_spec_and_plan.md`](../../daily_surge_reason_keywords_spec_and_plan.md)

---

## 파일 구조

| 파일 | 구분 | 책임 |
|---|---|---|
| `backend/alembic/versions/c4d2e8f1a7b3_daily_surge_reason_keywords.py` | 새 | 4컬럼 + 오버라이드 표 |
| `backend/shared/daily_surge_models.py` | 수정 | `DailySurgeStock` 4컬럼, `DailySurgeKeywordOverride` |
| `backend/apps/collector/daily_surge/rss_fetcher.py` | 새 | `Article`, `parse_rss`, `google_news_url`, `RssFetcher` |
| `backend/apps/collector/daily_surge/keywords.py` | 새 | 기사 점수·선별, 토큰화, 규칙 추출 |
| `backend/apps/collector/daily_surge/gemini_refiner.py` | 새 | 배치 스키마·프롬프트·검증·폴백 |
| `backend/apps/collector/daily_surge/reasons.py` | 새 | 대상 선별·미국장 문맥·종목 행에 `reason_*` 채우기 |
| `backend/apps/collector/daily_surge/run.py` | 수정 | `Deps.keywords` 선택 주입 |
| `backend/apps/collector/daily_surge/repository.py` | 수정 | `replace_day` 4컬럼·이전 값 유지, 미국 지수 읽기 |
| `backend/apps/collector/tasks/daily_surge.py` | 수정 | 스위치 2개로 `keywords` 주입 |
| `backend/apps/stock_api/services/daily_surge_query.py` | 수정 | 병합·`keyword` 필터·`put/delete_keywords` |
| `backend/apps/stock_api/routers/daily_surge_admin.py` | 수정 | `keyword` 쿼리, PUT/DELETE `/keywords` |
| `market_web/src/api/dailySurge.ts` | 수정 | 타입·API |
| `market_web/src/components/dailySurge/KeywordEditor.tsx` | 새 | 보기·수정·복원·외부 검색 링크 |
| `market_web/src/components/dailySurge/{SurgeStockTable,DetailPanel}.tsx`, `pages/MarketDailySurge.tsx` | 수정 | 배지·필터 칩·편집기 통합 |

---

## Phase 1 — 스키마·RSS·규칙 추출

### Task 1: 모델·마이그레이션
- [ ] `DailySurgeStock` 에 추가:
  ```python
  reason_keywords: Mapped[list] = mapped_column(_JSON, nullable=False, default=list, server_default=sa.text("'[]'"))
  reason_summary: Mapped[str | None] = mapped_column(String(300), nullable=True)
  reason_us_linked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=sa.false())
  reason_meta: Mapped[dict | None] = mapped_column(_JSON, nullable=True)
  ```
- [ ] `DailySurgeKeywordOverride`(명세 4-3: id, trade_date, ticker, keywords, summary, us_linked, author_id, updated_at, UNIQUE(trade_date,ticker), trade_date 인덱스).
- [ ] 마이그레이션 `revision="c4d2e8f1a7b3"`, `down_revision="b3f1c7a9d2e6"`. PG 기본값 `sa.text("'[]'::jsonb")`, `sa.false()`. downgrade 는 역순 삭제.
- [ ] 확인: 일회용 docker PG 에 `alembic upgrade head` → `downgrade -1` → `upgrade head`, `alembic heads` 1개. 로컬 개발 DB 에는 적용하지 않는다.

### Task 2: `rss_fetcher.py`
- [ ] 테스트 먼저(`tests/test_daily_surge_rss.py`, 실측 XML 조각을 고정 자료로):
  - Google 항목: 제목 끝 ` - 뉴스핌` 제거, `press="뉴스핌"`, GMT → KST(`05:14 GMT` → `14:14`).
  - 파이낸셜 `Fri,4 Dec 2026 06:00:00 +0900` 파싱.
  - 연합 `dc:creator`·`description` 무시, `press` 는 피드 이름.
  - 깨진 XML → 빈 목록. `pubDate` 없는 항목은 버림.
  - `google_news_url("삼성전자", "up", P, T)` 에 `after:{P-1}`·`before:{T+1}`·`hl=ko&gl=KR&ceid=KR:ko`·`특징주 OR 급등 OR 상한가 OR 강세` 가 들어감. 하락은 `급락 OR 하한가 OR 약세`.
  - `RssFetcher`: 가짜 `get` 으로 연속 5회 실패 뒤 `get` 을 더 부르지 않음, 성공하면 연속 수 초기화, 호출 간격은 주입한 `sleep` 으로 0.35초 이상.
- [ ] 구현: `Article(press, published: datetime(KST), title, url)` frozen dataclass. `parse_rss(xml: bytes|str, default_press: str) -> list[Article]` 는 `C.parse_pub_date` 를 쓴다. `DOMESTIC_FEEDS = (("연합뉴스", yna), ("이데일리", http edaily), ("한국경제", hk), ("파이낸셜뉴스", fn))`. `RssFetcher(get=None, sleep=time.sleep, interval=0.35, max_fail=5)` 의 `.fetch(url, press) -> list[Article] | None`(실패 None, 중단 상태면 None). 기본 `get` 은 httpx GET 5초·User-Agent 일반 문자열.

### Task 3: `keywords.py`
- [ ] 테스트(`tests/test_daily_surge_keywords.py`):
  - `in_window`: 직전 거래일 15:30 ~ 기준일 20:00 KST 만 통과.
  - `pick_articles`: `[특징주]` +3, 07~10시 +2, 주요 언론사 +1, 동점은 이른 시각, 최대 5.
  - `tokens("[특징주] 한컴위드, 미 NSA 양자내성암호 전환 권고에 급등", names={"한컴위드"})` 에 `양자내성암호`·`NSA`·`권고` 가 있고 `급등`·`한컴위드`·`특징주` 는 없다(조사 `권고에`→`권고`).
  - `rule_keywords`: 같은 묶음 두 종목에 공통 `양자내성암호` 가 1위. 묶음 없는 단독 종목은 DART 키워드(`#` 제거)가 앞. 기사·공시 없으면 `[]`. 최대 3.
- [ ] 구현 시그니처:
  ```python
  def in_window(a: Article, prev_date: date, trade_date: date) -> bool
  def pick_articles(arts: list[Article], prev_date, trade_date, limit=5) -> list[Article]
  def tokens(title: str, names: set[str]) -> list[str]
  def rule_keywords(stocks: list[dict], articles: dict[str, list[Article]], names: set[str]) -> dict[str, list[str]]
  ```
  `stocks` 원소는 `{ticker, name, direction, group_key, dart_keywords}`. `group_key` = `primary_theme_id` 또는 `("sector", sector_name)` 또는 None. 점수 = 종목 내 등장 수, 같은 `(group_key, direction)` 의 다른 종목에도 있으면 ×2.5.

### Task 4: 네이버 분리 테스트
- [ ] AST 검사: 새 모듈 4개의 import 에 `naver` 가 들어간 모듈명이 없고 `daily_surge_news` 도 없다.

## Phase 2 — Gemini 정제·집계 통합

### Task 5: `gemini_refiner.py`
- [ ] 테스트(`tests/test_daily_surge_gemini.py`, 가짜 client):
  - 30종목 → 배치 2번(25+5).
  - 입력에 없는 ticker 폐기, 키워드 `#양자내성암호`→`양자내성암호`, `급등` 제거, 16자 이상 제거, 중복 제거, 최대 3.
  - 기사·공시 없는 종목은 Gemini 결과 무시(규칙 결과 유지, mode=rule).
  - `source_article_idx=1` → 그 기사 press·time(HH:MM)·title·url, 범위 밖이면 `first_source=None`.
  - summary 121자 → 120자.
  - 배치 응답 None → 그 배치 전부 mode=rule.
- [ ] 구현: pydantic `ItemOut(ticker, keywords: list[str], summary: str = "", us_linked: bool = False, us_note: str = "", source_article_idx: int = -1)`, `BatchOut(items: list[ItemOut])`. `refine(stocks, articles, rule, us_context, client) -> dict[ticker, Reason]`. 시스템 지시에 "입력 기사 제목·공시 제목에 근거한 말만, 투자 권유·매수·목표가 금지, 근거 없으면 빈 배열".

### Task 6: `reasons.py` + `run.py`
- [ ] 테스트(`tests/test_daily_surge_reasons.py`): 대상 선별(급등·급락 전부 + 거래대금 상위 |등락| ≥ 5, 최대 100, 순서), 국내 피드는 기준일=오늘일 때만, 제목에 종목명 있는 국내 기사만 배정, Gemini 끔 → mode=rule, 대상 아닌 행은 `reason_keywords` 키 없음(=None).
- [ ] `build_keywords(fetcher, client, us_indices, today_fn) -> Callable[[date, date, list[dict]], dict]` — 반환값은 요약 통계.
- [ ] `run.py`: `Deps.keywords: Callable[[date, date, list[dict]], dict] | None = None`. DART 단계 뒤 호출, 예외는 `out["keywords_error"]`.
- [ ] 기존 `test_daily_surge_*` 수정 없이 통과.

### Task 7: 저장·태스크
- [ ] 테스트(`test_daily_surge_store.py` 추가): `reason_keywords` None 이면 이전 4값 유지, 이전 행도 없으면 `[]`/None/False/None, 값이 있으면 새 값 저장.
- [ ] `repository.replace_day` 의 keep 에 4값 추가. `repository.us_index_changes(d)`(CH `market_index_daily` FINAL, `US:SPX·US:COMP·US:SOX`, 기준일 전 마지막 2개 종가로 등락률).
- [ ] `tasks/daily_surge.py`: 스위치 2개. README·`backend/.env.example` 에 추가.
- [ ] 백엔드 전체 pytest·ruff → `market-data-reviewer` 리뷰 → dev 머지.

## Phase 3 — 조회·수정 API

### Task 8
- [ ] 테스트(`test_daily_surge_api.py` 추가): 응답에 5필드, 오버라이드 우선(`reason_source="manual"`), DELETE 후 자동값 복원, `keyword=#양자내성암호` 필터가 쪽 나누기 전에 적용(`total` 이 거른 수), `dart_keywords` 로도 걸림, PUT 검증(6개→422, 21자→422, `#` 제거·중복 제거), 그날 없는 종목 PUT → 404, 권한 없으면 403, 기존 필드 그대로.
- [ ] `stock_out(s, override=None)`, `_overrides(db, d)`, `list_stocks(..., keyword=None)`, `stock_detail` 병합, `put_keywords`, `delete_keywords`. 라우터 `KeywordOverrideIn`, `PUT /keywords`, `DELETE /keywords`(204).
- [ ] `api-contract-reviewer` 리뷰 → dev 머지.

## Phase 4 — market_web

### Task 9
- [ ] `api/dailySurge.ts`: `SurgeStock` 새 필드 5개, `ListParams.keyword?`, `putKeywords`, `deleteKeywords`.
- [ ] `KeywordEditor.tsx` + 테스트: 보기(태그·출처 배지·요약·🇺🇸·첫 보도 링크), 수정(쉼표·엔터, 최대 5, 요약, 체크박스, 저장/취소), `manual` 이면 `자동값 복원`, 저장·복원 후 상세·목록 무효화, 외부 검색 링크 5개(키워드 없으면 4개).
- [ ] `SurgeStockTable` 배지(최대 3)+🇺🇸, 클릭은 `stopPropagation` 후 `onKeyword`. `MarketDailySurge` 에 `keyword` 상태·활성 칩·쪽 1 초기화. `DetailPanel` 에 편집기(메모 위), 키워드 태그 클릭도 필터.
- [ ] `npx tsc -b && npx vitest run && npm run build` → 리뷰어 1명 → dev 머지.
- [ ] admin_web·web_client·mobile 무변경 확인.

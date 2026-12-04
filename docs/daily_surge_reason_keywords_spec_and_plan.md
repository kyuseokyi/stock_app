# 급등주 상승·하락 원인 키워드 자동 수집 및 `market_web` 표시 설계·구현 플랜

> 작성일: 2026-12-04  
> 참고 루틴: `Trading_Vault/03_공부노트/19_급등주 상승 원인 키워드 찾는 법 (뉴스·특징주 검색 루틴).md`  
> 대상: `backend` (`collector/daily_surge` · `stock_api` · PostgreSQL) + `market_web` (`/daily-surge`)  
> 관련 문서: [`docs/superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md`](superpowers/specs/2026-11-26-daily-surge-theme-analyzer-design.md) · [`docs/daily_surge_ui_simplification_and_column_sort_spec.md`](daily_surge_ui_simplification_and_column_sort_spec.md) · [`docs/naver-search-api-terms-issue.md`](naver-search-api-terms-issue.md)

---

## 1. 목적 및 확정 요구사항 (2026-12-04)

### 1-1. 배경
현재 `collector.analyze_daily_surge`는 급등·급락·거래대금 상위 종목의 **소속 테마**와 **DART 공시 키워드(`dart_keywords`)**까지만 저장한다. 그러나 실제 장에서 급등주를 복기할 때는 DART 공시보다 **전날 미국장 촉매 + 장전·장초반 `[특징주]` 기사 + 동반 급등 종목 간 공통 키워드**(예: `#양자내성암호`, `#NSA권고`, `#사이버보안`)를 파악하는 것이 핵심이다(노트 19번 루틴).

### 1-2. 확정 결정 사항
| 항목 | 확정 방향 | 비고 |
|---|---|---|
| **뉴스 출처** | **`market_web`(비상업 개인용) 한정: Google News RSS + 국내 증권 공개 RSS(연합·이데일리·한경·파이낸셜) + DART 공시** | **네이버 검색 API는 2026-09-07 약관 개정 준수**: 저장·가공·LLM 입력 전면 금지(기존 상세 화면 원문 바로보기만 독립 유지) |
| **키워드 추출 방식** | **하이브리드 2단계**: ① 1차 규칙 추출(비용 0원, 동반 종목 공통어 가중) → ② 2차 Gemini 배치 정제(하루 1~3회 묶음 호출) | Gemini 키 미설정·실패 시 1차 규칙 추출 결과로 자동 폴백(집계 중단 없음) |
| **화면 표시·편집** | **목록 행에 원인 키워드 배지 표시(클릭 시 동일 키워드 종목 필터링)** + **상세에 촉매 요약·미국장 연동·키워드 수동 수정/복원 & 노트 19번 검색어 1클릭 도우미** | 동결된 `admin_web/` 및 일반 사용자 `web_client/`·`mobile/`은 수정하지 않음 |

---

## 2. 노트 19번 5단계 루틴의 파이프라인 매핑

| 노트 19번 단계 | 수집·추출 자동화 설계 |
|---|---|
| **① 같이 오른 종목 묶기** | 기존 `theme_groups` · `primary_theme_name` · `themes` · `sector_name` 활용 → 동반 급등 종목군을 ⑤단계 공통 단어 추출과 Gemini 배치 문맥으로 전달 |
| **② 전날 미국장 확인** | 기존 ClickHouse `market_index_daily`(미국 주요 지수 전일 등락률) + Google News RSS `"미국 증시 마감"` 상위 3개 제목을 하루 1회 수집 → **`reason_us_linked`(미국장 연동 여부) + `us_note`** 판정 |
| **③ `[특징주]` 기사 제목 수집** | 국내 공개 RSS 풀(1회) + 종목별 Google News RSS(`"{종목명}" 특징주 OR 급등 OR 상한가`, 기간 한정)에서 **제목·언론사·발행시각·원문 URL**만 수집(본문 크롤링 금지). **07:00~10:00(장전·장초반)** 및 `[특징주]` 말머리 기사 우선 |
| **④ DART 공시 확인** | 기존 `dart_items` · `dart_keywords`를 최우선 촉매 근거로 병합(단독 급등 종목에서 공시 원인 자동 반영) |
| **⑤ 공통 키워드 확정 & 역검색** | 1차 규칙(동반 종목 공통 명사 가중) → 2차 Gemini 배치 정제로 종목당 핵심 키워드 2~3개(`#양자내성암호` 등) 확정. 화면에서 **키워드 배지 클릭 → 당일 같은 키워드 종목 필터링** + **1클릭 외부 역검색** 지원 |

---

## 3. 약관·저작권·격리 원칙 (필수 준수)

1. **네이버 검색 API 완전 분리 (`docs/naver-search-api-terms-issue.md` N1~N8)**:
   - `apps/ai_analyst/clients/naver_news.py`와 `apps/stock_api/services/daily_surge_news.py`의 결과는 키워드 추출·DB 저장·Gemini 프롬프트 어디에도 **절대 입력하지 않는다**.
   - 상세 화면의 `NaverNewsList`는 기존과 동일하게 저장 없이 5분 단기 캐시 원문 바로보기로만 독립 표시한다.
2. **비상업 개인 리서치(`market_web`) 전용 격리**:
   - Google News RSS 및 공개 RSS에서 추출한 `reason_keywords`·`reason_summary`·`reason_meta`는 **`require_permission(SCREENER_VIEW)`가 걸린 관리자 `market_web` 전용 API**에서만 반환하며, 일반 사용자 웹(`web_client`)·모바일 앱(`mobile`)에 절대 노출하지 않는다.
3. **기사 본문 크롤링 금지**:
   - RSS XML에 포함된 **제목(`title`), 언론사명(`source`), 발행시각(`pubDate`), 원문 링크(`link`)**만 사용한다.
   - `reason_meta.first_source`에는 첫 핵심 보도 1건의 메타(언론사·시각·제목·원문 URL)만 출처 확인용으로 저장한다.
4. **기능 플래그(안전 스위치)**:
   - `DAILY_SURGE_KEYWORDS_ENABLED` (기본 `true`): `false`면 RSS·키워드 단계를 건너뛰고 기존 집계만 수행.
   - `DAILY_SURGE_KEYWORDS_GEMINI_ENABLED` (기본 `true`): `false`거나 `GEMINI_API_KEY`가 없으면 1차 규칙 추출(`mode="rule"`)만 저장.

---

## 4. DB 스키마 & 마이그레이션 (PostgreSQL)

### 4-1. 신규 Alembic 리비전
- `down_revision = 'b3f1c7a9d2e6'` (단일 head 유지, 무중단 안전 추가)

### 4-2. `daily_surge_stocks` 컬럼 추가 (4개)
[`backend/shared/daily_surge_models.py`](../backend/shared/daily_surge_models.py)의 `DailySurgeStock`에 추가(기존 `dart_keywords`는 DART 공시 전용으로 100% 보존):

| 컬럼명 | 타입 | 기본값 | 설명 |
|---|---|---|---|
| `reason_keywords` | `JSON / JSONB` | `'[]'` (NOT NULL) | 자동 추출 원인 키워드 최대 3개 (`#` 없는 순수 문자열 배열, 예: `["양자내성암호", "NSA권고", "사이버보안"]`) |
| `reason_summary` | `String(300)` | `NULL` | 한 줄 촉매 요약 (예: `"미 NSA 양자내성암호 전환 권고 + 미국 보안주 급등"`) |
| `reason_us_linked` | `Boolean` | `false` (NOT NULL) | 전날 미국장 섹터·이슈 연동 여부 |
| `reason_meta` | `JSON / JSONB` | `NULL` | 메타 정보: `{"mode": "hybrid"|"rule", "first_source": {"press": "...", "time": "09:18", "title": "...", "url": "..."}, "us_note": "PANW +14.2%, CRWD +13.5%"}` |

### 4-3. 신규 테이블 `daily_surge_keyword_overrides` (수동 수정 영속 보존)
자동 재집계(`replace_day`)가 `daily_surge_stocks`를 날짜 단위로 교체하더라도 **사용자가 수동으로 다듬은 키워드·촉매 요약이 절대 덮어씌워지지 않도록** `DailySurgeNote`와 동일한 패턴으로 별도 테이블에 분리한다.

```sql
CREATE TABLE daily_surge_keyword_overrides (
    id          SERIAL PRIMARY KEY,
    trade_date  DATE NOT NULL,
    ticker      VARCHAR(20) NOT NULL,
    keywords    JSONB NOT NULL DEFAULT '[]',     -- 최대 5개 (# 제거 정규화)
    summary     VARCHAR(300),
    us_linked   BOOLEAN NOT NULL DEFAULT false,
    author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_daily_surge_keyword_overrides_date_ticker UNIQUE (trade_date, ticker)
);
CREATE INDEX ix_daily_surge_keyword_overrides_trade_date ON daily_surge_keyword_overrides (trade_date);
```

- **재집계 실패 보존 규칙 (`repository.py` `replace_day`)**:
  - 기존 `dart_items` 보존과 마찬가지로, 이번 실행에서 키워드 수집이 실패(`reason_keywords is None`)한 종목은 이전에 저장된 `reason_keywords`·`reason_summary`·`reason_us_linked`·`reason_meta`를 그대로 이어 쓴다.

---

## 5. 하이브리드 키워드 수집·추출 파이프라인 설계

신규 모듈 위치: `backend/apps/collector/daily_surge/` 하위 (`rss_fetcher.py`, `keywords.py`, `gemini_refiner.py`).

### 5-1. 대상 종목 선별 (호출량 최적화)
- `picked`(급등 ∪ 급락 ∪ 거래대금 상위 50) 중 아래 종목만 뉴스 키워드 수집 대상으로 선별:
  1. `is_surge == True` 또는 `is_plunge == True`인 종목 전체
  2. `is_top_value == True`이면서 `abs(change_rate) >= 5.0`인 종목 (보합권 대형 거래대금주 제외)
- 안전 상한: 하루 최대 `100`종목(우선순위: `is_surge`·`is_plunge` 거래대금 내림차순 → `is_top_value`).

### 5-2. 1단계 — 무료 RSS 기사 제목 수집 (`rss_fetcher.py`)
1. **국내 증권 공개 RSS 풀 (집계당 각 1회, 총 4회 요청)**:
   - 연합뉴스 경제(`https://www.yna.co.kr/rss/economy.xml`)
   - 이데일리 증권(`https://rss.edaily.co.kr/stock_news.xml`)
   - 한국경제 증권(`https://www.hankyung.com/feed/finance`)
   - 파이낸셜뉴스 증권(`https://www.fnnews.com/rss/r20/fn_realnews_stock.xml`)
   - 실패한 피드는 경고 로그 후 건너뜀(전체 수집을 막지 않음).
2. **전날 미국장 마감 컨텍스트 (집계당 1회)**:
   - ClickHouse `market_index_daily`에서 기준일 직전 미국 주요 지수 등락률 조회
   - Google News RSS: `"미국 증시 마감" after:{prev_date} before:{next_date}` 상위 3건 제목
3. **종목별 Google News RSS 조회 (`https://news.google.com/rss/search`)**:
   - 쿼리(과거 날짜 재집계 정확도 보장 — `when:1d` 대신 명시적 날짜 구간 사용):
     - 급등/거래대금 상승: `"{종목명}" (특징주 OR 급등 OR 상한가 OR 강세) after:{prev_date} before:{next_date}`
     - 급락/거래대금 하락: `"{종목명}" (특징주 OR 급락 OR 하한가 OR 약세) after:{prev_date} before:{next_date}`
   - 공통 파라미터: `hl=ko&gl=KR&ceid=KR:ko`
   - 레이트리밋·장애 격리: 요청 간격 `0.35초` 이상(최대 2워커), 종목당 타임아웃 `5초`, 연속 실패 `5회` 도달 시 잔여 RSS 호출 중단(기존 `DART_MAX_CONSECUTIVE_FAIL` 패턴 동일).
4. **시간 창 필터링 & 우선순위 점수(정렬)**:
   - 유효 구간: 직전 거래일 `15:30 KST` ~ 기준일 `20:00 KST` (그 밖의 기사 제외).
   - 종목당 최대 **5건** 선별 우선순위:
     1. `[특징주]` / `[종목NOW]` 말머리 포함 (+3점)
     2. 장전·장초반 `07:00~10:00 KST` 보도 (+2점 — 노트 19번 핵심 구간)
     3. 노트 19번 주요 특징주 언론사(한국경제·뉴스핌·파이낸셜뉴스·인포스탁데일리·이데일리·연합뉴스·아이뉴스24·핀포인트뉴스·디지털투데이) (+1점)
     4. 동점 시 **가장 이른 보도 시각 순**(`first_source` 정확도 확보).

### 5-3. 2단계 — 1차 규칙 기반 키워드 추출 (`keywords.py`, 비용 0원)
1. **텍스트 정규화 & 불용어 제거**:
   - 말머리(`[특징주]`, `[속보]`, `(종합)` 등), 종목명·티커, 언론사명 제거
   - 시세 상투어 불용어 사전 제거: `급등`, `급락`, `상한가`, `하한가`, `강세`, `약세`, `상승`, `하락`, `주가`, `주식`, `종목`, `관련주`, `수혜주`, `테마주`, `장초반`, `장중`, `오전`, `오후`, `마감`, `전일`, `대비`, `돌파`, `신고가`, `연일`, `속`, `등`, `전망`, `기대`, `우려` 등
2. **토큰 추출**:
   - 한글 명사구(2~10자) + 영문/숫자 약어(`AI`, `PQC`, `NSA`, `HBM`, `FDA`, `MOU`, `ESS`, `SMR`, `K-방산` 등) 추출.
3. **노트 19번 ⑤단계 — 동반 급등 종목 공통 단어 확정(교집합 가중치)**:
   - 같은 `primary_theme_id`(또는 같은 `sector_name`·같은 방향)에 속한 종목들 사이에서 **2종목 이상 공통 등장하는 토큰**에 `× 2.5` 가중치 부여!
   - DART 공시 키워드(`dart_keywords`, `#` 제거)는 단독 급등 종목(동반 묶음 없음)일 때 최우선 후보로 병합.
4. 종목당 상위 **2~3개** 키워드 생성 (`mode = "rule"`).

### 5-4. 3단계 — 2차 Gemini 배치 정제 (`gemini_refiner.py`, 일 1~3회 호출)
- **배치 전략**: 대상 종목을 **25종목 단위 배치**(하루 1~3회 호출)로 묶어 기존 `GEMINI_MODEL`(Flash) 호출 → **일 API 비용 극소화**.
- **배치 입력 JSON**:
  - `trade_date`, `us_market_summary`(미국 지수 등락 + 미국 마감 기사 제목 3건)
  - `stocks`: `[{ticker, name, direction, change_rate, primary_theme, sector_name, dart_titles, articles: [{idx, press, time, title}], rule_candidates}]`
- **출력 스키마(Structured JSON)** & **파이썬 사후 검증(환각 차단)**:
  ```json
  {
    "items": [
      {
        "ticker": "204840",
        "keywords": ["양자내성암호", "NSA권고", "사이버보안"],
        "summary": "미국 NSA 양자내성암호 전환 권고 및 미국 보안주 급등 영향",
        "us_linked": true,
        "us_note": "PANW·CRWD 등 미국 보안주 급등",
        "source_article_idx": 0
      }
    ]
  }
  ```
- **파이썬 검증 규칙(절대 LLM 응답을 그대로 믿지 않음)**:
  1. `ticker`가 입력 배치에 없으면 폐기.
  2. `keywords`: 각 항목에서 `#`·공백 정리, 1~15자 제한, 시세 상투어 불용어 포함 시 제거, 중복 제거 후 최대 3개.
  3. **근거 부재 방지**: 해당 종목의 `dart_titles`와 `articles`가 모두 비어 있으면 Gemini 응답을 무시하고 빈 배열(`[]`) 또는 규칙 결과만 사용(추측 창작 방지).
  4. `source_article_idx`: 입력 `articles` 범위 안의 유효 인덱스일 때만 파이썬이 직접 해당 기사의 `press`, `time`, `title`, `url`을 매핑(URL 환각 0%).
  5. `summary`: 120자 초과 시 절단, 매수/목표가 등 투자 권유 문구 금지 프롬프트.
  6. 배치 호출이 예외·타임아웃·파싱 실패 시 **해당 배치만 1차 규칙 추출 결과(`mode="rule"`)로 안전 폴백**.

---

## 6. 백엔드 API 설계 (`stock_api`)

### 6-1. 기존 응답 확장 (`backend/apps/stock_api/services/daily_surge_query.py`)
`stock_out()` + 오버라이드 병합 결과를 기존 `GET /api/v1/admin/market/daily-surge` 및 `GET /api/v1/admin/market/daily-surge/{date}/stocks/{ticker}` 응답에 추가(기존 필드 100% 하위 호환):
- `reason_keywords: list[str]` (오버라이드 우선 → 없으면 `s.reason_keywords`)
- `reason_summary: str | None` (오버라이드 우선 → 없으면 `s.reason_summary`)
- `reason_us_linked: bool` (오버라이드 우선 → 없으면 `s.reason_us_linked`)
- `reason_source: "manual" | "hybrid" | "rule" | null`
- `reason_meta: dict | null` (`first_source`, `us_note`)

### 6-2. 목록 키워드 역검색 필터 추가
- `GET /api/v1/admin/market/daily-surge`:
  - 선택 Query 파라미터 **`keyword: str | None = None`** 추가.
  - 값이 있으면(앞 `#` 제거, 대소문자 무시) `reason_keywords` 또는 `dart_keywords`에 해당 키워드가 포함된 종목만 필터링 → 노트 19번 ⑤단계("같은 키워드로 움직인 종목 모아보기")를 앱 안에서 1클릭으로 지원.

### 6-3. 수동 키워드 수정·복원 API (`backend/apps/stock_api/routers/daily_surge_admin.py`)
권한: `require_permission(P.SCREENER_VIEW)` (기존 `put_note`·`delete_note`와 동일).

1. **`PUT /api/v1/admin/market/daily-surge/keywords`**:
   - Body (`KeywordOverrideIn`):
     ```json
     {
       "date": "2026-12-04",
       "ticker": "204840",
       "keywords": ["양자내성암호", "NSA권고", "사이버보안"],
       "summary": "미국 NSA 양자내성암호 전환 권고 + 미국 보안주 급등",
       "us_linked": true
     }
     ```
   - 검증: `keywords` 최대 5개, 각 항목 앞 `#` 제거·strip·1~20자·중복 제거, `summary` 최대 300자.
   - `daily_surge_keyword_overrides` upsert 후 저장 결과 반환.
2. **`DELETE /api/v1/admin/market/daily-surge/keywords?date=YYYY-MM-DD&ticker=XXXXXX`** (`204 No Content`):
   - 해당 오버라이드 행 삭제 → 자동 수집된 키워드/요약으로 복원.

---

## 7. `market_web` 화면 UX 설계 (`/daily-surge` 전용)

> ⚠️ `admin_web/`의 동결된 `MarketDailySurge.tsx`는 수정하지 않는다(`CLAUDE.md` 8번).

### 7-1. 종목 목록 (`SurgeStockTable.tsx` + `MarketDailySurge.tsx`)
- **`종목 · 대표 테마` 셀** (및 모바일 카드) 하단에 **원인 키워드 배지** 최대 3개 표시:
  - 예: `#양자내성암호` `#NSA권고` + `reason_us_linked === true`일 때 `🇺🇸` 배지
  - 배지 클릭 시 `e.stopPropagation()` 처리 후 **`keyword` 필터 상태 설정** → 상단 필터 바에 활성 칩 `키워드: #양자내성암호 ×` 표시 및 동일 키워드 종목만 즉시 필터링!
- 기존 `dart_items` 공시 배지, `메모` 배지, 대표 테마·소속 테마·업종 표시는 100% 유지.

### 7-2. 우측 상세 패널 (`DetailPanel.tsx` + 신규 `KeywordEditor.tsx`)
1. **`상승·하락 원인 키워드` 카드** (이유 메모 바로 위 배치):
   - **보기 모드**:
     - 키워드 태그 (`#양자내성암호` `#NSA권고` `#사이버보안`) — 태그 클릭 시 목록을 해당 키워드로 필터링 가능
     - 출처 배지: `AI 정제` (`hybrid`) / `자동 추출` (`rule`) / `수동 수정` (`manual`)
     - 한 줄 촉매 요약 (`reason_summary`)
     - 미국장 연동 표시 (`reason_us_linked`: `🇺🇸 미국장 연동` + `reason_meta.us_note`)
     - 첫 보도 출처 링크 (`reason_meta.first_source`: `09:18 한국경제 · 원문 보기 ↗`)
     - 우측 버튼: `수정` (+ `reason_source === 'manual'`일 때 `자동값 복원`)
   - **편집 모드**:
     - 키워드 입력(쉼표 또는 엔터로 구분, 최대 5개), 한 줄 촉매 요약 입력, `전날 미국장 연동` 체크박스, `저장` / `취소`.
     - 저장/복원 후 상세 쿼리 및 `['screener', 'dailySurge', 'list']` 무효화(기존 `NoteEditor`와 동일 패턴).
2. **노트 19번 검색 루틴 1클릭 외부 검색 버튼** (`DetailPanel.tsx` 내 `NaverNewsList` 상단):
   - 네이버 검색 API를 추가 호출하지 않고, 브라우저 새 탭(`target="_blank" rel="noopener noreferrer"`)으로 네이버 뉴스 최신순(`sort=1`, 기간 1일 `pd=4`) 검색 페이지로 바로 이동하는 보조 링크 버튼 제공:
     - `[특징주] {종목명}`
     - `{종목명} 급등` (하락 종목은 `{종목명} 급락`)
     - `{종목명} 왜`
     - `"{1번 키워드}" 관련주` *(키워드가 있을 때만 노출)*
     - `미국 증시 마감`
   - 기존 `NaverNewsList`(저장 없는 원문 바로보기)는 그대로 유지.

---

## 8. 단계별 구현 플랜 (Claude Code 실행 순서)

### Phase 1 — DB 마이그레이션 & 무료 RSS · 1차 규칙 추출 코어
1. Alembic 마이그레이션 작성 (`down_revision = 'b3f1c7a9d2e6'`): `daily_surge_stocks` 4컬럼 추가 + `daily_surge_keyword_overrides` 테이블 생성. `alembic heads` 단일 head 확인.
2. `backend/shared/daily_surge_models.py`: `DailySurgeStock` 4컬럼 + `DailySurgeKeywordOverride` 모델 추가.
3. `backend/apps/collector/daily_surge/rss_fetcher.py`:
   - 국내 증권 공개 RSS 4곳 + Google News RSS(기간 한정 쿼리, 과거일 지원) + 미국장 마감 컨텍스트 수집기 구현 (본문 미수집, 타임아웃/연속실패 격리, 네이버 미사용).
4. `backend/apps/collector/daily_surge/keywords.py`:
   - 순수 함수 1차 규칙 추출기(불용어 사전, 장초반/`[특징주]` 가중치, 동반 종목 공통어 교집합 가중치, DART 공시 결합).
5. 단위 테스트(`backend/tests/test_daily_surge_keywords.py`) 작성 및 통과.

### Phase 2 — Gemini 배치 정제 & `analyze_daily_surge` 통합
1. `backend/apps/collector/daily_surge/gemini_refiner.py`:
   - 25종목 단위 배치 호출, JSON 스키마 파싱, 파이썬 사후 검증(근거 부재 창작 차단·`source_article_idx` 원문 매핑·상투어 제거), 실패 시 1차 규칙 추출 폴백.
2. `backend/apps/collector/daily_surge/run.py`, `repository.py`, `tasks/daily_surge.py`:
   - `Deps`에 선택 `keywords` 주입(기존 테스트 가짜 `Deps` 100% 하위 호환!)
   - `replace_day`에 4컬럼 저장 + 실패 시 기존 자동값 보존(`keep`) 로직 반영.
   - `DAILY_SURGE_KEYWORDS_ENABLED` / `DAILY_SURGE_KEYWORDS_GEMINI_ENABLED` 환경변수 연동.
3. 백엔드 테스트(`test_daily_surge_compute.py`, `test_daily_surge_store.py`, `test_daily_surge_task.py`, `test_daily_surge_keywords.py`) + `ruff check` 전체 통과.

### Phase 3 — `stock_api` 조회/필터 & 수동 수정 API
1. `backend/apps/stock_api/services/daily_surge_query.py`:
   - `daily_surge_keyword_overrides` 병합 (`reason_keywords`, `reason_summary`, `reason_us_linked`, `reason_source`, `reason_meta`), `keyword` 쿼리 필터 추가, `put_keywords` / `delete_keywords` 구현.
2. `backend/apps/stock_api/routers/daily_surge_admin.py`:
   - `list_stocks`에 `keyword: str | None = None` 추가.
   - `PUT /api/v1/admin/market/daily-surge/keywords`, `DELETE /api/v1/admin/market/daily-surge/keywords` 추가 (`SCREENER_VIEW`).
3. `backend/tests/test_daily_surge_api.py` 테스트 추가(오버라이드 우선·복원·키워드 필터·기존 API 하위 호환) + `pytest` 통과.

### Phase 4 — `market_web` UI 구현 & 검증
1. `market_web/src/api/dailySurge.ts`: `SurgeStock` 신규 필드, `ListParams.keyword`, `putKeywords`, `deleteKeywords` 추가.
2. `market_web/src/components/dailySurge/KeywordEditor.tsx` (신규): 원인 키워드·촉매 요약·미국장 연동·첫 보도 출처 표시 + 수동 수정/자동값 복원 폼 + 노트 19번 1클릭 외부 검색 버튼.
3. `market_web/src/components/dailySurge/SurgeStockTable.tsx` & `MarketDailySurge.tsx`:
   - 목록 행·모바일 카드에 원인 키워드 배지 + `🇺🇸` 표시 + 배지 클릭 시 `keyword` 필터 연동 및 활성 필터 해제 칩 추가.
4. `market_web/src/components/dailySurge/DetailPanel.tsx`: `KeywordEditor` 통합(기존 `NoteEditor`·DART·성적표·`NaverNewsList`·일봉 차트 유지).
5. Vitest 테스트(`SurgeStockTable.test.tsx`, `MarketDailySurge.test.tsx`, `KeywordEditor.test.tsx`) + `cd market_web && npm test && npm run build` 통과.
6. `admin_web/`·`web_client/`·`mobile/` 미수정 확인.

---

## 9. 주의사항 체크리스트
- [ ] **네이버 약관 100% 준수**: `rss_fetcher.py`, `keywords.py`, `gemini_refiner.py` 어디에서도 `naver_news` 모듈을 import하거나 호출하지 않는지 확인.
- [ ] **과거 날짜 재집계 정확도**: 과거 날짜를 수동 재집계할 때 Google News RSS가 오늘 기사를 긁어오지 않고 `after:{prev_date} before:{next_date}` 범위만 조회하는지 확인.
- [ ] **재집계 안전성**: RSS나 Gemini가 일시 장애일 때 전체 급등락 집계가 깨지지 않고 폴백/이전값 유지로 끝나는지, 수동 수정한 `daily_surge_keyword_overrides`가 보존되는지 확인.
- [ ] **기존 테스트 하위 호환**: `Deps`에 새 필드를 기본값 `None`으로 추가해 기존 `daily_surge` 테스트들이 수정 없이 통과하는지 확인.
- [ ] **단일 Alembic head 유지**: `alembic heads`가 1개인지 확인.

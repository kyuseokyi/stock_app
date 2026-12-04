# 급등락 원인 키워드 — 설계 (2026-12-04)

기준 명세: [`docs/daily_surge_reason_keywords_spec_and_plan.md`](../../daily_surge_reason_keywords_spec_and_plan.md). 이 문서는 명세와 **다른 점·확정한 세부**만 적는다. 나머지는 명세를 따른다.

## 1. 실측(2026-12-04, 공개 RSS 1회씩)

| 피드 | 결과 | 결정 |
|---|---|---|
| 연합 경제 | 200, 120건(약 20시간치), `[특징주]` 2건 | 보조 |
| 이데일리 증권 | **https 인증서 만료(TLS 실패)**, http 200·50건 | `http://rss.edaily.co.kr/stock_news.xml` |
| 한경 증권 | 200, 50건(약 17시간치), `[특징주]` 0건 | 보조 |
| 파이낸셜 증권 | 200, 50건, `pubDate` 가 `Fri,4 Dec 2026 …`(쉼표 뒤 공백 없음) | 보조, 관대한 날짜 파싱 |
| Google News 검색 | 200, 50건(상한), `pubDate` GMT, 제목 끝 ` - 언론사`, `<source>` 있음, `link` 는 리다이렉트 주소 | **주 출처** |

- 국내 피드는 "지금부터 하루 남짓"만 준다 → **집계일 = 오늘(KST)일 때만** 쓴다. 과거 날짜 재집계는 Google News 만(재현성).
- Google `after:` 는 경계가 모호하고 50건 상한이 있다 → 쿼리는 `after:{prev_date-1일} before:{trade_date+1일}` 로 넓게, 코드에서 `직전 거래일 15:30 ~ 기준일 20:00 KST` 로 엄격히 거른다. 대형주는 50건 상한에 걸려 이른 기사가 빠질 수 있다(알려진 한계).
- `link` 는 그대로 저장한다. 원문 주소를 얻으려 페이지를 받지 않는다(본문 크롤링 금지).
- 국내 피드 기사는 **제목에 종목명이 들어간 것만** 그 종목 기사로 쓴다.

## 2. 모듈 경계

| 모듈 | 책임 | 의존 |
|---|---|---|
| `collector/daily_surge/rss_fetcher.py` | RSS XML → `Article(press, published_kst, title, url)` 파싱, 피드·Google 검색 URL 만들기, HTTP GET(httpx, 5초, 간격 0.35초, 연속 실패 5회 중단) | httpx, xml.etree |
| `collector/daily_surge/keywords.py` | 순수 함수: 기사 점수·선별(최대 5), 토큰화(조사 제거·불용어·종목명 제거), 동반 공통어 ×2.5, DART 키워드 병합 → 종목당 최대 3개 | 없음 |
| `collector/daily_surge/gemini_refiner.py` | 25종목 배치 프롬프트, pydantic 스키마, 사후 검증, 배치 실패 시 규칙 결과 | `GeminiClient`(주입) |
| `collector/daily_surge/reasons.py` | 위 셋을 묶어 `picked` 행에 `reason_*` 채우기(대상 선별·미국장 문맥) — `Deps.keywords` 로 주입 | 위 셋 |

- 세 모듈 + `reasons.py` 는 `naver_news`·`daily_surge_news` 를 import 하지 않는다 — **테스트로 고정**(소스 AST 검사).
- 1차 추출에 형태소 분석기를 쓰지 않는다(JVM 의존 금지). 정규식 토큰 + 조사 접미어 제거(`에서·으로·에·의·로·와·과·은·는·이·가·을·를·도` 등, 남은 길이 2 이상일 때만).

## 3. 실행 흐름(run_day)

DART 단계 뒤, 저장 전에 `deps.keywords(t, p, picked)` 를 한 번 부른다(없으면 건너뜀). 예외는 잡아 `out["keywords_error"]` 로 남기고 집계는 계속한다.

- 대상: `is_surge or is_plunge` 전부 + `is_top_value and |등락률| ≥ 5`, 최대 100(급등·급락 거래대금 내림차순 → 거래대금 상위).
- 대상이 아닌 행·실패 행은 `reason_keywords = None` → **저장 때 이전 값 유지**(공시와 같은 규칙). 스위치 OFF 도 `None`(이전 값 유지).
- 처음 저장되는 행에 이전 값이 없으면 `[]`·`None`·`False`·`None`.
- 미국장 문맥: CH `market_index_daily` 의 `US:SPX·US:COMP·US:SOX` 중 기준일 전 마지막 등락률 + Google `"미국 증시 마감"` 제목 3건. 실패하면 빈 문맥.

## 4. Gemini

- `GeminiClient(config.gemini_api_key()).generate_json(prompt, BatchOut, system=...)`, 응답 `None` → 그 배치만 규칙 결과.
- 검증: 입력에 없는 ticker 폐기 / 키워드 `#`·공백 정리, 1~15자, 불용어 제거, 중복 제거, 최대 3 / 기사·공시가 모두 없는 종목은 규칙 결과만(대개 DART 키워드 또는 빈 배열) / `source_article_idx` 가 범위 안일 때만 그 기사로 `first_source` / summary 120자 절단.
- Gemini 가 키워드를 하나도 못 남기면 그 종목은 규칙 결과로 둔다(mode=rule).
- 스위치: `DAILY_SURGE_KEYWORDS_ENABLED`(기본 true), `DAILY_SURGE_KEYWORDS_GEMINI_ENABLED`(기본 true, 키 없으면 rule).

## 5. 저장·스키마

- Alembic `down_revision = 'b3f1c7a9d2e6'`. `reason_keywords JSONB NOT NULL server_default '[]'`, `reason_us_linked BOOLEAN NOT NULL server_default false`, `reason_summary VARCHAR(300)`, `reason_meta JSONB`. 새 표 `daily_surge_keyword_overrides` 는 명세 4-3 그대로.
- `reason_meta = {"mode": "hybrid"|"rule", "first_source": {press,time(HH:MM KST),title,url}|null, "us_note": str|null}`.

## 6. API

- `stock_out()` 에 `reason_keywords·reason_summary·reason_us_linked·reason_source·reason_meta` 추가(오버라이드 우선, `reason_source="manual"`). 이 서비스는 `SCREENER_VIEW` 관리자 라우터에서만 쓴다(사용처 grep 확인).
- `keyword` 필터는 **정렬·페이지 나누기 전에** 적용. 비교는 `#` 제거·소문자. 대상: 병합된 reason_keywords + dart_keywords(`#` 제거).
- `PUT/DELETE /api/v1/admin/market/daily-surge/keywords` 는 명세 6-3 그대로. PUT 은 그날 집계된 종목만 허용(없으면 404).

## 7. 화면(market_web)

명세 7장 그대로. 목록 배지 클릭 → `keyword` 상태(쪽 1로) + 활성 칩. `KeywordEditor` 는 `NoteEditor` 패턴. 외부 검색은 `https://search.naver.com/search.naver?where=news&sort=1&pd=4&query=…` 새 탭 링크(API 호출 없음).

## 8. 운영

- 상용·개발 모두 집계가 돈다 → 둘 다 Google·Gemini 를 부른다(하루 Gemini ≤ 4회). 개발에서 끄려면 env 에 false.
- 시간: 100종목 × 0.35초 + Gemini 재시도 → 수 분, 잠금 30분 안.

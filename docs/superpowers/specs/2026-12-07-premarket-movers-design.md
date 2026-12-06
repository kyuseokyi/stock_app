# 장전(NXT 프리마켓) 변동 종목 분석 설계

- 날짜: 2026-12-07
- 요청: "평일 08:30 쯤 데이터를 모아 정규장 시작 전 변동성이 큰 종목에 대한 분석" — 동시호가(KRX 예상체결)는 쓰지 않는다(사용자 명시).
- 기반: 급등락 원인 키워드(docs/superpowers/specs/2026-12-04-daily-surge-reason-keywords-design.md)를 그대로 재사용.

## 1. 데이터 출처 — 바꿔 끼울 수 있게

넥스트레이드 프리마켓(08:00~08:50) 실제 체결만 쓴다. 장전에 KIS 가 무엇을 채워 주는지 실측(2026-12-07 08:30) 전이라 두 출처를 모두 둔다.

| 출처 | KIS API | 호출 수 | 비고 |
|---|---|---|---|
| `rank` | 거래량 순위 `volume-rank`(FHPST01710000, 거래금액순) + 등락률 순위 `fluctuation`(FHPST01700000, 상승·하락) — 시장코드 `NX` | 3 | 각 최대 30건 |
| `multi` | 관심종목(멀티종목) 시세 `intstock-multprice`(FHKST11300006) — 종목마다 `NX`, 30종목/호출 | 보통주 수/30 (약 85) | 직접 정렬. 거래 없는 종목(거래량 0)은 버린다 |

- 환경변수 `PREMARKET_SOURCE=auto|rank|multi`(기본 auto). auto = **multi 를 먼저**, 결과가 비면 rank.
- 실측(2026-12-07 08:2x, 상용): NX 거래대금 순위 30행 정상(SK하이닉스 2,982억 등), NX 등락률 순위는 정렬이 어긋남
  (3.05% → 0.54% → 11.85%, 거래량 수백 주 포함), 멀티종목 NX 정상(삼성전자 192,100 / 전일 188,800 / +1.75%),
  NXT 미상장(293490)은 값이 모두 0 인 행 → 거래량 0 으로 버린다. 그래서 기본은 multi(전 보통주 직접 정렬).
- 출처는 `() -> list[Quote]` 함수 하나로 추상화한다 — 테스트는 가짜 출처로 KIS 없이 검증.
- `Quote`: ticker, name, price, prev_close, change_rate(%), volume, trading_value(원).

## 2. 대상 고르기

- 보통주만(PG stock_profile — ETF·ETN·SPAC·우선주 제외, 장 마감 급등락과 같은 기준).
- 후보 = 거래대금 ≥ `PREMARKET_MIN_VALUE`(기본 5억) 그리고 |등락률| ≥ `PREMARKET_MIN_MOVE`(기본 3%).
- 표시: 상승(+) → `is_up`, 하락(-) → `is_down`, 후보 중 거래대금 상위 20 → `is_top_value`.
- 저장 대상 = 후보를 거래대금 큰 순으로 최대 `PREMARKET_MAX`(기본 50).

## 3. 원인 키워드 — 기존 파이프라인 재사용

- 기사 시각 창을 매개변수화한다: `in_window/pick_articles(..., until=time(20,0))`. 기본값이 지금과 같아 22:10 집계는 그대로.
- 장전: 직전 거래일(CH 최신 일봉 날짜) 15:30 ~ 오늘 **08:30**. 국내 RSS(오늘이므로 사용)·Google News·미국 마감 문맥·Gemini 정제 그대로.
- DART: 직전 거래일 ~ 오늘 공시(실패해도 계속).
- 원인 키워드 스위치(`DAILY_SURGE_KEYWORDS_ENABLED`·Gemini 스위치)를 그대로 따른다.

## 4. 저장 — 새 표 `premarket_movers`

기존 `daily_surge_*` 표는 건드리지 않는다(22:10 집계 회귀 방지).

| 컬럼 | 형 |
|---|---|
| trade_date, ticker (PK) | Date, String(20) |
| name, market | String |
| price, prev_close, change_rate, trading_value | Float |
| volume | BigInteger |
| is_up, is_down, is_top_value | Boolean |
| dart_items, dart_keywords | JSONB |
| reason_keywords(JSONB, 기본 []), reason_summary(300), reason_us_linked(bool), reason_meta(JSONB) | |
| source(`rank`/`multi`), captured_at(timestamptz) | |

- 같은 날 다시 돌리면 그 날짜 행을 지우고 새로 넣는다. 공시 조회 실패·키워드 실패 종목은 같은 날 이전 값을 유지한다(장 마감 규칙과 같음).
- 멀티종목 조회는 묶음마다 2번 시도하고, 그래도 빠진 묶음이 있으면 **저장하지 않는다**(일부 종목만 모인 목록이 앞선 완전한 결과를 지우지 않게).

## 5. 실행

- Celery 작업 `collector.analyze_premarket`, beat 평일 **08:32**. 휴장일은 건너뜀. Redis 잠금 `lock:premarket:<date>`(20분).
- 08:00~09:00 KST 밖이면 수동 실행이어도 건너뛴다 — 정규장에는 NX 누적 거래량·대금이 프리마켓 값이 아니다.
- 스위치 `PREMARKET_ENABLED`(기본 true). 출처가 모두 비면 저장 없이 `{"skipped": ...}`.
- 개발·상용 모두 돈다(각자 KIS).

## 6. API·화면 (관리자 전용, SCREENER_VIEW)

- `GET /admin/daily-surge/premarket/dates?limit=` → `[{date, count}]`
- `GET /admin/daily-surge/premarket?date=` → `{date, items:[...], captured_at, source}` (거래대금 큰 순)
- market_web 급등락 화면에 **'장전'** 탭: 표(종목·등락률·현재가·거래대금·키워드 배지), 안내 "NXT 거래 종목 · 08:30 기준". 키워드 수정은 1차 범위 밖.

## 7. 실측 뒤 정할 것

- ~~등락률 기준~~ → **확인(12-07)**: 멀티종목 NX 의 전일 종가(`inter2_prdy_clpr`, 삼성전자 188,800)가 12-04 KRX 종가와 같다 → 장전 등락률은 전일 KRX 종가 기준(장 마감 화면과 같은 기준).
- 문턱값(5억·3%·50)은 첫 주 결과를 보고 조정.

## 8. 리뷰에서 남긴 낮은 등급 과제

- 전날 일봉 파이프라인이 통째로 실패하면 prev_date 가 이틀 전이 되어 기사·공시 창이 하루 넓어진다(경고 없음).
- 권리락·감자 다음 날 `prdy_ctrt`(기준가 대비)와 `inter2_prdy_clpr`(원 종가)가 어긋날 수 있다 — 실측 필요.
- Gemini 지시문은 '그날 급등·급락' 문구 그대로(장전 ±3% 종목에는 약간 어색).

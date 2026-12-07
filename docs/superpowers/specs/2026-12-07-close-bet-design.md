# 장중 15시(종가매매) 상승 종목 분석 설계

- 날짜: 2026-12-07
- 요청: "종가가 필요하다기보다는 종가매매를 하기 위해 장 마감 전 상승한 주가의 목록과 그 주가들의 분석이 필요 — 왜 상승했는지 테마나 이슈 관련."
- 기반: 장전 분석(2026-12-07-premarket-movers-design.md)의 출처·선별·원인 키워드·저장·API·화면을 세션 단위로 일반화.

## 1. 실행

- Celery `collector.analyze_close_bet`, beat 평일 **15:00**(KST), expires 600초. 결과는 15:03 무렵 — 종가 단일가(15:20~15:30) 전에 본다.
- 14:40~15:20 KST 밖이면 수동 실행이어도 건너뛴다(다른 시각 누적값과 섞이지 않게). 휴장일 건너뜀. 잠금 `lock:premarket:close_bet:<날짜>`.
- 스위치 `CLOSE_BET_ENABLED`(기본 true).

## 2. 시세

- 멀티종목 시세(FHKST11300006) 시장코드 **UN**(KRX+NXT 통합 = MTS 값)으로 보통주 전체를 30개씩 → 거래가 없던 종목만 **J** 로 다시(프로젝트 규칙 'UN 먼저, 비면 J', NXT 미상장은 UN 이 0 으로 온다).
- 빠진 묶음이 있으면 저장하지 않는다(장전과 같은 규칙). `CLOSE_BET_SOURCE=auto|rank|multi`(auto = multi, 비면 UN 순위 API).

## 3. 대상 — 상승만

- 보통주, 등락률 ≥ `CLOSE_BET_MIN_MOVE`(기본 +4%), 거래대금 ≥ `CLOSE_BET_MIN_VALUE`(기본 30억), 거래대금 큰 순 최대 `CLOSE_BET_MAX`(기본 80).

## 4. 분석

- 테마: 키움 테마(PG) → 종목별 소속 테마(최대 5, 함께 움직인 수 moved), 같은 테마 2종목 이상 = 동반 상승 묶음, 대표 테마·대장주(`compute.theme_groups/assign_primary/stock_theme_lists`, 없으면 KIS 테마 보충). 장전 세션에도 같이 붙는다.
- 원인 키워드: 직전 거래일 15:30 ~ 당일 **15:00** 기사(국내 RSS 7곳 + Google, 조건부 생략) + Gemini. 대표 테마가 같은 종목끼리 공통 키워드 가중.
- DART: 직전 거래일 ~ 당일.

## 5. 저장 — premarket_movers 일반화(마이그레이션 e6f4a1b3c9d5)

- `session` 칸(pre | close_bet, 기존 행 pre), 기본 키 (trade_date, session, ticker). 테마 칸: themes(JSONB), primary_theme_id/name, is_theme_leader.
- 세션마다 날짜 단위 교체(다른 세션 행은 건드리지 않음). 공시·키워드 실패는 같은 날·같은 세션 이전 값 유지.
- 무중단 배포 중 옛 컨테이너의 INSERT 는 session 기본값 'pre' 로 들어간다.

## 6. API·화면

- `GET .../premarket?date=&session=close_bet`, `GET .../premarket/dates?session=close_bet` — session 기본 pre(먼저 배포된 화면 호환). 응답에 `session`, 종목별 테마 칸, `groups`(동반 묶음: 테마·방향·종목 수·평균 등락률·대금 합·대장·종목) 추가. 묶음은 저장된 종목별 테마로 조회 때 계산.
- market_web 급등락 시간대 전환 세 번째 **'장중 15시(종가매매)'**: 위 동반 상승 테마 카드(누르면 그 테마 종목만), 아래 종목 목록(등락률·거래대금·테마 배지·상한가 근접·원인 키워드·요약·공시).

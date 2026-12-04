# 신용잔고·시장 자금 수집·표시 설계 (2026-12-04)

> 기준 명세: [`docs/credit_balance_and_market_funds_spec_and_plan.md`](../../credit_balance_and_market_funds_spec_and_plan.md).
> 이 문서는 **Phase 1 실측으로 바뀐 결정**만 적는다. 적지 않은 부분은 기준 명세를 그대로 따른다.
> 범위: `backend`(collector·stock_api·ClickHouse) + `market_web`. `web_client`·`mobile`·동결된 `admin_web` 은 고치지 않는다.

## 1. 실측 결과

### 1-1. KIS `FHPST04760000` (2026-12-04 00시대 개발 서버, 005930·000660·293490)

| 항목 | 결과 |
|---|---|
| 응답 | 최상위 `output` 배열, 호출 1번에 **30행** |
| 시장코드 | `UN`·`J` 모두 응답. 신용 필드(`whol_loan_*`·`whol_stln_*`)는 **두 코드에서 같음**. 현재가·거래량만 다름(UN 은 NXT 합산). NXT 미상장 293490 도 UN 응답 있음 |
| 금액 단위 | `whol_loan_rmnd_amt`·`whol_stln_rmnd_amt` = **만원**. 잔고금액 ÷ (잔고주수 × 현재가) ≈ 1.0~1.3 × 10⁻⁴. 1 보다 큰 쪽으로 흔들리는 것은 금액이 융자 당시 매수가 기준이기 때문 |
| 날짜 | 행마다 `deal_date`(매매일)와 `stlm_date`(결제일 = 매매일 + 2영업일). 12/03 밤 최신 행 = deal 12/01 · stlm 12/03 → **항상 2거래일 늦음** |
| 같은 행의 가격·거래량 | `stck_prpr`·`acml_vol`·`whol_loan_gvrt`(공여율) 는 **매매일** 기준 |
| 페이징 | `FID_INPUT_DATE_1` 은 **결제일** 이하로 거른다. 다음 쪽 = (가장 오래된 `stlm_date` − 1일). 매매일로 옮기면 쪽 경계마다 2거래일이 빠진다(실측에서 10/19·10/20 누락) |
| 비율 | `whol_loan_rmnd_rate`·`whol_loan_gvrt` 는 % |

### 1-2. 금투협(공공데이터포털 `GetKofiaStatisticsInfoService`, 2026-12-04 10시대 개발 서버)

- 두 오퍼레이션 이름(`getGrantingOfCreditBalanceInfo`·`getSecuritiesMarketTotalCapitalInfo`) 그대로 HTTP 200, `resultCode=00`. 구조 `response.body.items.item`(배열), `totalCount` 있음. 모든 값은 **문자열, 단위 원**.
- 12/04 오전 최신 `basDt` = 12/02(익영업일 13시 이후 반영 공지와 맞음).

| series_id | 오퍼레이션 · 필드 | 12/02 값(원) |
|---|---|---|
| `KOFIA:CREDIT_TOTAL` | 신용공여 · `crdTrFingWhl` 신용거래융자 전체 | 24,510,704,722,057 |
| `KOFIA:CREDIT_KOSPI` | 신용공여 · `crdTrFingScrs` 유가증권 | 18,783,031,692,713 |
| `KOFIA:CREDIT_KOSDAQ` | 신용공여 · `crdTrFingKosdaq` 코스닥 | 5,727,673,029,344 |
| `KOFIA:DEPOSIT` | 증시자금 · `invrDpsgAmt` 투자자예탁금 | 91,715,279,661,977 |
| `KOFIA:UNSETTLED` | 증시자금 · `brkTrdUcolMny` 위탁매매 미수금 | 838,940,553,712 |

- 유가증권 + 코스닥 = 전체(합이 맞음). 쓰지 않는 필드: `crdTrLndr*`(신용대주), `dpsgScrtMogFing`(예탁증권담보융자), `sbscCapLn`(청약자금대출), `onbdDrvPrdTrRcAdvAmt`(장내파생 예수금), `toCstRpchCndBndSlgBal`(RP 매도잔고), `brkTrdUcolMnyVsOppsTrdAmt`(반대매매 금액), `ucolMnyVsOppsTrdRlImpt`(미수금 대비 반대매매 비중 %, `.2` 처럼 앞 0 없음).
- 저장: 원 ÷ 10⁸ → **억원**(`Float64`, 기준 명세 4-1).

## 2. 결정

1. **진행 순서**: 두 트랙 모두 실측이 끝났으므로 기준 명세 순서(Phase 2→3→4)대로 KIS·금투협을 함께 만든다. 화면의 금투협 영역은 데이터가 없으면 빈 상태 안내를 보인다(기준 명세 7-2 와 같음).
2. **시장코드는 `J` 하나만** 쓴다. 신용 필드가 UN·J 에서 같다는 실측 근거가 있고 가격·거래량은 저장하지 않으므로 UN 을 부를 이유가 없다. CLAUDE.md 의 UN→J 규칙의 예외이며, 이유를 `kis/client.py` 주석과 `docs/data-collection.md` 에 남긴다.
3. **`stock_credit_daily.date` = 매매일(`deal_date`)**. `daily_prices` 와 날짜가 맞고 공여율도 매매일 거래량 기준이다. 결제일은 `settle_date Date` 컬럼으로 함께 저장한다(기준 명세 4-2 DDL 에 이 컬럼 하나를 더한다).
4. **금액은 만원 × 10,000 → 원**으로 저장한다(기준 명세 4-2 의 '원 통일').
5. **수집**: 20:30 파이프라인 `credit` 단계에서 종목당 1번 호출(입력일 = 오늘). 30행이 겹쳐 들어오므로 늦게 올라온 날도 채워진다(ReplacingMergeTree 멱등). 백필은 결제일 기준으로 쪽을 넘긴다.
6. **`credit_chg5` 허용 지연 3거래일**(기준 명세는 2거래일). 구조적으로 이미 2거래일 늦으므로, KIS 반영이 늦는 날에도 값이 비지 않게 1일을 더 준다. 기준점 = 스크리너 기준일부터 최대 3거래일 이전의 최신 신용 행, 비교점 = 그 행의 5거래일 전 행.
7. **데이터 현황 `credit`**: 최신 매매일이 기준 거래일보다 **3거래일 넘게** 늦으면 '늦음'. 2거래일 늦은 것은 정상.
8. **화면**: 신용잔고를 보여 주는 곳(랭킹 머리, StockCreditCard 머리)에 "기준 매매일 YYYY-MM-DD" 를 적어 2거래일 늦은 자료임을 알 수 있게 한다.

## 3. 그 밖

- 조회 API 3개(`/overview`·`/ranking`·`/stocks/{ticker}`), `/credit` 화면, StockCreditCard 4곳 연동, 프리셋 `credit_high`·`credit_drop` 은 기준 명세대로.
- 서버에서 실측 도구를 돌릴 때는 Swarm 이미지 태그 때문에 `docker compose run` 이 아니라 실행 중인 컨테이너에서 `docker exec $(docker ps -q -f name=stock_celery_worker | head -1) python -m …` 를 쓴다.

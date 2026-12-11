---
paths:
  - "backend/**"
---
# 백엔드 데이터 규칙

(KIS 시세 수집 규칙은 루트 `CLAUDE.md` 'KIS 데이터 수집 규칙'과 skill `kis-quote-endpoint` 를 따른다.)

## ClickHouse
- `clickhouse_connect` 클라이언트는 **세션을 끈다**(`autogenerate_session_id=False`). 세션이 켜져 있으면 여러 스레드가 클라이언트를 공유할 때 "concurrent queries within the same session" 으로 적재가 대량 누락된다.
- 조회는 항상 `FINAL`(`ReplacingMergeTree`).
- 파이프라인 단계가 성공이어도 데이터가 다 들어왔다는 뜻은 아니다(종목별 실패 격리). 수집 누락은 워커 로그에서 실패 종류부터 센다.

## 순위·집계 저장소
- **실시간 순위 = Redis ZSET**(틱마다 다시 정렬), **확정 결과·보상 = PostgreSQL**(보상 지급과 기록은 한 트랜잭션). 새 랭킹·리더보드·주간/월간 집계도 같은 분리를 따른다.
- Redis 를 비우면 진행 중 순위만 초기화되고, 확정 결과는 DB 에 남아야 한다.

## API 응답
- 응답 필드를 추가할 때는 서비스의 dict 와 Pydantic 응답 스키마(DTO)를 같이 고친다(스키마에 없는 필드는 조용히 빠진다).
- 이미 설치된 구버전 앱이 있으므로 필드는 더하기만 하고(선택 필드), 이름 변경·삭제·형식 변경은 하지 않는다. 바꾸면 `api-contract-reviewer` 로 검토한다.

## 검증
- `uv run pytest -q -p no:warnings tests`

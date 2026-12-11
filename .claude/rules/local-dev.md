# 로컬 개발·검증

- 로컬 개발은 개발 서버의 PostgreSQL·ClickHouse 를 SSH 터널(`scripts/dev-db-tunnel.sh`)로 쓰고, Redis 만 로컬이다.
  - 그래서 로컬에서 `alembic upgrade`·시드를 돌리면 **개발 서버 DB 가 바뀐다.** 로컬에서 마이그레이션을 실행하지 않는다.
- 실제로 띄워 보는 로컬 검증(스모크):
  - PG: 로컬 docker PG 에 일회용 DB 를 만들어 `DATABASE_URL`·`SYNC_DATABASE_URL`(alembic 은 `ALEMBIC_DATABASE_URL`)을 덮어쓴다. 개발 서버 DB 에 테스트 데이터를 넣지 않는다.
  - Redis: `redis://localhost:6379/5` 만 쓴다. DB 0 에는 예전 Celery 작업이 남아 있어 워커를 켜는 즉시 수집이 돌 수 있다. 로컬 Celery 워커와 작업을 넣는 서버 모두 DB 5.
  - 끝나면 일회용 DB 삭제(`DROP DATABASE … WITH (FORCE)`), `redis-cli -n 5 FLUSHDB`, 띄운 서버·Metro·에뮬레이터 종료, 자격 증명이 든 임시 파일 삭제.
- 실제 KIS·키움·Gemini·DART·네이버·ECOS 를 로컬에서 호출하지 않는다. 테스트는 가짜 클라이언트로 한다.

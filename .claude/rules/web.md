---
paths:
  - "web_client/**"
  - "admin_web/**"
  - "market_web/**"
---
# 웹(Vite SPA) 규칙

## 캐시·배포
- 화면을 lazy import 로 나누므로 옛 `index.html` 이 남으면 사라진 조각을 요청해 깨진다. 그래서:
  - `public/serve.json`: `index.html`·`/` 는 no-cache, `/assets/**` 외 경로만 `index.html` 로 rewrite.
  - Dockerfile 은 `serve dist`(`-s` 금지 — 없는 `/assets` 에도 `index.html` 을 200 으로 준다), serve 버전 고정.
  - `vite:preloadError` 때 30초에 한 번 새로고침(`src/lib/chunkReload.ts`).
- 캐시 헤더를 바꿀 때 404 응답에 긴 캐시(`immutable`)가 붙지 않는지 확인한다(무중단 배포 겹침 구간의 일시 404 가 브라우저에 영구 캐시된다).
- 인앱 브라우저(카카오톡 등) 오류는 서버보다 캐시·조각 로드부터 의심한다.
- 프론트 API 주소는 빌드 때 주입된다. 주소를 바꾸면 웹을 다시 빌드해야 한다.

## 기타
- admin_web 에서 첫 줄이 `// 동결(` 인 파일은 고치지 않는다. 스크리너 관련 화면은 market_web 사이드바에 항상 둔다(루트 `CLAUDE.md` 8번).
- 목록은 페이징한다(`product.md`).

## 검증
- web_client·market_web: `npx tsc -b && npx vitest run`
- admin_web: `npx tsc -b` (빌드에는 `VITE_API_BASE_URL`·`VITE_AUTH_BASE_URL`·`VITE_STOCK_API_URL` 필요)

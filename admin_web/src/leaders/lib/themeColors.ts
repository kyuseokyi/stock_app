// 동결(2026-12-01): 이 화면은 market_web 으로 옮겨졌다. 수정은 market_web 에서 한다. 상용 안정화 후 삭제 예정.
// web_client/src/lib/themeColors.ts 복사본 — 원본과 같이 고칠 것
// 차트 등 JS에서 쓰는 테마 색 — tailwind.config.js 토큰과 동일 값 유지(파스텔 C안).
export const THEME = {
  up: '#b6265d',
  down: '#3c5dc1',
  inkMuted: '#6a6681',
  line: '#ebe7f7',
  surface: '#ffffff',
  canvas: '#f7f5ff',
} as const

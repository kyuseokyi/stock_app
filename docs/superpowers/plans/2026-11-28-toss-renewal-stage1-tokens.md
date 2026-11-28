# 디자인 리뉴얼 1단계(기본값 교체) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표:** 화면 구조는 그대로 두고, 웹·모바일의 색 기본값과 주 버튼·탭 선택 표시를 토스식 리뉴얼 값으로 바꾼다.

**방식:** 토큰 이름은 유지하고 값만 교체한다(웹 `tailwind.config.js`·`lib/themeColors.ts`·`lib/treemap.ts`, 모바일 `unistyles.ts`). 파랑 바탕 위 글자를 검정 → 흰색으로 바꾸고, 선택 표시를 분홍 → 굵은 검정으로 바꾼다.

**기술:** web_client(React 18 + Tailwind 3.4 + Vitest), mobile(Expo + Unistyles v3 + Jest).

**스펙:** `docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md` 3장·4장(주 버튼·하단 탭·1차 메뉴)·6장 단계 1.

**작업 폴더:** `../wt-renewal-1`(브랜치 `feature/toss-renewal-stage1`). 모바일 의존성이 필요하면 이 폴더의 `mobile` 에서 `npm ci`.

---

## 파일 지도

| 파일 | 바뀌는 것 |
|---|---|
| `web_client/tailwind.config.js` | 색 토큰 값 |
| `web_client/src/lib/themeColors.ts` | 차트용 색 값 |
| `web_client/src/lib/treemap.ts` | 히트맵 단계 색·글자 색 |
| `web_client/src/lib/treemap.test.ts`(새) | 칸 색·글자 색 대비 4.5:1 검사 |
| `web_client/src/components/ui/Button.tsx`, `LoginModal.tsx`, `home/HomeFundCard.tsx`, `home/HomeGameEduCard.tsx`, `game/OrderPanel.tsx`, `pages/AuthCompletePage.tsx` | 파랑 바탕 위 `text-ink` → `text-white` |
| `web_client/src/components/Layout.tsx` | 헤더 바탕 흰색, 게시판 칩 줄 흐림 색 |
| `web_client/src/components/AppNav.tsx` | 1차 메뉴 밑줄 제거(굵기만), 하단 탭 선택 굵게 |
| `mobile/unistyles.ts` | 밝은·어두운 색 값 |
| `mobile/src/ui/button.tsx` | 주 버튼 글자를 `onPrimary` 토큰으로 |
| `mobile/src/features/fund/report-web/report-page.ts` | 펀드 리포트 웹 페이지 색 변수 |

하지 않는 것: `mobile/app.config.js` 시작 화면 배경(새 앱 빌드 필요 — 다음 네이티브 빌드 때), 게임 차트 웹뷰 기본 색(실행 중 테마 색으로 덮어씀), 화면 배치(단계 2 이후).

---

### 작업 1: 웹 색 토큰 값

**파일:** 수정 `web_client/tailwind.config.js`, `web_client/src/lib/themeColors.ts`

- [ ] **1단계: `tailwind.config.js` 의 `colors` 를 아래로 바꾼다** (주석은 새 값 기준으로, `kakao`·`naver`·`danger` 는 그대로)

```js
      colors: {
        // 토스식 리뉴얼(2026-11-28, docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 3장) — 연회색 바탕 + 흰 영역, 강조 파랑 하나.
        // 글자 색은 흰 바탕 4.5:1 이상. brand 위 글자는 흰색(5.3:1).
        brand: { DEFAULT: '#3462E0', soft: '#E8EEFF', strong: '#274DB8' },
        up: { DEFAULT: '#D42B37', soft: '#FDECEE' }, // 상승·수익 = 빨강
        down: { DEFAULT: '#2F64D6', soft: '#E6EEFC' }, // 하락·손실 = 파랑
        ink: { DEFAULT: '#1C1E27', muted: '#6B7080' },
        canvas: '#F2F3F6', // 화면 바탕·영역 사이 띠
        surface: '#FFFFFF', // 내용 영역
        fill: '#F2F3F6', // 꺼진 필터 버튼·입력·보조 버튼
        sky: { soft: '#E8EEFF' }, // 안내 배너
        accent: '#1C1E27', // 선택 표시(굵은 검정) — 분홍은 로고에만
        danger: { DEFAULT: '#a14f09', soft: '#fde7d4' },
        line: '#E8EAEE',
        kakao: '#FEE500',
        naver: '#03C75A',
      },
```

- [ ] **2단계: `themeColors.ts` 값을 맞춘다**

```ts
// 차트 등 JS에서 쓰는 테마 색 — tailwind.config.js 토큰과 같은 값(토스식 리뉴얼 2026-11-28).
export const THEME = {
  up: '#D42B37',
  down: '#2F64D6',
  inkMuted: '#6B7080',
  line: '#E8EAEE',
  surface: '#FFFFFF',
  canvas: '#F2F3F6',
} as const
```

- [ ] **3단계: 타입 검사** — `cd web_client && npx tsc --noEmit -p .` → 오류 없음

### 작업 2: 히트맵 단계 색(대비 테스트 먼저)

**파일:** 새 `web_client/src/lib/treemap.test.ts`, 수정 `web_client/src/lib/treemap.ts:80-99`

- [ ] **1단계: 대비 테스트를 쓴다**

```ts
import { describe, expect, it } from 'vitest'
import { chgColor, chgTextColor } from './treemap'

// WCAG 상대 휘도·대비 — 히트맵 칸 색과 그 위 글자 색이 4.5:1 이상인지
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('히트맵 색 대비', () => {
  const samples = [-6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6]
  it.each(samples)('1일 %s%% 칸의 글자 대비 4.5:1 이상', (chg) => {
    expect(contrast(chgColor(chg, '1d'), chgTextColor(chg, '1d'))).toBeGreaterThanOrEqual(4.5)
  })
  it('상승 가장 진한 칸은 리뉴얼 상승 빨강, 하락은 파랑', () => {
    expect(chgColor(9, '1d')).toBe('#D42B37')
    expect(chgColor(-9, '1d')).toBe('#2F64D6')
  })
})
```

- [ ] **2단계: 실패 확인** — `npx vitest run src/lib/treemap.test.ts` → '리뉴얼 상승 빨강' 테스트 실패(지금 `#b6265d`)

- [ ] **3단계: `treemap.ts` 의 색을 바꾼다**

```ts
const UP = ['#FDECEE', '#F7B9BF', '#EE8790', '#E56A72', '#D42B37']
const DOWN = ['#E6EEFC', '#BCD0F6', '#8FB0EE', '#5F8BE2', '#2F64D6']
const FLAT = '#F2F3F6'
const INK = '#1C1E27'
```

`chgTextColor` 의 `'#25223a'` 두 곳을 `INK` 로 바꾼다(가장 진한 칸만 `'#ffffff'` 유지).

- [ ] **4단계: 통과 확인** — 같은 명령 → 전부 통과

### 작업 3: 파랑 바탕 위 흰 글자

**파일:** 아래 6곳의 `bg-brand ... text-ink` 조합에서 `text-ink` → `text-white`

- `web_client/src/components/ui/Button.tsx:27` → `primary: 'bg-brand text-white hover:brightness-95',`
- `web_client/src/components/LoginModal.tsx:200`
- `web_client/src/components/home/HomeFundCard.tsx:22`
- `web_client/src/components/game/OrderPanel.tsx:219`
- `web_client/src/pages/AuthCompletePage.tsx:62`
- `web_client/src/components/home/HomeGameEduCard.tsx` — 공용 `btn` 에서 `text-ink` 를 빼고, 두 링크에 각각 `bg-brand text-white` / `bg-fill text-ink`

- [ ] **1단계:** 위 6곳 수정
- [ ] **2단계:** `grep -rn "bg-brand[^-/][^\"]*text-ink" src` → 결과 없음
- [ ] **3단계:** `npx vitest run` → 전부 통과(클래스 이름을 검사하는 테스트가 깨지면 기대값을 `text-white` 로)

### 작업 4: 헤더·메뉴 선택 표시

**파일:** 수정 `web_client/src/components/Layout.tsx`, `web_client/src/components/AppNav.tsx`

- [ ] **1단계: 헤더 바탕을 흰색으로** — `Layout.tsx` 의 `<header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur">` → `bg-surface/95`. 헤더 안 게시판 칩 줄 `ScrollRow fade="canvas"` → `fade="surface"`(바탕이 흰색이 됐으므로)
- [ ] **2단계: 1차 메뉴는 굵기만으로** — `AppNav.tsx` 의 `topClass` 를

```ts
const topClass = (active: boolean) =>
  `inline-flex min-h-11 items-center text-base transition ${
    active ? 'font-extrabold text-ink' : 'font-semibold text-ink-muted hover:text-ink'
  }`
```

- [ ] **3단계: 하단 탭 선택은 굵은 검정** — `BottomTabBar` 의 선택 클래스 `text-accent` 는 그대로(accent 가 검정이 됨), 선택 탭만 `font-bold`, 아니면 `font-medium`
- [ ] **4단계:** `npx tsc --noEmit -p . && npx vitest run` → 통과

### 작업 5: 모바일 색 값·버튼 글자

**파일:** 수정 `mobile/unistyles.ts`, `mobile/src/ui/button.tsx`, `mobile/src/features/fund/report-web/report-page.ts`

- [ ] **1단계: `lightTheme.colors`** (상태 의미색 `safe*`·`caution*`·`danger*` 는 그대로)

```ts
    background: '#F2F3F6', // 화면 바탕·영역 사이 띠(토스식 리뉴얼 2026-11-28)
    surface: '#FFFFFF',
    fill: '#F2F3F6',
    surfaceBlue: '#E8EEFF',
    border: '#E8EAEE',
    text: '#1C1E27',
    textSecondary: '#6B7080',
    primary: '#3462E0', // 흰 글자 5.3:1
    primarySoft: '#E8EEFF',
    onPrimary: '#FFFFFF',
    accent: '#1C1E27', // 선택 표시(굵은 검정)
    up: '#D42B37',
    upSoft: '#FDECEE',
    down: '#2F64D6',
    downSoft: '#E6EEFC',
```

- [ ] **2단계: `darkTheme.colors`** — 어두운 화면의 강조색은 밝은 파랑이라 그 위 글자(`onPrimary`)는 어두운 색

```ts
    background: '#15161C',
    surface: '#1F2027',
    fill: '#2A2C35',
    surfaceBlue: '#1E2740',
    border: '#30323C',
    text: '#F2F3F6',
    textSecondary: '#9CA1AE',
    primary: '#7C9BFF',
    primarySoft: '#232C4A',
    onPrimary: '#15161C',
    accent: '#F2F3F6',
    up: '#FF6B76',
    upSoft: '#3A1F24',
    down: '#6E9BFF',
    downSoft: '#1F2A48',
```

파일 머리 주석의 팔레트 설명도 스펙 문서를 가리키게 고친다.

- [ ] **3단계: `button.tsx`** — `primaryLabel: { color: '#ffffff' }` → `{ color: theme.colors.onPrimary }`, 로딩 표시 `ActivityIndicator color={variant === 'primary' ? '#ffffff' : undefined}` 도 `onPrimary` 로(컴포넌트 안에서는 `useUnistyles()` 의 `theme`)
- [ ] **4단계: `report-page.ts` 의 `:root` 변수**

```css
:root { --bg:#F2F3F6; --surface:#fff; --surface-2:#F2F3F6; --line:#E8EAEE; --text:#1C1E27; --text-2:#6B7080; --text-3:#6B7080;
  --accent:#3462E0; --accent-soft:#E8EEFF; --up:#D42B37; --down:#2F64D6; --warn:#D42B37; --warn-soft:#FDECEE; }
```

- [ ] **5단계:** `cd mobile && npx tsc --noEmit && npx jest` → 통과

### 작업 6: 확인·커밋·머지

- [ ] **1단계: 웹 전체** — `cd web_client && npx tsc --noEmit -p . && npx vitest run` → 전부 통과
- [ ] **2단계: 눈으로** — 로컬 웹을 개발 서버 데이터로(vite 임시 설정 `/_api` → `https://app.haezean.com`, 커밋 금지) 390px·1366px 에서 홈·시장·게임·스크리너: 바탕 연회색, 헤더 흰색, 주 버튼 흰 글자, 상승 빨강·하락 파랑, 1차 메뉴 굵기 표시
- [ ] **3단계: 커밋** — 웹·모바일을 나눠 두 커밋(`feat(web): 리뉴얼 1단계 색·버튼·메뉴 표시`, `feat(mobile): 리뉴얼 1단계 색·버튼 글자`)
- [ ] **4단계: dev 머지** — `git merge --no-ff feature/toss-renewal-stage1`, 작업 폴더·브랜치 정리
- [ ] **5단계: 배포는 사용자 요청("배포해줘") 때** — 웹·dev OTA(모바일 변경 포함)

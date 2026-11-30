/**
 * Unistyles v3 전역 설정 — 앱 진입 전에 1회 실행되어야 한다(index.ts에서 import).
 * 테마는 OS 라이트/다크를 따른다 — 시작 값은 여기서, 이후 변경은 src/hooks/use-system-theme 이 맞춘다
 * (adaptiveThemes 는 Android 에서 한 단계 늦은 테마가 적용돼 쓰지 않음).
 * 팔레트: 토스식 리뉴얼(연회색 바탕 + 흰 영역, 강조 파랑 하나) — docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md
 */
import { Appearance } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

// 모든 테마 공유값. gap(1)=8, gap(2)=16 ...
const shared = {
  gap: (v: number) => v * 8,
  radius: { chip: 999, button: 14, input: 12, card: 20 },
};

const lightTheme = {
  colors: {
    background: '#F2F3F6', // 화면 바탕·영역 사이 띠(토스식 리뉴얼 2026-11-28)
    surface: '#FFFFFF', // 내용 영역
    fill: '#E8EAEE', // 꺼진 필터 버튼·입력·보조 버튼 — 회색 바탕 위에서도 보이게 한 단계 진하게
    segmentOn: '#FFFFFF', // 세그먼트 선택 칸(fill 틀 안에서 떠 보이게)
    surfaceBlue: '#E8EEFF', // 안내 배너(코치·퀴즈)
    border: '#E8EAEE',
    text: '#1C1E27',
    textSecondary: '#5F6473', // 흰 바탕 5.9:1, fill 4.9:1
    primary: '#3462E0', // 강조 파랑(버튼·선택·링크) — 흰 글자 5.3:1
    primarySoft: '#E8EEFF', // 켜진 필터·내 행 배경
    onPrimary: '#FFFFFF', // primary·accent 바탕 위 글자
    accent: '#1C1E27', // 선택 표시(굵은 검정) — 분홍은 로고에만
    up: '#D42B37', // 상승/수익 = 빨강 (국내 관례)
    upSoft: '#FDECEE', // 상승 배지·버튼 배경
    down: '#2F64D6', // 하락/손실 = 파랑
    downSoft: '#E6EEFC', // 하락 배지·버튼 배경
    // 상태 의미색(AI 지뢰 감지 뱃지 등) — up/down(가격 방향)과 섞이지 않게 초록·주황·벽돌빨강 계열
    safe: '#1f8a5b', // 안전(CLEAN) 글자
    safeSoft: '#d9f2e6', // 안전 배지 배경
    caution: '#b4600f', // 주의(WARNING) 글자
    cautionSoft: '#fdebd3', // 주의 배지 배경
    danger: '#b3261e', // 위험(DANGER) 글자
    dangerSoft: '#fbdcd8', // 위험 배지 배경
  },
  ...shared,
};

const darkTheme = {
  colors: {
    background: '#15161C',
    surface: '#1F2027',
    fill: '#2A2C35',
    segmentOn: '#3A3D48', // 어두운 화면은 틀보다 밝게(surface 는 틀보다 어두워 파여 보임)
    surfaceBlue: '#1E2740',
    border: '#30323C',
    text: '#F2F3F6',
    textSecondary: '#9CA1AE',
    primary: '#7C9BFF',
    primarySoft: '#232C4A',
    onPrimary: '#15161C', // 어두운 화면의 강조색은 밝은 파랑이라 그 위 글자는 어두운 색
    accent: '#F2F3F6',
    up: '#FF6B76',
    upSoft: '#3A1F24',
    down: '#6E9BFF',
    downSoft: '#1F2A48',
    safe: '#74d6a4',
    safeSoft: '#1e3a2e',
    caution: '#f3b36b',
    cautionSoft: '#3f2f1b',
    danger: '#ff8f80',
    dangerSoft: '#46231f',
  },
  ...shared,
};

const appThemes = {
  light: lightTheme,
  dark: darkTheme,
};

const breakpoints = {
  xs: 0, // 필수 baseline
  sm: 300,
  md: 500,
  lg: 800,
  xl: 1200,
};

type AppThemes = typeof appThemes;
type AppBreakpoints = typeof breakpoints;

declare module 'react-native-unistyles' {
  export interface UnistylesThemes extends AppThemes {}
  export interface UnistylesBreakpoints extends AppBreakpoints {}
}

StyleSheet.configure({
  settings: {
    // 시작 테마 = OS 색상 모드. 실행 중 변경은 useSystemTheme(루트 레이아웃)이 setTheme 으로 반영
    initialTheme: () => (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'),
  },
  breakpoints,
  themes: appThemes,
});

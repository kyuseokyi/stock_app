import defaultTheme from 'tailwindcss/defaultTheme'

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 토스식 리뉴얼(2026-11-28, docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 3장) — 연회색 바탕 + 흰 영역, 강조 파랑 하나.
        // 글자 색은 흰 바탕 4.5:1 이상. brand 위 글자는 흰색(5.3:1).
        brand: { DEFAULT: '#3462E0', soft: '#E8EEFF', strong: '#274DB8' },
        up: { DEFAULT: '#D42B37', soft: '#FDECEE' }, // 상승·수익 = 빨강
        down: { DEFAULT: '#2F64D6', soft: '#E6EEFC' }, // 하락·손실 = 파랑
        ink: { DEFAULT: '#1C1E27', muted: '#5F6473' }, // 보조 글자 — 흰 5.9:1, fill 4.9:1
        canvas: '#F2F3F6', // 화면 바탕·영역 사이 띠
        surface: '#FFFFFF', // 내용 영역
        fill: '#E8EAEE', // 꺼진 필터 버튼·입력·보조 버튼 — 회색 바탕 위에서도 보이게 바탕보다 한 단계 진하게
        sky: { soft: '#E8EEFF' }, // 안내 배너
        accent: '#1C1E27', // 선택 표시(굵은 검정) — 분홍은 로고에만
        // 오류·실패·막힘·위험 행동·주의 안내 — 상승 빨강과 구분되는 호박색(흰 5.8:1 · fill 4.9:1 · soft 4.8:1)
        danger: { DEFAULT: '#a14f09', soft: '#fde7d4' },
        line: '#E8EAEE', // border
        kakao: '#FEE500', // 카카오 로그인 버튼(공급자 가이드 색)
        naver: '#03C75A', // 네이버 로그인 버튼(공급자 가이드 색)
      },
      borderRadius: { card: '20px', btn: '14px', field: '12px' },
      // 기준 글꼴 Pretendard — 받기 전·실패 시엔 시스템 글꼴
      fontFamily: { sans: ['"Pretendard Variable"', 'Pretendard', ...defaultTheme.fontFamily.sans] },
    },
  },
  plugins: [],
}

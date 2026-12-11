import { formatOtaLabel, type OtaInfo } from './ota-label';

jest.mock('expo-updates', () => ({})); // 네이티브 모듈 — 포맷 함수만 검사

const base: OtaInfo = {
  enabled: true,
  embedded: false,
  updateId: '01a25e2e-2d23-7a6e-bed0-2118f5479945',
  createdAt: new Date('2026-12-10T04:20:00Z'), // KST 13:20
  channel: 'development',
};

describe('formatOtaLabel', () => {
  it('받은 OTA — KST 발행 시각·ID 앞 8자리·채널', () => {
    expect(formatOtaLabel(base)).toBe('업데이트 12-10 13:20 · 01a25e2e (development)');
  });
  it('기본 번들로 실행 중이면 기본 번들', () => {
    expect(formatOtaLabel({ ...base, embedded: true })).toBe('업데이트 기본 번들 (development)');
  });
  it('업데이트를 쓰지 않는 실행이면 null', () => {
    expect(formatOtaLabel({ ...base, enabled: false })).toBeNull();
  });
  it('시각·채널이 없으면 생략', () => {
    expect(formatOtaLabel({ ...base, createdAt: null, channel: null })).toBe('업데이트 01a25e2e');
  });
});

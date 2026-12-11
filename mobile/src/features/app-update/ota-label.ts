/**
 * 지금 실행 중인 OTA 번들 표시 — 내 정보 맨 아래 버전 줄 밑에 보여 준다(어떤 업데이트를 받았는지 확인용).
 * expo-updates 값은 실행 시점에 고정된다(새 번들을 받아도 재시작 전까지 그대로).
 */
import * as Updates from 'expo-updates';

export type OtaInfo = {
  enabled: boolean;
  embedded: boolean; // 앱에 들어 있던 기본 번들로 실행 중(OTA 를 아직 받지 않았거나 롤백)
  updateId: string | null;
  createdAt: Date | null;
  channel: string | null;
};

const pad = (n: number) => String(n).padStart(2, '0');

/** 발행 시각을 KST 'MM-DD HH:mm' 로 — 기기 시간대와 관계없이 배포 기록(KST)과 맞춘다 */
function kst(d: Date): string {
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return `${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())} ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`;
}

/** 표시 문구. 업데이트를 쓰지 않는 실행(개발 서버·Expo Go)이면 null — 줄을 그리지 않는다 */
export function formatOtaLabel(info: OtaInfo): string | null {
  if (!info.enabled) return null;
  const channel = info.channel ? ` (${info.channel})` : '';
  if (info.embedded || !info.updateId) return `업데이트 기본 번들${channel}`;
  const when = info.createdAt && !Number.isNaN(info.createdAt.getTime()) ? `${kst(info.createdAt)} · ` : '';
  return `업데이트 ${when}${info.updateId.slice(0, 8)}${channel}`;
}

/** 지금 실행 중인 번들 정보 — 네이티브 모듈 오류에도 던지지 않는다 */
export function currentOtaInfo(): OtaInfo {
  try {
    return {
      enabled: !__DEV__ && Updates.isEnabled === true,
      embedded: Updates.isEmbeddedLaunch === true,
      updateId: Updates.updateId ?? null,
      createdAt: Updates.createdAt ?? null,
      channel: Updates.channel ?? null,
    };
  } catch {
    return { enabled: false, embedded: true, updateId: null, createdAt: null, channel: null };
  }
}

export function currentOtaLabel(): string | null {
  return formatOtaLabel(currentOtaInfo());
}

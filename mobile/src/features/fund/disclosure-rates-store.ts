// 펀드공시 일일수익률 기기 저장(fund-disclosure-daily.json) — 공시 일간 표는 이번 달·지난 달만 남아,
// 받을 때마다 쌓아 두어야 두 달이 지난 빈 구간도 날짜별로 나눌 수 있다(gap-fill 설계 4절 (가)).
// 공개 펀드 전체 수치라 개인정보가 아니다. 백업하지 않는다(잃으면 그 구간이 'N일 합계' 한 줄로 바뀔 뿐).
import { File, Paths } from 'expo-file-system';

import { mergeRates, parseDisclosureDays, parseRates, type DisclosureRates } from './core';
import { disclosureSource } from './disclosure-source';

const ratesFile = (): File => new File(Paths.document, 'fund-disclosure-daily.json');

async function readStored(): Promise<DisclosureRates> {
  try {
    const f = ratesFile();
    return parseRates(f.exists ? await f.text() : null);
  } catch {
    return {};
  }
}

/** 저장한 비율 + 새로 받은 공시(10분 공유 캐시) 합본. 공시를 못 받으면 저장한 것만 — 화면은 막지 않는다. */
export async function loadDisclosureRates(): Promise<DisclosureRates> {
  const stored = await readStored();
  try {
    const merged = mergeRates(stored, parseDisclosureDays(await disclosureSource.get()));
    if (JSON.stringify(merged) !== JSON.stringify(stored)) {
      try {
        const f = ratesFile();
        if (!f.exists) f.create();
        f.write(JSON.stringify(merged));
      } catch {
        // 저장 실패해도 이번에 받은 공시는 화면에 쓴다
      }
    }
    return merged;
  } catch {
    return stored;
  }
}

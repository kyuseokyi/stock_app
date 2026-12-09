import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';

import { StaleNotice } from '@/features/market/components/stale-notice';
import { CalendarSection } from '@/features/market/sections/calendar-section';
import { GroupSection } from '@/features/market/sections/group-section';
import type { MarketSession } from '@/features/market/dashboard';
import { MarketSection } from '@/features/market/sections/market-section';
import type { GroupKind } from '@/features/market/types';
import { marketDataVisible } from '@/features/market-access/access';
import { useScreenerFeaturesState } from '@/features/screener/use-screener-features';
import { ProfileHeaderButton, TitleTabs } from '@/ui';

type Tab = 'market' | 'theme' | 'sector' | 'calendar';
const TABS: [Tab, string][] = [['market', '개요'], ['theme', '테마'], ['sector', '업종'], ['calendar', '일정']];
/** 시세로만 이루어진 탭 — 시세 비노출(A안)이면 탭째 숨긴다 */
const MARKET_ONLY: ReadonlySet<Tab> = new Set(['theme', 'sector']);

/** 시장 탭(구 마켓, 참고용) — 개요(대시보드: AI 브리핑·지수 캐러셀·급등락·수급·핫 키워드·일정, 스펙 §2.1 ①~⑦)와
 *  테마·업종·일정 전체 랭킹 칩. ① 헤더의 기준 시각·장운영 뱃지는 개요 칩이 데이터를 받아 올려 준다 */
export default function MarketScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [selected, setTab] = useState<Tab>('market');
  const access = useScreenerFeaturesState();
  const showMarket = marketDataVisible(access);
  // 로그아웃 등으로 시세가 닫히면 테마·업종에 있던 화면도 개요로 돌아간다
  const tab: Tab = !showMarket && MARKET_ONLY.has(selected) ? 'market' : selected;
  const [header, setHeader] = useState<{ basis: string | null; session: MarketSession | null }>({ basis: null, session: null });
  const onHeader = useCallback(
    (basis: string | null, session: MarketSession | null) =>
      setHeader((h) => (h.basis === basis && h.session === session ? h : { basis, session })),
    [],
  );

  const openGroup = (kind: GroupKind, id: string) =>
    router.push({ pathname: '/market/[kind]/[id]', params: { kind, id } });

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* ① 제목 탭(제목 줄 + 개요·테마·업종·일정 전환을 한 줄로) — 접근성 이름은 '오늘의 증시' */}
      <TitleTabs
        title="오늘의 증시"
        value={tab}
        options={TABS.filter(([v]) => showMarket || !MARKET_ONLY.has(v))}
        onChange={setTab}
        right={<ProfileHeaderButton />}
      />
      {/* 개요일 때 장운영 뱃지·기준 시각 — 탭 줄 아래 한 줄(기준 표시) */}
      {tab === 'market' && (header.session || header.basis) ? (
        <View style={styles.status}>
          {header.session ? (
            <Text style={[styles.session, header.session === '정규장' && styles.sessionOpen]}>{header.session}</Text>
          ) : null}
          {header.basis ? <Text style={styles.basis}>{header.basis}</Text> : null}
        </View>
      ) : null}
      <StaleNotice />
      {/* 섹션 본문 — MarketSection 의 '더보기'(테마·일정)는 이 화면 안 칩 전환으로 연결 */}
      {tab === 'market' ? <MarketSection onMore={setTab} onOpenGroup={openGroup} onHeader={onHeader} access={access} /> : null}
      {tab === 'theme' ? <GroupSection key="theme" kind="theme" onOpenGroup={openGroup} /> : null}
      {tab === 'sector' ? <GroupSection key="sector" kind="sector" onOpenGroup={openGroup} /> : null}
      {tab === 'calendar' ? <CalendarSection /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  status: {
    flexDirection: 'row', alignItems: 'center', gap: theme.gap(1),
    paddingHorizontal: theme.gap(2), paddingBottom: theme.gap(1),
  },
  session: {
    fontSize: 11, fontWeight: '700', color: theme.colors.textSecondary, backgroundColor: theme.colors.fill,
    borderRadius: theme.radius.chip, paddingHorizontal: theme.gap(1), paddingVertical: 2, overflow: 'hidden',
  },
  sessionOpen: { color: theme.colors.up, backgroundColor: theme.colors.upSoft },
  basis: { fontSize: 13, color: theme.colors.textSecondary },
}));

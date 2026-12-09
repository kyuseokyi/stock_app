import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native-unistyles';

import { FinderSection } from '@/features/finder/sections/finder-section';
import { LeadersSection } from '@/features/leaders/sections/leaders-section';
import { PatternsSection } from '@/features/patterns/sections/patterns-section';
import { StaleNotice } from '@/features/market/components/stale-notice';
import { useScreenerFeaturesState } from '@/features/screener/use-screener-features';
import { screenerChipVisible, screenerEntry, type ScreenerTab } from '@/features/screener/visibility';
import { ProfileHeaderButton, TitleTabs } from '@/ui';

type Tab = ScreenerTab;
// 시장 묶음(개요·테마·업종·일정)은 마켓 탭으로 옮겨 갔다 — 여기는 '종목 찾기'만
// 종목 찾기 전체는 관리자 스위치 STOCK_FINDER, 조건검색·패턴은 각자 스위치(관리자 > 스크리너 설정)가 켜졌을 때만 보인다
const TABS: [Tab, string][] = [['leaders', '주도주'], ['finder', '조건검색'], ['patterns', '패턴']];

/** 스크리너 탭 — 주도주·조건검색·패턴(웹 순서와 같음). 제목 탭이 하나뿐이면(스위치 모두 꺼짐) '스크리너' 제목만 */
export default function ScreenerScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('leaders');
  const features = useScreenerFeaturesState();
  const visible = (t: Tab) => screenerChipVisible(features, t);
  const tabs = TABS.filter(([v]) => visible(v));
  // 보고 있던 탭이 관리자 스위치로 꺼지면 주도주로
  const current: Tab = visible(tab) ? tab : 'leaders';

  const openStock = (ticker: string, name: string) =>
    router.push({ pathname: '/stock/[ticker]', params: { ticker, name } });

  // 종목 찾기가 꺼져 있으면(탭은 숨겨짐) 딥링크·돌아가기로 들어와도 마켓으로. 답을 받기 전엔 빈 화면으로 기다린다
  const entry = screenerEntry(features);
  if (entry === 'redirect') return <Redirect href="/market" />;
  if (entry === 'wait') return <View style={[styles.screen, { paddingTop: insets.top }]} />;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* 제목 탭(제목 줄 + 하위 화면 전환을 한 줄로, 탭이 하나면 제목만) + 내정보 버튼(하단 탭에서 내정보가 빠짐) */}
      <TitleTabs title="스크리너" value={current} options={tabs} onChange={setTab} right={<ProfileHeaderButton />} />
      <StaleNotice />
      {current === 'leaders' ? <LeadersSection onOpenStock={openStock} /> : null}
      {current === 'finder' ? <FinderSection onOpenStock={openStock} /> : null}
      {current === 'patterns' ? <PatternsSection onOpenStock={openStock} /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
}));

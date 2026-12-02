import { useRouter } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useMemo } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { kstDateString } from '@/features/game/lib/format';
import { marketDataVisible, visibleIndices } from '@/features/market-access/access';
import type { ScreenerFeatures } from '@/features/screener/api';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { Chip, ListState, SectionHead } from '@/ui';

import { BasisNote } from '../components/basis-note';
import { BriefCard } from '../components/brief-card';
import { EventList } from '../components/event-list';
import { FeaturedBoard } from '../components/featured-board';
import { FlowBoard } from '../components/flow-board';
import { GroupRow } from '../components/group-row';
import { HotKeywords } from '../components/hot-keywords';
import { IndexCard, MacroCard } from '../components/index-card';
import { IndexChipCard } from '../components/index-chip-card';
import { MoversBoard } from '../components/movers-board';
import {
  closeBasis,
  formatBasis,
  formatShortDate,
  indexHeaderBasis,
  marketSession,
  type MarketSession,
  moversTitle,
  splitCarousel,
} from '../dashboard';
import { hasFeatured } from '../featured';
import { groupOverview, KR_MACRO_NOTE, NEUTRAL_HINT } from '../overview-groups';
import type { FlowSource } from '../rest-types';
import type { GroupKind } from '../types';
import { useAutoRefresh } from '../use-auto-refresh';
import { useFeatured, useFeaturedAutoRefresh } from '../use-featured';
import { useInvestorFlow } from '../use-investor-flow';
import { useMarketOverview } from '../use-market-overview';
import { useMorningBrief } from '../use-morning-brief';
import { useMovers, useMoversAutoRefresh } from '../use-movers';
import { useReturnRefresh } from '../use-return-refresh';

type Props = {
  onMore: (tab: 'theme' | 'calendar') => void;
  onOpenGroup: (kind: GroupKind, id: string) => void;
  /** ① 헤더(타이틀 줄)에 붙일 기준 시각·장운영 뱃지 — 문자열(원시값)만 넘긴다 */
  onHeader?: (basis: string | null, session: MarketSession | null) => void;
  /** 요청자 기준 시세 열람 판단값(screenerFeatures, A안). null(모름)·실패는 숨김 */
  access: ScreenerFeatures | null;
};

/**
 * 개요 칩 = 마켓 대시보드(스펙 §2.1 ②~⑦).
 * ② AI 장전 브리핑 → ③ 지수 캐러셀(+ 돈의 흐름·경제지표) → ⑤ 급등락 & AI 원인 → ⑤-2 수급 전광판
 * → ⑤-3 오늘 특징주 → ⑥ 핫 키워드·주도 테마 → ⑦ 다가오는 일정.
 * 섹션마다 따로 불러와 하나가 실패해도 나머지는 보인다. 전부 실패했을 때만 전체 오류 화면.
 * 시세 비노출(A안, marketData=false)이면 급등락·수급·특징주는 요청하지 않고, 이들과 핫 키워드·주도 테마는 섹션째 그리지 않는다.
 * 남는 것: AI 브리핑(텍스트) · 국내 지수(국내 지수 공개 스위치일 때 코스피·코스닥) · 미국 거시(FRED) · 일정(공모주는 서버가 뺌).
 */
/** 수급 전광판 출처 라벨 */
const FLOW_SOURCE_LABEL: Record<FlowSource, string> = { kiwoom: '키움', pykrx: 'KRX(pykrx)', kis: 'KIS' };

export function MarketSection({ onMore, onOpenGroup, onHeader, access }: Props) {
  const router = useRouter();
  const showMarket = marketDataVisible(access);
  const overview = useMarketOverview();
  const brief = useMorningBrief();
  const movers = useMovers(showMarket);
  const flow = useInvestorFlow(showMarket);
  const featured = useFeatured(showMarket);
  const today = kstDateString();

  // 서버가 이미 거른 지수를 화면도 한 번 더 거른다(판단값을 묻는 동안·스위치 변경 직후에 시세가 비치지 않게)
  const indices = useMemo(() => visibleIndices(access, overview.data?.overview.indices ?? []), [access, overview.data]);
  const macro = overview.data?.overview.macro ?? [];
  const session = marketSession(indices);

  // 당겨서 새로고침 — 모든 섹션을 함께, 전부 실패했을 때만 토스트(일부 실패는 그 섹션만 이전 값 유지)
  // 숨긴(요청하지 않는) 섹션은 빼야 '전부 실패'·'아직 없음' 판정이 맞는다
  const sources = showMarket ? [overview, brief, movers, flow, featured] : [overview, brief];
  const refreshAll = async () => {
    const results = await Promise.allSettled(sources.map((s) => s.refresh()));
    if (results.every((r) => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason;
  };
  const { refreshing, onRefresh } = usePullRefresh(refreshAll);
  const reloadAll = () => sources.forEach((s) => void s.reload());

  // 지수·거시는 30초(기존), 급등락은 정규장일 때만 60초마다 조용히 갱신 — 화면이 포커스·앱이 앞에 있을 때만
  useAutoRefresh(overview.silentRefresh);
  useMoversAutoRefresh(movers.silentRefresh, session);
  useFeaturedAutoRefresh(featured.silentRefresh, session);

  // 하루 몇 번만 바뀌는 데이터는 타이머 없이, 화면·앱 복귀 때 마지막 조회 후 10분이 지났으면 1회만 조용히 다시 받는다
  useReturnRefresh(overview.silentRefreshAll, overview.fetchedAt);
  useReturnRefresh(brief.silentRefresh, brief.fetchedAt);
  useReturnRefresh(movers.silentRefresh, movers.fetchedAt);
  useReturnRefresh(flow.silentRefresh, flow.fetchedAt);
  useReturnRefresh(featured.silentRefresh, featured.fetchedAt);

  // ① 헤더 기준 시각 — 섹션마다 기준이 달라(급등락·수급은 각 카드에 표시) 국내 지수 기준으로 한정한다
  const basis = indexHeaderBasis(indices);
  useEffect(() => {
    onHeader?.(basis, session);
  }, [onHeader, basis, session]);

  const openStock = useCallback(
    (ticker: string, name: string) => router.push({ pathname: '/stock/[ticker]', params: { ticker, name } }),
    [router],
  );

  // 핫 키워드 시트에서 티커를 이름으로 보여 주기 위한 표(급등락·수급에서 모은다)
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of [...(movers.data?.gainers ?? []), ...(movers.data?.losers ?? [])]) m.set(x.ticker, x.stockName);
    for (const x of [...(flow.data?.foreignTop ?? []), ...(flow.data?.institutionTop ?? []), ...(flow.data?.pensionTop ?? [])]) {
      m.set(x.ticker, x.name);
    }
    return m;
  }, [movers.data, flow.data]);

  const nothingYet = sources.every((s) => s.loading && s.data == null);
  const allFailed = sources.every((s) => s.error != null && s.data == null);
  if (nothingYet) return <ListState mode="loading" />;
  if (allFailed) {
    return (
      <ListState mode="error" title="시장 데이터를 불러오지 못했어요" hint={`잠시 후 다시 시도해 주세요 (오류: ${overview.error})`} onRetry={reloadAll} />
    );
  }

  const { carousel, rest } = splitCarousel(indices);
  const g = groupOverview(rest, macro);
  const otherIndices = [...g.kr, ...g.us];
  const mv = movers.data;
  const fl = flow.data;
  const fd = featured.data;
  const hasFlow = fl != null && (fl.foreignTop.length + fl.institutionTop.length + fl.pensionTop.length + fl.doubleBuy.length > 0);
  const themes = showMarket ? overview.data?.themes ?? [] : [];
  const events = overview.data?.events ?? [];

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {/* ② AI 장전 브리핑 — 오늘 브리핑이 없으면 숨김 */}
      {brief.data ? <BriefCard brief={brief.data} /> : null}

      {/* ③ 주요 지수 캐러셀 */}
      {carousel.length > 0 ? (
        <View style={styles.section}>
          <SectionHead title="주요 지수" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.carousel}>
            {carousel.map((ix) => <IndexChipCard key={ix.code} index={ix} />)}
          </ScrollView>
        </View>
      ) : overview.error ? (
        <InlineError text="지수를 불러오지 못했어요" onRetry={overview.reload} />
      ) : null}

      {/* ③ 아래 — 캐러셀에 없는 지표(VIX·국채 금리·그 밖의 지수·미국 경제지표) */}
      {g.flow.length + g.rates.length > 0 ? (
        <Group title="돈의 흐름">
          {g.flow.map((ix) => <IndexCard key={ix.code} index={ix} hint={NEUTRAL_HINT[ix.code]} />)}
          {g.rates.map((m) => <MacroCard key={m.seriesId} macro={m} />)}
        </Group>
      ) : null}
      {otherIndices.length > 0 ? (
        <Group title="그 밖의 지수">
          {otherIndices.map((ix) => <IndexCard key={ix.code} index={ix} />)}
        </Group>
      ) : null}
      {g.krMacro.length > 0 ? (
        <Group title="국내 경제지표" note={KR_MACRO_NOTE}>
          {g.krMacro.map((m) => <MacroCard key={m.seriesId} macro={m} />)}
        </Group>
      ) : null}
      {g.otherMacro.length > 0 ? (
        <Group title="미국 경제지표">
          {g.otherMacro.map((m) => <MacroCard key={m.seriesId} macro={m} />)}
        </Group>
      ) : null}

      {/* ⑤ 급등락 & AI 원인 */}
      {!showMarket ? null : mv && mv.gainers.length + mv.losers.length > 0 ? (
        <View style={styles.card}>
          <SectionHead title={moversTitle(mv.gainers, mv.losers)} caption={formatBasis(mv.updatedAt)} />
          <MoversBoard gainers={mv.gainers} losers={mv.losers} onOpenStock={openStock} />
        </View>
      ) : movers.error && !mv ? (
        <InlineError text="급등락 종목을 불러오지 못했어요" onRetry={movers.reload} />
      ) : null}

      {/* ⑤-2 투자자별 수급 전광판 */}
      {!showMarket ? null : fl && hasFlow ? (
        <View style={styles.card}>
          <SectionHead
            title="수급 전광판"
            caption={[fl.date ? `${formatShortDate(fl.date)} 기준` : null, fl.source ? `출처 ${FLOW_SOURCE_LABEL[fl.source]}` : null]
              .filter(Boolean)
              .join(' · ') || null}
          />
          <FlowBoard flow={fl} onOpenStock={openStock} />
        </View>
      ) : flow.error && !fl ? (
        <InlineError text="수급 데이터를 불러오지 못했어요" onRetry={flow.reload} />
      ) : null}

      {/* ⑤-3 오늘 특징주 — 신고가·신저가(20:30 계산) + VI 발동(키움, 없으면 그 탭 숨김) */}
      {!showMarket ? null : hasFeatured(fd) ? (
        <View style={styles.card}>
          <SectionHead title="오늘 특징주" />
          <FeaturedBoard featured={fd} today={today} onOpenStock={openStock} />
        </View>
      ) : featured.error && !fd ? (
        <InlineError text="오늘 특징주를 불러오지 못했어요" onRetry={featured.reload} />
      ) : null}

      {/* ⑥ 핫 키워드 & 주도 테마 */}
      {showMarket && ((mv?.keywords.length ?? 0) > 0 || themes.length > 0) ? (
        <View style={styles.card}>
          <SectionHead title="핫 키워드 & 주도 테마" onMore={themes.length > 0 ? () => onMore('theme') : undefined} />
          {mv && mv.keywords.length > 0 ? (
            <>
              {formatBasis(mv.updatedAt) ? <Text style={styles.subCaption}>핫 키워드 · {formatBasis(mv.updatedAt)}</Text> : null}
              <HotKeywords keywords={mv.keywords} names={names} onOpenStock={openStock} />
            </>
          ) : null}
          {themes.length > 0 && closeBasis(overview.data?.date) ? (
            <Text style={styles.subCaption}>주도 테마 · {closeBasis(overview.data?.date)}</Text>
          ) : null}
          {themes.map((t) => <GroupRow key={t.id} item={t} onPress={() => onOpenGroup('theme', t.id)} />)}
        </View>
      ) : null}

      {/* ⑦ 증시 캘린더 요약 */}
      {events.length > 0 ? (
        <View style={styles.card}>
          <SectionHead title="다가오는 일정" onMore={() => onMore('calendar')} />
          <EventList events={events} today={today} />
        </View>
      ) : null}

      {/* 주도 테마가 실패해도 기준일이 남게 국내 지수 날짜로 대체(미국·환율은 거래일이 다름) */}
      <BasisNote date={overview.data?.date ?? indices.find((ix) => ix.region === 'KR')?.date ?? null} />
    </ScrollView>
  );
}

/** 카드 묶음 — 제목 + 2열 격자 */
function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle} accessibilityRole="header">{title}</Text>
      <View style={styles.grid}>{children}</View>
      {note ? <Text style={styles.groupNote}>{note}</Text> : null}
    </View>
  );
}

/** 섹션 하나만 실패했을 때 한 줄 안내 + 다시 시도 */
function InlineError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <View style={styles.inlineError}>
      <Text style={styles.muted}>{text}</Text>
      <Chip label="다시 시도" onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  content: { paddingHorizontal: theme.gap(2.5), paddingTop: theme.gap(1), paddingBottom: theme.gap(2), gap: theme.gap(1.5) }, // 영역 사이 12px(토스식 리뉴얼 4단계, 예전 24px)
  section: { gap: theme.gap(1.5) },
  bleed: { flexGrow: 0, marginHorizontal: -theme.gap(2.5) },
  carousel: { gap: theme.gap(1.25), paddingHorizontal: theme.gap(2.5) },
  group: { gap: theme.gap(1) },
  groupTitle: { fontSize: 18, fontWeight: '800', color: theme.colors.text },
  groupNote: { fontSize: 12, color: theme.colors.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: theme.gap(1.5) },
  card: { backgroundColor: theme.colors.surface, borderRadius: theme.radius.card, paddingHorizontal: theme.gap(2.5), paddingVertical: theme.gap(2), gap: theme.gap(1.5) },
  muted: { fontSize: 14, color: theme.colors.textSecondary },
  subCaption: { fontSize: 13, color: theme.colors.textSecondary },
  inlineError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.gap(1) },
}));

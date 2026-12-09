import { Redirect, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { useAuthStore } from '@/features/auth/store';
import { HistoryView } from '@/features/fund/components/history-view';
import {
  startDatesOf,
  toHistoryView,
  toMonthView,
  type DisclosureRates,
  type FundHistory,
  type HistoryRange,
} from '@/features/fund/core';
import { loadDisclosureRates } from '@/features/fund/disclosure-rates-store';
import { fileCache, loadFunds } from '@/features/fund/fund-store';
import { loadHistory } from '@/features/fund/history-store';
import { reportColors } from '@/features/fund/report-colors';
import { ListState } from '@/ui';
import { FilterBar, FilterButton } from '@/ui/filter-bar';
import { SingleSheet } from '@/ui/option-sheet';
import { Segmented } from '@/ui/segmented';

const RANGES: [HistoryRange, string][] = [
  ['1m', '1개월'],
  ['3m', '3개월'],
  ['all', '전체'],
];
const DEFAULT_RANGE: HistoryRange = '3m';

type Tab = 'day' | 'month';
type Sheet = 'account' | 'range' | 'year' | null;
const TABS: [Tab, string][] = [
  ['day', '일별'],
  ['month', '월별'],
];

/** 화면에 실제로 고른 계좌(없으면 첫 계좌 — core 와 같은 규칙)의 시작일. 자기 속성만 본다(toString 같은 계좌명 대비). */
function startOf(h: FundHistory, account: string, starts: Record<string, string>): string | undefined {
  const names = Object.keys(h.accounts);
  const name = names.includes(account) ? account : (names[0] ?? '');
  return Object.prototype.hasOwnProperty.call(starts, name) ? starts[name] : undefined;
}

const rangeLabel = (r: HistoryRange) => (r === 'all' ? '전체 기간' : `최근 ${RANGES.find(([v]) => v === r)?.[1] ?? ''}`);

/** 기기 시간대 기준 오늘(YYYY-MM-DD) — 진행 중인 달 판단 */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 펀드 수익 히스토리 — 기기에 쌓인 계좌별 기록. 일별(빈 날 채우기·입출금) / 월별(월 수익금 장부·연 요약).
// 한 줄 필터 바: 계좌 ▾ · 일별/월별 세그먼트 · 기간(또는 연도) ▾ — ▾ 는 하단 시트(docs/mobile_design_language.md 5장 '모양 = 역할').
// 기본에서 바꾼 필터만 파란 바탕. 공시 비율을 못 받으면 실제 기록만 보여준다.
export default function FundHistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useUnistyles();
  const user = useAuthStore((s) => s.user);
  const [history, setHistory] = useState<FundHistory | null | undefined>(undefined); // undefined=읽는 중, null=펀드 없음
  const [account, setAccount] = useState('');
  const [range, setRange] = useState<HistoryRange>(DEFAULT_RANGE);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [tab, setTab] = useState<Tab>('day');
  const [year, setYear] = useState<string | null>(null);
  const [focusMonth, setFocusMonth] = useState<string | null>(null); // 월별에서 누른 달 — 일별을 그 달만
  const [rates, setRates] = useState<DisclosureRates | undefined>(undefined);
  const [startDates, setStartDates] = useState<Record<string, string>>({});

  // 화면에 돌아올 때마다 다시 읽는다 — 직전에 기록된 스냅샷도 보이게
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      loadFunds()
        .then(async (l) => {
          const f = l.find((x) => x.id === id);
          const h = f ? await loadHistory(f) : null;
          if (alive) setHistory(h);
          if (!f) return;
          const cached = await fileCache.read(f.id);
          if (alive && cached?.report) setStartDates(startDatesOf(cached.report));
        })
        .catch(() => {
          if (alive) setHistory(null);
        });
      void loadDisclosureRates().then((r) => {
        if (alive) setRates(r);
      });
      return () => {
        alive = false;
      };
    }, [id]),
  );

  const today = localToday();
  const view = useMemo(() => {
    if (!history) return null;
    return toHistoryView(history, account, range, { rates, startDate: startOf(history, account, startDates), month: focusMonth ?? undefined });
  }, [history, account, range, rates, startDates, focusMonth]);
  const month = useMemo(() => {
    if (!history || tab !== 'month') return null;
    return toMonthView(history, account, year, { rates, startDate: startOf(history, account, startDates), today });
  }, [history, tab, account, year, rates, startDates, today]);
  const openMonth = useCallback((key: string) => {
    setFocusMonth(key);
    setTab('day');
  }, []);
  const colors = useMemo(() => reportColors(theme.colors), [theme.colors]);

  if (!user) return <Redirect href="/profile" />;
  if (history === undefined) {
    return (
      <View style={styles.flex}>
        <ListState mode="loading" />
      </View>
    );
  }
  if (!view) {
    return (
      <View style={styles.flex}>
        <ListState mode="empty" emoji="🔍" title="펀드를 찾을 수 없어요" hint="목록에서 다시 선택해 주세요." />
      </View>
    );
  }
  return (
    <View style={styles.flex}>
      <View style={styles.bar}>
        <FilterBar label="기록 보기 조건">
          {view.accounts.length > 1 ? (
            <FilterButton
              label={view.account}
              active={view.account !== view.accounts[0]}
              onPress={() => setSheet('account')}
            />
          ) : null}
          {/* 가로 ScrollView 안에서 flex:1 칸이 0 폭으로 접히지 않게 폭을 고정 */}
          <View style={styles.seg}>
            <Segmented label="일별 또는 월별" value={tab} options={TABS} onChange={setTab} />
          </View>
          {tab === 'day' ? (
            <FilterButton
              label={focusMonth ? `${Number(focusMonth.slice(5))}월만` : rangeLabel(range)}
              active={focusMonth !== null || range !== DEFAULT_RANGE}
              onPress={() => setSheet('range')}
            />
          ) : month && month.years.length > 1 ? (
            <FilterButton
              label={`${month.year}년`}
              active={month.year !== month.years[0]}
              onPress={() => setSheet('year')}
            />
          ) : null}
        </FilterBar>
      </View>
      <HistoryView view={tab === 'day' ? view : null} month={month} colors={colors} onMonth={openMonth} />
      {sheet === 'account' ? (
        <SingleSheet
          title="계좌"
          options={view.accounts.map((a) => ({ value: a, label: a }))}
          value={view.account}
          onPick={setAccount}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'range' ? (
        <SingleSheet<HistoryRange | null>
          title="기간"
          description={focusMonth ? `${Number(focusMonth.slice(5))}월만 보고 있어요. 기간을 고르면 해제돼요.` : undefined}
          options={RANGES.map(([r, label]) => ({ value: r, label }))}
          value={focusMonth ? null : range}
          onPick={(r) => {
            if (r) setRange(r);
            setFocusMonth(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === 'year' && month ? (
        <SingleSheet
          title="연도"
          options={month.years.map((y) => ({ value: y, label: `${y}년` }))}
          value={month.year}
          onPick={setYear}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  bar: { paddingTop: theme.gap(1.5), paddingBottom: theme.gap(0.5) }, // 좌우 여백은 FilterBar 가 준다
  seg: { width: 128 },
}));

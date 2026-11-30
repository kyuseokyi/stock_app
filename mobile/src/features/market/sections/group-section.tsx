import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { ListState } from '@/ui';
import { FilterButton } from '@/ui/filter-bar';
import { SingleSheet } from '@/ui/option-sheet';
import { Segmented } from '@/ui/segmented';

import { BasisNote } from '../components/basis-note';
import { CloseBasisCaption } from '../components/close-basis-caption';
import { GroupRow } from '../components/group-row';
import type { GroupKind, GroupSort, Period } from '../types';
import { useGroupRanking } from '../use-group-ranking';
import { useReturnRefresh } from '../use-return-refresh';

const PERIODS: [Period, string][] = [['1d', '1일'], ['5d', '5일'], ['20d', '20일']];
const SORTS: { value: GroupSort; label: string }[] = [
  { value: 'chg', label: '등락률순' },
  { value: 'value', label: '거래대금순' },
];

/** 테마·업종 칩 — 기간 세그먼트·정렬 ▾, 순위 목록(끝까지 내리면 30개 더), 누르면 그룹 상세 */
export function GroupSection({ kind, onOpenGroup }: { kind: GroupKind; onOpenGroup: (kind: GroupKind, id: string) => void }) {
  const r = useGroupRanking(kind);
  const { refreshing, onRefresh } = usePullRefresh(r.refresh);
  useReturnRefresh(r.silentRefresh, r.fetchedAt);
  const label = kind === 'theme' ? '테마' : '업종';
  const [sortOpen, setSortOpen] = useState(false);

  return (
    <View style={styles.screen}>
      <View style={styles.controls}>
        <View style={styles.flex}>
          <Segmented label="기간" value={r.period} options={PERIODS} onChange={r.setPeriod} />
        </View>
        <FilterButton label={SORTS.find((x) => x.value === r.sort)?.label ?? ''} active={r.sort !== 'chg'} onPress={() => setSortOpen(true)} />
      </View>
      {sortOpen ? (
        <SingleSheet title="정렬" options={SORTS} value={r.sort} onPick={r.setSort} onClose={() => setSortOpen(false)} />
      ) : null}
      <CloseBasisCaption date={r.date} />
      {r.loading && r.items.length === 0 ? (
        <ListState mode="loading" />
      ) : (
        <FlatList
          contentContainerStyle={[styles.list, r.items.length === 0 && styles.grow]}
          data={r.items}
          keyExtractor={(it) => it.id}
          renderItem={({ item, index }) => (
            <GroupRow
              item={item}
              // 서버 순위는 1일·등락률 기준 — 다른 조건에선 줄 번호(웹과 같음)
              order={r.period === '1d' && r.sort === 'chg' ? undefined : index + 1}
              onPress={() => onOpenGroup(kind, item.id)}
            />
          )}
          ItemSeparatorComponent={() => <View style={styles.line} />}
          refreshControl={<RefreshControl refreshing={refreshing || (r.loading && r.items.length > 0)} onRefresh={onRefresh} />}
          onEndReached={() => { if (!r.moreFailed) void r.loadMore(); }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            r.error ? (
              <ListState mode="error" title={`${label}를 불러오지 못했어요`} hint={`잠시 후 다시 시도해 주세요 (오류: ${r.error})`} onRetry={r.reload} />
            ) : (
              <ListState mode="empty" emoji="📊" title={`아직 집계된 ${label}가 없어요`} hint="매일 장 마감 후 갱신돼요" />
            )
          }
          ListFooterComponent={
            r.items.length === 0 ? null : (
              <View>
                {r.loadingMore ? <ActivityIndicator style={styles.more} /> : null}
                {r.moreFailed ? (
                  <Pressable onPress={() => void r.loadMore()} style={styles.more} accessibilityRole="button">
                    <Text style={styles.moreText}>더 불러오지 못했어요 · 다시 시도</Text>
                  </Pressable>
                ) : null}
                <BasisNote date={r.date} />
              </View>
            )
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: { flex: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: theme.gap(1), paddingHorizontal: theme.gap(2), paddingBottom: theme.gap(1) },
  flex: { flex: 1 },
  list: { marginHorizontal: theme.gap(2), paddingHorizontal: theme.gap(2), backgroundColor: theme.colors.surface, borderRadius: theme.radius.card },
  grow: { flexGrow: 1, backgroundColor: 'transparent' },
  line: { height: 1, backgroundColor: theme.colors.border },
  more: { paddingVertical: theme.gap(1.5), alignItems: 'center' },
  moreText: { fontSize: 14, fontWeight: '600', color: theme.colors.primary },
}));

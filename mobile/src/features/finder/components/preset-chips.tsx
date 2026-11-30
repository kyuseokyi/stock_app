import { useState } from 'react';
import { Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { FilterBar, FilterButton, FilterToggle } from '@/ui/filter-bar';
import { SingleSheet } from '@/ui/option-sheet';

import { FINDER_MARKETS, FINDER_SORTS, finderBarState, PRESETS } from '../finder';
import type { FinderFilters, FinderPreset, FinderQuery, FinderSort } from '../types';
import { FinderFilterSheet } from './finder-filter-sheet';

type Open = null | 'preset' | 'market' | 'sort' | 'detail';

const PRESET_OPTIONS: { value: FinderPreset | null; label: string }[] = [
  { value: null, label: '프리셋 없음' },
  ...PRESETS.map((p) => ({ value: p.key, label: p.label })),
];
const SORT_OPTIONS = FINDER_SORTS.map((s) => ({ value: s.key, label: s.label }));

/**
 * 조건검색 한 줄 필터 바 — 프리셋 ▾ · 시장 ▾ · 정렬 ▾ · 조건 ▾ · 거래 적은 종목도 보기 + 고른 프리셋 설명 한 줄.
 * (파일 이름은 예전 '프리셋 칩' 그대로 — 지우지 않고 내용만 바꿨다.) 웹 FinderTab 과 같은 문구·규칙.
 */
export function FinderFilterBar({ query, onPreset, onSort, onFilters }: {
  query: FinderQuery;
  onPreset: (p: FinderPreset | null) => void;
  onSort: (s: FinderSort) => void;
  onFilters: (f: FinderFilters) => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const b = finderBarState(query);
  const setFilter = (patch: Partial<FinderFilters>) => onFilters({ ...query.filters, ...patch });
  const desc = PRESETS.find((p) => p.key === query.preset)?.description ?? '프리셋을 고르거나 조건을 정해 보세요';

  return (
    <View style={styles.wrap}>
      <FilterBar label="조건검색 필터">
        <FilterButton label={b.preset.label} active={b.preset.active} onPress={() => setOpen('preset')} />
        <FilterButton label={b.market.label} active={b.market.active} onPress={() => setOpen('market')} />
        <FilterButton label={b.sort.label} active={b.sort.active} onPress={() => setOpen('sort')} />
        <FilterButton label={b.detail.label} active={b.detail.active} onPress={() => setOpen('detail')} />
        <FilterToggle label="거래 적은 종목도 보기" on={b.showIlliquid} onPress={() => setFilter({ liquidOnly: !query.filters.liquidOnly })} />
      </FilterBar>
      <Text style={styles.desc} numberOfLines={2}>{desc}</Text>

      {open === 'preset' ? (
        <SingleSheet title="프리셋" description="자주 쓰는 조건 묶음이에요." options={PRESET_OPTIONS} value={query.preset} onPick={onPreset} onClose={close} />
      ) : null}
      {open === 'market' ? (
        <SingleSheet title="시장" options={FINDER_MARKETS} value={query.filters.market} onPick={(market) => setFilter({ market })} onClose={close} />
      ) : null}
      {open === 'sort' ? (
        <SingleSheet title="정렬" options={SORT_OPTIONS} value={query.sort} onPick={onSort} onClose={close} />
      ) : null}
      {open === 'detail' ? (
        <FinderFilterSheet
          value={query.filters}
          onApply={(f) => {
            onFilters(f);
            close();
          }}
          onClose={close}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  wrap: { gap: theme.gap(0.75), paddingBottom: theme.gap(1) },
  desc: { fontSize: 12, color: theme.colors.textSecondary, paddingHorizontal: theme.gap(2) },
}));

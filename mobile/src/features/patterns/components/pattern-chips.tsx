import { useState } from 'react';
import { Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { FilterBar, FilterButton } from '@/ui/filter-bar';
import { SingleSheet } from '@/ui/option-sheet';

import { PATTERN_TYPES, patternBarState, REPORTS, reportDescription } from '../patterns';
import type { PatternQuery, PatternReport, PatternType } from '../types';

type Open = null | 'report' | 'pattern';

const REPORT_OPTIONS = REPORTS.map((r) => ({ value: r.key, label: r.label }));
const PATTERN_OPTIONS: { value: PatternType | null; label: string }[] = [
  { value: null, label: '전체' },
  ...PATTERN_TYPES.map((p) => ({ value: p.key, label: p.label })),
];

/**
 * 패턴 한 줄 필터 바 — 리포트 ▾ · 패턴 종류 ▾ + 고른 리포트 설명 한 줄.
 * (파일 이름은 예전 '패턴 칩' 그대로 — 지우지 않고 내용만 바꿨다.)
 */
export function PatternFilterBar({ value, onReport, onPattern }: {
  value: PatternQuery;
  onReport: (r: PatternReport) => void;
  onPattern: (t: PatternType | null) => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const b = patternBarState(value);

  return (
    <View style={styles.wrap}>
      <FilterBar label="패턴 필터">
        <FilterButton label={b.report.label} active={b.report.active} onPress={() => setOpen('report')} />
        <FilterButton label={b.pattern.label} active={b.pattern.active} onPress={() => setOpen('pattern')} />
      </FilterBar>
      <Text style={styles.desc} numberOfLines={2}>{reportDescription(value.report)}</Text>

      {open === 'report' ? (
        <SingleSheet title="리포트" options={REPORT_OPTIONS} value={value.report} onPick={onReport} onClose={close} />
      ) : null}
      {open === 'pattern' ? (
        <SingleSheet title="패턴 종류" options={PATTERN_OPTIONS} value={value.patternType} onPick={onPattern} onClose={close} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  wrap: { gap: theme.gap(0.75), paddingBottom: theme.gap(1) },
  desc: { fontSize: 12, color: theme.colors.textSecondary, paddingHorizontal: theme.gap(2) },
}));

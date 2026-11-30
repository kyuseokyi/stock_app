import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import type { HomeFundFigures, homeFundTotal } from '@/features/home/home-sections';

import { displayName, type FundEntry, type ViewCell } from '../core';

/**
 * 펀드 한 줄 — 머리글자 원·이름·기준일 줄 + 오른쪽 누적수익율(색)·평가금. 홈·내 펀드 목록 공용(웹 components/fund/FundRow 와 같음).
 * action: 오른쪽 끝 추가 버튼 자리(내 펀드 목록의 '삭제').
 */
export function FundRow({ fund, line, fig, onPress, action }: {
  fund: FundEntry;
  line?: string;
  fig?: HomeFundFigures | null;
  onPress: () => void;
  action?: ReactNode;
}) {
  const name = displayName(fund);
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${name} 리포트 보기`}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{Array.from(name.trim())[0] ?? '·'}</Text>
        </View>
        <View style={styles.main}>
          <Text style={styles.title} numberOfLines={1}>{name}</Text>
          <Text style={styles.sub} numberOfLines={1}>{line || '리포트를 열어 최신 수익률을 확인해 보세요'}</Text>
        </View>
        {fig ? (
          <View style={styles.right}>
            {fig.returnPct ? (
              <Text style={[styles.pct, toneStyle(fig.returnPct.tone)]}>{fig.returnPct.text}{fig.returnPct.unit}</Text>
            ) : null}
            {fig.value ? <Text style={styles.value}>{fig.value.text}{fig.value.unit}</Text> : null}
          </View>
        ) : null}
      </Pressable>
      {action}
    </View>
  );
}

/** 여러 펀드 평가금 합계(조건이 맞을 때만 — homeFundTotal 이 null 이면 그리지 않는다) */
export function FundTotal({ total }: { total: ReturnType<typeof homeFundTotal> }) {
  if (!total) return null;
  return (
    <View style={styles.total}>
      <Text style={styles.totalValue}>
        {total.text}
        <Text style={styles.totalUnit}>{total.unit}</Text>
      </Text>
      <Text style={styles.totalCaption}>펀드 {total.count}개 평가금 합계 · 기준일 {total.evalDate}</Text>
    </View>
  );
}

// 수익률 색 — 내 펀드 상세와 같은 규칙(상승 빨강·하락 파랑·0 회색)
function toneStyle(tone: ViewCell['tone']) {
  if (tone === 'up') return styles.up;
  if (tone === 'down') return styles.down;
  if (tone === 'zero') return styles.zero;
  return null;
}

const styles = StyleSheet.create((theme) => ({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: theme.gap(1) },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.gap(1.5), minHeight: 60, paddingVertical: theme.gap(1) },
  pressed: { opacity: 0.7 },
  badge: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.primarySoft,
  },
  badgeText: { fontSize: 14, fontWeight: '800', color: theme.colors.primary },
  main: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: theme.colors.text },
  sub: { fontSize: 13, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  right: { alignItems: 'flex-end', gap: 2 },
  pct: { fontSize: 16, fontWeight: '700', color: theme.colors.text, fontVariant: ['tabular-nums'] },
  value: { fontSize: 13, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  up: { color: theme.colors.up },
  down: { color: theme.colors.down },
  zero: { color: theme.colors.textSecondary },
  total: { marginBottom: theme.gap(1) },
  totalValue: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5, color: theme.colors.text, fontVariant: ['tabular-nums'] },
  totalUnit: { fontSize: 20, fontWeight: '700' },
  totalCaption: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
}));

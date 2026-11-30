import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { formatIndex } from '@/features/market/format';

/**
 * 한 줄 필터 바 아래 "총 N개 · 필터 N개 · 초기화" — 주도주·조건검색·패턴 공용(웹 ui/ResultBar 와 같은 규칙).
 * 결과가 0건일 때도 쓴다(필터를 많이 걸어 비었을 때 한 번에 되돌리게).
 */
export function ResultBar({ total, filterCount, onReset }: { total: number; filterCount: number; onReset: () => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.text}>
        총 <Text style={styles.num}>{formatIndex(total)}개</Text>
        {filterCount > 0 ? ` · 필터 ${filterCount}개` : ''}
      </Text>
      {filterCount > 0 ? (
        <Pressable onPress={onReset} hitSlop={8} accessibilityRole="button" accessibilityLabel="필터 초기화">
          <Text style={styles.reset}>초기화</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: theme.gap(0.5), minHeight: 28 },
  text: { fontSize: 13, color: theme.colors.textSecondary },
  num: { fontWeight: '700', color: theme.colors.text },
  reset: { fontSize: 13, fontWeight: '600', color: theme.colors.textSecondary },
}));

import { Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

/**
 * 하나만 고르는 짧은 선택 — 연회색 틀 안 흰 칸(토스식). 기간(1일·5일·20일)처럼 선택지가 2~5개일 때.
 * 웹 ui/Segmented 와 같은 모양. 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
 */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.frame} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(([v, text]) => {
        const on = v === value;
        return (
          <Pressable
            key={v}
            onPress={() => onChange(v)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            style={[styles.cell, on && styles.cellOn]}
          >
            <Text style={[styles.text, on && styles.textOn]}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  frame: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 12, backgroundColor: theme.colors.fill },
  cell: { flex: 1, minHeight: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  cellOn: {
    backgroundColor: theme.colors.segmentOn,
    shadowColor: '#1C1E27', shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  text: { fontSize: 14, fontWeight: '600', color: theme.colors.textSecondary },
  textOn: { fontWeight: '700', color: theme.colors.text },
}));

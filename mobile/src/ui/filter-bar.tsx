import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

/**
 * 한 줄 필터 바 — 필터마다 "현재 값 ▾" 버튼 하나(높이 40). 넘치면 옆으로 넘긴다.
 * 기본값에서 바뀐 필터만 파란 바탕(active). 웹 components/ui/FilterBar.tsx 와 같은 규칙.
 * 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
 */
export function FilterBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      contentContainerStyle={styles.row}
    >
      {children}
    </ScrollView>
  );
}

/** 누르면 선택 시트를 여는 버튼 — 이름 옆 아래 화살표. name 을 주면 스크린리더가 "게시판: 전체"처럼 무엇을 고르는지 함께 읽는다.
 *  긴 값(게시판 이름 등)은 한 줄로 줄인다 — 제목 줄에서 옆 버튼을 밀어내지 않게(부모가 폭을 줄 때) */
export function FilterButton({ label, active, onPress, name }: { label: string; active: boolean; onPress: () => void; name?: string }) {
  const { theme } = useUnistyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name ? `${name}: ${label}` : label}
      accessibilityHint="선택지를 열어요"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.btn, active && styles.btnOn, pressed && styles.pressed]}
    >
      <Text numberOfLines={1} style={[styles.text, styles.shrink, active && styles.textOn]}>{label}</Text>
      <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
        <Path d="M7 10l5 5 5-5" stroke={active ? theme.colors.primary : theme.colors.text} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

/** 켜고 끄는 필터 — 화살표 없는 버튼, 켜지면 파란 바탕 */
export function FilterToggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [styles.btn, styles.toggle, on && styles.btnOn, pressed && styles.pressed]}
    >
      <Text style={[styles.text, on && styles.textOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: { gap: theme.gap(0.75), paddingHorizontal: theme.gap(2) },
  btn: {
    minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 2,
    paddingLeft: theme.gap(1.5), paddingRight: theme.gap(1.25),
    borderRadius: 10, backgroundColor: theme.colors.fill,
  },
  toggle: { paddingRight: theme.gap(1.5) },
  btnOn: { backgroundColor: theme.colors.primarySoft },
  pressed: { opacity: 0.7 },
  text: { fontSize: 14, fontWeight: '600', color: theme.colors.text },
  textOn: { fontWeight: '700', color: theme.colors.primary },
  shrink: { flexShrink: 1 },
}));

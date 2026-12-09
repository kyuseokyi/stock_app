import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

/**
 * 제목 탭 — 탭 화면 안 하위 화면 전환(시장: 개요·테마·업종·일정 등).
 * 제목 줄과 칩 줄을 한 줄로 합친다: 제목 자리에 큰 글자 탭(선택 = text, 나머지 = textSecondary).
 * 탭이 하나뿐이면 제목만 그린다. 오른쪽(right)에는 내정보 버튼 등.
 * 규칙: docs/mobile_design_language.md 5장 '제목 탭'·'모양 = 역할'
 */
export function TitleTabs<T extends string>({ title, value, options, onChange, right }: {
  title: string; // 화면 이름 — 탭 묶음의 접근성 이름, 탭이 하나뿐일 때 보이는 제목
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  right?: ReactNode;
}) {
  return (
    <View style={styles.row}>
      {options.length <= 1 ? (
        <Text style={[styles.tab, styles.tabOn, styles.solo]} accessibilityRole="header">{title}</Text>
      ) : (
        <>
        {/* 화면 제목은 보이지 않아도 스크린리더 헤딩 목록에는 남긴다(예전 큰 제목의 header 역할) */}
        <Text style={styles.srOnly} accessibilityRole="header">{title}</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.scroll}
          contentContainerStyle={styles.tabs}
          accessibilityRole="tablist"
          accessibilityLabel={title}
        >
          {options.map(([v, text]) => {
            const on = v === value;
            return (
              <Pressable
                key={v}
                onPress={() => onChange(v)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => [styles.hit, pressed && styles.pressed]}
              >
                <Text style={[styles.tab, on && styles.tabOn]}>{text}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        </>
      )}
      {right}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.gap(1),
    paddingLeft: theme.gap(2),
    paddingRight: theme.gap(2),
    paddingTop: theme.gap(1.5),
    paddingBottom: theme.gap(0.5),
  },
  scroll: { flexGrow: 1, flexShrink: 1 },
  tabs: { gap: theme.gap(2), alignItems: 'center' },
  hit: { minHeight: 44, justifyContent: 'center' }, // 누르는 곳 44 이상
  pressed: { opacity: 0.6 },
  tab: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4, color: theme.colors.textSecondary },
  tabOn: { color: theme.colors.text },
  solo: { flexGrow: 1, fontSize: 24 },
  srOnly: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
}));

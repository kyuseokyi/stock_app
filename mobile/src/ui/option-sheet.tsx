import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { BottomSheet } from './bottom-sheet';
import { Button } from './button';

export type SheetOption<V> = { value: V; label: string };

type Common<V> = { title: string; description?: string; options: SheetOption<V>[]; onClose: () => void };

/**
 * 하나만 고르는 선택 시트 — 누르면 바로 반영하고 닫힌다(적용 버튼 없음).
 * 웹 components/ui/OptionSheet.tsx 의 SingleSheet 와 같은 동작. 호출부가 열 때 마운트한다.
 */
export function SingleSheet<V>({ title, description, options, value, onPick, onClose }: Common<V> & { value: V; onPick: (v: V) => void }) {
  return (
    <BottomSheet title={title} onClose={onClose}>
      {description ? <Text style={styles.desc}>{description}</Text> : null}
      <View accessibilityRole="radiogroup">
        {options.map((o) => (
          <OptionRow
            key={String(o.value)}
            label={o.label}
            checked={o.value === value}
            role="radio"
            onPress={() => {
              onPick(o.value);
              onClose();
            }}
          />
        ))}
      </View>
    </BottomSheet>
  );
}

/**
 * 여러 개 고르는 선택 시트 — 시트 안에서는 초안만 바꾸고 [적용]에서 한 번에 반영(누를 때마다 목록을 다시 받지 않게).
 * [모두 해제]는 초안을 비운다. 닫으면 초안은 버린다.
 */
export function MultiSheet<V>({ title, description, options, value, onApply, onClose }: Common<V> & { value: V[]; onApply: (v: V[]) => void }) {
  const [draft, setDraft] = useState<V[]>(value);
  const toggle = (v: V) => setDraft((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]));
  return (
    <BottomSheet title={title} onClose={onClose}>
      {description ? <Text style={styles.desc}>{description}</Text> : null}
      <View>
        {options.map((o) => (
          <OptionRow key={String(o.value)} label={o.label} checked={draft.includes(o.value)} role="checkbox" onPress={() => toggle(o.value)} />
        ))}
      </View>
      <View style={styles.buttons}>
        <View style={styles.flex}>
          <Button label="모두 해제" variant="secondary" onPress={() => setDraft([])} disabled={draft.length === 0} />
        </View>
        <View style={styles.flex}>
          <Button
            label="적용"
            onPress={() => {
              onApply(draft);
              onClose();
            }}
          />
        </View>
      </View>
    </BottomSheet>
  );
}

function OptionRow({ label, checked, role, onPress }: { label: string; checked: boolean; role: 'radio' | 'checkbox'; onPress: () => void }) {
  const { theme } = useUnistyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityState={{ checked }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={[styles.label, checked && styles.labelOn]}>{label}</Text>
      {checked ? (
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
          <Path d="M5 12.5l4.5 4.5L19 7.5" stroke={theme.colors.primary} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create((theme) => ({
  desc: { fontSize: 14, color: theme.colors.textSecondary, marginTop: -theme.gap(1) },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pressed: { opacity: 0.6 },
  label: { fontSize: 17, color: theme.colors.text },
  labelOn: { fontWeight: '700', color: theme.colors.primary },
  buttons: { flexDirection: 'row', gap: theme.gap(1), marginTop: theme.gap(0.5) },
  flex: { flex: 1 },
}));

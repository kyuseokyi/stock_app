import type { ReactNode } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { SectionHead } from './section-head';

type Props = {
  title: string;
  /** 제목 아래 작은 회색 보조문구(예: '확인 중…') */
  caption?: string | null;
  onMore?: () => void;
  moreLabel?: string;
  children: ReactNode;
};

/**
 * 영역(토스식) — 흰 상자 안에 머리줄(SectionHead: 제목 18/800 + 회색 더보기)과 내용. 웹 ui/Section 과 같은 역할.
 * 스펙: docs/superpowers/specs/2026-11-28-toss-style-renewal-design.md 4장
 */
export function Section({ title, caption, onMore, moreLabel, children }: Props) {
  return (
    <View style={styles.box}>
      <View style={styles.head}>
        <SectionHead title={title} caption={caption} onMore={onMore} moreLabel={moreLabel} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  box: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.card,
    paddingHorizontal: theme.gap(2.5),
    paddingTop: theme.gap(1),
    paddingBottom: theme.gap(2),
  },
  head: { minHeight: 44, justifyContent: 'center', marginBottom: theme.gap(0.5) },
}));

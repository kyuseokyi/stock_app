import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { useAuthStore } from '@/features/auth/store';
import { FundRow, FundTotal } from '@/features/fund/components/fund-row';
import type { FundEntry } from '@/features/fund/core';
import { FUNDS_TAB_PATH, openFundLoginSheet } from '@/features/fund/fund-gate';
import { loadFunds } from '@/features/fund/fund-store';
import { useFundFigures } from '@/features/fund/use-fund-figures';
import { Button } from '@/ui';
import { Section } from '@/ui/section';

import { homeFundCardState } from './home-sections';

/**
 * 홈 최상단 '내 펀드' 영역 — 비로그인(로그인 안내) / 로그인 + 펀드 없음(등록 안내) / 펀드 있음(펀드명·기준일 한 줄 + 오른쪽 누적수익율·평가금).
 * 펀드 목록은 서버가 아니라 이 기기(로그인 계정별)에 있다 — 내 펀드 화면과 같은 fund-store·core 로 읽는다.
 * 탭은 마운트된 채 남으므로 홈에 돌아올 때마다(포커스) 다시 읽는다(내 펀드 탭에서 추가·삭제한 것이 바로 반영되게).
 * 목록은 읽은 계정(uid)과 함께 보관 — 계정이 바뀌면 이전 계정 펀드가 보이지 않는다.
 */
export function HomeFundCard() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.user?.id ?? null);
  const hydrated = useAuthStore((s) => s.hydrated);
  const [data, setData] = useState<{ uid: number; list: FundEntry[] | null; failed: boolean } | null>(null);
  const mine = data !== null && data.uid === uid ? data : null;
  const state = homeFundCardState({ hydrated, uid, funds: mine?.list ?? null, failed: mine?.failed ?? false });
  useFocusEffect(
    useCallback(() => {
      if (uid === null) return;
      let alive = true;
      loadFunds(uid)
        .then((list) => alive && setData({ uid, list, failed: false }))
        .catch(() => alive && setData((d) => (d?.uid === uid && d.list ? d : { uid, list: null, failed: true })));
      return () => {
        alive = false;
      };
    }, [uid]),
  );

  // 기준일 줄·오른쪽 값·조건부 합계 — 내 펀드 화면과 같은 훅(등록된 펀드 전부를 넘긴다, 손님·빈 목록은 읽지 않음)
  const list = mine?.list ?? null; // 읽을 때만 바뀌는 참조
  const { lines, figures, total, running } = useFundFigures(state.kind === 'funds' ? list : null);

  const goFunds = () => router.push(FUNDS_TAB_PATH);

  return (
    <Section
      title="내 펀드"
      caption={running && state.kind === 'funds' ? '확인 중…' : null}
      onMore={state.kind === 'funds' ? goFunds : undefined}
      moreLabel={state.kind === 'funds' ? (state.more > 0 ? `전체 ${state.funds.length + state.more}개 보기 ›` : '전체 보기 ›') : undefined}
    >
      {state.kind === 'loading' ? (
        <View style={styles.loading}>
          <ActivityIndicator />
        </View>
      ) : null}

      {state.kind === 'guest' ? (
        <View style={styles.banner}>
          <Text style={styles.bannerTitle}>🔒 내 펀드 수익률 확인하기</Text>
          <Text style={styles.bannerText}>로그인하면 내 펀드 수익률과 운용 리포트를 한눈에 볼 수 있어요.</Text>
          <View style={styles.action}>
            <Button label="로그인하고 내 펀드 보기 ›" onPress={openFundLoginSheet} />
          </View>
        </View>
      ) : null}

      {state.kind === 'empty' ? (
        <View style={styles.banner}>
          <Text style={styles.bannerTitle}>💰 등록된 펀드가 아직 없어요</Text>
          <Text style={styles.bannerText}>내 펀드를 등록하고 수익률 리포트를 받아보세요.</Text>
          <View style={styles.action}>
            <Button label="+ 내 펀드 등록하기 ›" onPress={goFunds} />
          </View>
        </View>
      ) : null}

      {state.kind === 'error' ? (
        <View style={styles.errorRow}>
          <Text style={styles.errorText}>저장된 펀드 목록을 읽지 못했어요</Text>
          <Pressable onPress={goFunds} style={styles.more} accessibilityRole="button">
            <Text style={styles.moreText}>내 펀드 열기 ›</Text>
          </Pressable>
        </View>
      ) : null}

      {state.kind === 'funds' ? (
        <View>
          <FundTotal total={total} />
          {state.funds.map((f) => (
            <FundRow key={f.id} fund={f} line={lines[f.id]} fig={figures[f.id]} onPress={() => router.push(`/fund/${f.id}`)} />
          ))}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create((theme) => ({
  more: { minHeight: 44, justifyContent: 'center' },
  moreText: { fontSize: 14, fontWeight: '600', color: theme.colors.textSecondary },
  loading: { alignItems: 'center', paddingVertical: theme.gap(3) },
  banner: { gap: theme.gap(0.5), paddingBottom: theme.gap(0.5) },
  bannerTitle: { fontSize: 16, fontWeight: '700', color: theme.colors.text },
  bannerText: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  action: { marginTop: theme.gap(1.5) },
  errorRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.gap(1) },
  errorText: { flexShrink: 1, fontSize: 14, color: theme.colors.textSecondary },
}));

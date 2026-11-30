import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';

import { useAuthStore } from '@/features/auth/store';
import { fundRefresher } from '@/features/fund/auto-refresh';
import { displayName, fundStatusLine, readValidCache, useAutoRefreshStatus, type FundEntry, type ViewCell } from '@/features/fund/core';
import { FUNDS_TAB_PATH, openFundLoginSheet } from '@/features/fund/fund-gate';
import { fileCache, loadFunds } from '@/features/fund/fund-store';
import { Button } from '@/ui';
import { Section } from '@/ui/section';

import { homeFundCardState, homeFundFigures, homeFundTotal } from './home-sections';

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
  const status = useAutoRefreshStatus(fundRefresher);
  const [lines, setLines] = useState<Record<string, string>>({});
  const [figures, setFigures] = useState<Record<string, ReturnType<typeof homeFundFigures>>>({});
  const [total, setTotal] = useState<ReturnType<typeof homeFundTotal>>(null);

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

  // 한 줄(기준일·확인 시각) — 목록이 바뀌거나 자동 갱신이 끝날 때마다 캐시를 다시 읽는다(내 펀드 목록과 같은 방식)
  const list = mine?.list ?? null; // 읽을 때만 바뀌는 참조
  useEffect(() => {
    if (!list || list.length === 0) return;
    // 합계는 등록된 펀드 전부가 필요하다(보이는 3개만이 아니라) — 목록은 최대 10개
    const all = list;
    let alive = true;
    const now = Date.now();
    // 같은 캐시 항목에서 기준일 줄과 오른쪽 값(수익률·평가금)을 함께 꺼낸다
    void Promise.all(
      all.map(async (f) => {
        const entry = await readValidCache(fileCache, f.id).catch(() => null);
        return [f.id, fundStatusLine(entry, now), homeFundFigures(entry?.report ?? null)] as const;
      }),
    ).then((rows) => {
      if (!alive) return;
      setLines(Object.fromEntries(rows.map(([id, line]) => [id, line])));
      setFigures(Object.fromEntries(rows.map(([id, , fig]) => [id, fig])));
      setTotal(homeFundTotal(rows.map(([, , fig]) => fig)));
    });
    return () => {
      alive = false;
    };
  }, [list, status.version]);

  const goFunds = () => router.push(FUNDS_TAB_PATH);

  return (
    <Section
      title="내 펀드"
      caption={status.running && state.kind === 'funds' ? '확인 중…' : null}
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

      {state.kind === 'funds' && total ? (
        <View style={styles.total}>
          <Text style={styles.totalValue}>
            {total.text}
            <Text style={styles.totalUnit}>{total.unit}</Text>
          </Text>
          <Text style={styles.totalCaption}>펀드 {total.count}개 평가금 합계 · 기준일 {total.evalDate}</Text>
        </View>
      ) : null}

      {state.kind === 'funds' ? (
        <View>
          {state.funds.map((f) => {
            const fig = figures[f.id];
            const name = displayName(f);
            return (
              <Pressable
                key={f.id}
                onPress={() => router.push(`/fund/${f.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`${name} 리포트 보기`}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{Array.from(name.trim())[0] ?? '·'}</Text>
                </View>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{name}</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {lines[f.id] || '리포트를 열어 최신 수익률을 확인해 보세요'}
                  </Text>
                </View>
                {fig ? (
                  <View style={styles.rowRight}>
                    {fig.returnPct ? (
                      <Text style={[styles.rowPct, toneStyle(fig.returnPct.tone)]}>{fig.returnPct.text}{fig.returnPct.unit}</Text>
                    ) : null}
                    {fig.value ? <Text style={styles.rowValue}>{fig.value.text}{fig.value.unit}</Text> : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </Section>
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
  more: { minHeight: 44, justifyContent: 'center' },
  moreText: { fontSize: 14, fontWeight: '600', color: theme.colors.textSecondary },
  loading: { alignItems: 'center', paddingVertical: theme.gap(3) },
  banner: { gap: theme.gap(0.5), paddingBottom: theme.gap(0.5) },
  bannerTitle: { fontSize: 16, fontWeight: '700', color: theme.colors.text },
  bannerText: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  action: { marginTop: theme.gap(1.5) },
  errorRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.gap(1) },
  errorText: { flexShrink: 1, fontSize: 14, color: theme.colors.textSecondary },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.gap(1.5), minHeight: 60, paddingVertical: theme.gap(1) },
  pressed: { opacity: 0.7 },
  badge: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.primarySoft,
  },
  badgeText: { fontSize: 14, fontWeight: '800', color: theme.colors.primary },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600', color: theme.colors.text },
  rowSub: { fontSize: 13, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  rowRight: { alignItems: 'flex-end', gap: 2 },
  rowPct: { fontSize: 16, fontWeight: '700', color: theme.colors.text, fontVariant: ['tabular-nums'] },
  rowValue: { fontSize: 13, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  up: { color: theme.colors.up },
  down: { color: theme.colors.down },
  zero: { color: theme.colors.textSecondary },
  total: { marginBottom: theme.gap(1) },
  totalValue: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5, color: theme.colors.text, fontVariant: ['tabular-nums'] },
  totalUnit: { fontSize: 20, fontWeight: '700' },
  totalCaption: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
}));

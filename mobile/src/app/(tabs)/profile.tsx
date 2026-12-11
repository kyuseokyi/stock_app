import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { accountIdentityLabel } from '@/features/auth/account-identity';
import { getSocialProviders, type SocialProvider, type SocialProviders } from '@/features/auth/api';
import { currentAppVersion } from '@/features/app-update/app-info';
import { currentOtaLabel } from '@/features/app-update/ota-label';
import { isAppleLoginAvailable, startAppleLogin } from '@/features/auth/apple';
import { AppleButton } from '@/features/auth/apple-button';
import { DeleteAccountSheet } from '@/features/auth/delete-account-sheet';
import { ReviewLoginForm } from '@/features/auth/review-login-form';
import { socialErrorMessage } from '@/features/auth/return-url';
import { startSocialLogin } from '@/features/auth/social';
import { SocialButton } from '@/features/auth/social-button';
import { useAuthStore } from '@/features/auth/store';
import { INFO_NOTICE, registerReviewTap } from '@/features/auth/terms';
import { clearLoginReturn, takeLoginReturn, useHasLoginReturn } from '@/features/fund/login-return';
import { PolicyLinks } from '@/features/legal/policy-links';
import { PostNoticeRow } from '@/features/push/post-notice-row';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { ENV } from '@/lib/env';
import { Button, Card, ListRow, showToast } from '@/ui';

const SOCIAL_PROVIDERS: SocialProvider[] = ['kakao', 'naver'];

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { theme } = useUnistyles();
  const user = useAuthStore((s) => s.user);
  const login = useAuthStore((s) => s.login);
  const loginWithToken = useAuthStore((s) => s.loginWithToken);
  const logout = useAuthStore((s) => s.logout);

  const [nickname, setNickname] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<SocialProviders | null>(null);
  const [pendingProvider, setPendingProvider] = useState<SocialProvider | 'apple' | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false); // iOS 13+ 만 — App Store 4.8 애플 로그인
  const [socialError, setSocialError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const router = useRouter();
  // 내 펀드 로그인 안내를 거쳐 왔거나 여기서 내 펀드 탭을 눌렀으면 로그인 영역 위에 복귀 안내
  const returnPending = useHasLoginReturn();

  // 내 펀드 로그인 안내(시트·안내 카드)를 거쳐 왔다면 로그인 성공 순간(user: null → 있음) 내 펀드로 자동 복귀.
  // 간편 로그인·개발 게스트·심사 로그인 모두 스토어 user 가 바뀌므로 여기 한 곳에서 처리(1회 소비).
  // 직접 내정보에 와서 로그인했으면 기억이 없어 그대로 머문다.
  const prevUser = useRef(user);
  useEffect(() => {
    const wasLoggedOut = prevUser.current === null;
    prevUser.current = user;
    if (!wasLoggedOut || !user) return;
    const back = takeLoginReturn();
    if (back) router.navigate(back as Href);
  }, [user, router]);

  // 로그인하지 않고 내정보를 떠나면 기억 취소 — 다음 로그인 때 엉뚱하게 이동하지 않게.
  // (간편 로그인의 인앱 브라우저·복귀 딥링크는 화면 포커스를 바꾸지 않으므로 로그인 도중엔 지워지지 않는다)
  useFocusEffect(useCallback(() => () => clearLoginReturn(), []));

  // 비로그인일 때 간편 로그인 공급자 활성 여부 조회(키 미설정 공급자는 버튼 숨김)
  useEffect(() => {
    if (user) return;
    let alive = true;
    getSocialProviders()
      .then((p) => {
        if (alive) setProviders(p);
      })
      .catch(() => {
        if (alive) setProviders({ kakao: false, naver: false });
      });
    return () => {
      alive = false;
    };
  }, [user]);

  useEffect(() => {
    let alive = true;
    void isAppleLoginAvailable().then((ok) => {
      if (alive) setAppleAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSocialLogin = async (provider: SocialProvider | 'apple') => {
    setPendingProvider(provider);
    setSocialError('');
    try {
      const outcome = provider === 'apple' ? await startAppleLogin() : await startSocialLogin(provider);
      if (outcome.type === 'success') loginWithToken(outcome.result);
      else if (outcome.type === 'error') setSocialError(socialErrorMessage(outcome.error));
      // cancel(사용자가 닫음·취소)은 조용히 무시
    } catch {
      setSocialError('로그인에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setPendingProvider(null);
    }
  };

  const handleLogin = async () => {
    const trimmed = nickname.trim();
    if (!trimmed) {
      setError('닉네임을 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await login(trimmed);
      setNickname('');
    } catch {
      setError('로그인에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  // 탈퇴 성공(스토어가 이미 로그아웃) → 시트 닫기·홈 탭 이동·토스트
  const handleDeleted = () => {
    setDeleteOpen(false);
    router.navigate('/');
    showToast('탈퇴가 완료됐어요');
  };

  // 당겨서 새로고침: 로그인 상태면 서버에 세션·내 정보를 다시 확인, 아니면 간편 로그인 공급자를 다시 조회
  const { refreshing, onRefresh } = usePullRefresh(async () => {
    if (user) {
      await useAuthStore.getState().validateSession(true);
      return;
    }
    setProviders(await getSocialProviders());
  });

  const visibleProviders = SOCIAL_PROVIDERS.filter((p) => providers?.[p] === true);

  if (user) {
    return (
      <ScrollView
        style={[styles.flex, { marginTop: insets.top }]} // 상태 표시줄 여백은 스크롤 밖(스크롤 때 겹치지 않게)
        contentContainerStyle={[styles.content, { paddingTop: 24 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        <Text style={styles.screenTitle}>내 정보</Text>
        <Card>
          <Text style={styles.nickname}>{user.nickname}</Text>
          {/* 등급(FREE 등) 표시는 하지 않는다 — 유료 등급이 없고 모든 회원이 같은 기능(2026-11-23 결정). 관리자 여부는 아래 식별 줄에 */}
          {/* 계정 식별 — 관리자 회원관리의 어느 행인지 맞춰 보는 용도(회원 번호·로그인 방식) */}
          <Text style={styles.identity} selectable>
            {accountIdentityLabel(user)}
          </Text>
        </Card>

        <Card style={styles.rankCard}>
          <Text style={styles.rankLabel}>🏆 이번 시즌 내 순위</Text>
          <Text style={styles.rankHint}>시즌이 시작되면 순위가 표시돼요</Text>
        </Card>

        <View style={styles.group}>
          <ListRow
            title="내 펀드 수익"
            subtitle="fund.ivyro.net 펀드 현황"
            left={<Text style={styles.emoji}>💰</Text>}
            onPress={() => router.push('/fund')}
          />
          <PostNoticeRow />
          <ListRow
            title="차단한 사용자"
            subtitle="댓글을 숨긴 사용자 관리"
            left={<Text style={styles.emoji}>🚫</Text>}
            onPress={() => router.push('/blocked-users')}
          />
        </View>

        <View style={styles.group}>
          <ListRow title="Streak 출석" subtitle="준비 중" left={<Text style={styles.emoji}>🔥</Text>} disabled />
          <ListRow title="Trading MBTI" subtitle="준비 중" left={<Text style={styles.emoji}>🧬</Text>} disabled />
          <ListRow title="아카데미 (5배 레버리지 열림)" subtitle="준비 중" left={<Text style={styles.emoji}>🎓</Text>} disabled />
          <ListRow title="지난 시즌 기록" subtitle="준비 중" left={<Text style={styles.emoji}>📜</Text>} disabled />
        </View>

        <Button label="로그아웃" variant="secondary" onPress={logout} />
        <Pressable
          onPress={() => setDeleteOpen(true)}
          hitSlop={8}
          accessibilityRole="button"
          style={styles.withdraw}>
          <Text style={styles.withdrawLabel}>회원 탈퇴</Text>
        </Pressable>
        {deleteOpen ? (
          <DeleteAccountSheet onClose={() => setDeleteOpen(false)} onDeleted={handleDeleted} />
        ) : null}
        <ProfileFooter loggedIn />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.flex, { marginTop: insets.top }]} // 상태 표시줄 여백은 스크롤 밖(스크롤 때 겹치지 않게)
      contentContainerStyle={[styles.content, { paddingTop: 24 }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      <Text style={styles.screenTitle}>내 정보</Text>
      <Text style={styles.subtitle}>간편 로그인으로 시작해 보세요.</Text>
      {returnPending ? <Text style={styles.returnHint}>로그인하면 내 펀드로 바로 이동해요</Text> : null}
      {visibleProviders.map((p) => (
        <SocialButton
          key={p}
          provider={p}
          loading={pendingProvider === p}
          disabled={pendingProvider !== null}
          onPress={() => handleSocialLogin(p)}
        />
      ))}
      {appleAvailable ? (
        <AppleButton
          loading={pendingProvider === 'apple'}
          disabled={pendingProvider !== null}
          onPress={() => handleSocialLogin('apple')}
        />
      ) : null}
      {providers && visibleProviders.length === 0 && !appleAvailable && !ENV.enableGuestLogin ? (
        <Text style={styles.subtitle}>로그인을 준비하고 있어요.</Text>
      ) : null}
      {socialError ? <Text style={styles.error}>{socialError}</Text> : null}

      {ENV.enableGuestLogin ? (
        <View style={styles.guest}>
          <Text style={styles.guestLabel}>개발용 닉네임 로그인</Text>
          <TextInput
            style={styles.input}
            placeholder="닉네임"
            placeholderTextColor={theme.colors.textSecondary}
            value={nickname}
            onChangeText={setNickname}
            editable={!submitting}
            maxLength={20}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={handleLogin}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button label="시작하기" loading={submitting} onPress={handleLogin} />
        </View>
      ) : null}
      <ProfileFooter loggedIn={false} />
    </ScrollView>
  );
}

/**
 * 내정보 맨 아래 — 정보 제공 고지 · 정책 링크 · 앱 버전(+ 실행 중인 OTA 업데이트).
 * 비로그인일 때만 버전을 3초 안에 7번 누르면 심사용 로그인 폼이 열린다(로그인 분기와 다른 인스턴스라 로그인·로그아웃 시 초기화).
 */
function ProfileFooter({ loggedIn }: { loggedIn: boolean }) {
  const taps = useRef<number[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const ota = currentOtaLabel(); // 실행 중에는 바뀌지 않는 값 — 개발 서버·Expo Go 는 null
  const onVersionPress = () => {
    if (loggedIn || reviewOpen) return;
    const r = registerReviewTap(taps.current, Date.now());
    taps.current = r.times;
    if (r.open) setReviewOpen(true);
  };
  return (
    <View style={styles.footer}>
      <Text style={styles.notice}>{INFO_NOTICE}</Text>
      <PolicyLinks />
      <Pressable onPress={onVersionPress} style={styles.versionHit} accessibilityRole="text">
        <Text style={styles.version}>버전 {currentAppVersion()}</Text>
        {ota ? <Text style={styles.version}>{ota}</Text> : null}
      </Pressable>
      {!loggedIn && reviewOpen ? <ReviewLoginForm /> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: theme.gap(2.5), gap: theme.gap(1.5) },
  screenTitle: { fontSize: 24, fontWeight: '700', color: theme.colors.text },
  subtitle: { fontSize: 14, color: theme.colors.textSecondary },
  returnHint: { fontSize: 13, fontWeight: '600', color: theme.colors.primary },
  nickname: { fontSize: 18, fontWeight: '800', color: theme.colors.text },
  role: { fontSize: 13, color: theme.colors.textSecondary },
  identity: { fontSize: 12, color: theme.colors.textSecondary },
  rankCard: { backgroundColor: theme.colors.primarySoft },
  rankLabel: { fontSize: 14, fontWeight: '600', color: theme.colors.primary },
  rankHint: { fontSize: 13, color: theme.colors.textSecondary },
  group: { gap: 0 },
  emoji: { fontSize: 18 },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.input,
    paddingVertical: theme.gap(1.5),
    paddingHorizontal: theme.gap(2),
    fontSize: 16,
    color: theme.colors.text,
    backgroundColor: theme.colors.fill,
  },
  error: { fontSize: 13, color: theme.colors.up },
  guest: {
    gap: theme.gap(1.5),
    marginTop: theme.gap(1.5),
    paddingTop: theme.gap(2),
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  guestLabel: { fontSize: 13, color: theme.colors.textSecondary },
  withdraw: { alignSelf: 'center', paddingVertical: theme.gap(1) },
  footer: { marginTop: theme.gap(2), gap: theme.gap(0.5) },
  notice: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, textAlign: 'center' },
  versionHit: { alignSelf: 'center', alignItems: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: theme.gap(2) },
  version: { fontSize: 12, color: theme.colors.textSecondary },
  withdrawLabel: { fontSize: 13, color: theme.colors.textSecondary, textDecorationLine: 'underline' },
}));

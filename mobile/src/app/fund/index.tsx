import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { useAuthStore } from '@/features/auth/store';
import { fundRefresher } from '@/features/fund/auto-refresh';
import { connectAndRestore } from '@/features/fund/backup-service';
import { loadBackupState, type BackupState } from '@/features/fund/backup-state';
import { backupRisk } from '@/features/fund/backup-risk';
import { connectResultText, errorText } from '@/features/fund/backup-text';
import { markBackupNoticeSeen, wasBackupNoticeSeen } from '@/features/fund/backup-notice';
import { BackupRiskBanner } from '@/features/fund/components/backup-risk-banner';
import { BackupNoticeSheet } from '@/features/fund/components/backup-notice-sheet';
import { FundLoginRequired } from '@/features/fund/components/fund-login-required';
import { fundScreenGate } from '@/features/fund/fund-gate';
import { syncBackgroundTasks } from '@/features/fund/background/tasks';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import {
  addFund,
  displayName,
  isFundError,
  MAX_NAME,
  newFundId,
  removeFund,
  useAutoRefreshStatus,
  type FundEntry,
} from '@/features/fund/core';
import { deleteCache, isOwnerChangedError, loadFunds, saveFundsAs } from '@/features/fund/fund-store';
import { LegacyImportSheet } from '@/features/fund/components/legacy-import-sheet';
import { isBackupConfigured } from '@/features/fund/google-auth';
import { deleteHistory } from '@/features/fund/history-store';
import { loadLegacyFunds, previewLegacyImport, type LegacyImportPreview } from '@/features/fund/legacy-funds';
import { Button, ListState, plainHeaderRight, ProfileHeaderButton, showToast } from '@/ui';
import { Section } from '@/ui/section';
import { FundRow, FundTotal } from '@/features/fund/components/fund-row';
import { useFundFigures } from '@/features/fund/use-fund-figures';
import { isPushConfigured } from '@/features/push/config';
import { PushPermissionBanner } from '@/features/push/permission-banner';
import { wasPrompted } from '@/features/push/prompt';
import { effectivePermission, shouldOfferPrompt, shouldPromptOnEnter } from '@/features/push/prompt-core';
import { PushPromptSheet } from '@/features/push/push-prompt-sheet';
import { syncPushRegistration } from '@/features/push/registration';

// 내 펀드 수익 — 기기에 저장한 fund.ivyro.net 펀드 현황 주소 목록(추가·삭제). 서버에는 저장하지 않는다.
// 스택 화면(/fund — 내정보 메뉴·푸시 알림 딥링크)과 하단 탭 '내 펀드'((tabs)/funds.tsx)가 같은 화면을 쓴다.
export default function FundListRoute() {
  return <FundListScreen variant="stack" />;
}

/** variant — stack: 위 헤더(제목·뒤로가기)는 루트 스택이 그리고 오른쪽 아이콘만 얹는다.
 *  tab: 탭은 헤더를 숨기므로 화면 안에 제목 줄(내 펀드 · 백업 · 내정보)을 직접 그린다 */
export function FundListScreen({ variant }: { variant: 'stack' | 'tab' }) {
  const router = useRouter();
  const { theme } = useUnistyles();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  const ownerId = user?.id ?? null; // 목록은 계정별 — 계정이 바뀌면 다시 읽는다
  // 목록은 읽은 계정(uid)과 함께 보관 — 계정이 바뀌면 곧바로 비어 보이고(null), 추가·삭제는 그 uid 로만 저장(saveFundsAs)
  const [data, setData] = useState<{ uid: number; list: FundEntry[] } | null>(null);
  const funds = data !== null && data.uid === ownerId ? data.list : null;
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const status = useAutoRefreshStatus(fundRefresher);
  const [promptOpen, setPromptOpen] = useState(false);
  // 배너용 백업 상태 — 백업 화면에서 돌아오면 바로 반영되게 포커스마다 다시 읽는다(계정별)
  const [backup, setBackup] = useState<{ uid: number; state: BackupState; now: number } | null>(null);
  const [restoring, setRestoring] = useState(false);
  // 첫 펀드 등록 뒤 안내 — 그 계정일 때만. 푸시·가져오기 시트가 닫힌 뒤에 연다(겹치지 않게)
  const [noticeUid, setNoticeUid] = useState<number | null>(null);
  const [legacy, setLegacy] = useState<{ uid: number; preview: LegacyImportPreview } | null>(null); // 옛 기기 펀드 가져오기 시트(그 계정일 때만)
  const legacyPreview = legacy !== null && legacy.uid === ownerId ? legacy.preview : null;
  const promptOpenRef = useRef(false); // 진입 경로와 첫 추가(0→1) 경로가 같은 시트를 두 번 열지 않게
  useEffect(() => {
    promptOpenRef.current = promptOpen; // 렌더 중 ref 대입 금지(react-hooks/refs) — 비동기 콜백에서만 읽는다
  }, [promptOpen]);
  // 당겨서 새로고침: 등록된 펀드 리포트를 지금 바로 모두 다시 받는다(끝나면 status.version 이 바뀌어 목록 줄 갱신)
  const { refreshing, onRefresh } = usePullRefresh(() => fundRefresher.run({ force: true }));

  // 행마다 기준일 줄·오른쪽 값(누적수익율·평가금)과 조건부 합계 — 홈과 같은 훅(목록이 바뀌거나 자동 갱신이 끝날 때마다 다시 읽음)
  const { lines, figures, total } = useFundFigures(funds);

  // 리포트 화면에서 기본 이름이 붙을 수 있어 돌아올 때마다 다시 읽는다
  useFocusEffect(
    useCallback(() => {
      if (ownerId === null) return; // 로그인 안 됨 — 아래 로그인 안내 카드가 처리(목록은 계정별이라 읽을 수 없다)
      let alive = true;
      const uid = ownerId;
      loadFunds(uid)
        .then((l) => {
          if (alive) {
            setData({ uid, list: l });
            setLoadError('');
          }
          return l;
        })
        .then(async (l) => {
          // 계정별 저장 전 이 기기에 쌓인 펀드가 있으면 먼저 가져올지 묻는다(닫으면 다음 진입 때 다시). 푸시 안내와 겹치지 않게 이번엔 여기서 끝
          // 이 계정 목록이 꽉 차 하나도 가져갈 수 없으면 묻지 않는다(남은 펀드는 다른 계정 몫 — 자리가 나면 다시 묻는다)
          const preview = previewLegacyImport(l, await loadLegacyFunds().catch(() => []));
          if (!alive) return;
          if (preview.show) {
            setLegacy({ uid, preview });
            return;
          }
          // 이미 펀드가 있는 기존 사용자: 시트를 한 번도 못 봤으면 진입 시 1회 안내(2026-10-21 결정)
          if (!l.length || !isPushConfigured()) return;
          // 안내 판단 실패는 목록 읽기 실패가 아니다 — 아래 catch(loadError)로 새지 않게 여기서 삼킨다
          const r = await Promise.all([wasPrompted(), Notifications.getPermissionsAsync()]).catch(() => null);
          if (!r || !alive || promptOpenRef.current) return;
          const [prompted, perm] = r;
          const permission = effectivePermission(perm); // Android 13+ 미요청도 'denied' 로 오므로 canAskAgain 으로 보정
          if (shouldPromptOnEnter({ fundCount: l.length, prompted, permission, configured: true })) {
            setPromptOpen(true);
          }
        })
        .catch(() => {
          // funds 를 null 로 둬서 추가가 막힌다 — 빈 목록으로 저장해 기존 목록을 덮지 않도록
          if (alive) setLoadError('저장된 목록을 읽지 못했어요.');
        });
      return () => {
        alive = false;
      };
    }, [ownerId]),
  );

  useFocusEffect(
    useCallback(() => {
      if (ownerId === null) return;
      let alive = true;
      const uid = ownerId;
      void loadBackupState(uid).then((state) => {
        if (alive) setBackup({ uid, state, now: Date.now() });
      });
      return () => {
        alive = false;
      };
    }, [ownerId]),
  );

  const inTab = variant === 'tab';
  // 탭 화면 제목 줄 — 백업 아이콘은 로그인했을 때만(목록이 계정별)
  const tabHeader = (withActions: boolean) => (
    <View style={styles.tabTitleRow}>
      <Text style={styles.tabTitle} accessibilityRole="header">내 펀드</Text>
      <View style={styles.tabActions}>
        {withActions && status.running ? <ActivityIndicator /> : null}
        {withActions ? (
          <Pressable
            onPress={() => router.push('/fund/backup')}
            accessibilityRole="button"
            accessibilityLabel="기록 백업"
            style={styles.iconButton}
          >
            <Ionicons name="cloud-upload-outline" size={22} color={theme.colors.text} />
          </Pressable>
        ) : null}
        <ProfileHeaderButton />
      </View>
    </View>
  );

  // 비로그인(딥링크·푸시·로그아웃 포함) — 다른 화면으로 튕기지 않고 가운데 안내 카드. 로그인 복원 전에는 로딩
  if (!user) {
    const gate = fundScreenGate(hydrated, false);
    return (
      <View style={[styles.flex, inTab && { paddingTop: insets.top }]}>
        {inTab ? <View style={styles.tabHeaderPad}>{tabHeader(false)}</View> : null}
        {gate === 'loading' ? <ListState mode="loading" /> : <FundLoginRequired />}
      </View>
    );
  }

  const risk =
    backup !== null && backup.uid === ownerId && funds !== null
      ? backupRisk(backup.state, isBackupConfigured(), funds.length, backup.now)
      : 'none';

  const handleAdd = async () => {
    if (funds === null || data === null) return; // 저장된 목록을 읽기 전에 추가하면 목록을 덮어쓴다
    const uid = data.uid; // 이 목록을 읽은 계정 — 저장 시점에 계정이 바뀌었으면 saveFundsAs 가 던진다
    try {
      const next = addFund(funds, { name, url }, newFundId());
      await saveFundsAs(next, uid);
      setData({ uid, list: next });
      setName('');
      setUrl('');
      setError('');
      showToast('펀드를 추가했어요');
      void syncPushRegistration();
      void syncBackgroundTasks();
      const offer = shouldOfferPrompt({
        prevCount: funds.length,
        nextCount: next.length,
        configured: isPushConfigured(),
        prompted: await wasPrompted(),
      });
      if (offer) setPromptOpen(true);
      if (funds.length === 0 && next.length === 1 && isBackupConfigured()) {
        const state = await loadBackupState(uid);
        if (backupRisk(state, true, next.length, Date.now()) === 'disconnected' && !(await wasBackupNoticeSeen(uid))) {
          setNoticeUid(uid);
        }
      }
    } catch (e) {
      if (isOwnerChangedError(e)) return; // 계정이 바뀜 — 새 계정 목록을 다시 읽는다
      setError(isFundError(e, 'input') ? e.message : '저장하지 못했어요. 다시 시도해 주세요.');
    }
  };

  // 목록이 바뀐 뒤(가져오기·버리기·복원) — 목록·백업 상태 다시 읽기, 펀드 수가 바뀌었으니 정기 작업·푸시 등록 동기화
  const reloadAfterChange = () => {
    const uid = user.id;
    loadFunds(uid)
      .then((l) => {
        setData({ uid, list: l });
        setLoadError('');
      })
      .catch(() => setLoadError('저장된 목록을 읽지 못했어요.'));
    void loadBackupState(uid).then((state) => setBackup({ uid, state, now: Date.now() }));
    void syncBackgroundTasks();
    void syncPushRegistration();
  };

  const handleLegacyDone = () => {
    setLegacy(null);
    reloadAfterChange();
  };

  // 새 폰·재설치: Google 계정 선택 한 번으로 바로 복원(확인 창 없음 — 2026-11-11 설계)
  const handleRestore = async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      const text = connectResultText(await connectAndRestore());
      if (text) showToast(text);
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setRestoring(false);
      reloadAfterChange();
    }
  };

  const handleRemove = (f: FundEntry) => {
    Alert.alert('펀드 삭제', `${displayName(f)}을(를) 목록에서 삭제할까요?\n쌓인 기록도 삭제돼요.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: () => {
          if (funds === null || data === null) return;
          const uid = data.uid;
          const next = removeFund(funds, f.id);
          // 계정이 바뀌었으면 저장도 파일 삭제도 하지 않는다(saveFundsAs 가 던짐)
          void saveFundsAs(next, uid)
            .then(() => {
              deleteCache(f.id);
              deleteHistory(f.id);
              setData({ uid, list: next });
              void syncPushRegistration(); // 마지막 펀드를 지우면 펀드 알림만 끔(fund_notice=false) — 새 글 알림 등록은 유지
              void syncBackgroundTasks();
            })
            .catch((e) => {
              if (!isOwnerChangedError(e)) showToast('삭제하지 못했어요. 다시 시도해 주세요.');
            });
        },
      },
    ]);
  };

  // 펀드 추가 폼 — 펀드가 있으면 목록 아래, 없거나 불러오는 중이면 위에 둔다
  const addForm = (
    <Section title="펀드 추가">
      <Text style={styles.label}>펀드 현황 주소</Text>
      <TextInput
        value={url}
        onChangeText={setUrl}
        placeholder="https://fund.ivyro.net/dataroom/om_data/…"
        placeholderTextColor={theme.colors.textSecondary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={styles.input}
      />
      <Text style={styles.label}>이름 (선택)</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="비우면 투자자 번호로 정해져요"
        placeholderTextColor={theme.colors.textSecondary}
        maxLength={MAX_NAME}
        style={styles.input}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label="추가" onPress={handleAdd} disabled={funds === null || !url.trim()} />
    </Section>
  );

  return (
    <ScrollView
      style={[styles.flex, inTab && { marginTop: insets.top }]} // 탭: 상태 표시줄 여백은 스크롤 밖(홈과 같음)
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      {inTab ? tabHeader(true) : null}
      {inTab ? null : (
        <Stack.Screen
          options={{
            ...plainHeaderRight(() => (
              <View style={styles.headerActions}>
                {status.running ? <ActivityIndicator /> : null}
                <Pressable
                  onPress={() => router.push('/fund/backup')}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="기록 백업"
                >
                  <Ionicons name="cloud-upload-outline" size={20} color={theme.colors.text} />
                </Pressable>
              </View>
            )),
          }}
        />
      )}
      <PushPermissionBanner />
      {funds !== null && funds.length > 0 ? null : addForm}

      <BackupRiskBanner
        risk={risk}
        lastBackupAt={backup?.state.lastBackupAt ?? null}
        now={backup?.now ?? 0}
        onPress={() => router.push('/fund/backup')}
      />

      {funds === null && loadError ? (
        <Text style={styles.error}>{loadError}</Text>
      ) : funds === null ? (
        <ListState mode="loading" />
      ) : funds.length === 0 ? (
        <View style={styles.emptyBox}>
          <ListState
            mode="empty"
            emoji="💰"
            title="등록한 펀드가 없어요"
            hint="fund.ivyro.net 에서 받은 내 펀드 현황 주소를 붙여 넣어 주세요."
          />
          {isBackupConfigured() ? (
            <Button
              label="Google Drive에서 복원"
              variant="secondary"
              onPress={() => void handleRestore()}
              loading={restoring}
              disabled={restoring}
            />
          ) : null}
        </View>
      ) : (
        <>
          <Section title={`펀드 ${funds.length}개`}>
            <FundTotal total={total} />
            {funds.map((f) => (
              <FundRow
                key={f.id}
                fund={f}
                line={lines[f.id]}
                fig={figures[f.id]}
                onPress={() => router.push(`/fund/${f.id}`)}
                action={
                  <Pressable
                    onPress={() => handleRemove(f)}
                    hitSlop={8}
                    style={styles.removeHit}
                    accessibilityRole="button"
                    accessibilityLabel={`${displayName(f)} 삭제`}
                  >
                    <Text style={styles.remove}>삭제</Text>
                  </Pressable>
                }
              />
            ))}
          </Section>
          {addForm}
        </>
      )}
      {promptOpen ? <PushPromptSheet onClose={() => setPromptOpen(false)} /> : null}
      {noticeUid !== null && noticeUid === ownerId && !promptOpen && legacyPreview === null ? (
        <BackupNoticeSheet
          onClose={() => {
            void markBackupNoticeSeen(noticeUid);
            setNoticeUid(null);
          }}
          onConnect={() => {
            void markBackupNoticeSeen(noticeUid);
            setNoticeUid(null);
            void handleRestore();
          }}
        />
      ) : null}
      {legacyPreview !== null && !promptOpen ? (
        <LegacyImportSheet preview={legacyPreview} onClose={() => setLegacy(null)} onDone={handleLegacyDone} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme) => ({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: theme.gap(2) },
  tabTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  tabTitle: { fontSize: 24, fontWeight: '700', color: theme.colors.text },
  tabActions: { flexDirection: 'row', alignItems: 'center', gap: theme.gap(0.5) },
  tabHeaderPad: { paddingHorizontal: theme.gap(2), paddingTop: theme.gap(2) },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  content: { padding: theme.gap(2), gap: theme.gap(1.5) },
  label: { fontSize: 13, color: theme.colors.textSecondary, marginBottom: theme.gap(0.5) },
  input: {
    backgroundColor: theme.colors.fill,
    borderRadius: theme.radius.input,
    paddingHorizontal: theme.gap(1.5),
    paddingVertical: theme.gap(1.5),
    fontSize: 15,
    color: theme.colors.text,
    marginBottom: theme.gap(1.5),
  },
  error: { color: theme.colors.up, fontSize: 13, marginBottom: theme.gap(1) },
  emptyBox: { gap: theme.gap(1.5) },
  remove: { color: theme.colors.textSecondary, fontSize: 13 },
  removeHit: { minHeight: 44, justifyContent: 'center', paddingLeft: theme.gap(0.5) },
}));

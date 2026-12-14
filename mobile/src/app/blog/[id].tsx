import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { useAuthStore } from '@/features/auth/store';
import { HouseAdSlot } from '@/features/ads/house-ad-card';
import { useAdConfig } from '@/features/ads/use-ad-config';
import { useBlogDetail } from '@/features/blog/use-blog-detail';
import { commentMenu, commentView } from '@/features/blog/comment-actions';
import { CommentMenuSheet } from '@/features/blog/comment-menu-sheet';
import type { Comment } from '@/features/blog/types';
import { useComments } from '@/features/blog/use-comments';
import { useBoardStore } from '@/features/boards/store';
import { formatKstShort } from '@/features/game/lib/weekly';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { Button, showToast } from '@/ui';

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatKstShort(iso); // "10/23(목) 15:12" — 초 단위는 빼고 기기 시간대와 무관하게 KST
}

function buildHtml(content: string, colors: { background: string; text: string }): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body {
    margin: 0;
    padding: 16px;
    font-size: 16px;
    line-height: 1.6;
    font-family: -apple-system, Roboto, sans-serif;
    background: ${colors.background};
    color: ${colors.text};
    word-break: break-word;
  }
  img { max-width: 100%; height: auto; }
</style>
</head>
<body>${content}</body>
</html>`;
}

// 본문 WebView는 ScrollView 안에 얹히므로 flex:1 대신 실측 높이(document.body.scrollHeight)를
// onMessage로 받아 style height에 반영한다(자동 높이). 최초 렌더/로드/리사이즈 시 재전송한다.
const AUTO_HEIGHT_JS = `
(function () {
  function postHeight() {
    var h = document.body ? document.body.scrollHeight : 0;
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(String(h));
    }
  }
  postHeight();
  window.addEventListener('load', postHeight);
  window.addEventListener('resize', postHeight);
  setTimeout(postHeight, 300);
  true;
})();
`;

const MIN_WEBVIEW_HEIGHT = 120;

export default function BlogDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useUnistyles();
  const blogId = Number(id);

  // 게시판 이름/댓글 허용 여부 조회용. 홈(featured) 탭에서 바로 진입 시 게시판 목록이 아직 로드되지
  // 않았을 수 있으므로(블로그 탭에서만 loadBoards 호출) 여기서도 멱등 로드를 보장한다.
  const loadBoards = useBoardStore((s) => s.load);
  // boards 배열을 구독해야 로드 완료 시 재렌더된다(boardName 함수 참조 자체는 불변).
  const boards = useBoardStore((s) => s.boards);
  const boardName = useBoardStore((s) => s.boardName);
  const { data: post, loading, error, notFound, reload, refresh } = useBlogDetail(blogId);
  const {
    data: comments,
    loading: commentsLoading,
    error: commentsListError,
    reload: reloadComments,
    refresh: refreshComments,
    total: commentsTotal,
    hasMore: commentsHasMore,
    loadMore: loadMoreComments,
    loadingMore: commentsLoadingMore,
    submit,
    submitting,
    submitError,
  } = useComments(blogId);
  // 당겨서 새로고침: 글 본문과 댓글을 함께 다시 가져온다
  const { refreshing, onRefresh } = usePullRefresh(() => Promise.all([refresh(), refreshComments()]));
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const ads = useAdConfig(); // 이른 return 보다 위 — 훅 순서 고정

  const [webviewHeight, setWebviewHeight] = useState(MIN_WEBVIEW_HEIGHT);
  const [draft, setDraft] = useState('');
  const [menuFor, setMenuFor] = useState<Comment | null>(null); // ⋯ 메뉴 시트를 연 댓글

  useEffect(() => {
    loadBoards();
  }, [loadBoards]);

  // 게시글이 바뀌면(다른 글로 재진입) 자동 높이를 초기값으로 되돌린다 — 렌더 중 이전 글 번호와 비교해 조정
  const postId = post?.id;
  const [prevPostId, setPrevPostId] = useState(postId);
  if (prevPostId !== postId) {
    setPrevPostId(postId);
    setWebviewHeight(MIN_WEBVIEW_HEIGHT);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <Text style={styles.hint}>불러오는 중…</Text>
      </View>
    );
  }

  // 없는 글(삭제·잘못된 주소)은 오류가 아니다 — 안내와 블로그(/community)로 돌아가는 버튼만
  if (notFound) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorTitle}>글을 찾을 수 없어요</Text>
        <Text style={styles.hint}>삭제됐거나 주소가 바뀐 글이에요</Text>
        <Pressable style={styles.retry} onPress={() => router.replace('/community')}>
          <Text style={styles.retryText}>블로그로</Text>
        </Pressable>
      </View>
    );
  }

  if (error || !post) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorTitle}>글을 불러오지 못했어요</Text>
        <Text style={styles.hint}>{error}</Text>
        <Pressable style={styles.retry} onPress={reload}>
          <Text style={styles.retryText}>다시 시도</Text>
        </Pressable>
      </View>
    );
  }

  const board = boards.find((b) => b.id === post.boardId);
  const commentsEnabled = board?.commentsEnabled ?? true;

  // ⋯ 메뉴 — 비로그인은 로그인 안내(내정보 탭으로), 로그인은 시트
  const openMenu = (c: Comment) => {
    const menu = commentMenu(c, Boolean(token));
    if (menu.kind === 'login') {
      showToast('로그인하면 신고·차단할 수 있어요');
      router.push('/profile');
      return;
    }
    if (menu.kind === 'actions') setMenuFor(c);
  };
  const menuActions = menuFor ? commentMenu(menuFor, Boolean(token)) : null;
  // 신고·차단·삭제 뒤 목록 새로고침(서버가 신고·차단한 댓글을 빼고 준다) — 스피너 없이, 실패는 조용히
  const refreshAfterAction = () => {
    void refreshComments().catch(() => {});
  };

  const handleSubmit = async () => {
    const ok = await submit(draft);
    if (ok) setDraft('');
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={styles.header}>
          <Text style={styles.boardName}>{boardName(post.boardId)}</Text>
          <Text style={styles.title}>{post.title}</Text>
          <Text style={styles.meta}>
            {fmtDateTime(post.createdAt)} · 조회 {post.viewCount}
          </Text>
        </View>

        <WebView
          originWhitelist={['*']}
          source={{
            html: buildHtml(post.content, {
              background: theme.colors.background,
              text: theme.colors.text,
            }),
          }}
          style={[styles.webview, { height: webviewHeight }]}
          scrollEnabled={false}
          injectedJavaScript={AUTO_HEIGHT_JS}
          onMessage={(e: WebViewMessageEvent) => {
            const h = Number(e.nativeEvent.data);
            if (Number.isFinite(h) && h > 0) {
              setWebviewHeight(Math.max(h, MIN_WEBVIEW_HEIGHT));
            }
          }}
        />

        {/* 광고 자리(MOB_POST_DETAIL_BOTTOM) — 본문 WebView 밖, 댓글 위(WebView 안에는 넣지 않는다) */}
        <HouseAdSlot config={ads} slotKey="MOB_POST_DETAIL_BOTTOM" style={styles.adGap} />

        <View style={styles.commentsSection}>
          <Text style={styles.commentsTitle}>
            댓글 <Text style={styles.commentsCount}>{commentsTotal}</Text>
          </Text>

          {commentsLoading ? (
            <ActivityIndicator style={styles.commentsLoading} />
          ) : commentsListError ? (
            <View style={styles.commentsErrorBox}>
              <Text style={styles.emptyComments}>{commentsListError}</Text>
              <Pressable style={styles.retry} onPress={reloadComments}>
                <Text style={styles.retryText}>다시 시도</Text>
              </Pressable>
            </View>
          ) : comments.length === 0 ? (
            <Text style={styles.emptyComments}>첫 댓글을 남겨보세요</Text>
          ) : (
            comments.map((c) => {
              const view = commentView(c, '익명');
              if (view.hidden) {
                return (
                  <View key={c.id} style={styles.commentItem}>
                    <Text style={styles.commentHidden}>{view.text}</Text>
                  </View>
                );
              }
              const hasMenu = commentMenu(c, Boolean(token)).kind !== 'none';
              return (
                <View key={c.id} style={styles.commentItem}>
                  <View style={styles.commentMetaRow}>
                    <Text style={styles.commentAuthor}>{view.author}</Text>
                    <Text style={styles.commentDate}>{fmtDateTime(c.createdAt)}</Text>
                    {hasMenu ? (
                      <Pressable
                        onPress={() => openMenu(c)}
                        hitSlop={12}
                        accessibilityRole="button"
                        accessibilityLabel="댓글 메뉴"
                        style={styles.commentMenu}>
                        <Text style={styles.commentMenuText}>⋯</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text style={styles.commentContent}>{view.text}</Text>
                </View>
              );
            })
          )}

          {/* 오래된순이라 다음 쪽을 아래에 이어 붙인다 — 글 화면 안의 짧은 목록이라 쪽 번호 대신 '더 보기' */}
          {!commentsLoading && !commentsListError && commentsHasMore ? (
            <Button
              label={`댓글 더 보기 (${comments.length}/${commentsTotal})`}
              variant="secondary"
              loading={commentsLoadingMore}
              onPress={() => void loadMoreComments()}
            />
          ) : null}

          {/* 401로 인한 자동 로그아웃 시 아래 분기가 compose→loginPrompt로 즉시 전환되므로,
              submitError는 그 전환에 영향받지 않도록 분기 밖(공통 위치)에서 렌더한다. */}
          {submitError ? <Text style={styles.submitError}>{submitError}</Text> : null}

          {!commentsEnabled ? (
            <Text style={styles.disabledNotice}>이 게시판은 댓글을 쓸 수 없어요.</Text>
          ) : token ? (
            <View style={styles.composeBox}>
              <TextInput
                style={styles.composeInput}
                value={draft}
                onChangeText={setDraft}
                placeholder={user?.nickname ? `${user.nickname} 님, 댓글을 남겨 주세요` : '댓글을 남겨 주세요'}
                placeholderTextColor={theme.colors.textSecondary}
                multiline
                maxLength={1000}
              />
              <Pressable
                style={[
                  styles.submitButton,
                  (submitting || !draft.trim()) && styles.submitButtonDisabled,
                ]}
                onPress={handleSubmit}
                disabled={submitting || !draft.trim()}
              >
                <Text style={styles.submitButtonText}>{submitting ? '등록 중…' : '등록'}</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable style={styles.loginPrompt} onPress={() => router.push('/profile')}>
              <Text style={styles.loginPromptText}>로그인하고 댓글 작성하기</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
      {menuFor && menuActions?.kind === 'actions' ? (
        <CommentMenuSheet
          comment={menuFor}
          actions={menuActions.actions}
          onClose={() => setMenuFor(null)}
          onChanged={refreshAfterAction}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  scrollContent: {
    paddingBottom: theme.gap(4),
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.background,
    gap: theme.gap(1),
    padding: theme.gap(3),
  },
  hint: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text,
  },
  retry: {
    marginTop: theme.gap(1),
    paddingVertical: theme.gap(1),
    paddingHorizontal: theme.gap(2),
    borderRadius: theme.radius.button,
    backgroundColor: theme.colors.primary,
  },
  retryText: {
    color: theme.colors.onPrimary, // primary 바탕 — 어두운 화면은 어두운 글자(리뉴얼 1단계 규칙)
    fontWeight: '700',
  },
  header: {
    padding: theme.gap(2),
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.gap(0.5),
  },
  boardName: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.primary,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: theme.colors.text,
  },
  meta: {
    fontSize: 12,
    color: theme.colors.textSecondary,
  },
  webview: {
    backgroundColor: theme.colors.background,
  },
  adGap: {
    marginTop: theme.gap(1),
    marginHorizontal: theme.gap(2), // 댓글 영역 안쪽 여백과 맞춤
  },
  commentsSection: {
    marginTop: theme.gap(1),
    padding: theme.gap(2),
    gap: theme.gap(1.5),
  },
  commentsTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: theme.colors.text,
  },
  commentsCount: {
    color: theme.colors.primary,
  },
  commentsLoading: {
    marginVertical: theme.gap(2),
  },
  commentsErrorBox: {
    alignItems: 'center',
    gap: theme.gap(1),
    paddingVertical: theme.gap(2),
  },
  emptyComments: {
    paddingVertical: theme.gap(2),
    textAlign: 'center',
    fontSize: 13,
    color: theme.colors.textSecondary,
  },
  commentItem: {
    borderRadius: 8,
    padding: theme.gap(1.5),
    backgroundColor: theme.colors.surface,
    gap: theme.gap(0.5),
  },
  commentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.gap(1),
  },
  commentAuthor: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text,
  },
  commentDate: {
    fontSize: 11,
    color: theme.colors.textSecondary,
  },
  commentContent: {
    fontSize: 14,
    color: theme.colors.text,
  },
  commentHidden: {
    fontSize: 13,
    color: theme.colors.textSecondary,
  },
  commentMenu: {
    marginLeft: 'auto',
    paddingHorizontal: theme.gap(0.5),
  },
  commentMenuText: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.textSecondary,
  },
  disabledNotice: {
    marginTop: theme.gap(1),
    padding: theme.gap(1.5),
    borderRadius: 8,
    backgroundColor: theme.colors.surface,
    textAlign: 'center',
    fontSize: 13,
    color: theme.colors.textSecondary,
  },
  composeBox: {
    marginTop: theme.gap(1),
    gap: theme.gap(1),
  },
  composeInput: {
    minHeight: 72,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    paddingHorizontal: theme.gap(1.5),
    paddingVertical: theme.gap(1),
    fontSize: 14,
    color: theme.colors.text,
    backgroundColor: theme.colors.fill,
    textAlignVertical: 'top',
  },
  submitError: {
    fontSize: 12,
    color: theme.colors.up,
  },
  submitButton: {
    alignSelf: 'flex-end',
    paddingVertical: theme.gap(1),
    paddingHorizontal: theme.gap(2),
    borderRadius: theme.radius.button,
    backgroundColor: theme.colors.primary,
  },
  submitButtonDisabled: {
    opacity: 0.5,
  },
  submitButtonText: {
    color: theme.colors.onPrimary, // primary 바탕 — 어두운 화면은 어두운 글자
    fontWeight: '700',
    fontSize: 14,
  },
  loginPrompt: {
    marginTop: theme.gap(1),
    padding: theme.gap(1.5),
    borderRadius: 8,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
  },
  loginPromptText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.primary,
  },
}));

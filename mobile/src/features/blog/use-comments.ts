import { useCallback, useEffect, useState } from 'react';

import { useAuthStore } from '@/features/auth/store';
import { createLatest } from '@/features/market/latest';
import { ApiError } from '@/lib/api';

import { commentErrorMessage } from './comment-actions';
import { createComment, fetchComments } from './comments-api';
import type { Comment, CommentPage } from './types';

type State = {
  data: Comment[];
  loading: boolean;
  error: string | null;
  /** 보이는 전체 댓글 수(서버 total — 받은 개수가 아님) */
  total: number;
  /** 지금까지 받은 마지막 쪽 번호와 전체 쪽 수 — page < pages 면 [더 보기] */
  page: number;
  pages: number;
};

const EMPTY = { data: [], total: 0, page: 1, pages: 1 };
const INVALID_ID: State = { ...EMPTY, loading: false, error: '글을 찾을 수 없어요' };

/** 오래된순(작성 시각 → id) — 서버 정렬과 같다. ISO 문자열이라 사전순 비교로 충분하다 */
const byTime = (a: Comment, b: Comment) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id;

/** 받은 댓글에 새 쪽을 더한다 — id 로 중복을 거르고 오래된순으로 다시 세운다(삭제로 쪽 경계가 당겨지거나 방금 쓴 댓글이 겹쳐도 한 번씩) */
export function mergeComments(prev: Comment[], next: Comment[]): Comment[] {
  const map = new Map<number, Comment>();
  for (const c of prev) map.set(c.id, c);
  for (const c of next) map.set(c.id, c);
  return [...map.values()].sort(byTime);
}

/** 1쪽부터 n쪽까지 다시 받아 합친다(새로고침 — 보던 범위를 유지) */
async function fetchFirstPages(blogId: number, n: number): Promise<CommentPage> {
  const first = await fetchComments(blogId, 1);
  const upto = Math.min(Math.max(1, n), first.pages);
  if (upto <= 1) return first;
  const rest = await Promise.all(Array.from({ length: upto - 1 }, (_, i) => fetchComments(blogId, i + 2)));
  const last = rest[rest.length - 1];
  return {
    items: rest.reduce((acc, p) => mergeComments(acc, p.items), first.items),
    total: last.total,
    page: last.page,
    pageSize: first.pageSize,
    pages: last.pages,
  };
}

const fromPage = (p: CommentPage) => ({ data: p.items, total: p.total, page: p.page, pages: p.pages });

/**
 * 글 상세 댓글 목록(쪽 단위 '더 보기') + 작성. web client PostDetailPage와 동일 의미론:
 * 401(토큰 만료)·403(게시판 댓글 비활성)을 구분해 submitError로 노출한다.
 * 401은 http 클라이언트가 자동으로 로그아웃 처리(registerUnauthorizedHandler)하므로
 * 여기서는 메시지만 표시하면 된다. 403 은 코드(COMMENT_BANNED·TERMS_REQUIRED)별 문구, 코드 없으면 기존 문구.
 * 로그인·로그아웃(토큰 변화) 시 목록을 다시 받는다 — is_mine·차단 반영이 토큰마다 다르므로.
 *
 * 목록은 오래된순이라 다음 쪽을 아래에 이어 붙인다(새 댓글도 맨 끝). 새로고침(당겨서·신고/차단/삭제 뒤)은
 * 받아 둔 쪽 수만큼 1쪽부터 다시 받아 보던 범위를 유지한다.
 */
export function useComments(blogId: number) {
  const [state, setState] = useState<State>(() =>
    Number.isFinite(blogId) ? { ...EMPTY, loading: true, error: null } : INVALID_ID,
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  // 토큰 값이 아닌 사용자 id — 토큰 갱신(리프레시)만으로는 다시 받지 않게
  const userId = useAuthStore((s) => (s.token ? (s.user?.id ?? null) : null));

  // 글 번호·로그인 사용자가 바뀌면 렌더 중에 상태를 맞춘다(목록은 둔 채 "불러오는 중") — 요청은 아래 effect 가 보낸다.
  // NaN 끼리도 같다고 보도록 Object.is 로 비교
  const [prev, setPrev] = useState({ blogId, userId });
  if (!Object.is(prev.blogId, blogId) || prev.userId !== userId) {
    setPrev({ blogId, userId });
    setState(Number.isFinite(blogId) ? (s) => ({ ...s, loading: true, error: null }) : INVALID_ID);
  }

  // 요청 번호 — 글·로그인 사용자가 바뀐 뒤·언마운트 뒤 늦게 온 옛 응답(첫 조회·다시 시도·새로고침·더 보기)이 지금 목록을 덮지 않게
  const [gate] = useState(createLatest);

  // 요청만 하고 결과를 넣는다(상태는 응답 콜백 안에서만 바꾼다). seq 보다 뒤에 시작한 요청이 있으면 버린다
  const fetchInto = useCallback(
    (seq: number): Promise<void> =>
      fetchComments(blogId, 1).then(
        (p) => {
          if (gate.isLatest(seq)) setState({ ...fromPage(p), loading: false, error: null });
        },
        () => {
          if (gate.isLatest(seq)) setState({ ...EMPTY, loading: false, error: '댓글을 불러오지 못했어요.' });
        },
      ),
    [blogId, gate],
  );

  /** [다시 시도] — "불러오는 중"으로 바꾸고 1쪽부터 다시 받는다 */
  const load = useCallback(async () => {
    if (!Number.isFinite(blogId)) {
      setState(INVALID_ID);
      return;
    }
    setState((s) => ({ ...s, loading: true, error: null }));
    await fetchInto(gate.next());
  }, [blogId, gate, fetchInto]);

  /** 당겨서 새로고침·신고/차단/삭제 뒤 — 기존 댓글을 그대로 두고, 성공하면 바꾼다(실패는 throw → 토스트). */
  const refresh = useCallback(async () => {
    if (!Number.isFinite(blogId)) return;
    const seq = gate.current(); // 번호를 올리지 않는다 — 진행 중인 조회를 막지 않고, 그 뒤 조건이 바뀌면 버린다
    const p = await fetchFirstPages(blogId, state.page);
    if (gate.isLatest(seq)) setState({ ...fromPage(p), loading: false, error: null });
  }, [blogId, gate, state.page]);

  /** [더 보기] — 다음 쪽을 아래에 이어 붙인다. 실패는 조용히(버튼이 남아 다시 누를 수 있다) */
  const loadMore = useCallback(async () => {
    if (!Number.isFinite(blogId) || loadingMore || state.page >= state.pages) return;
    const seq = gate.current();
    setLoadingMore(true);
    try {
      const p = await fetchComments(blogId, state.page + 1);
      if (gate.isLatest(seq)) {
        setState((s) => ({ ...s, data: mergeComments(s.data, p.items), total: p.total, page: p.page, pages: p.pages }));
      }
    } catch {
      // 목록은 그대로 둔다
    } finally {
      setLoadingMore(false);
    }
  }, [blogId, gate, loadingMore, state.page, state.pages]);

  // userId: 로그인 사용자가 바뀌면 다시 받는다(본문에서 직접 쓰지 않음 — 토큰은 http 클라이언트가 부착)
  useEffect(() => {
    if (Number.isFinite(blogId)) void fetchInto(gate.next());
    return () => {
      gate.next(); // 글·사용자가 바뀌거나 화면을 떠나면 진행 중인 응답은 버린다
    };
  }, [blogId, userId, gate, fetchInto]);

  const submit = useCallback(
    async (content: string): Promise<boolean> => {
      const text = content.trim();
      if (!text) return false;
      setSubmitting(true);
      setSubmitError('');
      try {
        const created = await createComment(blogId, text);
        // 오래된순이라 새 댓글은 맨 끝 — 남은 쪽이 있어도 바로 보이게 붙이고, [더 보기]로 받는 쪽은 그 앞에 정렬돼 들어간다
        setState((s) => ({ ...s, data: mergeComments(s.data, [created]), total: s.total + 1 }));
        return true;
      } catch (e) {
        setSubmitError(
          e instanceof ApiError
            ? commentErrorMessage('submit', e.status, e.body)
            : commentErrorMessage('submit', 500, undefined), // 네트워크 등 — 기존 기본 문구
        );
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [blogId],
  );

  return {
    ...state,
    hasMore: state.page < state.pages,
    loadMore,
    loadingMore,
    reload: load,
    refresh,
    submit,
    submitting,
    submitError,
  };
}

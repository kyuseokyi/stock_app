import { useCallback, useEffect, useState } from 'react';

import { useAuthStore } from '@/features/auth/store';
import { createLatest } from '@/features/market/latest';
import { ApiError } from '@/lib/api';

import { commentErrorMessage } from './comment-actions';
import { createComment, fetchComments } from './comments-api';
import type { Comment } from './types';

type State = {
  data: Comment[];
  loading: boolean;
  error: string | null;
};

const INVALID_ID: State = { data: [], loading: false, error: '잘못된 글 번호입니다' };

/**
 * 글 상세 댓글 목록 + 작성. web client PostDetailPage와 동일 의미론:
 * 401(토큰 만료)·403(게시판 댓글 비활성)을 구분해 submitError로 노출한다.
 * 401은 http 클라이언트가 자동으로 로그아웃 처리(registerUnauthorizedHandler)하므로
 * 여기서는 메시지만 표시하면 된다. 403 은 코드(COMMENT_BANNED·TERMS_REQUIRED)별 문구, 코드 없으면 기존 문구.
 * 로그인·로그아웃(토큰 변화) 시 목록을 다시 받는다 — is_mine·차단 반영이 토큰마다 다르므로.
 */
export function useComments(blogId: number) {
  const [state, setState] = useState<State>(() =>
    Number.isFinite(blogId) ? { data: [], loading: true, error: null } : INVALID_ID,
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  // 토큰 값이 아닌 사용자 id — 토큰 갱신(리프레시)만으로는 다시 받지 않게
  const userId = useAuthStore((s) => (s.token ? (s.user?.id ?? null) : null));

  // 글 번호·로그인 사용자가 바뀌면 렌더 중에 상태를 맞춘다(목록은 둔 채 "불러오는 중") — 요청은 아래 effect 가 보낸다.
  // NaN 끼리도 같다고 보도록 Object.is 로 비교
  const [prev, setPrev] = useState({ blogId, userId });
  if (!Object.is(prev.blogId, blogId) || prev.userId !== userId) {
    setPrev({ blogId, userId });
    setState(Number.isFinite(blogId) ? (s) => ({ ...s, loading: true, error: null }) : INVALID_ID);
  }

  // 요청 번호 — 글·로그인 사용자가 바뀐 뒤·언마운트 뒤 늦게 온 옛 응답(첫 조회·다시 시도·새로고침)이 지금 목록을 덮지 않게
  const [gate] = useState(createLatest);

  // 요청만 하고 결과를 넣는다(상태는 응답 콜백 안에서만 바꾼다). seq 보다 뒤에 시작한 요청이 있으면 버린다
  const fetchInto = useCallback(
    (seq: number): Promise<void> =>
      fetchComments(blogId).then(
        (comments) => {
          if (gate.isLatest(seq)) setState({ data: comments, loading: false, error: null });
        },
        () => {
          if (gate.isLatest(seq)) setState({ data: [], loading: false, error: '댓글을 불러오지 못했습니다.' });
        },
      ),
    [blogId, gate],
  );

  /** [다시 시도] — "불러오는 중"으로 바꾸고 다시 받는다 */
  const load = useCallback(async () => {
    if (!Number.isFinite(blogId)) {
      setState(INVALID_ID);
      return;
    }
    setState((s) => ({ ...s, loading: true, error: null }));
    await fetchInto(gate.next());
  }, [blogId, gate, fetchInto]);

  /** 당겨서 새로고침 — 기존 댓글을 그대로 두고, 성공하면 바꾼다(실패는 throw → 토스트). */
  const refresh = useCallback(async () => {
    if (!Number.isFinite(blogId)) return;
    const seq = gate.current(); // 번호를 올리지 않는다 — 진행 중인 조회를 막지 않고, 그 뒤 조건이 바뀌면 버린다
    const comments = await fetchComments(blogId);
    if (gate.isLatest(seq)) setState({ data: comments, loading: false, error: null });
  }, [blogId, gate]);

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
        setState((s) => ({ ...s, data: [...s.data, created] }));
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

  return { ...state, reload: load, refresh, submit, submitting, submitError };
}

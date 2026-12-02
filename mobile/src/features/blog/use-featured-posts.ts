import { useCallback, useEffect, useState } from 'react';

import { ApiError } from '@/lib/api';

import { fetchBlogList } from './api';
import type { BlogPost } from './types';

type State = {
  data: BlogPost[];
  loading: boolean;
  error: string | null;
};

/** 홈 추천 글(featured_at DESC)을 불러온다. */
export function useFeaturedPosts(size = 20) {
  const [state, setState] = useState<State>({ data: [], loading: true, error: null });
  // size 가 바뀌면 렌더 중에 "불러오는 중"으로(목록은 둠) — 요청은 아래 effect 가 보낸다
  const [prevSize, setPrevSize] = useState(size);
  if (prevSize !== size) {
    setPrevSize(size);
    setState((s) => ({ ...s, loading: true, error: null }));
  }

  // 요청만 하고 결과를 넣는다(상태는 응답 콜백 안에서만 바꾼다)
  const fetchInto = useCallback(
    (): Promise<void> =>
      fetchBlogList({ featured: true, size }).then(
        (res) => setState({ data: res.items, loading: false, error: null }),
        (e: unknown) => {
          const msg =
            e instanceof ApiError
              ? `서버 오류 (${e.status})`
              : '네트워크 오류 — blog 서비스(:8000)가 실행 중인지 확인하세요';
          setState({ data: [], loading: false, error: msg });
        },
      ),
    [size],
  );

  /** [다시 시도] — "불러오는 중"으로 바꾸고 다시 받는다 */
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    await fetchInto();
  }, [fetchInto]);

  /** 당겨서 새로고침 — 화면을 "불러오는 중"으로 바꾸지 않고, 성공하면 목록만 바꾼다(실패는 throw → 토스트). */
  const refresh = useCallback(async () => {
    const res = await fetchBlogList({ featured: true, size });
    setState({ data: res.items, loading: false, error: null });
  }, [size]);

  useEffect(() => {
    void fetchInto();
  }, [fetchInto]);

  return { ...state, reload: load, refresh };
}

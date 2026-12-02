import { useCallback, useEffect, useState } from 'react';

import { createLatest } from '@/features/market/latest';
import { ApiError } from '@/lib/api';

import { fetchBlog } from './api';
import type { BlogPost } from './types';

type State = {
  data: BlogPost | null;
  loading: boolean;
  error: string | null;
  /** 없는 글(404)·잘못된 번호 — 오류가 아니라 "글이 없음" 안내를 띄운다 */
  notFound: boolean;
};

/** 글 상세 실패 → 화면 상태. 404 는 오류가 아니라 '없는 글'(삭제됐거나 상용·개발 서버가 달라 번호가 없는 경우). */
export function blogDetailFailure(e: unknown): Pick<State, 'error' | 'notFound'> {
  if (e instanceof ApiError && e.status === 404) return { error: null, notFound: true };
  if (e instanceof ApiError) return { error: `잠시 후 다시 시도해 주세요 (오류 ${e.status})`, notFound: false };
  return { error: '서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.', notFound: false };
}

const INVALID_ID: State = { data: null, loading: false, error: null, notFound: true };

/** 글 상세(id)를 불러오고 로딩/에러/재시도 상태를 제공한다. */
export function useBlogDetail(id: number) {
  const [state, setState] = useState<State>(() =>
    Number.isFinite(id) ? { data: null, loading: true, error: null, notFound: false } : INVALID_ID,
  );
  // id 가 바뀌면 렌더 중에 상태를 맞춘다(이전 글은 둔 채 "불러오는 중") — 요청은 아래 effect 가 보낸다.
  // NaN 끼리도 같다고 보도록 Object.is 로 비교(!== 면 NaN 에서 무한 렌더)
  const [prevId, setPrevId] = useState(id);
  if (!Object.is(prevId, id)) {
    setPrevId(id);
    setState(Number.isFinite(id) ? (s) => ({ ...s, loading: true, error: null, notFound: false }) : INVALID_ID);
  }

  // 요청 번호 — 글이 바뀐 뒤·언마운트 뒤 늦게 온 옛 응답(첫 조회·다시 시도·새로고침)이 지금 글을 덮지 않게
  const [gate] = useState(createLatest);

  // 요청만 하고 결과를 넣는다(상태는 응답 콜백 안에서만 바꾼다). seq 보다 뒤에 시작한 요청이 있으면 버린다
  const fetchInto = useCallback(
    (seq: number): Promise<void> =>
      fetchBlog(id).then(
        (post) => {
          if (gate.isLatest(seq)) setState({ data: post, loading: false, error: null, notFound: false });
        },
        (e: unknown) => {
          if (gate.isLatest(seq)) setState({ data: null, loading: false, ...blogDetailFailure(e) });
        },
      ),
    [id, gate],
  );

  /** [다시 시도] — "불러오는 중"으로 바꾸고 다시 받는다 */
  const load = useCallback(async () => {
    if (!Number.isFinite(id)) {
      setState(INVALID_ID);
      return;
    }
    setState((s) => ({ ...s, loading: true, error: null, notFound: false }));
    await fetchInto(gate.next());
  }, [id, gate, fetchInto]);

  /** 당겨서 새로고침 — 화면을 "불러오는 중"으로 바꾸지 않고, 성공하면 글만 바꾼다(실패는 throw → 토스트). */
  const refresh = useCallback(async () => {
    if (!Number.isFinite(id)) return;
    const seq = gate.current(); // 번호를 올리지 않는다 — 진행 중인 조회를 막지 않고, 그 뒤 글이 바뀌면 버린다
    const post = await fetchBlog(id);
    if (gate.isLatest(seq)) setState({ data: post, loading: false, error: null, notFound: false });
  }, [id, gate]);

  useEffect(() => {
    if (Number.isFinite(id)) void fetchInto(gate.next());
    return () => {
      gate.next(); // 글이 바뀌거나 화면을 떠나면 진행 중인 응답은 버린다
    };
  }, [id, gate, fetchInto]);

  return { ...state, reload: load, refresh };
}

/**
 * useBlogDetail·useComments·useFeaturedPosts 동작 고정 테스트 — effect 안 동기 setState 를 없애기 전 코드에서 먼저 통과시키고,
 * 바꾼 뒤에도 그대로 통과해야 한다(요청 시점·횟수, 로딩/오류 상태, 새로고침 실패 시 화면 유지).
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { ApiError } from '@/lib/api';

import { fetchBlog, fetchBlogList } from './api';
import { createComment, fetchComments } from './comments-api';
import type { BlogListResponse, BlogPost, Comment, CommentPage } from './types';
import { useBlogDetail } from './use-blog-detail';
import { useComments } from './use-comments';
import { useFeaturedPosts } from './use-featured-posts';

jest.mock('./api', () => ({ fetchBlog: jest.fn(), fetchBlogList: jest.fn() }));
jest.mock('./comments-api', () => ({ fetchComments: jest.fn(), createComment: jest.fn() }));
// 로그인 사용자 — 테스트가 바꾼 뒤 rerender 하면 훅이 새 값을 읽는다
const mockAuth: { token: string | null; user: { id: number } | null } = { token: null, user: null };
jest.mock('@/features/auth/store', () => ({
  useAuthStore: (sel: (s: typeof mockAuth) => unknown) => sel(mockAuth),
}));

const mockFetchBlog = fetchBlog as jest.MockedFunction<typeof fetchBlog>;
const mockFetchList = fetchBlogList as jest.MockedFunction<typeof fetchBlogList>;
const mockFetchComments = fetchComments as jest.MockedFunction<typeof fetchComments>;
const mockCreate = createComment as jest.MockedFunction<typeof createComment>;

afterEach(() => {
  jest.resetAllMocks();
  mockAuth.token = null;
  mockAuth.user = null;
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const post = (id: number): BlogPost => ({
  id, boardId: 1, title: `글${id}`, content: '', thumbnailUrl: null, authorId: null,
  viewCount: 0, featuredAt: null, createdAt: '2026-11-27', updatedAt: '2026-11-27',
});
const comment = (id: number): Comment => ({
  id, postId: 1, authorId: null, authorName: null, content: `댓글${id}`,
  createdAt: '2026-11-27', updatedAt: '2026-11-27', hidden: false, isMine: false,
});
/** 댓글 한 쪽 — 기본은 한 쪽짜리, more 로 남은 쪽 흉내 */
const pg = (...items: Comment[]): CommentPage => ({ items, total: items.length, page: 1, pageSize: 20, pages: 1 });
const list = (ids: number[]): BlogListResponse => ({ total: ids.length, page: 1, size: 20, items: ids.map(post) });

describe('useBlogDetail', () => {
  it('처음엔 loading, 받으면 글을 채운다(요청 1회)', async () => {
    const d = deferred<BlogPost>();
    mockFetchBlog.mockReturnValueOnce(d.promise);
    const { result } = await renderHook(() => useBlogDetail(7));
    expect(result.current).toMatchObject({ data: null, loading: true, error: null, notFound: false });
    await act(async () => d.resolve(post(7)));
    expect(result.current).toMatchObject({ loading: false, error: null, notFound: false });
    expect(result.current.data?.id).toBe(7);
    expect(mockFetchBlog).toHaveBeenCalledTimes(1);
    expect(mockFetchBlog).toHaveBeenCalledWith(7);
  });

  it('404 는 notFound, 그 밖의 오류는 문구', async () => {
    mockFetchBlog.mockRejectedValueOnce(new ApiError(404, 'x'));
    const a = await renderHook(() => useBlogDetail(1));
    await waitFor(() => expect(a.result.current.loading).toBe(false));
    expect(a.result.current).toMatchObject({ data: null, notFound: true, error: null });

    mockFetchBlog.mockRejectedValueOnce(new ApiError(500, 'x'));
    const b = await renderHook(() => useBlogDetail(2));
    await waitFor(() => expect(b.result.current.loading).toBe(false));
    expect(b.result.current).toMatchObject({ data: null, notFound: false, error: '잠시 후 다시 시도해 주세요 (오류 500)' });
  });

  it('잘못된 번호(NaN)는 요청 없이 notFound', async () => {
    const { result } = await renderHook(() => useBlogDetail(Number.NaN));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ data: null, notFound: true, error: null });
    expect(mockFetchBlog).not.toHaveBeenCalled();
  });

  it('id 가 바뀌면 이전 글을 둔 채 loading 으로 바꾸고 다시 받는다(요청 1회 추가)', async () => {
    mockFetchBlog.mockResolvedValueOnce(post(1));
    const { result, rerender } = await renderHook((p: { id: number }) => useBlogDetail(p.id), { initialProps: { id: 1 } });
    await waitFor(() => expect(result.current.data?.id).toBe(1));
    const d = deferred<BlogPost>();
    mockFetchBlog.mockReturnValueOnce(d.promise);
    await rerender({ id: 2 });
    expect(result.current).toMatchObject({ loading: true, error: null, notFound: false });
    expect(result.current.data?.id).toBe(1);
    expect(mockFetchBlog).toHaveBeenCalledTimes(2);
    expect(mockFetchBlog).toHaveBeenLastCalledWith(2);
    await act(async () => d.resolve(post(2)));
    expect(result.current.data?.id).toBe(2);
    expect(mockFetchBlog).toHaveBeenCalledTimes(2);
  });

  it('id 가 바뀐 뒤 늦게 온 이전 글 응답은 버린다(B 먼저, A 나중)', async () => {
    const a = deferred<BlogPost>();
    const b = deferred<BlogPost>();
    mockFetchBlog.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const { result, rerender } = await renderHook((p: { id: number }) => useBlogDetail(p.id), { initialProps: { id: 1 } });
    await rerender({ id: 2 });
    await act(async () => b.resolve(post(2)));
    await act(async () => a.resolve(post(1)));
    expect(result.current.data?.id).toBe(2);
    expect(result.current.loading).toBe(false);
  });

  it('[다시 시도] 뒤 id 가 바뀌면 늦게 온 다시 시도 응답도 버린다', async () => {
    mockFetchBlog.mockResolvedValueOnce(post(1));
    const { result, rerender } = await renderHook((p: { id: number }) => useBlogDetail(p.id), { initialProps: { id: 1 } });
    await waitFor(() => expect(result.current.data?.id).toBe(1));
    const retry = deferred<BlogPost>();
    const b = deferred<BlogPost>();
    mockFetchBlog.mockReturnValueOnce(retry.promise).mockReturnValueOnce(b.promise);
    await act(async () => {
      void result.current.reload();
    });
    await rerender({ id: 2 });
    await act(async () => b.resolve(post(2)));
    await act(async () => retry.resolve(post(1)));
    expect(result.current.data?.id).toBe(2);
  });

  it('reload 는 loading 으로 바꾸고 다시 받는다', async () => {
    mockFetchBlog.mockResolvedValueOnce(post(1));
    const { result } = await renderHook(() => useBlogDetail(1));
    await waitFor(() => expect(result.current.data?.id).toBe(1));
    const d = deferred<BlogPost>();
    mockFetchBlog.mockReturnValueOnce(d.promise);
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      d.resolve(post(1));
      await p;
    });
    expect(result.current.loading).toBe(false);
    expect(mockFetchBlog).toHaveBeenCalledTimes(2);
  });

  it('refresh 실패는 throw 하고 화면 상태는 그대로', async () => {
    mockFetchBlog.mockResolvedValueOnce(post(1));
    const { result } = await renderHook(() => useBlogDetail(1));
    await waitFor(() => expect(result.current.data?.id).toBe(1));
    mockFetchBlog.mockRejectedValueOnce(new Error('net'));
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow('net');
    });
    expect(result.current).toMatchObject({ loading: false, error: null, notFound: false });
    expect(result.current.data?.id).toBe(1);
  });
});

describe('useComments', () => {
  it('처음엔 loading, 받으면 목록(요청 1회)', async () => {
    mockFetchComments.mockResolvedValueOnce(pg(comment(1)));
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data.map((c) => c.id)).toEqual([1]);
    expect(mockFetchComments).toHaveBeenCalledTimes(1);
    expect(mockFetchComments).toHaveBeenCalledWith(5, 1);
  });

  it('실패하면 목록을 비우고 문구', async () => {
    mockFetchComments.mockRejectedValueOnce(new Error('x'));
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ data: [], error: '댓글을 불러오지 못했어요.' });
  });

  it('잘못된 글 번호는 요청 없이 오류 문구', async () => {
    const { result } = await renderHook(() => useComments(Number.NaN));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ data: [], error: '글을 찾을 수 없어요' });
    expect(mockFetchComments).not.toHaveBeenCalled();
  });

  it('로그인 사용자가 바뀌면 목록을 둔 채 loading 으로 바꾸고 다시 받는다. 토큰만 바뀌면 다시 받지 않는다', async () => {
    mockFetchComments.mockResolvedValueOnce(pg(comment(1)));
    const { result, rerender } = await renderHook((p: { n: number }) => (void p.n, useComments(5)), {
      initialProps: { n: 0 },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const d = deferred<CommentPage>();
    mockFetchComments.mockReturnValueOnce(d.promise);
    mockAuth.token = 't1';
    mockAuth.user = { id: 9 };
    await rerender({ n: 1 });
    expect(result.current.loading).toBe(true);
    expect(result.current.data.map((c) => c.id)).toEqual([1]);
    expect(mockFetchComments).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve(pg(comment(2))));
    expect(result.current.data.map((c) => c.id)).toEqual([2]);
    mockAuth.token = 't2'; // 토큰 갱신만
    await rerender({ n: 2 });
    expect(mockFetchComments).toHaveBeenCalledTimes(2);
  });

  it('글 번호가 바뀐 뒤 늦게 온 이전 글 댓글은 버린다(B 먼저, A 나중)', async () => {
    const a = deferred<CommentPage>();
    const b = deferred<CommentPage>();
    mockFetchComments.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const { result, rerender } = await renderHook((p: { id: number }) => useComments(p.id), { initialProps: { id: 1 } });
    await rerender({ id: 2 });
    await act(async () => b.resolve(pg(comment(20))));
    await act(async () => a.resolve(pg(comment(10))));
    expect(result.current.data.map((c) => c.id)).toEqual([20]);
    expect(result.current.loading).toBe(false);
  });

  it('로그인 사용자가 바뀐 뒤 늦게 온 이전 사용자 댓글은 버린다', async () => {
    const before = deferred<CommentPage>();
    const after = deferred<CommentPage>();
    mockFetchComments.mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise);
    const { result, rerender } = await renderHook((p: { n: number }) => (void p.n, useComments(5)), {
      initialProps: { n: 0 },
    });
    mockAuth.token = 't1';
    mockAuth.user = { id: 9 };
    await rerender({ n: 1 });
    await act(async () => after.resolve(pg(comment(2))));
    await act(async () => before.resolve(pg(comment(1))));
    expect(result.current.data.map((c) => c.id)).toEqual([2]);
  });

  it('글 번호가 바뀌면 다시 받는다', async () => {
    mockFetchComments.mockResolvedValue(pg(comment(1)));
    const { result, rerender } = await renderHook((p: { id: number }) => useComments(p.id), { initialProps: { id: 1 } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await rerender({ id: 2 });
    expect(mockFetchComments).toHaveBeenCalledTimes(2);
    expect(mockFetchComments).toHaveBeenLastCalledWith(2, 1);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('reload 는 loading 으로 바꾸고 다시 받는다, refresh 실패는 throw 하고 그대로', async () => {
    mockFetchComments.mockResolvedValueOnce(pg(comment(1)));
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const d = deferred<CommentPage>();
    mockFetchComments.mockReturnValueOnce(d.promise);
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      d.resolve(pg(comment(3)));
      await p;
    });
    expect(result.current.data.map((c) => c.id)).toEqual([3]);
    mockFetchComments.mockRejectedValueOnce(new Error('net'));
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow('net');
    });
    expect(result.current).toMatchObject({ loading: false, error: null });
    expect(result.current.data.map((c) => c.id)).toEqual([3]);
  });

  it('submit 성공은 목록 끝에 붙인다', async () => {
    mockFetchComments.mockResolvedValueOnce(pg(comment(1)));
    mockCreate.mockResolvedValueOnce(comment(2));
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let ok = false;
    await act(async () => {
      ok = await result.current.submit('  안녕 ');
    });
    expect(ok).toBe(true);
    expect(mockCreate).toHaveBeenCalledWith(5, '안녕');
    expect(result.current.data.map((c) => c.id)).toEqual([1, 2]);
    expect(result.current.total).toBe(2);
  });

  it('남은 쪽이 있으면 hasMore, loadMore 는 다음 쪽을 이어 붙이고 겹친 댓글은 한 번만', async () => {
    mockFetchComments.mockResolvedValueOnce({ items: [comment(1), comment(2)], total: 4, page: 1, pageSize: 2, pages: 2 });
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ hasMore: true, total: 4, page: 1, pages: 2 });
    // 삭제로 쪽 경계가 당겨져 2번이 다시 온 경우
    mockFetchComments.mockResolvedValueOnce({ items: [comment(2), comment(3)], total: 3, page: 2, pageSize: 2, pages: 2 });
    await act(async () => {
      await result.current.loadMore();
    });
    expect(mockFetchComments).toHaveBeenLastCalledWith(5, 2);
    expect(result.current.data.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(result.current).toMatchObject({ hasMore: false, total: 3, page: 2 });
    await act(async () => {
      await result.current.loadMore(); // 마지막 쪽이면 요청 안 함
    });
    expect(mockFetchComments).toHaveBeenCalledTimes(2);
  });

  it('남은 쪽이 있어도 새 댓글은 끝에 바로 보이고, 이후 받은 쪽은 그 앞에 정렬된다', async () => {
    const c = (id: number, t: string): Comment => ({ ...comment(id), createdAt: t });
    mockFetchComments.mockResolvedValueOnce({ items: [c(1, '2026-12-01T00:00:01')], total: 2, page: 1, pageSize: 1, pages: 2 });
    mockCreate.mockResolvedValueOnce(c(9, '2026-12-01T00:00:09'));
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.submit('새 댓글');
    });
    expect(result.current.data.map((x) => x.id)).toEqual([1, 9]);
    expect(result.current.total).toBe(3);
    mockFetchComments.mockResolvedValueOnce({ items: [c(2, '2026-12-01T00:00:02')], total: 3, page: 2, pageSize: 1, pages: 3 });
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.data.map((x) => x.id)).toEqual([1, 2, 9]);
  });

  it('refresh 는 받아 둔 쪽 수만큼 1쪽부터 다시 받는다', async () => {
    mockFetchComments.mockResolvedValueOnce({ items: [comment(1)], total: 2, page: 1, pageSize: 1, pages: 2 });
    const { result } = await renderHook(() => useComments(5));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockFetchComments.mockResolvedValueOnce({ items: [comment(2)], total: 2, page: 2, pageSize: 1, pages: 2 });
    await act(async () => {
      await result.current.loadMore();
    });
    mockFetchComments
      .mockResolvedValueOnce({ items: [comment(1)], total: 2, page: 1, pageSize: 1, pages: 2 })
      .mockResolvedValueOnce({ items: [comment(3)], total: 2, page: 2, pageSize: 1, pages: 2 });
    await act(async () => {
      await result.current.refresh();
    });
    expect(mockFetchComments.mock.calls.slice(-2)).toEqual([[5, 1], [5, 2]]);
    expect(result.current.data.map((x) => x.id)).toEqual([1, 3]);
    expect(result.current).toMatchObject({ page: 2, pages: 2, total: 2 });
  });
});

describe('useFeaturedPosts', () => {
  it('처음엔 loading, 받으면 목록(요청 1회, featured)', async () => {
    const d = deferred<BlogListResponse>();
    mockFetchList.mockReturnValueOnce(d.promise);
    const { result } = await renderHook(() => useFeaturedPosts(10));
    expect(result.current).toMatchObject({ data: [], loading: true, error: null });
    await act(async () => d.resolve(list([1, 2])));
    expect(result.current.data.map((p) => p.id)).toEqual([1, 2]);
    expect(result.current.loading).toBe(false);
    expect(mockFetchList).toHaveBeenCalledTimes(1);
    expect(mockFetchList).toHaveBeenCalledWith({ featured: true, size: 10 });
  });

  it('실패 문구 — 서버 오류·네트워크 오류', async () => {
    mockFetchList.mockRejectedValueOnce(new ApiError(503, 'x'));
    const a = await renderHook(() => useFeaturedPosts());
    await waitFor(() => expect(a.result.current.loading).toBe(false));
    expect(a.result.current).toMatchObject({ data: [], error: '잠시 후 다시 시도해 주세요.' });
    mockFetchList.mockRejectedValueOnce(new TypeError('Network request failed'));
    const b = await renderHook(() => useFeaturedPosts());
    await waitFor(() => expect(b.result.current.loading).toBe(false));
    expect(b.result.current.error).toBe('인터넷 연결을 확인하고 다시 시도해 주세요.');
  });

  it('size 가 바뀌면 목록을 둔 채 loading 으로 바꾸고 다시 받는다', async () => {
    mockFetchList.mockResolvedValueOnce(list([1]));
    const { result, rerender } = await renderHook((p: { size: number }) => useFeaturedPosts(p.size), {
      initialProps: { size: 10 },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const d = deferred<BlogListResponse>();
    mockFetchList.mockReturnValueOnce(d.promise);
    await rerender({ size: 20 });
    expect(result.current.loading).toBe(true);
    expect(result.current.data.map((p) => p.id)).toEqual([1]);
    expect(mockFetchList).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve(list([4])));
    expect(result.current.data.map((p) => p.id)).toEqual([4]);
  });

  it('reload 는 loading 으로 바꾸고 다시 받는다, refresh 실패는 throw 하고 그대로', async () => {
    mockFetchList.mockResolvedValueOnce(list([1]));
    const { result } = await renderHook(() => useFeaturedPosts());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const d = deferred<BlogListResponse>();
    mockFetchList.mockReturnValueOnce(d.promise);
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      d.resolve(list([2]));
      await p;
    });
    expect(result.current.data.map((x) => x.id)).toEqual([2]);
    mockFetchList.mockRejectedValueOnce(new Error('net'));
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow('net');
    });
    expect(result.current).toMatchObject({ loading: false, error: null });
    expect(result.current.data.map((x) => x.id)).toEqual([2]);
  });
});

/**
 * usePatternBases 동작 고정 테스트 — 렌더 중 ref 읽기·effect 안 동기 setState 를 없애기 전 코드에서 먼저 통과시키고,
 * 바꾼 뒤에도 그대로 통과해야 한다(마운트·종목 변경 시 1회 조회, 종목이 바뀐 직후 이전 data 숨김, 늦은 응답 버림, reload).
 */
import { act, renderHook } from '@testing-library/react-native';

import { fetchPatternBases } from './api';
import type { PatternBases } from './types';
import { usePatternBases } from './use-pattern-bases';

jest.mock('./api', () => ({ fetchPatternBases: jest.fn() }));
const mockFetch = fetchPatternBases as jest.MockedFunction<typeof fetchPatternBases>;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const bases = (tag: string) => ({ tag }) as unknown as PatternBases;
const tagOf = (d: PatternBases | null) => (d as unknown as { tag: string } | null)?.tag ?? null;

afterEach(() => jest.resetAllMocks());

const setup = (ticker: string) =>
  renderHook((p: { ticker: string }) => usePatternBases(p.ticker), { initialProps: { ticker } });

describe('usePatternBases', () => {
  it('마운트하면 loading 으로 1회 조회하고 받으면 채운다', async () => {
    const d = deferred<PatternBases>();
    mockFetch.mockReturnValueOnce(d.promise);
    const { result } = await setup('005930');
    expect(result.current).toMatchObject({ data: null, loading: true, error: null });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith('005930');
    await act(async () => d.resolve(bases('a')));
    expect(tagOf(result.current.data)).toBe('a');
    expect(result.current.loading).toBe(false);
  });

  it('실패하면 data 를 비우고 오류 코드', async () => {
    mockFetch.mockRejectedValueOnce(new Error('x'));
    const { result } = await setup('005930');
    await act(async () => {});
    expect(result.current).toMatchObject({ data: null, loading: false, error: 'NETWORK' });
  });

  it('종목이 바뀌면 이전 data 를 숨기고 loading, 새 종목을 1회 조회하며 늦게 온 이전 종목 응답은 버린다', async () => {
    const old = deferred<PatternBases>();
    const next = deferred<PatternBases>();
    mockFetch.mockResolvedValueOnce(bases('a'));
    const { result, rerender } = await setup('A');
    await act(async () => {});
    expect(tagOf(result.current.data)).toBe('a');
    mockFetch.mockReturnValueOnce(old.promise);
    await act(async () => {
      void result.current.reload(); // 응답을 기다리지 않는다(아래에서 늦게 도착시킴)
    });
    mockFetch.mockReturnValueOnce(next.promise);
    await rerender({ ticker: 'B' });
    expect(result.current).toMatchObject({ data: null, loading: true, error: null });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch).toHaveBeenLastCalledWith('B');
    await act(async () => old.resolve(bases('old')));
    expect(result.current).toMatchObject({ data: null, loading: true });
    await act(async () => next.resolve(bases('b')));
    expect(tagOf(result.current.data)).toBe('b');
  });

  it('reload 는 data 를 둔 채 loading 으로 다시 받고, 실패하면 data 를 비운다', async () => {
    mockFetch.mockResolvedValueOnce(bases('a'));
    const { result } = await setup('A');
    await act(async () => {});
    const d = deferred<PatternBases>();
    mockFetch.mockReturnValueOnce(d.promise);
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    expect(result.current).toMatchObject({ loading: true, error: null });
    expect(tagOf(result.current.data)).toBe('a');
    await act(async () => {
      d.reject(new Error('x'));
      await p;
    });
    expect(result.current).toMatchObject({ data: null, loading: false, error: 'NETWORK' });
  });

  it('언마운트 뒤 도착한 응답은 버린다(오류 없음)', async () => {
    const d = deferred<PatternBases>();
    mockFetch.mockReturnValueOnce(d.promise);
    const { unmount } = await setup('A');
    await unmount();
    await act(async () => d.resolve(bases('a')));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

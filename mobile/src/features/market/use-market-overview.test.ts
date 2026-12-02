/**
 * useMarketOverview 동작 고정 테스트 — 렌더 중 ref 쓰기·effect 안 동기 setState 를 없애기 전 코드에서 먼저 통과시키고,
 * 바꾼 뒤에도 그대로 통과해야 한다(마운트 1회 조회, reload·refresh·silentRefresh·silentRefreshAll, 늦은 응답 버림).
 */
import { act, renderHook } from '@testing-library/react-native';

import { fetchMarketCalendar, fetchMarketGroups, fetchMarketOverview } from './api';
import type { MarketOverview } from './types';
import { useMarketOverview } from './use-market-overview';

jest.mock('./api', () => ({
  fetchMarketOverview: jest.fn(),
  fetchMarketGroups: jest.fn(),
  fetchMarketCalendar: jest.fn(),
}));
const mockOverview = fetchMarketOverview as jest.MockedFunction<typeof fetchMarketOverview>;
const mockGroups = fetchMarketGroups as jest.MockedFunction<typeof fetchMarketGroups>;
const mockCalendar = fetchMarketCalendar as jest.MockedFunction<typeof fetchMarketCalendar>;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ov = (tag: string) => ({ tag }) as unknown as MarketOverview;
type Groups = Awaited<ReturnType<typeof fetchMarketGroups>>;
type Events = Awaited<ReturnType<typeof fetchMarketCalendar>>;
const groups = (date: string) => ({ items: [{ name: date }], date }) as unknown as Groups;
const events = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i })) as unknown as Events;

beforeEach(() => {
  mockGroups.mockResolvedValue(groups('d1'));
  mockCalendar.mockResolvedValue(events(5));
});
afterEach(() => jest.resetAllMocks());

const tagOf = (r: { data: { overview: MarketOverview } | null }) =>
  (r.data?.overview as unknown as { tag: string } | undefined)?.tag;

describe('useMarketOverview', () => {
  it('마운트하면 loading 으로 1회 조회하고 일정은 3건만', async () => {
    const d = deferred<MarketOverview>();
    mockOverview.mockReturnValueOnce(d.promise);
    const { result } = await renderHook(() => useMarketOverview());
    expect(result.current).toMatchObject({ data: null, loading: true, error: null });
    expect(mockOverview).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve(ov('a')));
    expect(result.current.loading).toBe(false);
    expect(tagOf(result.current)).toBe('a');
    expect(result.current.data?.events).toHaveLength(3);
    expect(result.current.data?.date).toBe('d1');
    expect(result.current.fetchedAt.current).not.toBeNull();
  });

  it('개요가 실패하면 오류 코드, 나머지만 실패하면 그 칸만 비운다', async () => {
    mockOverview.mockRejectedValueOnce(new Error('x'));
    const a = await renderHook(() => useMarketOverview());
    await act(async () => {});
    expect(a.result.current).toMatchObject({ data: null, loading: false, error: 'NETWORK' });

    mockOverview.mockResolvedValueOnce(ov('b'));
    mockGroups.mockRejectedValueOnce(new Error('x'));
    const b = await renderHook(() => useMarketOverview());
    await act(async () => {});
    expect(b.result.current.data).toMatchObject({ themes: [], date: null });
    expect(tagOf(b.result.current)).toBe('b');
  });

  it('데이터가 없으면 silentRefresh 는 요청하지 않는다', async () => {
    mockOverview.mockRejectedValueOnce(new Error('x'));
    const { result } = await renderHook(() => useMarketOverview());
    await act(async () => {});
    await act(async () => result.current.silentRefresh());
    expect(mockOverview).toHaveBeenCalledTimes(1);
  });

  it('데이터가 있으면 silentRefresh 는 개요만 바꾼다', async () => {
    mockOverview.mockResolvedValueOnce(ov('a')).mockResolvedValueOnce(ov('b'));
    const { result } = await renderHook(() => useMarketOverview());
    await act(async () => {});
    await act(async () => result.current.silentRefresh());
    expect(tagOf(result.current)).toBe('b');
    expect(mockOverview).toHaveBeenCalledTimes(2);
    expect(mockGroups).toHaveBeenCalledTimes(1);
  });

  it('reload 는 loading 으로 바꾸고 다시 받으며, 실패하면 데이터를 비운다', async () => {
    mockOverview.mockResolvedValueOnce(ov('a'));
    const { result } = await renderHook(() => useMarketOverview());
    await act(async () => {});
    const d = deferred<MarketOverview>();
    mockOverview.mockReturnValueOnce(d.promise);
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    expect(result.current).toMatchObject({ loading: true, error: null });
    expect(tagOf(result.current)).toBe('a');
    await act(async () => {
      d.reject(new Error('x'));
      await p;
    });
    expect(result.current).toMatchObject({ data: null, loading: false, error: 'NETWORK' });
  });

  it('refresh 실패는 throw 하고 그대로, 성공하면 바꾼다. 늦게 온 옛 reload 응답은 버린다', async () => {
    mockOverview.mockResolvedValueOnce(ov('a'));
    const { result } = await renderHook(() => useMarketOverview());
    await act(async () => {});
    mockOverview.mockRejectedValueOnce(new Error('net'));
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow('net');
    });
    expect(tagOf(result.current)).toBe('a');
    expect(result.current.error).toBeNull();

    const slow = deferred<MarketOverview>();
    mockOverview.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(ov('new'));
    let p!: Promise<void>;
    await act(async () => {
      p = result.current.reload();
    });
    await act(async () => result.current.refresh());
    expect(tagOf(result.current)).toBe('new');
    await act(async () => {
      slow.resolve(ov('old'));
      await p;
    });
    expect(tagOf(result.current)).toBe('new');
  });

  it('silentRefreshAll 은 실패한 칸을 이전 값으로 유지한다', async () => {
    mockOverview.mockResolvedValueOnce(ov('a')).mockResolvedValueOnce(ov('b'));
    const { result } = await renderHook(() => useMarketOverview());
    await act(async () => {});
    mockGroups.mockRejectedValueOnce(new Error('x'));
    await act(async () => result.current.silentRefreshAll());
    expect(tagOf(result.current)).toBe('b');
    expect(result.current.data?.date).toBe('d1');
  });
});

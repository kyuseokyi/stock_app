/**
 * useFundReport 동작 고정 테스트 — effect 안 동기 setState 를 없애기 전 코드에서 먼저 통과시키고, 바꾼 뒤에도 그대로 통과해야 한다.
 * (캐시 먼저 보여 주기, 열 때·펀드가 바뀔 때 원본 1회 조회, 늦게 온 이전 펀드 응답 버림, refresh·reload)
 */
import { act, renderHook } from '@testing-library/react-native';

import type { FundEntry } from './funds';
import { readValidCache, refreshReport, type CacheEntry, type CachePort } from './refresh';
import { fundError } from './types';
import { useFundReport } from './use-fund-report';

jest.mock('./refresh', () => ({
  fetchReportHtml: jest.fn(),
  readValidCache: jest.fn(),
  refreshReport: jest.fn(),
}));
const mockRead = readValidCache as jest.MockedFunction<typeof readValidCache>;
const mockRefresh = refreshReport as jest.MockedFunction<typeof refreshReport>;

const CACHE: CachePort = { read: jest.fn(), write: jest.fn() };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const entry = (fetchedAt: number): CacheEntry =>
  ({ v: 1, fetchedAt, hash: `h${fetchedAt}`, report: {} as CacheEntry['report'], missing: [] }) as CacheEntry;
const fund = (id: string, url = `https://x/${id}`): FundEntry => ({ id, name: id, url });
type Refreshed = Awaited<ReturnType<typeof refreshReport>>;
const refreshed = (e: CacheEntry) => ({ entry: e }) as unknown as Refreshed;

afterEach(() => jest.resetAllMocks());

type Props = { fund: FundEntry | null };
const setup = (initial: FundEntry | null) =>
  renderHook((p: Props) => useFundReport(p.fund, CACHE), { initialProps: { fund: initial } });

describe('useFundReport', () => {
  it('펀드가 없으면 조회하지 않고 refreshing=false', async () => {
    const { result } = await setup(null);
    expect(result.current).toMatchObject({ entry: null, refreshing: false, error: null });
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('열면 캐시를 먼저 보여 주고 원본을 1회 가져와 바꾼다', async () => {
    const cache = deferred<CacheEntry | null>();
    const net = deferred<Refreshed>();
    mockRead.mockReturnValueOnce(cache.promise);
    mockRefresh.mockReturnValueOnce(net.promise);
    const { result } = await setup(fund('a'));
    expect(result.current).toMatchObject({ entry: null, refreshing: true, error: null });
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh.mock.calls[0][0]).toEqual({ id: 'a', url: 'https://x/a' });
    await act(async () => cache.resolve(entry(1)));
    expect(result.current).toMatchObject({ entry: entry(1), refreshing: true });
    await act(async () => net.resolve(refreshed(entry(2))));
    expect(result.current).toMatchObject({ entry: entry(2), refreshing: false, error: null });
  });

  it('원본 실패는 캐시를 둔 채 오류 코드', async () => {
    mockRead.mockResolvedValueOnce(entry(1));
    const net = deferred<Refreshed>();
    mockRefresh.mockReturnValueOnce(net.promise);
    const { result } = await setup(fund('a'));
    await act(async () => {});
    await act(async () => net.reject(fundError('format', 'x')));
    expect(result.current).toMatchObject({ entry: entry(1), refreshing: false, error: 'format' });
  });

  it('펀드가 바뀌면 비우고 refreshing 으로, 새 펀드를 1회 조회하고 늦게 온 이전 펀드 응답은 버린다', async () => {
    mockRead.mockResolvedValue(null);
    const oldNet = deferred<Refreshed>();
    const newNet = deferred<Refreshed>();
    mockRefresh.mockReturnValueOnce(oldNet.promise).mockReturnValueOnce(newNet.promise);
    const { result, rerender } = await setup(fund('a'));
    await act(async () => {});
    await rerender({ fund: fund('b') });
    expect(result.current).toMatchObject({ entry: null, refreshing: true, error: null });
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockRefresh.mock.calls[1][0]).toEqual({ id: 'b', url: 'https://x/b' });
    await act(async () => oldNet.resolve(refreshed(entry(10))));
    expect(result.current).toMatchObject({ entry: null, refreshing: true });
    await act(async () => newNet.resolve(refreshed(entry(20))));
    expect(result.current).toMatchObject({ entry: entry(20), refreshing: false });
  });

  it('같은 펀드의 url 이 바뀌면 비우지 않고 refreshing 으로 다시 가져온다', async () => {
    mockRead.mockResolvedValue(null);
    mockRefresh.mockResolvedValueOnce(refreshed(entry(1)));
    const { result, rerender } = await setup(fund('a', 'https://x/1'));
    await act(async () => {});
    expect(result.current).toMatchObject({ entry: entry(1), refreshing: false });
    const net = deferred<Refreshed>();
    mockRefresh.mockReturnValueOnce(net.promise);
    await rerender({ fund: fund('a', 'https://x/2') });
    expect(result.current).toMatchObject({ entry: entry(1), refreshing: true, error: null });
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    await act(async () => net.resolve(refreshed(entry(2))));
    expect(result.current).toMatchObject({ entry: entry(2), refreshing: false });
  });

  it('같은 펀드로 다시 렌더해도(객체만 새로) 다시 조회하지 않는다', async () => {
    mockRead.mockResolvedValue(null);
    mockRefresh.mockResolvedValue(refreshed(entry(1)));
    const { rerender } = await setup(fund('a'));
    await act(async () => {});
    await rerender({ fund: fund('a') });
    await act(async () => {});
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('refresh 는 오류를 지우고 refreshing 으로 다시 가져온다', async () => {
    mockRead.mockResolvedValue(null);
    mockRefresh.mockRejectedValueOnce(new Error('net'));
    const { result } = await setup(fund('a'));
    await act(async () => {});
    expect(result.current).toMatchObject({ refreshing: false, error: 'fetch' });
    const net = deferred<Refreshed>();
    mockRefresh.mockReturnValueOnce(net.promise);
    await act(async () => result.current.refresh());
    expect(result.current).toMatchObject({ refreshing: true, error: null });
    await act(async () => net.resolve(refreshed(entry(3))));
    expect(result.current).toMatchObject({ entry: entry(3), refreshing: false, error: null });
  });

  it('reload 는 캐시가 더 새로울 때만 바꾼다', async () => {
    mockRead.mockResolvedValueOnce(null);
    mockRefresh.mockResolvedValueOnce(refreshed(entry(5)));
    const { result } = await setup(fund('a'));
    await act(async () => {});
    mockRead.mockResolvedValueOnce(entry(4));
    await act(async () => result.current.reload());
    expect(result.current.entry).toEqual(entry(5));
    mockRead.mockResolvedValueOnce(entry(6));
    await act(async () => result.current.reload());
    expect(result.current.entry).toEqual(entry(6));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});

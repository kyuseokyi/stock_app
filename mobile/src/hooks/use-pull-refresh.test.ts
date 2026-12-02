/**
 * usePullRefresh 동작 고정 테스트 — 렌더 중 ref 쓰기를 없애기 전 코드에서 먼저 통과시키고, 바꾼 뒤에도 그대로 통과해야 한다.
 */
import { act, renderHook } from '@testing-library/react-native';

import { showToast } from '@/ui';

import { REFRESH_FAILED_MESSAGE, usePullRefresh } from './use-pull-refresh';

jest.mock('@/ui', () => ({ showToast: jest.fn() }));
const mockToast = showToast as jest.MockedFunction<typeof showToast>;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => mockToast.mockReset());

describe('usePullRefresh', () => {
  it('당기면 refreshing 이 켜지고 끝나면 꺼진다', async () => {
    const d = deferred<void>();
    const run = jest.fn(() => d.promise);
    const { result } = await renderHook(() => usePullRefresh(run));
    expect(result.current.refreshing).toBe(false);
    await act(async () => result.current.onRefresh());
    expect(result.current.refreshing).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve());
    expect(result.current.refreshing).toBe(false);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('진행 중에 다시 당기면 무시한다(중복 요청 없음)', async () => {
    const d = deferred<void>();
    const run = jest.fn(() => d.promise);
    const { result } = await renderHook(() => usePullRefresh(run));
    await act(async () => result.current.onRefresh());
    await act(async () => result.current.onRefresh());
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve());
    await act(async () => result.current.onRefresh());
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('실패하면 토스트만 띄우고 refreshing 을 끈다', async () => {
    const d = deferred<void>();
    const { result } = await renderHook(() => usePullRefresh(() => d.promise));
    await act(async () => result.current.onRefresh());
    await act(async () => d.reject(new Error('x')));
    expect(mockToast).toHaveBeenCalledWith(REFRESH_FAILED_MESSAGE);
    expect(result.current.refreshing).toBe(false);
  });

  it('onRefresh 는 렌더가 바뀌어도 같은 함수이고, 항상 최신 run 을 부른다', async () => {
    const first = jest.fn(() => Promise.resolve());
    const second = jest.fn(() => Promise.resolve());
    const { result, rerender } = await renderHook((p: { run: () => Promise<unknown> }) => usePullRefresh(p.run), {
      initialProps: { run: first },
    });
    const before = result.current.onRefresh;
    await rerender({ run: second });
    expect(result.current.onRefresh).toBe(before);
    await act(async () => result.current.onRefresh());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

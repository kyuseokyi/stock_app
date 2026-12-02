/**
 * useGameRules 동작 고정 테스트 — effect 안 동기 setState 를 없애기 전 코드에서 먼저 통과시키고, 바꾼 뒤에도 그대로 통과해야 한다.
 * (세션당 1회 조회·진행 중 요청 공유·실패 시 retry·한 곳 성공이 다른 훅에도 반영)
 * 규칙 캐시가 모듈 변수라 테스트마다 모듈을 새로 읽는다.
 */
import * as React from 'react';
import { act, renderHook } from '@testing-library/react-native';

import type { GameRules } from './types';

type Mod = typeof import('./use-game-rules');

const mockGetRules = jest.fn();
jest.mock('./api', () => ({ getGameRules: (...args: unknown[]) => mockGetRules(...args) }));

let useGameRules: Mod['useGameRules'];

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const rules = { tag: 'r' } as unknown as GameRules;

beforeEach(() => {
  mockGetRules.mockReset();
  // 모듈 캐시(규칙·진행 중 요청)를 비우려고 훅 모듈만 새로 읽는다 — react 는 테스트 도구와 같은 것을 쓴다
  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    ({ useGameRules } = require('./use-game-rules') as Mod);
  });
});

describe('useGameRules', () => {
  it('처음엔 loading 으로 1회 조회하고, 받으면 rules', async () => {
    const d = deferred<GameRules>();
    mockGetRules.mockReturnValueOnce(d.promise);
    const { result } = await renderHook(() => useGameRules());
    expect(result.current).toMatchObject({ rules: null, loading: true, error: false });
    await act(async () => d.resolve(rules));
    expect(result.current).toMatchObject({ rules, loading: false, error: false });
    expect(mockGetRules).toHaveBeenCalledTimes(1);
  });

  it('받은 뒤 새로 마운트한 훅은 요청 없이 바로 rules', async () => {
    mockGetRules.mockResolvedValueOnce(rules);
    await renderHook(() => useGameRules());
    await act(async () => {});
    const b = await renderHook(() => useGameRules());
    expect(b.result.current).toMatchObject({ rules, loading: false, error: false });
    expect(mockGetRules).toHaveBeenCalledTimes(1);
  });

  it('동시에 마운트하면 요청 하나를 같이 쓴다', async () => {
    const d = deferred<GameRules>();
    mockGetRules.mockReturnValueOnce(d.promise);
    const a = await renderHook(() => useGameRules());
    const b = await renderHook(() => useGameRules());
    await act(async () => d.resolve(rules));
    expect(a.result.current.rules).toBe(rules);
    expect(b.result.current.rules).toBe(rules);
    expect(mockGetRules).toHaveBeenCalledTimes(1);
  });

  it('실패하면 error, retry 하면 loading 으로 다시 조회', async () => {
    mockGetRules.mockRejectedValueOnce(new Error('x'));
    const { result } = await renderHook(() => useGameRules());
    await act(async () => {});
    expect(result.current).toMatchObject({ rules: null, loading: false, error: true });
    const d = deferred<GameRules>();
    mockGetRules.mockReturnValueOnce(d.promise);
    await act(async () => result.current.retry());
    expect(result.current).toMatchObject({ rules: null, loading: true, error: false });
    expect(mockGetRules).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve(rules));
    expect(result.current).toMatchObject({ rules, loading: false, error: false });
  });

  it('한 곳의 retry 가 성공하면 이미 실패한 다른 훅도 rules·error 해제', async () => {
    mockGetRules.mockRejectedValue(new Error('x')); // 두 훅이 요청을 같이 쓰든 따로 하든 모두 실패
    const a = await renderHook(() => useGameRules());
    const b = await renderHook(() => useGameRules());
    await act(async () => {});
    expect(a.result.current.error).toBe(true);
    expect(b.result.current.error).toBe(true);
    mockGetRules.mockReset();
    mockGetRules.mockResolvedValueOnce(rules);
    await act(async () => b.result.current.retry());
    await act(async () => {});
    expect(a.result.current).toMatchObject({ rules, loading: false, error: false });
    expect(b.result.current).toMatchObject({ rules, loading: false, error: false });
  });

  it('언마운트 뒤 도착한 응답은 오류 없이 캐시만 채운다', async () => {
    const d = deferred<GameRules>();
    mockGetRules.mockReturnValueOnce(d.promise);
    const a = await renderHook(() => useGameRules());
    await a.unmount();
    await act(async () => d.resolve(rules));
    const b = await renderHook(() => useGameRules());
    expect(b.result.current.rules).toBe(rules);
    expect(mockGetRules).toHaveBeenCalledTimes(1);
  });
});

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { getGameRules } from './api';
import type { GameRules } from './types';

// 규칙은 서버 상수라 앱 세션 동안 한 번만 받는다(성공 결과 캐시 + 진행 중 요청 공유). 실패하면 캐시하지 않아 다시 시도 가능.
let cached: GameRules | null = null;
let inflight: Promise<GameRules> | null = null;
// 마운트된 훅들 — 한 곳(규칙 시트 '다시 시도')에서 성공하면 이미 실패 상태인 주문 패널·심리 바에도 반영
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = (): GameRules | null => cached;

function loadRules(): Promise<GameRules> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = getGameRules()
      .then((r) => {
        cached = r;
        listeners.forEach((l) => l());
        return r;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export type GameRulesState = {
  rules: GameRules | null;
  loading: boolean;
  error: boolean;
  retry: () => void;
};

/** GET /api/game/rules — 공개(비로그인 가능). 한 번 받으면 캐시, 실패 시 error + retry */
export function useGameRules(): GameRulesState {
  // 규칙은 모듈 캐시(외부 저장소)를 그대로 읽는다 — 어느 훅에서 받든 모든 훅에 반영
  const rules = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (cached) return;
    let cancelled = false;
    loadRules().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // 다시 시도 — 오류 표시를 지우고(effect 가 아니라 여기서) 다시 조회한다
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);
  // 다른 곳에서 규칙을 받았으면 오류는 해제된 것으로 본다(예전 구독 콜백의 setError(false) 와 같음)
  const error = failed && rules === null;
  return { rules, loading: rules === null && !error, error, retry };
}

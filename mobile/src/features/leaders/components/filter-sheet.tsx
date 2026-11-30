import { useState } from 'react';

import { FilterBar, FilterButton, FilterToggle } from '@/ui/filter-bar';
import { MultiSheet, SingleSheet } from '@/ui/option-sheet';

import { filterBarState, LETTER_KEYS, LETTER_NAMES, MARKET_OPTIONS, MIN_PASS_OPTIONS, SORT_OPTIONS } from '../canslim';
import type { LetterKey, ScreenFilters } from '../types';

type Open = null | 'market' | 'sort' | 'minPass' | 'required';

const LETTER_OPTIONS = LETTER_KEYS.map((k) => ({ value: k, label: `${k.toUpperCase()} ${LETTER_NAMES[k]}` }));

/**
 * 주도주 필터 — 한 줄 필터 바(시장 ▾ · 정렬 ▾ · 통과 수 ▾ · 필수 조건 ▾ · 거래 적은 종목도 보기)와 선택 시트.
 * 예전 '정렬 칩 + [필터] 큰 시트'를 웹 CanslimFilters 와 같은 모양으로. 값(ScreenFilters)·조회 방식은 그대로.
 * 하나만 고르는 필터는 누르면 바로 반영, '필수 조건'만 [적용].
 */
export function LeadersFilters({ value, onChange }: { value: ScreenFilters; onChange: (f: ScreenFilters) => void }) {
  const [open, setOpen] = useState<Open>(null);
  const set = (patch: Partial<ScreenFilters>) => onChange({ ...value, ...patch });
  const close = () => setOpen(null);
  const b = filterBarState(value);

  return (
    <>
      <FilterBar label="주도주 필터">
        <FilterButton label={b.market.label} active={b.market.active} onPress={() => setOpen('market')} />
        <FilterButton label={b.sort.label} active={b.sort.active} onPress={() => setOpen('sort')} />
        <FilterButton label={b.minPass.label} active={b.minPass.active} onPress={() => setOpen('minPass')} />
        <FilterButton label={b.required.label} active={b.required.active} onPress={() => setOpen('required')} />
        <FilterToggle label="거래 적은 종목도 보기" on={b.showIlliquid} onPress={() => set({ liquidOnly: !value.liquidOnly })} />
      </FilterBar>

      {open === 'market' ? (
        <SingleSheet title="시장" options={MARKET_OPTIONS} value={value.market} onPick={(market) => set({ market })} onClose={close} />
      ) : null}
      {open === 'sort' ? (
        <SingleSheet title="정렬" options={SORT_OPTIONS} value={value.sort} onPick={(sort) => set({ sort })} onClose={close} />
      ) : null}
      {open === 'minPass' ? (
        <SingleSheet
          title="통과한 조건 수"
          description="7가지 조건 중 몇 개 이상 통과한 종목만 볼까요?"
          options={MIN_PASS_OPTIONS}
          value={value.minPass}
          onPick={(minPass) => set({ minPass })}
          onClose={close}
        />
      ) : null}
      {open === 'required' ? (
        <MultiSheet<LetterKey>
          title="꼭 통과할 조건"
          description="고른 조건을 모두 통과한 종목만 보여 줘요."
          options={LETTER_OPTIONS}
          value={value.required}
          // 고른 순서와 상관없이 C·A·N·S·L·I·M 순서로 둔다(웹과 같게)
          onApply={(picked) => set({ required: LETTER_KEYS.filter((k) => picked.includes(k)) })}
          onClose={close}
        />
      ) : null}
    </>
  );
}

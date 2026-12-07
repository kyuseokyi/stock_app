"""장전(NXT 프리마켓) 시세 출처 — 멀티종목 시세(NX)로 직접 정렬(기본) 또는 KIS 순위 API(NX, 예비).

출처는 `() -> list[Quote]` 하나로 추상화한다(테스트는 가짜 출처). 동시호가(KRX 예상체결)는 쓰지 않는다.
파라미터·필드 이름은 KIS 공식 예제 examples_llm/domestic_stock/{volume_rank,fluctuation,intstock_multprice} 기준.
설계: docs/superpowers/specs/2026-12-07-premarket-movers-design.md
"""
from __future__ import annotations

import logging
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass

log = logging.getLogger(__name__)

NX = "NX"
TR_VOLUME_RANK = "FHPST01710000"
TR_MULTI_PRICE = "FHKST11300006"
MULTI_BATCH = 30  # 멀티종목 시세 한 번에 최대 30종목
MULTI_MAX_FAIL = 5  # 묶음 조회가 연달아 이만큼 실패하면 멈춘다(KIS 장애 때 수십 번 헛호출 방지)
MULTI_TRIES = 2  # 묶음마다 시도 횟수 — rt_cd 오류(초당 한도 등)는 클라이언트가 재시도하지 않아 여기서 한 번 더
RETRY_PAUSE = 1.0  # 재시도 전 대기(초) — 초당 한도에 걸렸을 때 숨 돌리기


class IncompleteQuotes(RuntimeError):
    """멀티종목 조회 중 빠진 묶음이 있음 — 일부 종목만 정상 결과처럼 저장되지 않게(같은 날 이전 결과 보존)."""


@dataclass(frozen=True)
class Quote:
    ticker: str
    name: str
    price: float
    prev_close: float
    change_rate: float  # %
    volume: int
    trading_value: float  # 원


def _f(v) -> float | None:
    try:
        return float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def _prev_close(price: float, rate: float, diff: float | None) -> float:
    """전일 종가 — 전일 대비가 있으면 현재가 − 대비(부호는 등락률을 따른다), 없으면 등락률로 되짚는다."""
    if diff is not None and diff != 0:
        signed = -abs(diff) if rate < 0 else abs(diff)
        return price - signed
    return price / (1 + rate / 100) if rate > -100 else price


def _rows(out) -> list[dict]:
    if not out:
        return []
    return out if isinstance(out, list) else [out]


def parse_rank_rows(rows: Iterable[dict] | None) -> list[Quote]:
    """거래량 순위·등락률 순위 행 → Quote. 숫자 변환 실패·종목코드 없음·거래 없음은 건너뛴다.

    등락률 순위 응답에 거래대금이 없으면 현재가 × 누적 거래량으로 어림한다.
    """
    out: list[Quote] = []
    for r in rows or []:
        ticker = str(r.get("mksc_shrn_iscd") or r.get("stck_shrn_iscd") or "").strip()
        price, rate, vol = _f(r.get("stck_prpr")), _f(r.get("prdy_ctrt")), _f(r.get("acml_vol"))
        if not ticker or price is None or rate is None or vol is None or price <= 0 or vol <= 0:
            continue
        value = _f(r.get("acml_tr_pbmn"))
        out.append(Quote(ticker=ticker, name=str(r.get("hts_kor_isnm") or "").strip(), price=price,
                         prev_close=_prev_close(price, rate, _f(r.get("prdy_vrss"))), change_rate=rate,
                         volume=int(vol), trading_value=value if value and value > 0 else price * vol))
    return out


def parse_multi_rows(rows: Iterable[dict] | None) -> list[Quote]:
    """멀티종목 시세 행 → Quote. 거래가 없는 종목(NXT 미상장·프리마켓 미체결)은 버린다."""
    out: list[Quote] = []
    for r in rows or []:
        ticker = str(r.get("inter_shrn_iscd") or "").strip()
        price, rate, vol = _f(r.get("inter2_prpr")), _f(r.get("prdy_ctrt")), _f(r.get("acml_vol"))
        if not ticker or price is None or rate is None or vol is None or price <= 0 or vol <= 0:
            continue
        prev = _f(r.get("inter2_prdy_clpr"))
        value = _f(r.get("acml_tr_pbmn"))
        out.append(Quote(ticker=ticker, name=str(r.get("inter_kor_isnm") or "").strip(), price=price,
                         prev_close=prev if prev and prev > 0 else _prev_close(price, rate, _f(r.get("inter2_prdy_vrss"))),
                         change_rate=rate, volume=int(vol),
                         trading_value=value if value and value > 0 else price * vol))
    return out


def _merge(*groups: list[Quote]) -> list[Quote]:
    seen: dict[str, Quote] = {}
    for g in groups:
        for q in g:
            old = seen.get(q.ticker)
            if old is None or q.trading_value > old.trading_value:  # 거래대금이 실제 값(큰 쪽)인 행을 남긴다
                seen[q.ticker] = q
    return list(seen.values())


def volume_rank_params(market: str = NX) -> dict:
    return {"FID_COND_MRKT_DIV_CODE": market, "FID_COND_SCR_DIV_CODE": "20171", "FID_INPUT_ISCD": "0000",
            "FID_DIV_CLS_CODE": "0", "FID_BLNG_CLS_CODE": "3",  # 3 = 거래금액순
            "FID_TRGT_CLS_CODE": "111111111", "FID_TRGT_EXLS_CLS_CODE": "0000000000",
            "FID_INPUT_PRICE_1": "", "FID_INPUT_PRICE_2": "", "FID_VOL_CNT": "", "FID_INPUT_DATE_1": ""}


def multi_params(tickers: list[str], market: str = NX) -> dict:
    params: dict[str, str] = {}
    for i, t in enumerate(tickers, 1):
        params[f"FID_COND_MRKT_DIV_CODE_{i}"] = market
        params[f"FID_INPUT_ISCD_{i}"] = t
    return params


def rank_source(client, market: str = NX) -> Callable[[], list[Quote]]:
    """KIS 순위 API 3회(거래금액순·상승률·하락률, 같은 시장코드). 하나가 실패해도 나머지로."""

    def fetch() -> list[Quote]:
        base = client.cfg.base_url
        calls = [
            lambda: client._request_with_retry("get", f"{base}/uapi/domestic-stock/v1/quotations/volume-rank",
                                               TR_VOLUME_RANK, volume_rank_params(market)).get("output"),
            lambda: client.get_fluctuation_ranking(descending=True, market_code=market),
            lambda: client.get_fluctuation_ranking(descending=False, market_code=market),
        ]
        groups: list[list[Quote]] = []
        for call in calls:
            try:
                groups.append(parse_rank_rows(_rows(call())))
            except Exception as e:  # noqa: BLE001 — 모두 비면 auto 가 multi 로 넘어간다
                log.warning("장전 순위 조회 실패(%s)", type(e).__name__)
        return _merge(*groups)

    return fetch


def multi_source(client, tickers: Callable[[], list[str]], pause: Callable[[float], None] = time.sleep,
                 market: str = NX, fallback: str | None = None) -> Callable[[], list[Quote]]:
    """멀티종목 시세로 보통주를 30개씩 조회해 거래가 있는 종목만 모은다(정렬은 호출한 쪽).

    market: 장전 NX, 장중 UN. fallback(장중 J): 첫 조회에서 거래가 없던 종목만 그 시장코드로 다시 묻는다
    — 프로젝트 규칙 'UN 먼저, 비면 J'(NXT 미상장 종목은 UN 이 0 으로 온다).
    묶음마다 MULTI_TRIES 번 시도한다. 그래도 빠진 묶음이 있으면(연속 실패로 중단 포함) IncompleteQuotes —
    일부만 모인 목록을 '정상'으로 저장해 같은 날 앞선 완전한 결과를 지우지 않게 한다.
    """
    base = client.cfg.base_url

    def ask(chunk: list[str], mkt: str):
        rows = None
        for attempt in range(MULTI_TRIES):
            try:
                return client._request_with_retry(
                    "get", f"{base}/uapi/domestic-stock/v1/quotations/intstock-multprice",
                    TR_MULTI_PRICE, multi_params(chunk, mkt)).get("output"), True
            except Exception as e:  # noqa: BLE001 — 한 번 더, 그래도 실패면 호출한 쪽이 판단
                log.warning("멀티종목(%s) 조회 실패(%s, %d번째)", mkt, type(e).__name__, attempt + 1)
                if attempt + 1 < MULTI_TRIES:
                    pause(RETRY_PAUSE)
        return rows, False

    def collect(codes: list[str], mkt: str, alt: str | None = None) -> tuple[list[Quote], int, int]:
        batches = [codes[i:i + MULTI_BATCH] for i in range(0, len(codes), MULTI_BATCH)]
        out: list[Quote] = []
        failed = streak = 0
        for n, chunk in enumerate(batches):
            if streak >= MULTI_MAX_FAIL:
                failed += len(batches) - n
                log.warning("멀티종목(%s) 조회 연속 실패 %d회 — 중단(%d/%d 묶음)", mkt, streak, n, len(batches))
                break
            rows, ok = ask(chunk, mkt)
            if not ok and alt:  # UN 이 묶음째 거절하면(NXT 미상장 섞임 등) 그 묶음을 J 로 — 'UN 먼저, 안 되면 J'
                rows, ok = ask(chunk, alt)
            if not ok:
                failed += 1
                streak += 1
                continue
            streak = 0
            out += parse_multi_rows(_rows(rows))
        return out, failed, len(batches)

    def fetch() -> list[Quote]:
        codes = tickers()
        out, failed, total = collect(codes, market, fallback)
        if fallback and not failed:
            got = {q.ticker for q in out}
            more, f2, t2 = collect([c for c in codes if c not in got], fallback)
            out += more
            failed, total = failed + f2, total + t2
        if failed:
            raise IncompleteQuotes(f"멀티종목 조회 {failed}/{total} 묶음 실패")
        return out

    return fetch


def choose(mode: str, rank: Callable[[], list[Quote]],
           multi: Callable[[], list[Quote]]) -> tuple[list[Quote], str]:
    """출처 고르기 — auto 는 multi(전 보통주 직접 정렬)가 비면 rank. 반환 (시세, 실제로 쓴 출처).

    실측(2026-12-07 08:2x): NX 거래대금 순위는 정상이나 상위 30개뿐이고, NX 등락률 순위는 정렬이 어긋났다
    (3.05% → 0.54% → 11.85%, 거래량 수백 주 종목 포함) → 변동 큰 중소형주를 빠짐없이 잡으려면 multi 가 기본.
    """
    if mode == "rank":
        return rank(), "rank"
    got = multi()
    if got or mode == "multi":
        return got, "multi"
    return rank(), "rank"

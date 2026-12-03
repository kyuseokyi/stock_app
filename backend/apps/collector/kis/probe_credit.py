"""KIS 국내주식 신용잔고 일별추이(FHPST04760000) 소량 실측 도구.

실행(로컬 또는 서버, KIS 실전 키 필요):
    uv run python -m apps.collector.kis.probe_credit --tickers 005930,000660 --non-nxt 293490

확인 항목(docs/credit_balance_and_market_funds_spec_and_plan.md 3절):
- 시장코드 UN / J 응답 여부와 값 일치 여부(NXT 미상장 종목 포함)
- 응답 배열 키(output), 영문 필드명, 1회 호출 반환 행 수
- 금액 단위(잔고금액 ÷ (잔고주수 × 현재가) 비율로 추정)
- 날짜 두 개(deal_date 매매일자 · stlm_date 결제일자) 중 어느 쪽이 기준인지, 오늘 행이 있는지
- 과거 페이징: FID_INPUT_DATE_1 을 가장 오래된 날 하루 전으로 옮겨 다시 부를 때 이어지는지

- 데이터는 저장하지 않는다. 앱키·시크릿·토큰 값은 출력하지 않는다.
- 조회마다 오류를 잡아 보여 주고 다음으로 넘어간다.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta

from apps.collector.kis.client import KISClient
from shared.kis_config import get_kis_config

TR_DAILY_CREDIT = "FHPST04760000"
PATH_DAILY_CREDIT = "/uapi/domestic-stock/v1/quotations/daily-credit-balance"
SCR_DIV_CODE = "20476"
SHOW_FIELDS = (
    "deal_date", "stlm_date", "stck_prpr", "acml_vol",
    "whol_loan_new_stcn", "whol_loan_rdmp_stcn", "whol_loan_rmnd_stcn", "whol_loan_rmnd_amt",
    "whol_loan_rmnd_rate", "whol_loan_gvrt", "whol_stln_rmnd_stcn", "whol_stln_rmnd_amt",
)
SHOW_ROWS = 4


def fetch(client: KISClient, ticker: str, market: str, ymd: str) -> list[dict]:
    url = f"{client.cfg.base_url}{PATH_DAILY_CREDIT}"
    params = {
        "FID_COND_MRKT_DIV_CODE": market,
        "FID_COND_SCR_DIV_CODE": SCR_DIV_CODE,
        "FID_INPUT_ISCD": ticker,
        "FID_INPUT_DATE_1": ymd,
    }
    body = client._request_with_retry("get", url, TR_DAILY_CREDIT, params)
    print(f"    응답 최상위 키: {sorted(k for k in body if k not in ('rt_cd', 'msg_cd', 'msg1'))}")
    out = body.get("output") or []
    return out if isinstance(out, list) else [out]


def _num(v) -> float | None:
    try:
        return float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None


def amt_unit_ratio(row: dict) -> float | None:
    """잔고금액 ÷ (잔고주수 × 현재가). 1 근처면 원, 0.001 이면 천원, 1e-6 이면 백만원."""
    amt, qty, px = (_num(row.get(k)) for k in ("whol_loan_rmnd_amt", "whol_loan_rmnd_stcn", "stck_prpr"))
    if not amt or not qty or not px:
        return None
    return amt / (qty * px)


def summarize(rows: list[dict]) -> str:
    if not rows:
        return "0행"
    deals = sorted(r.get("deal_date", "") for r in rows)
    stlms = sorted(r.get("stlm_date", "") for r in rows)
    return f"{len(rows)}행 · deal_date {deals[0]}~{deals[-1]} · stlm_date {stlms[0]}~{stlms[-1]}"


def show(rows: list[dict]) -> None:
    if not rows:
        return
    print(f"    첫 행 전체 키: {sorted(rows[0])}")
    for r in rows[:SHOW_ROWS]:
        print("    " + " | ".join(f"{k}={r.get(k)}" for k in SHOW_FIELDS))
    ratios = [x for x in (amt_unit_ratio(r) for r in rows[:5]) if x is not None]
    if ratios:
        print(f"    금액 단위 추정(잔고금액/(주수×현재가)): {[round(x, 6) for x in ratios]}")


def probe_ticker(client: KISClient, ticker: str, ymd: str) -> dict[str, list[dict]]:
    got: dict[str, list[dict]] = {}
    for market in ("UN", "J"):
        print(f"  [{market}] {ticker} 기준 {ymd}")
        try:
            rows = fetch(client, ticker, market, ymd)
        except Exception as e:  # noqa: BLE001 — 실측 도구: 오류 내용을 보여 주고 계속
            print(f"    오류: {type(e).__name__}: {str(e)[:200]}")
            continue
        got[market] = rows
        print(f"    {summarize(rows)}")
        show(rows)
    if got.get("UN") and got.get("J"):
        def pick(rows: list[dict]) -> list[dict]:
            return [{k: r.get(k) for k in SHOW_FIELDS} for r in rows]
        print(f"  UN·J 표시 필드 일치: {pick(got['UN']) == pick(got['J'])}")
    return got


def probe_paging(client: KISClient, ticker: str, market: str, rows: list[dict]) -> None:
    dates = sorted(r.get("deal_date") or "" for r in rows)
    if not dates or not dates[0]:
        return
    prev = (datetime.strptime(dates[0], "%Y%m%d").date() - timedelta(days=1)).strftime("%Y%m%d")
    print(f"  [페이징] {ticker} {market} 기준 {prev} (첫 호출의 가장 오래된 deal_date 하루 전)")
    try:
        more = fetch(client, ticker, market, prev)
    except Exception as e:  # noqa: BLE001
        print(f"    오류: {type(e).__name__}: {str(e)[:200]}")
        return
    print(f"    {summarize(more)}")
    show(more[:2])


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="KIS 신용잔고 일별추이 소량 실측")
    ap.add_argument("--tickers", default="005930,000660")
    ap.add_argument("--non-nxt", default="293490", help="NXT 미상장 종목(UN 빈 응답 확인용), 빈 값이면 건너뜀")
    ap.add_argument("--date", default=date.today().strftime("%Y%m%d"), help="FID_INPUT_DATE_1 (YYYYMMDD)")
    args = ap.parse_args(argv)

    cfg = get_kis_config()
    print(f"KIS 모드: {cfg.mode} · 키 설정: {cfg.is_configured}")
    if not cfg.is_configured:
        print("KIS 키가 설정되지 않았어요 — 호출하지 않고 종료")
        return 0
    client = KISClient(cfg)
    try:
        tickers = [t.strip() for t in args.tickers.split(",") if t.strip()]
        first = probe_ticker(client, tickers[0], args.date)
        for t in tickers[1:]:
            probe_ticker(client, t, args.date)
        if args.non_nxt:
            print("NXT 미상장 종목")
            probe_ticker(client, args.non_nxt, args.date)
        market = "UN" if first.get("UN") else "J"
        if first.get(market):
            probe_paging(client, tickers[0], market, first[market])
    finally:
        client.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

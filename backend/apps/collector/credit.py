"""종목별 신용잔고(KIS FHPST04760000) — 응답 정규화·결제일 기준 쪽 넘김.

실측(2026-12-04, docs/superpowers/specs/2026-12-04-credit-balance-design.md):
- 행마다 deal_date(매매일)·stlm_date(결제일 = +2영업일). 저장 날짜는 매매일 — 최신 행은 항상 2거래일 늦다.
- 금액(whol_loan_rmnd_amt·whol_stln_rmnd_amt)은 만원 → 원(× 10,000). 비율·공여율은 %.
- FID_INPUT_DATE_1 은 결제일 이하로 거른다 → 다음 쪽은 (가장 오래된 결제일 − 1일).
  매매일로 옮기면 쪽 경계마다 2거래일이 빠진다.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

AMT_TO_WON = 10_000
PAGE_ROWS = 30
MAX_PAGES = 10


def _day(raw) -> date | None:
    s = str(raw or "").strip()
    if len(s) != 8:
        return None
    try:
        return datetime.strptime(s, "%Y%m%d").date()
    except ValueError:
        return None


def _num(raw) -> float | None:
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if s in ("", "-"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _int(raw) -> int:
    v = _num(raw)
    return int(v) if v is not None else 0


def parse_credit(rows) -> list[dict]:
    """KIS output 행 → stock_credit_daily 행. 날짜나 융자 잔고 주수가 비면 버린다
    (빈 값을 0 으로 저장하면 그래프가 0 으로 꺼지고 5일 증감이 -100% 가 된다 — 키움 대차 때 겪은 함정)."""
    out = []
    for r in rows or []:
        d, s = _day(r.get("deal_date")), _day(r.get("stlm_date"))
        bal = _num(r.get("whol_loan_rmnd_stcn"))
        if d is None or s is None or bal is None:
            continue
        out.append({
            "date": d, "settle_date": s,
            "loan_new_qty": _int(r.get("whol_loan_new_stcn")),
            "loan_repay_qty": _int(r.get("whol_loan_rdmp_stcn")),
            "loan_bal_qty": int(bal),
            "loan_bal_amt": _int(r.get("whol_loan_rmnd_amt")) * AMT_TO_WON,
            "loan_bal_rate": _num(r.get("whol_loan_rmnd_rate")) or 0.0,
            "loan_supply_rate": _num(r.get("whol_loan_gvrt")),
            "short_bal_qty": _int(r.get("whol_stln_rmnd_stcn")),
            "short_bal_amt": _int(r.get("whol_stln_rmnd_amt")) * AMT_TO_WON,
        })
    return out


def fetch_credit(client, ticker: str, end: date, days: int = PAGE_ROWS) -> list[dict]:
    """결제일 end 이하 최근 days 거래일(매매일 오름차순). 30행씩 받아 결제일 기준으로 쪽을 넘긴다."""
    by_date: dict[date, dict] = {}
    settle = end
    for _ in range(MAX_PAGES):
        rows = parse_credit(client.get_daily_credit_balance(ticker, settle.strftime("%Y%m%d")))
        for r in rows:
            by_date.setdefault(r["date"], r)
        if len(rows) < PAGE_ROWS or len(by_date) >= days:
            break
        settle = min(r["settle_date"] for r in rows) - timedelta(days=1)
    return sorted(by_date.values(), key=lambda r: r["date"])[-days:]

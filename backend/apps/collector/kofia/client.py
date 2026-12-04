"""금투협 종합통계(공공데이터포털 GetKofiaStatisticsInfoService) — 시장 신용융자·투자자예탁금. 키: DATA_GO_KR_API_KEY.

실측(2026-12-04, docs/superpowers/specs/2026-12-04-credit-balance-design.md 1-2):
- 응답 response.header.resultCode='00', response.body.items.item(배열, 1건이면 dict)·totalCount. 값은 문자열, 단위 원.
- basDt 는 익영업일 13시 이후 반영. 저장은 macro_series 에 억원(원 ÷ 1e8).
⚠️ 키가 쿼리스트링에 들어간다 → 예외 메시지·로그에 URL·requests 예외 원문을 남기지 않는다(KofiaError 는 키 없는 문장만,
   원인 예외도 끊는다 — from None).
"""
from __future__ import annotations

import os
from datetime import date, datetime

import requests

BASE_URL = "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService"
OP_CREDIT = "getGrantingOfCreditBalanceInfo"      # 신용공여 잔고 추이
OP_CAPITAL = "getSecuritiesMarketTotalCapitalInfo"  # 증시자금 추이
OPERATIONS = (OP_CREDIT, OP_CAPITAL)
PAGE_ROWS = 1000  # 2년(약 490영업일)이 한 쪽에 들어간다
MAX_PAGES = 5
WON_PER_EOK = 100_000_000
_TIMEOUT = 20
# (오퍼레이션, 응답 필드, macro_series id)
SERIES = (
    (OP_CREDIT, "crdTrFingWhl", "KOFIA:CREDIT_TOTAL"),
    (OP_CREDIT, "crdTrFingScrs", "KOFIA:CREDIT_KOSPI"),
    (OP_CREDIT, "crdTrFingKosdaq", "KOFIA:CREDIT_KOSDAQ"),
    (OP_CAPITAL, "invrDpsgAmt", "KOFIA:DEPOSIT"),
    (OP_CAPITAL, "brkTrdUcolMny", "KOFIA:UNSETTLED"),
)


class KofiaError(Exception):
    """금투협 호출 실패 — 메시지에 키·URL 을 넣지 않는다(로그·Celery 결과에 그대로 남으므로)."""


def api_key() -> str | None:
    k = (os.getenv("DATA_GO_KR_API_KEY") or "").strip()
    return k or None


def series_ids() -> list[str]:
    return [sid for _, _, sid in SERIES]


def series_for(op: str) -> list[tuple[str, str]]:
    """오퍼레이션의 (응답 필드, series_id) 목록."""
    return [(f, sid) for o, f, sid in SERIES if o == op]


def _day(raw) -> date | None:
    s = str(raw or "").strip()
    if len(s) != 8:
        return None
    try:
        return datetime.strptime(s, "%Y%m%d").date()
    except ValueError:
        return None


def _eok(raw) -> float | None:
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if s in ("", "-"):
        return None
    try:
        return float(s) / WON_PER_EOK
    except ValueError:
        return None


def to_observations(op: str, items: list[dict]) -> dict[str, list[tuple[date, float | None]]]:
    """응답 행 → series_id 별 (날짜, 억원). 날짜가 이상한 행은 버린다."""
    fields = series_for(op)
    out: dict[str, list[tuple[date, float | None]]] = {sid: [] for _, sid in fields}
    for it in items:
        d = _day(it.get("basDt"))
        if d is None:
            continue
        for field, sid in fields:
            out[sid].append((d, _eok(it.get(field))))
    return out


class KofiaClient:
    def __init__(self, key: str, session=None):
        self._key = key
        self._s = session or requests.Session()

    def close(self) -> None:
        self._s.close()

    def items(self, op: str, begin: date, end_exclusive: date) -> list[dict]:
        """basDt begin 이상 end_exclusive 미만의 모든 행(쪽을 넘겨 totalCount 까지)."""
        rows: list[dict] = []
        for page in range(1, MAX_PAGES + 1):
            params = {"serviceKey": self._key, "resultType": "json", "numOfRows": PAGE_ROWS, "pageNo": page,
                      "beginBasDt": f"{begin:%Y%m%d}", "endBasDt": f"{end_exclusive:%Y%m%d}"}
            try:
                resp = self._s.get(f"{BASE_URL}/{op}", params=params, timeout=_TIMEOUT)
            except requests.RequestException as e:
                raise KofiaError(f"금투협 {op} 요청 실패: {type(e).__name__}") from None
            if resp.status_code != 200:
                raise KofiaError(f"금투협 {op} HTTP {resp.status_code}")
            try:
                body = resp.json()
            except ValueError:
                raise KofiaError(f"금투협 {op} 응답이 JSON 이 아니에요(인증키·활용 신청 확인)") from None
            res = body.get("response") or {}
            head = res.get("header") or {}
            if str(head.get("resultCode")) != "00":
                raise KofiaError(f"금투협 {op} 오류 {head.get('resultCode')} {str(head.get('resultMsg'))[:80]}")
            b = res.get("body") or {}
            items = b.get("items")
            item = items.get("item") if isinstance(items, dict) else None
            got = item if isinstance(item, list) else ([item] if isinstance(item, dict) else [])
            rows += got
            if not got or len(rows) >= int(b.get("totalCount") or 0):
                break
        return rows
